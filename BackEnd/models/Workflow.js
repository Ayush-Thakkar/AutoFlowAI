const mongoose = require("mongoose");

const workflowActionSchema = new mongoose.Schema({
  type: {
    type: String,
    enum: ["email", "call", "ai", "http", "condition", "delay", "table"],
    required: true,
  },
  recipientEmail: { type: String, trim: true, lowercase: true, default: "" },
  recipientPhone: { type: String, trim: true, default: "" },
  subject: { type: String, trim: true, maxlength: 160, default: "" },
  message: { type: String, trim: true, maxlength: 1000, default: "" },
  aiMode: {
    type: String,
    enum: ["summarize", "action_items", "classify", "custom"],
    default: "summarize",
  },
  aiPrompt: { type: String, trim: true, maxlength: 1000, default: "" },
  aiInput: { type: String, trim: true, maxlength: 15000, default: "" },
  httpMethod: {
    type: String,
    enum: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    default: "POST",
  },
  httpUrl: { type: String, trim: true, maxlength: 1000, default: "" },
  httpHeaders: { type: String, trim: true, maxlength: 2000, default: "" },
  httpBody: { type: String, trim: true, maxlength: 10000, default: "" },
  conditionSource: {
    type: String,
    enum: ["last_output", "ai_output", "http_body", "trigger_payload"],
    default: "last_output",
  },
  conditionOperator: {
    type: String,
    enum: ["contains", "not_contains", "equals", "not_equals", "not_empty"],
    default: "contains",
  },
  conditionValue: { type: String, trim: true, maxlength: 500, default: "" },
  delaySeconds: { type: Number, min: 1, max: 300, default: 5 },
  tableSlug: { type: String, trim: true, lowercase: true, maxlength: 60, default: "" },
  tableOperation: { type: String, enum: ["read", "append"], default: "read" },
  tableRowData: { type: String, trim: true, maxlength: 10000, default: "" },
  lastOutput: { type: String, default: "" },
  lastAttemptedFor: { type: Date, default: null },
  executionStatus: {
    type: String,
    enum: ["Pending", "Processing", "Ready", "Opened", "Sent", "Completed", "Skipped", "Failed"],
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
    triggerMode: {
      type: String,
      enum: ["schedule", "manual", "webhook"],
      default: "schedule",
    },
    webhookToken: {
      type: String,
      default: "",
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
    lastScheduledFor: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Workflow", workflowSchema);
