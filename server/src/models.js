import mongoose from "mongoose";

const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true },
  role: { type: String, enum: ["fan", "admin"], default: "fan" }
}, { timestamps: true });

const ballSchema = new mongoose.Schema({
  matchId: { type: String, index: true, required: true },
  seq: { type: Number, required: true },
  innings: { type: Number, required: true },
  over: { type: Number, required: true },       // zero-based over index
  ball: { type: Number, required: true },        // legal ball number, or next legal ball on extras
  legal: { type: Boolean, default: true },
  runs: { type: Number, default: 0 },            // total team runs from delivery
  batterRuns: { type: Number, default: 0 },
  extras: { type: Number, default: 0 },
  extraType: { type: String, default: null },
  wicket: { type: Boolean, default: false },
  batter: { type: String, required: true },
  bowler: { type: String, required: true },
  commentary: { type: String, default: "" }
}, { timestamps: true });
ballSchema.index({ matchId: 1, seq: 1 }, { unique: true });
ballSchema.index({ matchId: 1, innings: 1, over: 1, seq: 1 });

const predictionSchema = new mongoose.Schema({
  matchId: { type: String, index: true, required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  innings: Number, over: Number, bucket: { type: String, enum: ["0-5", "6-10", "11+"] },
  points: { type: Number, default: 0 },
  scored: { type: Boolean, default: false }
}, { timestamps: true });
predictionSchema.index({ matchId: 1, userId: 1, innings: 1, over: 1 }, { unique: true });

const chatSchema = new mongoose.Schema({
  matchId: { type: String, index: true, required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  name: String, text: { type: String, required: true }
}, { timestamps: true });

export const User = mongoose.model("User", userSchema);
export const Ball = mongoose.model("Ball", ballSchema);
export const Prediction = mongoose.model("Prediction", predictionSchema);
export const ChatMessage = mongoose.model("ChatMessage", chatSchema);
