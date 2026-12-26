import "dotenv/config";
import express from "express";
import cors from "cors";
import http from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import { Server } from "socket.io";
import { WebSocketServer } from "ws";
import { User, Ball, Prediction, ChatMessage } from "./models.js";
import { auth, adminOnly, signToken } from "./auth.js";
import { moderate, answerFromFacts } from "./ai.js";
import { createNextBall, startSimulator } from "./simulator.js";

export const app = express();
export const server = http.createServer(app);
const corsOrigins = () => {
  const configured = process.env.CLIENT_ORIGIN?.split(",").map(origin => origin.trim()).filter(Boolean);
  const localOrigins = ["http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:4173", "http://127.0.0.1:4173"];
  return configured?.length ? [...new Set([...configured.map(origin => new URL(origin).origin), ...localOrigins])] : localOrigins;
};
const allowedCorsOrigins = corsOrigins();
const corsOptions = {
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
  origin: (origin, callback) => {
    if (!origin) return callback(null, true);
    try {
      const normalized = new URL(origin).origin;
      callback(null, allowedCorsOrigins.includes(normalized));
    } catch {
      callback(null, false);
    }
  }
};
export const io = new Server(server, { cors: corsOptions });
globalThis.io = io;
const wss = new WebSocketServer({ noServer: true });
const wsClients = new Set();
server.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname !== "/ws") return;
  wss.handleUpgrade(req, socket, head, ws => wss.emit("connection", ws, req));
});
wss.on("connection", (ws, req) => {
  const url = new URL(req.url, "http://localhost");
  const matchId = url.searchParams.get("matchId") || "demo";
  const since = Math.max(0, Number(url.searchParams.get("since")) || 0);
  const client = { ws, matchId, lastSeq: since, replaying: true, queued: [] };
  wsClients.add(client);
  (async () => {
    try {
      const missed = await Ball.find({ matchId, seq: { $gt: since } }).sort({ seq: 1 }).lean();
      for (const ball of missed) {
        if (ws.readyState !== 1) return;
        ws.send(JSON.stringify({ type: "ball", ...ball }));
        client.lastSeq = Math.max(client.lastSeq, ball.seq);
      }
      client.replaying = false;
      client.queued.sort((a,b) => a.seq-b.seq);
      for (const event of client.queued) {
        if (event.seq > client.lastSeq && ws.readyState === 1) {
          ws.send(JSON.stringify(event)); client.lastSeq = event.seq;
        }
      }
      client.queued = [];
    } catch { if (ws.readyState === 1) ws.send(JSON.stringify({ type:"error", error:"Replay failed" })); }
  })();
  ws.on("close", () => wsClients.delete(client));
  ws.on("error", () => wsClients.delete(client));
});
globalThis.broadcastBall = event => {
  for (const socket of io.sockets.sockets.values()) {
    if (String(socket.handshake.query.matchId || "demo") !== event.matchId) continue;
    if (socket.data.replaying) socket.data.queued.push(event);
    else if (event.seq > socket.data.lastSeq) {
      socket.emit("ball", event);
      socket.data.lastSeq = event.seq;
    }
  }
  for (const client of wsClients) {
    if (client.matchId !== event.matchId || client.ws.readyState !== 1) continue;
    if (client.replaying) client.queued.push(event);
    else if (event.seq > client.lastSeq) {
      client.ws.send(JSON.stringify(event)); client.lastSeq = event.seq;
    }
  }
};
app.use(cors(corsOptions));
app.use(express.json({ limit: "30kb" }));

app.get("/api/health", (_req,res) => res.json({
  status: mongoose.connection.readyState === 1 ? "ok" : "degraded",
  database: mongoose.connection.readyState === 1 ? "connected" : "disconnected"
}));

app.post("/api/auth/signup", async (req,res) => {
  try {
    const { email, password, name } = req.body || {};
    if (!email || !password || !name || password.length < 8) return res.status(400).json({ error:"Name, valid email and password (8+ characters) required" });
    const normalized = email.toLowerCase().trim();
    if (await User.findOne({ email: normalized })) return res.status(409).json({ error:"Email already registered" });
    const role = normalized === process.env.ADMIN_EMAIL?.toLowerCase() ? "admin" : "fan";
    const user = await User.create({ email:normalized, name:name.trim(), passwordHash:await bcrypt.hash(password,12), role });
    res.status(201).json({ token:signToken(user), user:{ id:user._id, name:user.name, email:user.email, role:user.role } });
  } catch (e) { res.status(500).json({ error:"Could not create account" }); }
});
app.post("/api/auth/login", async (req,res) => {
  const { email,password } = req.body || {};
  const user = await User.findOne({ email:String(email || "").toLowerCase().trim() });
  if (!user || !await bcrypt.compare(password || "", user.passwordHash)) return res.status(401).json({ error:"Invalid email or password" });
  res.json({ token:signToken(user), user:{ id:user._id, name:user.name, email:user.email, role:user.role } });
});

app.get("/api/matches", async (_req,res) => {
  const balls = await Ball.find({ matchId:"demo" }).sort({seq:1}).lean();
  const legal = balls.filter(b=>b.legal).length;
  const score = balls.reduce((s,b)=>({runs:s.runs+b.runs,wickets:s.wickets+(b.wicket?1:0)}),{runs:0,wickets:0});
  res.json([{ id:"demo", title:"India vs World XI", status:"LIVE", innings:1, ...score, overs:`${Math.floor(legal/6)}.${legal%6}`, runRate:legal ? +(score.runs/(legal/6)).toFixed(2) : 0 }]);
});
app.get("/api/matches/:id/balls", async (req,res) => {
  const since = Math.max(0, Number(req.query.since) || 0);
  const balls = await Ball.find({ matchId:req.params.id, seq:{ $gt:since } }).sort({seq:1}).limit(1000).lean();
  res.json({ balls });
});

app.post("/api/matches/:id/predictions", auth, async (req,res) => {
  const { innings,over,bucket } = req.body || {};
  if (!Number.isInteger(innings) || !Number.isInteger(over) || !["0-5","6-10","11+"].includes(bucket)) return res.status(400).json({error:"Invalid innings, over or bucket"});
  const started = await Ball.exists({ matchId:req.params.id, innings, over });
  if (started) return res.status(409).json({error:"Predictions are locked because this over has started"});
  try {
    const prediction = await Prediction.create({ matchId:req.params.id, userId:req.user._id, innings, over, bucket });
    res.status(201).json({prediction});
  } catch { res.status(409).json({error:"You have already predicted this over"}); }
});
app.get("/api/matches/:id/leaderboard", async (req,res) => {
  const rows = await Prediction.aggregate([
    {$match:{matchId:req.params.id,scored:true}},
    {$group:{_id:"$userId",points:{$sum:"$points"},predictions:{$sum:1}}},
    {$sort:{points:-1}},{$limit:50},
    {$lookup:{from:"users",localField:"_id",foreignField:"_id",as:"user"}},
    {$unwind:"$user"},
    {$project:{_id:0,name:"$user.name",points:1,predictions:1}}
  ]);
  res.json({leaderboard:rows});
});

const chatWindows = new Map();
app.post("/api/matches/:id/chat", auth, async (req,res) => {
  const text = String(req.body?.text || "").trim();
  if (!text || text.length > 400) return res.status(400).json({error:"Message must be 1-400 characters"});
  const now = Date.now(), key = req.user._id.toString();
  const recent = (chatWindows.get(key) || []).filter(t=>now-t<10000);
  if (recent.length >= 5) return res.status(429).json({error:"Rate limit: maximum 5 messages per 10 seconds"});
  if (!await moderate(text)) return res.status(422).json({error:"Message blocked by chat moderation"});
  recent.push(now); chatWindows.set(key,recent);
  const message = await ChatMessage.create({matchId:req.params.id,userId:req.user._id,name:req.user.name,text});
  const payload = {id:message._id,name:message.name,text:message.text,createdAt:message.createdAt};
  io.to(`match:${req.params.id}`).emit("chat",payload);
  res.status(201).json({message:payload});
});
app.get("/api/matches/:id/chat", async (req,res) => {
  const messages = await ChatMessage.find({matchId:req.params.id}).sort({createdAt:-1}).limit(50).lean();
  res.json({messages:messages.reverse().map(m=>({id:m._id,name:m.name,text:m.text,createdAt:m.createdAt}))});
});

app.post("/api/matches/:id/ask", async (req,res) => {
  const question = String(req.body?.question || "").trim();
  if (!question || question.length > 300) return res.status(400).json({error:"Question must be 1-300 characters"});
  const balls = await Ball.find({matchId:req.params.id}).sort({seq:1}).lean();
  const stats = new Map();
  for (const b of balls) {
    const x = stats.get(b.batter) || 0;
    stats.set(b.batter,x+b.batterRuns);
  }
  const facts = [...stats.entries()].map(([name,runs])=>`BATTER:${name}:${runs}`).join("\n");
  const answer = await answerFromFacts(question,facts);
  res.json({answer});
});

app.post("/api/matches/:id/simulate", auth, adminOnly, async (req,res) => {
  const count = Math.min(12,Math.max(1,Number(req.body?.count)||1));
  const balls = [];
  for (let i=0;i<count;i++) {
    const ball = await createNextBall(req.params.id);
    if (!ball) break;
    const event = {type:"ball",...ball};
    globalThis.broadcastBall(event);
    balls.push(event);
  }
  res.json({created:balls.length,balls});
});

// Socket.IO endpoint: client connects to /ws?matchId=demo&since=N.
// Join first, buffer concurrent live deliveries, replay, then flush the buffer.
io.on("connection", socket => {
  const matchId = String(socket.handshake.query.matchId || "demo");
  const since = Math.max(0,Number(socket.handshake.query.since)||0);
  const room = `match:${matchId}`;
  socket.join(room);
  socket.data.replaying = true;
  const queued = [];
  socket.data.queued = queued;
  socket.data.lastSeq = since;
  socket.on("disconnect",()=>{});
  (async()=>{
    try {
      const missed = await Ball.find({matchId,seq:{$gt:since}}).sort({seq:1}).lean();
      for (const ball of missed) {
        socket.emit("ball",{type:"ball",...ball});
        socket.data.lastSeq = Math.max(socket.data.lastSeq,ball.seq);
      }
      socket.data.replaying = false;
      queued.sort((a,b)=>a.seq-b.seq);
      for (const event of queued) if (event.seq > socket.data.lastSeq) {
        socket.emit("ball",event); socket.data.lastSeq = event.seq;
      }
    } catch (e) { socket.emit("socket_error",{error:"Replay failed"}); }
  })();
  socket.on("join_chat",()=>socket.join(room));
});

const port = process.env.PORT || 4000;
export async function startServer({ port = process.env.PORT || 4000, mongoUri = process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/krikbuzz", simulator = true } = {}) {
  if (!process.env.JWT_SECRET) throw new Error("JWT_SECRET is required");
  await mongoose.connect(mongoUri);
  await new Promise((resolve,reject) => {
    server.once("error",reject);
    server.listen(port,resolve);
  });
  console.log(`Krikbuzz API listening on ${port}`);
  if (simulator) globalThis.simulatorTimer = startSimulator();
  return { app, server, io };
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : "";
if (invokedPath === import.meta.url) {
  startServer().catch(error => {
    console.error("Failed to start server:", error.message);
    process.exit(1);
  });
}
