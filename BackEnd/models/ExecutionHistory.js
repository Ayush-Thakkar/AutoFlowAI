const mongoose = require("mongoose");

const executionHistorySchema = new mongoose.Schema({
  workflow: { type: mongoose.Schema.Types.ObjectId, ref: "Workflow", required: true, index: true },
  owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  workspace: { type: mongoose.Schema.Types.ObjectId, ref: "Workspace", default: null },
  actionId: { type: mongoose.Schema.Types.ObjectId, default: null },
  actionType: { type: String, enum: ["email", "call", "ai"], required: true },
  triggerType: { type: String, enum: ["scheduled", "manual"], default: "scheduled" },
  recipient: { type: String, default: "" },
  status: { type: String, enum: ["Sent", "Completed", "Failed", "Ready", "Opened", "Cancelled"], required: true },
  scheduledFor: { type: Date, required: true },
  attemptedAt: { type: Date, default: Date.now },
  output: { type: String, default: "" },
  error: { type: String, default: "" },
}, { timestamps: true });

executionHistorySchema.index({ workflow: 1, attemptedAt: -1 });
executionHistorySchema.index({ owner: 1, actionType: 1, status: 1, attemptedAt: 1 });

module.exports = mongoose.model("ExecutionHistory", executionHistorySchema);
