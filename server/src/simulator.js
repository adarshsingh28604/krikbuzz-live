import { Ball, Prediction } from "./models.js";
import { makeCommentary } from "./ai.js";

const batters = ["Rohit Sharma", "Shubman Gill", "Virat Kohli", "Suryakumar Yadav", "Hardik Pandya"];
const bowlers = ["Jasprit Bumrah", "Mohammed Siraj", "Rashid Khan", "Pat Cummins"];
const outcomes = [
  { runs:0, batterRuns:0, legal:true }, { runs:1, batterRuns:1, legal:true },
  { runs:2, batterRuns:2, legal:true }, { runs:4, batterRuns:4, legal:true },
  { runs:6, batterRuns:6, legal:true }, { runs:0, batterRuns:0, legal:true },
  { runs:1, batterRuns:0, extras:1, extraType:"wide", legal:false },
  { runs:1, batterRuns:0, extras:1, extraType:"no-ball", legal:false },
  { runs:0, batterRuns:0, legal:true, wicket:true }
];

const matchLocks = new Map();

export function summarizeInnings(balls) {
  const runs = balls.reduce((total, ball) => total + ball.runs, 0);
  const wickets = balls.reduce((total, ball) => total + (ball.wicket ? 1 : 0), 0);
  const legal = balls.reduce((total, ball) => total + (ball.legal ? 1 : 0), 0);
  return {
    runs,
    wickets,
    legal,
    overs: `${Math.floor(legal / 6)}.${legal % 6}`,
    runRate: legal ? +(runs / (legal / 6)).toFixed(2) : 0,
    complete: legal >= 120 || wickets >= 10
  };
}

export async function createNextBall(matchId = "demo") {
  const previous = matchLocks.get(matchId) || Promise.resolve();
  let release;
  const turn = new Promise(resolve => { release = resolve; });
  const queued = previous.then(() => turn);
  matchLocks.set(matchId, queued);
  await previous;
  try {
    return await createNextBallLocked(matchId);
  } finally {
    release();
    if (matchLocks.get(matchId) === queued) matchLocks.delete(matchId);
  }
}

async function createNextBallLocked(matchId) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const last = await Ball.findOne({ matchId }).sort({ seq: -1 }).lean();
    const seq = (last?.seq || 0) + 1;
    const legalCount = await Ball.countDocuments({ matchId, innings: 1, legal: true });
    const wickets = await Ball.countDocuments({ matchId, innings: 1, wicket: true });

    if (legalCount >= 120 || wickets >= 10) return null;

    const over = Math.floor(legalCount / 6);
    const ball = (legalCount % 6) + 1;
    const outcome = { ...outcomes[Math.floor(Math.random() * outcomes.length)] };
    const batter = batters[Math.min(Math.floor(legalCount / 12), batters.length - 1)];

    let doc;
    try {
      doc = await Ball.create({
        matchId, seq, innings: 1, over, ball, batter, bowler: bowlers[over % bowlers.length],
        runs: outcome.runs, batterRuns: outcome.batterRuns, extras: outcome.extras || 0,
        extraType: outcome.extraType || null, legal: outcome.legal, wicket: !!outcome.wicket
      });
    } catch (error) {
      if (error?.code === 11000 && attempt < 4) continue;
      throw error;
    }

  // When an over completes, score predictions for that over.
  if (doc.legal && doc.ball === 6) {
    const overBalls = await Ball.find({ matchId, innings: doc.innings, over: doc.over }).lean();
    const total = overBalls.reduce((sum, b) => sum + b.runs, 0);
    const actual = total <= 5 ? 0 : total <= 10 ? 1 : 2;
    const predictions = await Prediction.find({ matchId, innings: doc.innings, over: doc.over, scored: false });
    for (const p of predictions) {
      const chosen = p.bucket === "0-5" ? 0 : p.bucket === "6-10" ? 1 : 2;
      p.points = chosen === actual ? 10 : Math.abs(chosen - actual) === 1 ? 3 : 0;
      p.scored = true;
      await p.save();
    }
  }

  // AI work deliberately runs after the ball is persisted and broadcast.
    makeCommentary(doc.toObject()).then(async commentary => {
      await Ball.updateOne({ _id: doc._id }, { $set: { commentary } });
      globalThis.io?.to(`match:${matchId}`).emit("commentary", { seq: doc.seq, commentary });
    }).catch(() => {});
    return doc.toObject();
  }
  throw new Error("Could not allocate a unique ball sequence");
}

export function startSimulator() {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const ball = await createNextBall("demo");
      if (!ball) return;
      globalThis.broadcastBall?.({ type: "ball", ...ball });
    } catch (err) { console.error("Simulator error:", err.message); }
    finally { running = false; }
  }, 2500);
  return timer;
}
