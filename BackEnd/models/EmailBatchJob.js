const mongoose = require("mongoose");

const emailRecipientSchema = new mongoose.Schema({
  email: { type: String, trim: true, lowercase: true, required: true },
  name: { type: String, trim: true, maxlength: 200, default: "" },
  fields: { type: mongoose.Schema.Types.Mixed, default: {} },
  status: { type: String, enum: ["Pending", "Processing", "Sent", "Failed"], default: "Pending" },
  error: { type: String, default: "" },
  sentAt: { type: Date, default: null },
}, { _id: false });

const emailBatchJobSchema = new mongoose.Schema({
  workflow: { type: mongoose.Schema.Types.ObjectId, ref: "Workflow", required: true, index: true },
  owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  workspace: { type: mongoose.Schema.Types.ObjectId, ref: "Workspace", default: null },
  actionId: { type: mongoose.Schema.Types.ObjectId, required: true },
  executionHistory: { type: mongoose.Schema.Types.ObjectId, ref: "ExecutionHistory", default: null },
  triggerType: { type: String, enum: ["scheduled", "manual", "webhook", "chat"], default: "manual" },
  scheduledFor: { type: Date, required: true },
  subject: { type: String, default: "" },
  message: { type: String, default: "" },
  forceSend: { type: Boolean, default: false },
  recipients: { type: [emailRecipientSchema], default: [] },
  status: { type: String, enum: ["Queued", "Processing", "Sent", "Partial", "Failed"], default: "Queued", index: true },
  sentCount: { type: Number, default: 0 },
  failedCount: { type: Number, default: 0 },
  startedAt: { type: Date, default: null },
  completedAt: { type: Date, default: null },
}, { timestamps: true });

emailBatchJobSchema.index({ status: 1, createdAt: 1 });

module.exports = mongoose.model("EmailBatchJob", emailBatchJobSchema);
