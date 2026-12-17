const mongoose = require("mongoose");

const agentMemoryMessageSchema = new mongoose.Schema(
  {
    role: { type: String, enum: ["user", "assistant"], required: true },
    content: { type: String, required: true },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const agentMemorySchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    workspace: { type: mongoose.Schema.Types.ObjectId, ref: "Workspace", default: null },
    workflow: { type: mongoose.Schema.Types.ObjectId, ref: "Workflow", required: true, index: true },
    memoryKey: { type: String, required: true, trim: true, maxlength: 200 },
    messages: { type: [agentMemoryMessageSchema], default: [] },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

agentMemorySchema.index({ owner: 1, workspace: 1, workflow: 1, memoryKey: 1 }, { unique: true });
agentMemorySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model("AgentMemory", agentMemorySchema);
