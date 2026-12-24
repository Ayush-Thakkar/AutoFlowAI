const mongoose = require("mongoose");

const executionHistorySchema = new mongoose.Schema({
  workflow: { type: mongoose.Schema.Types.ObjectId, ref: "Workflow", required: true, index: true },
  owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  workspace: { type: mongoose.Schema.Types.ObjectId, ref: "Workspace", default: null },
  actionId: { type: mongoose.Schema.Types.ObjectId, default: null },
  emailBatchJob: { type: mongoose.Schema.Types.ObjectId, ref: "EmailBatchJob", default: null },
  actionType: { type: String, enum: ["email", "sms", "call", "ai", "agent", "http", "condition", "delay", "table", "value", "sheet"], required: true },
  triggerType: { type: String, enum: ["scheduled", "manual", "webhook", "chat"], default: "scheduled" },
  recipient: { type: String, default: "" },
  status: { type: String, enum: ["Queued", "Sent", "Partial", "Completed", "Skipped", "Failed", "Ready", "Opened", "Cancelled"], required: true },
  scheduledFor: { type: Date, required: true },
  attemptedAt: { type: Date, default: Date.now },
  durationMs: { type: Number, default: 0 },
  output: { type: String, default: "" },
  error: { type: String, default: "" },
  toolTrace: { type: [mongoose.Schema.Types.Mixed], default: [] },
}, { timestamps: true });

executionHistorySchema.index({ workflow: 1, attemptedAt: -1 });
executionHistorySchema.index({ owner: 1, actionType: 1, status: 1, attemptedAt: 1 });

module.exports = mongoose.model("ExecutionHistory", executionHistorySchema);
