const mongoose = require("mongoose");

const workflowActionSchema = new mongoose.Schema({
  type: {
    type: String,
    enum: ["email", "call", "ai"],
    required: true,
  },
  recipientEmail: { type: String, trim: true, lowercase: true, default: "" },
  recipientPhone: { type: String, trim: true, default: "" },
  subject: { type: String, trim: true, maxlength: 160, default: "" },
  message: { type: String, trim: true, maxlength: 1000, default: "" },
  aiMode: {
    type: String,
    enum: ["summarize", "action_items", "custom"],
    default: "summarize",
  },
  aiPrompt: { type: String, trim: true, maxlength: 1000, default: "" },
  aiInput: { type: String, trim: true, maxlength: 15000, default: "" },
  lastOutput: { type: String, default: "" },
  lastAttemptedFor: { type: Date, default: null },
  executionStatus: {
    type: String,
    enum: ["Pending", "Processing", "Ready", "Opened", "Sent", "Completed", "Failed"],
    default: "Pending",
  },
  executionError: { type: String, default: "" },
});

const workflowSchema = new mongoose.Schema(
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
      index: true,
    },
    name: {
      type: String,
      required: [true, "Workflow name is required."],
      trim: true,
      maxlength: [100, "Workflow name cannot exceed 100 characters."],
    },
    description: {
      type: String,
      trim: true,
      maxlength: [500, "Description cannot exceed 500 characters."],
      default: "",
    },
    category: { type: String, trim: true, maxlength: [50, "Category cannot exceed 50 characters."], default: "General" },
    tags: { type: [{ type: String, trim: true, lowercase: true, maxlength: [30, "Tags cannot exceed 30 characters."] }], default: [] },
    status: {
      type: String,
      enum: ["Active", "Paused"],
      default: "Active",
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
    recurrenceDayOfMonth: { type: Number, min: 1, max: 31, default: null },
    timeZone: { type: String, default: "UTC" },
    notificationEmail: {
      type: String,
      trim: true,
      lowercase: true,
      default: "",
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Enter a valid notification email address."],
    },
    emailSentAt: {
      type: Date,
      default: null,
    },
    actions: {
      type: [workflowActionSchema],
      default: [],
    },
    visualGraph: {
      nodes: { type: [mongoose.Schema.Types.Mixed], default: [] },
      edges: { type: [mongoose.Schema.Types.Mixed], default: [] },
    },
    lastRunAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Workflow", workflowSchema);
