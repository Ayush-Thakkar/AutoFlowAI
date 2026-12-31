const mongoose = require("mongoose");

const workflowActionSchema = new mongoose.Schema({
  type: {
    type: String,
    enum: ["email", "sms", "call", "ai", "agent", "http", "condition", "delay", "table", "value", "sheet"],
    required: true,
  },
  recipientEmail: { type: String, trim: true, lowercase: true, default: "" },
  recipientEmails: { type: [{ type: String, trim: true, lowercase: true }], default: [] },
  recipientRows: { type: [mongoose.Schema.Types.Mixed], default: [] },
  recipientFileName: { type: String, trim: true, maxlength: 255, default: "" },
  recipientFileWarning: { type: String, trim: true, maxlength: 240, default: "" },
  recipientImportIssues: { type: [mongoose.Schema.Types.Mixed], default: [] },
  recipientPhone: { type: String, trim: true, default: "" },
  callInstructions: { type: String, trim: true, maxlength: 4000, default: "" },
  callGreeting: { type: String, trim: true, maxlength: 500, default: "" },
  callVoice: { type: String, trim: true, maxlength: 100, default: "" },
  callKnowledgeBase: { type: String, trim: true, maxlength: 100, default: "" },
  smsTemplateId: { type: String, trim: true, maxlength: 100, default: "" },
  smsVariablesJson: { type: String, trim: true, maxlength: 5000, default: "{}" },
  subject: { type: String, trim: true, maxlength: 160, default: "" },
  message: { type: String, trim: true, maxlength: 1000, default: "" },
  forceSend: { type: Boolean, default: false },
  aiMode: {
    type: String,
    enum: ["summarize", "action_items", "classify", "custom"],
    default: "summarize",
  },
  aiPrompt: { type: String, trim: true, maxlength: 1000, default: "" },
  aiInput: { type: String, trim: true, maxlength: 15000, default: "" },
  aiDocumentWarning: { type: String, trim: true, maxlength: 240, default: "" },
  aiOutputFormat: { type: String, enum: ["text", "rows"], default: "text" },
  sheetName: { type: String, trim: true, maxlength: 80, default: "" },
  agentModel: { type: String, trim: true, maxlength: 120, default: "" },
  agentInstructions: { type: String, trim: true, maxlength: 4000, default: "" },
  agentInput: { type: String, trim: true, maxlength: 15000, default: "" },
  agentTools: {
    type: [{ type: String, enum: ["http_request", "table_read", "table_append", "value_get", "value_set", "value_delete"] }],
    default: [],
  },
  agentMemoryMode: { type: String, enum: ["none", "buffer"], default: "none" },
  agentMemoryKey: { type: String, trim: true, maxlength: 200, default: "" },
  agentMemoryWindow: { type: Number, min: 2, max: 50, default: 10 },
  agentOutputFormat: { type: String, enum: ["text", "json"], default: "text" },
  agentMaxTurns: { type: Number, min: 1, max: 10, default: 5 },
  httpMethod: {
    type: String,
    enum: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    default: "GET",
  },
  httpUrl: { type: String, trim: true, maxlength: 1000, default: "" },
  httpHeaders: { type: String, trim: true, maxlength: 2000, default: "" },
  httpBody: { type: String, trim: true, maxlength: 10000, default: "" },
  conditionSource: {
    type: String,
    enum: ["last_output", "ai_output", "agent_output", "http_body", "trigger_payload"],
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
  tableOperation: { type: String, enum: ["read", "append", "append_many"], default: "read" },
  tableRowData: { type: String, trim: true, maxlength: 10000, default: "" },
  valueOperation: { type: String, enum: ["set", "get", "delete"], default: "set" },
  valueKey: { type: String, trim: true, lowercase: true, maxlength: 60, default: "" },
  valueType: { type: String, enum: ["text", "number", "boolean", "json"], default: "text" },
  valueData: { type: String, trim: true, maxlength: 10000, default: "" },
  lastOutput: { type: String, default: "" },
  lastAttemptedFor: { type: Date, default: null },
  executionStatus: {
    type: String,
    enum: ["Pending", "Queued", "Processing", "Ready", "Opened", "Sent", "Completed", "Skipped", "Failed"],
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
      enum: ["schedule", "manual", "webhook", "chat"],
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
