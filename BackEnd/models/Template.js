const mongoose = require("mongoose");

const templateSchema = new mongoose.Schema(
  {
    owner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    workspace: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Workspace",
      default: null,
      index: true,
    },
    name: {
      type: String,
      required: [true, "Template name is required."],
      trim: true,
      maxlength: [100, "Template name cannot exceed 100 characters."],
    },
    description: {
      type: String,
      trim: true,
      maxlength: [500, "Description cannot exceed 500 characters."],
      default: "",
    },
    category: {
      type: String,
      trim: true,
      maxlength: [50, "Category cannot exceed 50 characters."],
      default: "General",
    },
    tags: {
      type: [{ type: String, trim: true, lowercase: true, maxlength: 30 }],
      default: [],
    },
    status: {
      type: String,
      enum: ["Active", "Paused"],
      default: "Active",
    },
    triggerMode: {
      type: String,
      enum: ["schedule", "manual", "webhook", "chat"],
      default: "manual",
    },
    triggerAt: {
      type: Date,
      default: null,
    },
    recurrence: {
      type: String,
      enum: ["once", "daily", "weekly", "monthly"],
      default: "once",
    },
    timeZone: {
      type: String,
      default: "UTC",
    },
    actions: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
    visualGraph: {
      nodes: { type: [mongoose.Schema.Types.Mixed], default: [] },
      edges: { type: [mongoose.Schema.Types.Mixed], default: [] },
    },
    sourceWorkflow: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Workflow",
      default: null,
    },
    sourceHash: {
      type: String,
      default: "",
    },
  },
  { timestamps: true }
);

templateSchema.index(
  { owner: 1, sourceWorkflow: 1, sourceHash: 1 },
  {
    unique: true,
    partialFilterExpression: { sourceWorkflow: { $type: "objectId" } },
  }
);

module.exports = mongoose.model("Template", templateSchema);
