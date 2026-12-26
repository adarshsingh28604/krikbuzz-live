import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import request from "supertest";
import { io as createClient } from "socket.io-client";

process.env.JWT_SECRET = "integration-test-secret";
process.env.ADMIN_EMAIL = "admin@example.com";
process.env.CLIENT_ORIGIN = "http://localhost:5173";

const { app, server, startServer } = await import("../src/index.js");
const { User, Ball, Prediction, ChatMessage } = await import("../src/models.js");
const { createNextBall, summarizeInnings } = await import("../src/simulator.js");

test("API auth, live balls, predictions, chat and Socket.IO replay", async (t) => {
  const mongoUri = "mongodb://127.0.0.1:27017/krikbuzz_integration";
  await mongoose.connect(mongoUri);
  await Promise.all([
    User.deleteMany({}),
    Ball.deleteMany({}),
    Prediction.deleteMany({}),
    ChatMessage.deleteMany({})
  ]);
  if (!server.listening) await startServer({ port: 0, mongoUri, simulator: false });
  t.after(async () => {
    if (globalThis.simulatorTimer) clearInterval(globalThis.simulatorTimer);
    await new Promise(resolve => server.close(resolve));
    await mongoose.disconnect();
  });

  const health = await request(app).get("/api/health");
  assert.equal(health.status, 200);
  assert.equal(health.body.status, "ok");

  const preflight = await request(app)
    .options("/api/auth/signup")
    .set("Origin", "http://127.0.0.1:5173")
    .set("Access-Control-Request-Method", "POST")
    .set("Access-Control-Request-Headers", "authorization,content-type");
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers["access-control-allow-origin"], "http://127.0.0.1:5173");
  assert.equal(preflight.headers["access-control-allow-credentials"], "true");

  const signup = await request(app).post("/api/auth/signup").send({
    name: "Test Admin",
    email: "admin@example.com",
    password: "password123"
  }).set("Origin", "http://127.0.0.1:5173");
  assert.equal(signup.status, 201);
  assert.equal(signup.body.user.role, "admin");
  const token = signup.body.token;

  const login = await request(app).post("/api/auth/login").send({
    email: "admin@example.com",
    password: "password123"
  }).set("Origin", "http://127.0.0.1:5173");
  assert.equal(login.status, 200);
  assert.equal(login.headers["access-control-allow-origin"], "http://127.0.0.1:5173");

  const unauthorized = await request(app).post("/api/matches/demo/predictions").send({
    innings: 1, over: 0, bucket: "6-10"
  });
  assert.equal(unauthorized.status, 401);

  const prediction = await request(app)
    .post("/api/matches/demo/predictions")
    .set("Authorization", `Bearer ${token}`)
    .send({ innings: 1, over: 0, bucket: "6-10" });
  assert.equal(prediction.status, 201);

  const simulate = await request(app)
    .post("/api/matches/demo/simulate")
    .set("Authorization", `Bearer ${token}`)
    .send({ count: 3 });
  assert.equal(simulate.status, 200);
  assert.equal(simulate.body.created, 3);
  assert.equal(simulate.body.balls[0].seq, 1);
  assert.equal(await Ball.countDocuments({ matchId: "demo" }), 3);

  const blockedChat = await request(app)
    .post("/api/matches/demo/chat")
    .set("Authorization", `Bearer ${token}`)
    .send({ text: "fuck this" });
  assert.equal(blockedChat.status, 422);

  const chat = await request(app)
    .post("/api/matches/demo/chat")
    .set("Authorization", `Bearer ${token}`)
    .send({ text: "Great ball!" });
  assert.equal(chat.status, 201);
  assert.equal(await ChatMessage.countDocuments({ matchId: "demo" }), 1);

  const port = server.address().port;
  const replay = await new Promise((resolve, reject) => {
    const socket = createClient(`http://127.0.0.1:${port}`, {
      query: { matchId: "demo", since: "1" },
      transports: ["websocket", "polling"],
      reconnection: false
    });
    const events = [];
    socket.on("connect", () => {});
    socket.on("ball", event => {
      events.push(event);
      if (events.length === 2) {
        socket.disconnect();
        resolve(events);
      }
    });
    socket.on("connect_error", reject);
  });
  assert.deepEqual(replay.map(ball => ball.seq), [2, 3]);

  await Ball.insertMany(Array.from({ length: 120 }, (_, index) => ({
    matchId: "demo",
    seq: index + 4,
    innings: 1,
    over: Math.floor(index / 6),
    ball: (index % 6) + 1,
    legal: true,
    batter: "Test Batter",
    bowler: "Test Bowler"
  })));
  assert.equal(await createNextBall("demo"), null);

  const withRandom = async (value, operation) => {
    const originalRandom = Math.random;
    Math.random = () => value;
    try {
      return await operation();
    } finally {
      Math.random = originalRandom;
    }
  };
  const createFixtureBalls = (matchId, count, wicketCount = 0) => Ball.insertMany(
    Array.from({ length: count }, (_, index) => ({
      matchId,
      seq: index + 1,
      innings: 1,
      over: Math.floor(index / 6),
      ball: (index % 6) + 1,
      legal: true,
      wicket: index < wicketCount,
      batter: "Test Batter",
      bowler: "Test Bowler"
    }))
  );

  await createFixtureBalls("boundary-120", 119, 9);
  const finalDeliveries = await withRandom(0, () =>
    Promise.all([createNextBall("boundary-120"), createNextBall("boundary-120")])
  );
  assert.equal(finalDeliveries.filter(Boolean).length, 1);
  const completedBalls = await Ball.find({ matchId:"boundary-120", innings:1 }).sort({seq:1}).lean();
  const completedScore = summarizeInnings(completedBalls);
  assert.equal(completedScore.legal, 120);
  assert.equal(completedScore.wickets, 9);
  assert.equal(completedScore.overs, "20.0");
  assert.equal(completedScore.complete, true);
  assert.equal(await createNextBall("boundary-120"), null);

  await createFixtureBalls("boundary-10-wickets", 9, 9);
  const tenthWicket = await withRandom(8 / 9, () => createNextBall("boundary-10-wickets"));
  assert.equal(tenthWicket.wicket, true);
  assert.equal(await Ball.countDocuments({ matchId:"boundary-10-wickets", innings:1, wicket:true }), 10);
  assert.equal(await createNextBall("boundary-10-wickets"), null);

  await createFixtureBalls("boundary-over-notation", 5);
  const wide = await withRandom(6 / 9, () => createNextBall("boundary-over-notation"));
  const sixthLegal = await withRandom(0, () => createNextBall("boundary-over-notation"));
  const nextOver = await withRandom(0, () => createNextBall("boundary-over-notation"));
  assert.deepEqual(
    [wide.over, wide.ball, wide.legal, sixthLegal.over, sixthLegal.ball, nextOver.over, nextOver.ball],
    [0, 6, false, 0, 6, 1, 1]
  );
  const overScore = summarizeInnings(await Ball.find({ matchId:"boundary-over-notation", innings:1 }).lean());
  assert.equal(overScore.legal, 7);
  assert.equal(overScore.overs, "1.1");
  assert.equal(overScore.runRate, 0.86);

  await Promise.all([
    Ball.deleteMany({ matchId: { $in:["boundary-120", "boundary-10-wickets", "boundary-over-notation"] } }),
    Prediction.deleteMany({ matchId: { $in:["boundary-120", "boundary-10-wickets", "boundary-over-notation"] } })
  ]);
  await Prediction.deleteMany({});
});
