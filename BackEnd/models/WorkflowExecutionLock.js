const mongoose = require("mongoose");

const workflowExecutionLockSchema = new mongoose.Schema({
  _id: { type: mongoose.Schema.Types.ObjectId, ref: "Workflow" },
  token: { type: String, required: true },
  expiresAt: { type: Date, required: true },
}, { timestamps: true, versionKey: false });

workflowExecutionLockSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model("WorkflowExecutionLock", workflowExecutionLockSchema);
