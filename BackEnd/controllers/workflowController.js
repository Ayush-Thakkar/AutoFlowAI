const crypto = require("crypto");
const mongoose = require("mongoose");
const Workflow = require("../models/Workflow");
const Workspace = require("../models/Workspace");
const { ensureDefaultWorkspace } = require("../services/workspaceService");
const ExecutionHistory = require("../models/ExecutionHistory");
const NodeTestExecution = require("../models/NodeTestExecution");
const { getSharedOwners } = require("../services/sharedAccessService");
const { executeWorkflow } = require("../services/workflowExecutionService");
const { testWorkflowAction, summarizeTestedStep } = require("../services/actionTestService");
const { AGENT_TOOL_NAMES } = require("../services/agentNodeService");

const actionTestsByUser = new Map();

function isValidId(id) {
  return mongoose.isValidObjectId(id);
}

const PERSONAL_REFERENCE_PATTERN = /\{\{\s*(?:cred|var|table|value)\./i;

function hasPersonalDataReferences(actions) {
  return (Array.isArray(actions) ? actions : []).some((action) => PERSONAL_REFERENCE_PATTERN.test(JSON.stringify(action ?? {})));
}

function hideMemberWorkflowDetails(workflow) {
  const data = workflow.toObject ? workflow.toObject() : workflow;
  data.actions = (data.actions || []).map((action) => ({ _id: action._id, type: action.type }));
  data.visualGraph = {
    nodes: (data.visualGraph?.nodes || []).map((node) => ({
      id: node.id,
      type: node.type,
      position: node.position,
      data: node.type === "actionNode"
        ? { actionType: node.data?.actionType || "email" }
        : { triggerMode: "manual", recurrence: "once", triggerAt: "" },
    })),
    edges: (data.visualGraph?.edges || []).map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      ...(edge.type ? { type: edge.type } : {}),
    })),
  };
  data.notificationEmail = "";
  data.webhookToken = "";
  return data;
}

function sanitizeVisualGraph(rawGraph) {
  if (!rawGraph || typeof rawGraph !== "object") return { nodes: [], edges: [] };
  const nodes = Array.isArray(rawGraph.nodes)
    ? rawGraph.nodes.filter((node) => node && typeof node === "object").map((node) => ({
      id: String(node.id || "").slice(0, 80),
      type: String(node.type || "default").slice(0, 40),
      position: {
        x: Number.isFinite(Number(node.position?.x)) ? Number(node.position.x) : 0,
        y: Number.isFinite(Number(node.position?.y)) ? Number(node.position.y) : 0,
      },
      data: node.data && typeof node.data === "object" ? node.data : {},
    })).filter((node) => node.id)
    : [];
  const edges = Array.isArray(rawGraph.edges)
    ? rawGraph.edges.filter((edge) => edge && typeof edge === "object").map((edge) => ({
      id: String(edge.id || "").slice(0, 120),
      source: String(edge.source || "").slice(0, 80),
      target: String(edge.target || "").slice(0, 80),
    })).filter((edge) => edge.id && edge.source && edge.target)
    : [];
  return { nodes, edges };
}

function validateLinearVisualGraph(graph) {
  const nodeIds = new Set(graph.nodes.map(({ id }) => id));
  const incoming = new Map();
  const outgoing = new Map();
  for (const edge of graph.edges) {
    if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) {
      const error = new Error("Canvas connections must point to existing workflow steps.");
      error.status = 400;
      throw error;
    }
    const outCount = (outgoing.get(edge.source) || 0) + 1;
    const inCount = (incoming.get(edge.target) || 0) + 1;
    if (outCount > 1 || inCount > 1) {
      const error = new Error("Workflow execution is sequential. Branches are not supported; connect each step to one next step.");
      error.status = 400;
      throw error;
    }
    outgoing.set(edge.source, outCount);
    incoming.set(edge.target, inCount);
  }

  const nextByNode = new Map(graph.edges.map(({ source, target }) => [source, target]));
  const completed = new Set();
  for (const start of nodeIds) {
    if (completed.has(start)) continue;
    const path = new Set();
    let current = start;
    while (current && !completed.has(current)) {
      if (path.has(current)) {
        const error = new Error("Workflow canvas loops are not supported. Connect steps in one direction without cycles.");
        error.status = 400;
        throw error;
      }
      path.add(current);
      current = nextByNode.get(current);
    }
    for (const id of path) completed.add(id);
  }
}

function getWorkflowInput(rawBody) {
  const body = rawBody && typeof rawBody === "object" ? rawBody : {};
  const triggerAt = body.triggerAt || null;
  const recurrence = body.recurrence || "once";
  const timeZone = body.timeZone || "UTC";
  const triggerMode = ["schedule", "manual", "webhook", "chat"].includes(body.triggerMode)
    ? body.triggerMode
    : (triggerAt ? "schedule" : "manual");
  const category = typeof body.category === "string" ? body.category.trim() : "General";
  const rawTags = Array.isArray(body.tags) ? body.tags : typeof body.tags === "string" ? body.tags.split(",") : [];
  const tags = [...new Set(rawTags.map((tag) => String(tag).trim().toLowerCase()).filter(Boolean))];
  const legacyEmail = String(body.notificationEmail || "").trim();

  if (!category || category.length > 50) {
    const error = new Error("Enter a category between 1 and 50 characters.");
    error.status = 400;
    throw error;
  }
  if (tags.length > 10 || tags.some((tag) => tag.length > 30)) {
    const error = new Error("Add up to 10 tags, with each tag no longer than 30 characters.");
    error.status = 400;
    throw error;
  }

  if (!["once", "daily", "weekly", "monthly"].includes(recurrence)) {
    const error = new Error("Choose a valid repeat schedule.");
    error.status = 400;
    throw error;
  }
  try { new Intl.DateTimeFormat("en-US", { timeZone }).format(new Date()); }
  catch {
    const error = new Error("Choose a valid timezone for this schedule.");
    error.status = 400;
    throw error;
  }
  if (triggerAt && Number.isNaN(new Date(triggerAt).getTime())) {
    const error = new Error("Reminder time must be a valid date and time.");
    error.status = 400;
    throw error;
  }
  const recurrenceDayOfMonth = recurrence === "monthly" && triggerAt
    ? Number(new Intl.DateTimeFormat("en-US", { timeZone, day: "2-digit" }).format(new Date(triggerAt)))
    : null;

  const actions = Array.isArray(body.actions) ? body.actions.map((rawAction) => {
    const action = rawAction && typeof rawAction === "object" && !Array.isArray(rawAction) ? rawAction : {};
    const parsedDelay = Number(action.delaySeconds || 5);
    return {
      type: action.type,
      recipientEmail: String(action.recipientEmail || "").trim(),
      recipientEmails: Array.isArray(action.recipientEmails) ? action.recipientEmails.slice(0, 5000).map((email) => String(email).trim().toLowerCase()) : [],
      recipientRows: Array.isArray(action.recipientRows) ? action.recipientRows.slice(0, 5000).map((row) => ({
        email: String(row?.email || "").trim().toLowerCase(),
        name: String(row?.name || "").trim().slice(0, 200),
        fields: Object.fromEntries(Object.entries(row?.fields && typeof row.fields === "object" && !Array.isArray(row.fields) ? row.fields : {})
          .filter(([key, value]) => /^[a-z][a-zA-Z0-9_]{0,59}$/.test(key) && ["string", "number", "boolean"].includes(typeof value))
          .slice(0, 50)
          .map(([key, value]) => [key, String(value).slice(0, 500)])),
      })) : [],
      recipientFileName: String(action.recipientFileName || "").trim().slice(0, 255),
      recipientFileWarning: String(action.recipientFileWarning || "").trim().slice(0, 240),
      recipientImportIssues: Array.isArray(action.recipientImportIssues) ? action.recipientImportIssues.slice(0, 5000).map((issue) => ({
        row: Number.parseInt(issue?.row, 10) || 0,
        email: String(issue?.email || "").slice(0, 254),
        reason: String(issue?.reason || "Invalid email address").slice(0, 80),
      })) : [],
      recipientPhone: String(action.recipientPhone || "").trim(),
      smsTemplateId: String(action.smsTemplateId || "").trim().slice(0, 100),
      smsVariablesJson: String(action.smsVariablesJson || "{}").trim().slice(0, 5000),
      subject: String(action.subject || "").trim(),
      message: String(action.message || "").trim(),
      forceSend: action.forceSend === true,
      aiMode: ["summarize", "action_items", "classify", "custom"].includes(action.aiMode) ? action.aiMode : "summarize",
      aiPrompt: String(action.aiPrompt || "").trim(),
      aiInput: String(action.aiInput || "").trim(),
      aiDocumentWarning: String(action.aiDocumentWarning || "").slice(0, 240),
      aiOutputFormat: action.aiOutputFormat === "rows" ? "rows" : "text",
      sheetName: String(action.sheetName || "").trim().slice(0, 80),
      agentModel: String(action.agentModel || "").trim().slice(0, 120),
      agentInstructions: String(action.agentInstructions || "").trim().slice(0, 4000),
      agentInput: String(action.agentInput || "").trim().slice(0, 15000),
      agentTools: Array.isArray(action.agentTools)
        ? [...new Set(action.agentTools.map((tool) => String(tool).trim()).filter((tool) => AGENT_TOOL_NAMES.includes(tool)))]
        : [],
      agentMemoryMode: action.agentMemoryMode === "buffer" ? "buffer" : "none",
      agentMemoryKey: String(action.agentMemoryKey || "").trim().slice(0, 200),
      agentMemoryWindow: Math.min(Math.max(Number.parseInt(action.agentMemoryWindow, 10) || 10, 2), 50),
      agentOutputFormat: action.agentOutputFormat === "json" ? "json" : "text",
      agentMaxTurns: Math.min(Math.max(Number.parseInt(action.agentMaxTurns, 10) || 5, 1), 10),
      httpMethod: ["GET", "POST", "PUT", "PATCH", "DELETE"].includes(String(action.httpMethod || "GET").toUpperCase())
        ? String(action.httpMethod || "GET").toUpperCase()
        : "GET",
      httpUrl: String(action.httpUrl || "").trim(),
      httpHeaders: String(action.httpHeaders || "").trim(),
      httpBody: String(action.httpBody || "").trim(),
      conditionSource: ["last_output", "ai_output", "agent_output", "http_body", "trigger_payload"].includes(action.conditionSource)
        ? action.conditionSource
        : "last_output",
      conditionOperator: ["contains", "not_contains", "equals", "not_equals", "not_empty"].includes(action.conditionOperator)
        ? action.conditionOperator
        : "contains",
      conditionValue: String(action.conditionValue || "").trim(),
      delaySeconds: Number.isFinite(parsedDelay) ? Math.min(Math.max(parsedDelay, 1), 300) : 5,
      tableSlug: String(action.tableSlug || "").trim().toLowerCase(),
      tableOperation: ["append", "append_many"].includes(action.tableOperation) ? action.tableOperation : "read",
      tableRowData: String(action.tableRowData || "").trim(),
      valueOperation: ["set", "get", "delete"].includes(action.valueOperation) ? action.valueOperation : "set",
      valueKey: String(action.valueKey || "").trim().toLowerCase(),
      valueType: ["text", "number", "boolean", "json"].includes(action.valueType) ? action.valueType : "text",
      valueData: String(action.valueData || "").trim(),
    };
  }) : [];

  // Keep workflows created with the old email-reminder form working.
  if (actions.length === 0 && legacyEmail) {
    actions.push({
      type: "email",
      recipientEmail: legacyEmail,
      subject: `AutoFlowAI reminder: ${body.name || "Workflow"}`,
      message: body.description || "Your workflow is due.",
      forceSend: false,
      aiMode: "summarize",
      aiPrompt: "",
      aiInput: "",
      agentModel: "",
      agentInstructions: "",
      agentInput: "",
      agentTools: [],
      agentMemoryMode: "none",
      agentMemoryKey: "",
      agentMemoryWindow: 10,
      agentOutputFormat: "text",
      agentMaxTurns: 5,
      httpMethod: "GET",
      httpUrl: "",
      httpHeaders: "",
      httpBody: "",
      conditionSource: "last_output",
      conditionOperator: "contains",
      conditionValue: "",
      delaySeconds: 5,
      tableSlug: "",
      tableOperation: "read",
      tableRowData: "",
      valueOperation: "set",
      valueKey: "",
      valueType: "text",
      valueData: "",
    });
  }

  if (triggerMode === "schedule" && !triggerAt) {
    const error = new Error("Set a run time when using a scheduled trigger.");
    error.status = 400;
    throw error;
  }

  for (let index = 0; index < actions.length; index += 1) {
    const action = actions[index];
    if (!["email", "sms", "call", "ai", "agent", "http", "condition", "delay", "table", "value", "sheet"].includes(action.type)) {
      const error = new Error("Unsupported workflow action type.");
      error.status = 400;
      throw error;
    }
    if (action.type === "email" && action.recipientFileName) {
      if (!action.recipientEmails.length || action.recipientEmails.length > 5000) {
        const error = new Error("Upload a recipient file with 1 to 5,000 valid unique email addresses.");
        error.status = 400;
        throw error;
      }
      if (action.recipientEmails.some((email) => email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
        const error = new Error("The recipient file contains invalid addresses in its saved recipient list. Upload it again to validate the file.");
        error.status = 400;
        throw error;
      }
    } else if (action.type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(action.recipientEmail) && !/\{\{.+\}\}/.test(action.recipientEmail)) {
      const error = new Error("Enter a valid email address for the email action.");
      error.status = 400;
      throw error;
    }
    if (action.type === "call" && !/^\+[1-9]\d{7,14}$/.test(action.recipientPhone) && !/\{\{.+\}\}/.test(action.recipientPhone)) {
      const error = new Error("Enter the call recipient's phone number in international format, such as +14155552671.");
      error.status = 400;
      throw error;
    }
    if (action.type === "sms") {
      if (!/^\+[1-9]\d{7,14}$/.test(action.recipientPhone) && !/\{\{.+\}\}/.test(action.recipientPhone)) {
        const error = new Error("Enter the SMS recipient in international format, such as +919876543210.");
        error.status = 400;
        throw error;
      }
      if (!String(action.smsTemplateId || "").trim()) {
        const error = new Error("Enter the MSG91 template ID for this SMS action.");
        error.status = 400;
        throw error;
      }
      require("../services/smsService").parseSmsVariables(action.smsVariablesJson || "{}");
    }
    if (action.type === "email" && !action.message) {
      const error = new Error("Add a message to every email action.");
      error.status = 400;
      throw error;
    }
    const hasUpstreamData = ["webhook", "chat"].includes(triggerMode) || actions.slice(0, index).some((prev) =>
      prev.type === "http" || prev.type === "ai" || prev.type === "agent"
      || (prev.type === "table" && prev.tableOperation === "read")
      || (prev.type === "value" && prev.valueOperation === "get")
    );
    if (action.type === "ai" && !action.aiInput && !action.aiPrompt && !hasUpstreamData) {
      const error = new Error("Add text to summarize or a prompt for every AI action.");
      error.status = 400;
      throw error;
    }
    if (action.type === "agent" && !action.agentInstructions && !action.agentInput && !hasUpstreamData) {
      const error = new Error("Add instructions or input for every Agent action.");
      error.status = 400;
      throw error;
    }
    if (action.type === "http") {
      let validUrl = false;
      try {
        const parsed = new URL(action.httpUrl);
        validUrl = ["http:", "https:"].includes(parsed.protocol);
      } catch {
        validUrl = false;
      }
      if (!validUrl) {
        const error = new Error("Enter a valid http:// or https:// URL for every HTTP Request step.");
        error.status = 400;
        throw error;
      }
      if (action.httpHeaders) {
        try {
          const parsedHeaders = JSON.parse(action.httpHeaders);
          if (!parsedHeaders || typeof parsedHeaders !== "object" || Array.isArray(parsedHeaders)) throw new Error();
        } catch {
          const error = new Error("HTTP headers must be a valid JSON object.");
          error.status = 400;
          throw error;
        }
      }
    }
    if (action.type === "delay" && (!Number.isFinite(action.delaySeconds) || action.delaySeconds < 1 || action.delaySeconds > 300)) {
      const error = new Error("Delay duration must be between 1 and 300 seconds.");
      error.status = 400;
      throw error;
    }
    if (action.type === "table" && !action.tableSlug) {
      const error = new Error("Choose a Data Table for every Data Table step.");
      error.status = 400;
      throw error;
    }
    if (action.type === "value") {
      if (!/^[a-z][a-z0-9_-]{0,59}$/.test(action.valueKey) || ["__proto__", "constructor", "prototype"].includes(action.valueKey)) {
        const error = new Error("Stored value keys must start with a letter and contain only letters, numbers, underscores, or hyphens.");
        error.status = 400;
        throw error;
      }
      if (action.valueOperation === "set" && !action.valueData) {
        const error = new Error("Enter a value to store.");
        error.status = 400;
        throw error;
      }
    }
  }

  const visualGraph = body.visualGraph !== undefined ? sanitizeVisualGraph(body.visualGraph) : undefined;
  if (visualGraph) validateLinearVisualGraph(visualGraph);

  return {
    name: body.name,
    description: body.description,
    category,
    tags,
    status: body.status,
    triggerMode,
    triggerAt: triggerMode === "schedule" ? triggerAt : null,
    recurrence: triggerMode === "schedule" ? recurrence : "once",
    recurrenceDayOfMonth: triggerMode === "schedule" ? recurrenceDayOfMonth : null,
    timeZone,
    actions,
    ...(visualGraph ? { visualGraph } : {}),
    // Retained for older records and older clients.
    notificationEmail: actions.length === 0 ? legacyEmail : "",
  };
}

function handleValidationError(error, res, next) {
  if (error.name === "ValidationError" || error.name === "CastError") {
    return res.status(400).json({ message: error.message });
  }
  return next(error);
}

async function createWorkflow(req, res, next) {
  try {
    let workspace;
    if (req.body?.workspaceId) {
      if (!isValidId(req.body.workspaceId)) return res.status(400).json({ message: "Invalid workspace ID." });
      workspace = await Workspace.findOne({ _id: req.body.workspaceId, owner: req.user._id });
      if (!workspace) return res.status(403).json({ message: "You can create workflows only in your own workspace." });
    } else {
      workspace = await ensureDefaultWorkspace(req.user._id);
    }
    const input = getWorkflowInput(req.body);
    const webhookToken = input.triggerMode === "webhook" ? crypto.randomBytes(24).toString("hex") : "";
    const workflow = await Workflow.create({ ...input, webhookToken, owner: req.user._id, workspace: workspace._id });
    workflow._doc.accessRole = "owner";
    res.status(201).json(workflow);
  } catch (error) {
    handleValidationError(error, res, next);
  }
}

async function getWorkflows(req, res, next) {
  try {
    const sharedOwners = await getSharedOwners(req.user._id);
    const rolesByWorkspace = new Map(sharedOwners.flatMap(({ owner, role, workspaceIds }) => workspaceIds.map((workspaceId) => [`${owner._id}:${workspaceId}`, role])));
    const accessibleOwnerIds = [req.user._id, ...sharedOwners.map(({ owner }) => owner._id)];
    let query = { owner: req.user._id };
    let workspaceRoleById = new Map();
    if (req.query.workspaceId) {
      if (!isValidId(req.query.workspaceId)) return res.status(400).json({ message: "Invalid workspace ID." });
      const sharedWorkspaceIds = sharedOwners.flatMap(({ workspaceIds }) => workspaceIds);
      const workspace = await Workspace.findOne({ $or: [{ _id: req.query.workspaceId, owner: req.user._id }, { _id: { $in: sharedWorkspaceIds } }] });
      if (!workspace) return res.status(404).json({ message: "Workspace not found." });
      query = { owner: workspace.owner, workspace: workspace._id };
      workspaceRoleById.set(String(workspace.owner), String(workspace.owner) === String(req.user._id) ? "owner" : rolesByWorkspace.get(`${workspace.owner}:${workspace._id}`));
    }
    if (!req.query.workspaceId) {
      query = { $or: [{ owner: req.user._id }, ...sharedOwners.map(({ owner, workspaceIds }) => ({ owner: owner._id, workspace: { $in: workspaceIds } }))] };
    }
    const workflows = await Workflow.find(query).sort({ createdAt: -1 });
    for (const workflow of workflows) {
      workflow._doc.accessRole = workspaceRoleById.size
        ? workspaceRoleById.get(String(workflow.owner))
        : String(workflow.owner) === String(req.user._id) ? "owner" : rolesByWorkspace.get(`${workflow.owner}:${workflow.workspace}`);
    }
    res.json(workflows.map((workflow) => workflow._doc.accessRole === "member" ? hideMemberWorkflowDetails(workflow) : workflow));
  } catch (error) {
    res.status(500).json({ message: "Internal server error", error: error.message });
  }
}

async function getWorkflow(req, res, next) {
  try {
    if (!isValidId(req.params.id)) {
      return res.status(400).json({ message: "Invalid workflow ID." });
    }
    const sharedOwners = await getSharedOwners(req.user._id);
    const sharedScope = sharedOwners.flatMap(({ owner, workspaceIds }) => workspaceIds.map((workspaceId) => ({ owner: owner._id, workspace: workspaceId })));
    const workflow = await Workflow.findOne({ _id: req.params.id, $or: [{ owner: req.user._id }, ...sharedScope] });
    if (!workflow) return res.status(404).json({ message: "Workflow not found." });
    const access = sharedOwners.find(({ owner, workspaceIds }) => String(owner._id) === String(workflow.owner) && workspaceIds.includes(String(workflow.workspace)));
    workflow._doc.accessRole = String(workflow.owner) === String(req.user._id) ? "owner" : access?.role;
    res.json(workflow._doc.accessRole === "member" ? hideMemberWorkflowDetails(workflow) : workflow);
  } catch (error) {
    res.status(500).json({ message: "Internal server error", error: error.message });
  }
}

async function updateWorkflow(req, res, next) {
  try {
    if (!isValidId(req.params.id)) {
      return res.status(400).json({ message: "Invalid workflow ID." });
    }

    const input = getWorkflowInput(req.body);
    const sharedOwners = await getSharedOwners(req.user._id);
    const adminWorkspacePairs = sharedOwners.filter(({ role }) => role === "admin").flatMap(({ owner, workspaceIds }) => workspaceIds.map((workspaceId) => ({ owner: owner._id, workspace: workspaceId })));
    const existingWorkflow = await Workflow.findOne({ _id: req.params.id, $or: [{ owner: req.user._id }, ...adminWorkspacePairs] });
    if (!existingWorkflow) return res.status(404).json({ message: "Workflow not found." });
    if (String(existingWorkflow.owner) !== String(req.user._id) && hasPersonalDataReferences(input.actions)) {
      return res.status(403).json({ message: "Only the workspace owner can use personal credentials, variables, data tables, or stored values in a shared workflow." });
    }

    const previousTriggerTime = existingWorkflow.triggerAt ? existingWorkflow.triggerAt.getTime() : null;
    const nextTriggerTime = input.triggerAt ? new Date(input.triggerAt).getTime() : null;
    const oldActions = JSON.stringify(existingWorkflow.actions.map((action) => ({
      type: action.type,
      recipientEmail: action.recipientEmail,
      recipientPhone: action.recipientPhone,
      subject: action.subject,
      message: action.message,
      forceSend: Boolean(action.forceSend),
      aiMode: action.aiMode || "summarize",
      aiPrompt: action.aiPrompt || "",
      aiInput: action.aiInput || "",
      aiDocumentWarning: action.aiDocumentWarning || "",
      aiOutputFormat: action.aiOutputFormat || "text",
      sheetName: action.sheetName || "",
      agentModel: action.agentModel || "",
      agentInstructions: action.agentInstructions || "",
      agentInput: action.agentInput || "",
      agentTools: action.agentTools || [],
      agentMemoryMode: action.agentMemoryMode || "none",
      agentMemoryKey: action.agentMemoryKey || "",
      agentMemoryWindow: action.agentMemoryWindow || 10,
      agentOutputFormat: action.agentOutputFormat || "text",
      agentMaxTurns: action.agentMaxTurns || 5,
      httpMethod: action.httpMethod || "GET",
      httpUrl: action.httpUrl || "",
      httpHeaders: action.httpHeaders || "",
      httpBody: action.httpBody || "",
      conditionSource: action.conditionSource || "last_output",
      conditionOperator: action.conditionOperator || "contains",
      conditionValue: action.conditionValue || "",
      delaySeconds: action.delaySeconds || 5,
      tableSlug: action.tableSlug || "",
      tableOperation: action.tableOperation || "read",
      tableRowData: action.tableRowData || "",
      valueOperation: action.valueOperation || "set",
      valueKey: action.valueKey || "",
      valueType: action.valueType || "text",
      valueData: action.valueData || "",
    })));
    const newActions = JSON.stringify(input.actions);
    if (previousTriggerTime === nextTriggerTime && existingWorkflow.recurrence === input.recurrence && existingWorkflow.timeZone === input.timeZone) {
      input.recurrenceDayOfMonth = existingWorkflow.recurrenceDayOfMonth;
    }
    const reminderChanged = previousTriggerTime !== nextTriggerTime || oldActions !== newActions ||
      existingWorkflow.recurrence !== input.recurrence || existingWorkflow.timeZone !== input.timeZone ||
      existingWorkflow.notificationEmail !== input.notificationEmail;
    const existingTriggerMode = existingWorkflow.triggerMode || (existingWorkflow.triggerAt ? "schedule" : "manual");
    const metadataChanged = existingWorkflow.name !== input.name ||
      (existingWorkflow.description || "") !== (input.description || "") ||
      (existingWorkflow.category || "General") !== input.category ||
      JSON.stringify(existingWorkflow.tags || []) !== JSON.stringify(input.tags || []) ||
      existingWorkflow.status !== input.status ||
      existingTriggerMode !== input.triggerMode;
    const configChanged = reminderChanged || metadataChanged;
    if (configChanged) {
      input.actions = input.actions.map((action) => ({ ...action, lastAttemptedFor: null, executionStatus: "Pending", executionError: "", lastOutput: "" }));
    } else {
      input.actions = existingWorkflow.actions.map((action) => action.toObject());
    }

    const webhookToken = input.triggerMode === "webhook"
      ? (existingWorkflow.webhookToken || crypto.randomBytes(24).toString("hex"))
      : "";

    const workflow = await Workflow.findOneAndUpdate(
      { _id: req.params.id, owner: existingWorkflow.owner },
      { ...input, webhookToken, ...(reminderChanged ? { emailSentAt: null, lastScheduledFor: null } : {}) },
      { new: true, runValidators: true }
    );
    if (reminderChanged) {
      await ExecutionHistory.updateMany(
        { workflow: workflow._id, owner: workflow.owner, actionType: "call", status: "Ready" },
        { $set: { status: "Cancelled", error: "The workflow schedule or action changed before the companion opened this call." } }
      );
    }
    workflow._doc.accessRole = String(workflow.owner) === String(req.user._id) ? "owner" : "admin";
    res.json(workflow);
  } catch (error) {
    handleValidationError(error, res, next);
  }
}

async function deleteWorkflow(req, res, next) {
  try {
    if (!isValidId(req.params.id)) {
      return res.status(400).json({ message: "Invalid workflow ID." });
    }
    const sharedOwners = await getSharedOwners(req.user._id);
    const adminScope = sharedOwners.filter(({ role }) => role === "admin").flatMap(({ owner, workspaceIds }) => workspaceIds.map((workspaceId) => ({ owner: owner._id, workspace: workspaceId })));
    const workflow = await Workflow.findOneAndDelete({ _id: req.params.id, $or: [{ owner: req.user._id }, ...adminScope] });
    if (!workflow) return res.status(404).json({ message: "Workflow not found." });
    await ExecutionHistory.updateMany({ workflow: workflow._id, owner: workflow.owner, actionType: "call", status: "Ready" }, { $set: { status: "Cancelled", error: "The workflow was deleted before the companion opened this call." } });
    res.json({ message: "Workflow deleted successfully." });
  } catch (error) {
    res.status(500).json({ message: "Internal server error", error: error.message });
  }
}

async function moveWorkflow(req, res, next) {
  try {
    if (!isValidId(req.params.id) || !isValidId(req.body?.workspaceId)) {
      return res.status(400).json({ message: "A valid workflow and workspace are required." });
    }
    const workflow = await Workflow.findOne({ _id: req.params.id, owner: req.user._id });
    if (!workflow) return res.status(404).json({ message: "Only workflows you own can be moved." });
    if (String(workflow.workspace) === String(req.body.workspaceId)) {
      return res.status(400).json({ message: "This workflow is already in that workspace." });
    }
    const target = await Workspace.findOne({ _id: req.body.workspaceId, owner: req.user._id });
    if (!target) return res.status(404).json({ message: "Target workspace not found." });
    workflow.workspace = target._id;
    await workflow.save();
    workflow._doc.accessRole = "owner";
    res.json(workflow);
  } catch (error) {
    res.status(500).json({ message: "Internal server error", error: error.message });
  }
}

async function duplicateWorkflow(req, res, next) {
  try {
    if (!isValidId(req.params.id) || !isValidId(req.body?.workspaceId)) {
      return res.status(400).json({ message: "A valid workflow and destination workspace are required." });
    }
    const sharedOwners = await getSharedOwners(req.user._id);
    const adminScope = sharedOwners.filter(({ role }) => role === "admin").flatMap(({ owner, workspaceIds }) => workspaceIds.map((workspaceId) => ({ owner: owner._id, workspace: workspaceId })));
    const source = await Workflow.findOne({ _id: req.params.id, $or: [{ owner: req.user._id }, ...adminScope] });
    if (!source) return res.status(404).json({ message: "Workflow not found or you do not have permission to copy it." });
    const workspace = await Workspace.findOne({ _id: req.body.workspaceId, owner: req.user._id });
    if (!workspace) return res.status(404).json({ message: "Choose one of your own workspaces for the copy." });
    const copy = await Workflow.create({
      owner: req.user._id,
      workspace: workspace._id,
      name: `${source.name} (Copy)`.slice(0, 100),
      description: source.description,
      category: source.category || "General",
      tags: source.tags || [],
      status: "Paused",
      triggerMode: source.triggerMode || "manual",
      webhookToken: source.triggerMode === "webhook" ? crypto.randomBytes(24).toString("hex") : "",
      triggerAt: null,
      recurrence: "once",
      timeZone: source.timeZone || "UTC",
      notificationEmail: "",
      actions: source.actions.map((action) => ({
        type: action.type,
        recipientEmail: action.recipientEmail,
        recipientPhone: action.recipientPhone,
        subject: action.subject,
        message: action.message,
        forceSend: Boolean(action.forceSend),
        aiMode: action.aiMode || "summarize",
        aiPrompt: action.aiPrompt || "",
        aiInput: action.aiInput || "",
        aiDocumentWarning: action.aiDocumentWarning || "",
        aiOutputFormat: action.aiOutputFormat || "text",
        sheetName: action.sheetName || "",
        agentModel: action.agentModel || "",
        agentInstructions: action.agentInstructions || "",
        agentInput: action.agentInput || "",
        agentTools: action.agentTools || [],
        agentMemoryMode: action.agentMemoryMode || "none",
        agentMemoryKey: action.agentMemoryKey || "",
        agentMemoryWindow: action.agentMemoryWindow || 10,
        agentOutputFormat: action.agentOutputFormat || "text",
        agentMaxTurns: action.agentMaxTurns || 5,
        httpMethod: action.httpMethod || "GET",
        httpUrl: action.httpUrl || "",
        httpHeaders: action.httpHeaders || "",
        httpBody: action.httpBody || "",
        conditionSource: action.conditionSource || "last_output",
        conditionOperator: action.conditionOperator || "contains",
        conditionValue: action.conditionValue || "",
        delaySeconds: action.delaySeconds || 5,
        tableSlug: action.tableSlug || "",
        tableOperation: action.tableOperation || "read",
        tableRowData: action.tableRowData || "",
        valueOperation: action.valueOperation || "set",
        valueKey: action.valueKey || "",
        valueType: action.valueType || "text",
        valueData: action.valueData || "",
      })),
      visualGraph: source.visualGraph || { nodes: [], edges: [] },
    });
    copy._doc.accessRole = "owner";
    res.status(201).json(copy);
  } catch (error) {
    res.status(500).json({ message: "Internal server error", error: error.message });
  }
}

async function regenerateWebhookToken(req, res, next) {
  try {
    if (!isValidId(req.params.id)) return res.status(400).json({ message: "Invalid workflow ID." });
    const sharedOwners = await getSharedOwners(req.user._id);
    const adminScope = sharedOwners.filter(({ role }) => role === "admin").flatMap(({ owner, workspaceIds }) => workspaceIds.map((workspaceId) => ({ owner: owner._id, workspace: workspaceId })));
    const workflow = await Workflow.findOne({ _id: req.params.id, $or: [{ owner: req.user._id }, ...adminScope] });
    if (!workflow) return res.status(404).json({ message: "Workflow not found." });
    workflow.triggerMode = "webhook";
    workflow.triggerAt = null;
    workflow.recurrence = "once";
    workflow.webhookToken = crypto.randomBytes(24).toString("hex");
    await workflow.save();
    workflow._doc.accessRole = String(workflow.owner) === String(req.user._id) ? "owner" : "admin";
    res.json(workflow);
  } catch (error) {
    res.status(500).json({ message: "Internal server error", error: error.message });
  }
}

async function runWorkflowNow(req, res, next) {
  try {
    if (!isValidId(req.params.id)) return res.status(400).json({ message: "Invalid workflow ID." });
    const sharedOwners = await getSharedOwners(req.user._id);
    const adminScope = sharedOwners.filter(({ role }) => role === "admin").flatMap(({ owner, workspaceIds }) => workspaceIds.map((workspaceId) => ({ owner: owner._id, workspace: workspaceId })));
    const workflow = await Workflow.findOne({ _id: req.params.id, $or: [{ owner: req.user._id }, ...adminScope] });
    if (!workflow) return res.status(404).json({ message: "Workflow not found or you do not have permission to run it." });
    if (!workflow.actions?.length && !workflow.notificationEmail) {
      return res.status(400).json({ message: "Add at least one action before running this workflow." });
    }

    const runAt = new Date();
    const { results, summaryOutput } = await executeWorkflow(workflow, {
      triggerType: "manual",
      runAt,
      triggerPayload: req.body?.payload ?? null,
      blockPersonalData: String(workflow.owner) !== String(req.user._id),
    });
    workflow._doc.accessRole = String(workflow.owner) === String(req.user._id) ? "owner" : "admin";
    const failedCount = results.filter((item) => item.status === "Failed").length;
    const message = failedCount
      ? `Workflow ran with ${failedCount} failed step${failedCount === 1 ? "" : "s"}.`
      : `Workflow "${workflow.name}" ran successfully.`;
    res.json({ message, workflow, results, summaryOutput });
  } catch (error) {
    res.status(500).json({ message: "Internal server error", error: error.message });
  }
}

async function chatWithWorkflow(req, res, next) {
  try {
    if (!isValidId(req.params.id)) return res.status(400).json({ message: "Invalid workflow ID." });
    const sharedOwners = await getSharedOwners(req.user._id);
    const adminScope = sharedOwners.filter(({ role }) => role === "admin").flatMap(({ owner, workspaceIds }) => workspaceIds.map((workspaceId) => ({ owner: owner._id, workspace: workspaceId })));
    const workflow = await Workflow.findOne({ _id: req.params.id, $or: [{ owner: req.user._id }, ...adminScope] });
    if (!workflow) return res.status(404).json({ message: "Workflow not found or you do not have permission to chat with it." });
    if (workflow.triggerMode !== "chat") {
      return res.status(400).json({ message: "This workflow does not use the On Chat Message Received trigger." });
    }
    if (workflow.status !== "Active") {
      return res.status(409).json({ message: "This workflow is paused. Activate it to receive chat messages." });
    }
    if (!workflow.actions?.length && !workflow.notificationEmail) {
      return res.status(400).json({ message: "Add at least one action before chatting with this workflow." });
    }
    const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
    if (!message || message.length > 2000) {
      return res.status(400).json({ message: "Enter a chat message (up to 2,000 characters)." });
    }
    const sessionId = typeof req.body?.sessionId === "string" && req.body.sessionId.trim()
      ? req.body.sessionId.trim().slice(0, 80)
      : "default";

    const runAt = new Date();
    const { results, summaryOutput } = await executeWorkflow(workflow, {
      triggerType: "chat",
      runAt,
      triggerPayload: { message, sessionId },
      triggerMessage: message,
      triggerSessionId: sessionId,
      blockPersonalData: String(workflow.owner) !== String(req.user._id),
    });
    workflow._doc.accessRole = String(workflow.owner) === String(req.user._id) ? "owner" : "admin";
    const failedCount = results.filter((item) => item.status === "Failed").length;
    res.json({
      message: failedCount
        ? `Workflow replied with ${failedCount} failed step${failedCount === 1 ? "" : "s"}.`
        : "Workflow replied.",
      workflow,
      results,
      reply: summaryOutput || [...results].reverse().find((item) => item.output)?.output || "",
      sessionId,
    });
  } catch (error) {
    res.status(500).json({ message: "Internal server error", error: error.message });
  }
}

async function testWorkflowActionController(req, res, next) {
  const startedAt = Date.now();
  const action = req.body?.action;
  const sampleInput = typeof req.body?.sampleInput === "string" ? req.body.sampleInput : "";
  const workflowName = typeof req.body?.workflowName === "string" && req.body.workflowName.trim()
    ? req.body.workflowName.trim().slice(0, 100)
    : "Workflow draft";
  const workflowId = isValidId(req.body?.workflowId) ? req.body.workflowId : null;
  const workspaceId = isValidId(req.body?.workspaceId) ? req.body.workspaceId : null;
  let resolvedWorkspaceId = workspaceId;
  let dataOwnerId = req.user._id;

  try {
    const userKey = String(req.user._id);
    const now = Date.now();
    const recentTests = (actionTestsByUser.get(userKey) || []).filter((time) => now - time < 60_000);
    if (recentTests.length >= 10) {
      return res.status(429).json({ message: "Please wait a minute before testing more workflow steps." });
    }

    if (sampleInput.length > 15000) return res.status(400).json({ message: "Test input cannot exceed 15,000 characters." });

    if (workflowId) {
      const sharedOwners = await getSharedOwners(req.user._id);
      const workflow = await Workflow.findById(workflowId).select("owner workspace");
      if (workflow) {
        // Testing a shared workflow must use the tester's own personal data,
        // never the workflow owner's credentials, variables, or tables.
        if (String(workflow.owner) === userKey) dataOwnerId = workflow.owner;
        resolvedWorkspaceId = workflow.workspace;
      }
      if (workflow && String(workflow.owner) !== String(req.user._id)) {
        const access = sharedOwners.find(({ owner, workspaceIds }) => String(owner._id) === String(workflow.owner) && workspaceIds.includes(String(workflow.workspace)));
        if (!access || !access.workspaceIds.includes(String(workflow.workspace)) || access.role !== "admin") {
          return res.status(403).json({ message: "Members can view workflow canvases but cannot test their steps." });
        }
      }
    }
    if (resolvedWorkspaceId) {
      const workspace = await Workspace.findById(resolvedWorkspaceId).select("owner");
      if (workspace && String(workspace.owner) === userKey) dataOwnerId = workspace.owner;
      if (workspace && String(workspace.owner) !== userKey) {
        const shared = (await getSharedOwners(req.user._id)).find(({ owner, workspaceIds }) => String(owner._id) === String(workspace.owner) && workspaceIds.includes(String(resolvedWorkspaceId)));
        if (!shared || shared.role !== "admin") return res.status(403).json({ message: "Members can view a workflow canvas but cannot test its steps." });
      }
    }

    recentTests.push(now);
    actionTestsByUser.set(userKey, recentTests);
    const result = await testWorkflowAction(action, {
      sampleInput,
      workflowName,
      userId: req.user._id,
      dataOwnerId,
      workspaceId: resolvedWorkspaceId,
    });

    await NodeTestExecution.create({
      owner: req.user._id,
      workspace: resolvedWorkspaceId,
      workflow: workflowId,
      workflowName,
      actionType: action.type,
      stepSummary: summarizeTestedStep(action).slice(0, 240),
      sampleInput: sampleInput.slice(0, 2000),
      status: result.status,
      output: String(result.output || "").slice(0, 4000),
      error: "",
      durationMs: result.durationMs,
      testedAt: new Date(),
    });

    res.json(result);
  } catch (error) {
    if (action?.type && ["email", "sms", "call", "ai", "agent", "http", "condition", "delay", "table", "value", "sheet"].includes(action.type)) {
      try {
        await NodeTestExecution.create({
          owner: req.user._id,
          workspace: resolvedWorkspaceId,
          workflow: workflowId,
          workflowName,
          actionType: action.type,
          stepSummary: summarizeTestedStep(action).slice(0, 240),
          sampleInput: sampleInput.slice(0, 2000),
          status: "Failed",
          output: "",
          error: String(error.message || "Node test failed").slice(0, 1000),
          durationMs: Date.now() - startedAt,
          testedAt: new Date(),
        });
      } catch {
        // Ignore logging failure so the original error propagates cleanly.
      }
    }
    next(error);
  }
}

async function getWorkflowHistory(req, res, next) {
  try {
    if (!isValidId(req.params.id)) return res.status(400).json({ message: "Invalid workflow ID." });
    const sharedOwners = await getSharedOwners(req.user._id);
    const sharedScope = sharedOwners.flatMap(({ owner, workspaceIds }) => workspaceIds.map((workspaceId) => ({ owner: owner._id, workspace: workspaceId })));
    const workflow = await Workflow.findOne({ _id: req.params.id, $or: [{ owner: req.user._id }, ...sharedScope] }).select("_id owner workspace");
    if (!workflow) return res.status(404).json({ message: "Workflow not found." });
    const member = String(workflow.owner) !== String(req.user._id) && !sharedOwners.some(({ owner, role, workspaceIds }) => String(owner._id) === String(workflow.owner) && role === "admin" && workspaceIds.includes(String(workflow.workspace)));
    if (member) return res.status(403).json({ message: "Members can view the canvas but cannot access run history." });
    const entries = await ExecutionHistory.find({ workflow: workflow._id, owner: workflow.owner }).sort({ attemptedAt: -1 }).limit(100).lean();
    res.json(entries);
  } catch (error) { next(error); }
}

async function getReadyCalls(req, res, next) {
  try {
    const legacyDue = await Workflow.find({ owner: req.user._id, status: "Active", triggerAt: { $lte: new Date() }, "actions.type": "call", "actions.executionStatus": "Ready" });
    for (const workflow of legacyDue) {
      for (const action of workflow.actions.filter((item) => item.type === "call" && item.executionStatus === "Ready")) {
        const exists = await ExecutionHistory.exists({ workflow: workflow._id, actionId: action._id, scheduledFor: workflow.triggerAt });
        if (!exists) await ExecutionHistory.create({ workflow: workflow._id, owner: workflow.owner, workspace: workflow.workspace, actionId: action._id, actionType: "call", recipient: action.recipientPhone, status: "Ready", scheduledFor: workflow.triggerAt });
      }
    }
    const entries = await ExecutionHistory.find({ owner: req.user._id, actionType: "call", status: "Ready" })
      .populate("workflow", "name status")
      .sort({ attemptedAt: 1 }).limit(100).lean();
    res.json(entries.filter((entry) => entry.workflow && (entry.triggerType === "manual" || entry.workflow.status === "Active")).map((entry) => ({
      id: String(entry._id), workflowId: String(entry.workflow._id), workflowName: entry.workflow.name,
      actionId: String(entry.actionId), recipientPhone: entry.recipient, scheduledFor: entry.scheduledFor,
    })));
  } catch (error) { next(error); }
}

async function markCallOpened(req, res, next) {
  try {
    if (!isValidId(req.params.runId)) return res.status(400).json({ message: "Invalid call run ID." });
    const entry = await ExecutionHistory.findOneAndUpdate(
      { _id: req.params.runId, owner: req.user._id, actionType: "call", status: "Ready" },
      { $set: { status: "Opened" } }, { new: true }
    );
    if (!entry) return res.status(404).json({ message: "Ready call was not found." });
    const workflowQuery = ["manual", "chat", "webhook"].includes(entry.triggerType)
      ? { _id: entry.workflow, owner: req.user._id, "actions._id": entry.actionId }
      : {
        _id: entry.workflow, owner: req.user._id, triggerAt: entry.scheduledFor,
        "actions._id": entry.actionId, "actions.lastAttemptedFor": entry.scheduledFor,
      };
    const currentWorkflow = await Workflow.findOne(workflowQuery);
    if (currentWorkflow) {
      const currentAction = currentWorkflow.actions.id(entry.actionId);
      if (currentAction) {
        currentAction.executionStatus = "Opened";
        await currentWorkflow.save();
      }
    }
    res.json({ message: "Call launch recorded." });
  } catch (error) { next(error); }
}

module.exports = {
  createWorkflow, getWorkflowInput, getWorkflows, getWorkflow, updateWorkflow, deleteWorkflow, moveWorkflow, duplicateWorkflow, regenerateWebhookToken, runWorkflowNow, chatWithWorkflow, testWorkflowActionController, getWorkflowHistory, getReadyCalls, markCallOpened, hasPersonalDataReferences,
};
