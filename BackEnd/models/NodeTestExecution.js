const mongoose = require("mongoose");

const nodeTestExecutionSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    workspace: { type: mongoose.Schema.Types.ObjectId, ref: "Workspace", default: null },
    workflow: { type: mongoose.Schema.Types.ObjectId, ref: "Workflow", default: null },
    workflowName: { type: String, trim: true, maxlength: 100, default: "Workflow draft" },
    actionType: {
      type: String,
      enum: ["email", "sms", "call", "ai", "agent", "http", "condition", "delay", "table", "value", "sheet"],
      required: true,
    },
    stepSummary: { type: String, trim: true, maxlength: 240, default: "" },
    sampleInput: { type: String, default: "" },
    status: { type: String, default: "Completed" },
    output: { type: String, default: "" },
    error: { type: String, default: "" },
    durationMs: { type: Number, default: 0 },
    testedAt: { type: Date, default: Date.now, index: true },
  },
  { timestamps: true }
);

nodeTestExecutionSchema.index({ owner: 1, testedAt: -1 });

module.exports = mongoose.model("NodeTestExecution", nodeTestExecutionSchema);
