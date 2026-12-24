const crypto = require("crypto");
const mongoose = require("mongoose");
const Workflow = require("../models/Workflow");
const Workspace = require("../models/Workspace");
const ExecutionHistory = require("../models/ExecutionHistory");
const Credential = require("../models/Credential");
const Variable = require("../models/Variable");
const DataTable = require("../models/DataTable");
const NodeTestExecution = require("../models/NodeTestExecution");
const { getSharedOwners } = require("./sharedAccessService");
const { getWorkflowInput, hasPersonalDataReferences } = require("../controllers/workflowController");
const { executeWorkflow } = require("./workflowExecutionService");
const { testWorkflowAction, summarizeTestedStep } = require("./actionTestService");
const { diagnoseWorkflowFailure, applyWorkflowFix, listSuspectedWorkflows } = require("./autofixService");
const { encryptSecret, maskSecret } = require("./cryptoService");

const MAX_DATA_TABLES = 25;
const MAX_DATA_TABLE_ROWS = 500;

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function actionSettings(action) {
  return {
    type: action.type,
    recipientEmail: action.recipientEmail || "",
    recipientPhone: action.recipientPhone || "",
    subject: action.subject || "",
    message: action.message || "",
    forceSend: Boolean(action.forceSend),
    aiMode: action.aiMode || "summarize",
    aiPrompt: action.aiPrompt || "",
    aiInput: action.aiInput || "",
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
  };
}

function buildVisualGraphForActions(triggerMode, triggerAt, recurrence, timeZone, actions) {
  const isChat = triggerMode === "chat";
  const triggerId = isChat ? "chat-trigger" : "trigger";
  const hasTrigger = Boolean(triggerMode);
  const nodes = hasTrigger ? [
    {
      id: triggerId,
      type: isChat ? "chatTriggerNode" : "triggerNode",
      position: { x: 40, y: 120 },
      data: isChat
        ? { triggerMode: "chat" }
        : {
          triggerMode: triggerMode || "manual",
          triggerAt: triggerAt || "",
          recurrence: recurrence || "once",
          timeZone: timeZone || "UTC",
        },
    },
  ] : [];
  const edges = [];
  let prevId = hasTrigger ? triggerId : null;
  (actions || []).forEach((action, index) => {
    const id = `step-${index + 1}`;
    nodes.push({
      id,
      type: "actionNode",
      position: { x: (hasTrigger ? 300 : 60) + index * 255, y: 120 },
      data: {
        ...action,
        actionType: action.type,
      },
    });
    if (prevId) {
      edges.push({
        id: `edge-${prevId}-${id}`,
        source: prevId,
        target: id,
      });
    }
    prevId = id;
  });
  return { nodes, edges };
}

const actionSchema = (z) => z.object({
  type: z.enum(["email", "sms", "call", "ai", "agent", "http", "condition", "delay", "table", "value", "sheet"]),
  recipientEmail: z.string().optional().default(""),
  recipientPhone: z.string().optional().default(""),
  smsTemplateId: z.string().max(100).optional().default(""),
  smsVariablesJson: z.string().max(5000).optional().default("{}"),
  subject: z.string().max(160).optional().default(""),
  message: z.string().max(1000).optional().default(""),
  forceSend: z.boolean().optional().default(false),
  aiMode: z.enum(["summarize", "action_items", "classify", "custom"]).optional().default("summarize"),
  aiPrompt: z.string().max(1000).optional().default(""),
  aiInput: z.string().max(15000).optional().default(""),
  aiOutputFormat: z.enum(["text", "rows"]).optional().default("text"),
  sheetName: z.string().max(80).optional().default(""),
  agentModel: z.string().max(120).optional().default(""),
  agentInstructions: z.string().max(4000).optional().default(""),
  agentInput: z.string().max(15000).optional().default(""),
  agentTools: z.array(z.enum(["http_request", "table_read", "table_append", "value_get", "value_set", "value_delete"])).optional().default([]),
  agentMemoryMode: z.enum(["none", "buffer"]).optional().default("none"),
  agentMemoryKey: z.string().max(200).optional().default(""),
  agentMemoryWindow: z.number().int().min(2).max(50).optional().default(10),
  agentOutputFormat: z.enum(["text", "json"]).optional().default("text"),
  agentMaxTurns: z.number().int().min(1).max(10).optional().default(5),
  httpMethod: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).optional().default("GET"),
  httpUrl: z.string().max(1000).optional().default(""),
  httpHeaders: z.string().max(2000).optional().default(""),
  httpBody: z.string().max(10000).optional().default(""),
  conditionSource: z.enum(["last_output", "ai_output", "agent_output", "http_body", "trigger_payload"]).optional().default("last_output"),
  conditionOperator: z.enum(["contains", "not_contains", "equals", "not_equals", "not_empty"]).optional().default("contains"),
  conditionValue: z.string().max(500).optional().default(""),
  delaySeconds: z.number().int().min(1).max(300).optional().default(5),
  tableSlug: z.string().max(60).optional().default(""),
  tableOperation: z.enum(["read", "append", "append_many"]).optional().default("read"),
  tableRowData: z.string().max(10000).optional().default(""),
  valueOperation: z.enum(["set", "get", "delete"]).optional().default("set"),
  valueKey: z.string().max(60).optional().default(""),
  valueType: z.enum(["text", "number", "boolean", "json"]).optional().default("text"),
  valueData: z.string().max(10000).optional().default(""),
});

async function chatWithWorkflowAssistant({ userId, message, history, workspaceId }) {
  const providerName = (process.env.AGENT_PROVIDER || "openai").trim().toLowerCase();
  const [{ Agent, run, tool, OpenAIProvider }, { z }] = await Promise.all([
    import("@openai/agents"),
    import("zod"),
  ]);

  let model = process.env.OPENAI_AGENT_MODEL || "gpt-4.1-mini";
  const compatibleProviders = ["openrouter", "openai-compatible", "kodekey", "kodekloud"];
  if (compatibleProviders.includes(providerName)) {
    const apiKey = providerName === "openrouter"
      ? process.env.OPENROUTER_API_KEY
      : process.env.AGENT_API_KEY || process.env.KODEKEY_API_KEY;
    if (!apiKey) {
      const keyName = providerName === "openrouter" ? "OPENROUTER_API_KEY" : "AGENT_API_KEY";
      throw httpError(503, `Workflow Assistant is not configured yet. Add ${keyName} to BackEnd/.env and restart the backend.`);
    }
    const provider = new OpenAIProvider({
      apiKey,
      baseURL: process.env.AGENT_BASE_URL || (providerName === "openrouter"
        ? "https://openrouter.ai/api/v1"
        : "https://api.ai.kodekloud.com/v1"),
      useResponses: false,
    });
    const modelId = process.env.AGENT_MODEL || (providerName === "openrouter" ? "openrouter/free" : "");
    if (!modelId) throw httpError(503, "Set AGENT_MODEL to the model ID provided by your AI service.");
    model = await provider.getModel(modelId);
  } else if (providerName === "openai") {
    if (!process.env.OPENAI_API_KEY) {
      throw httpError(503, "Workflow Assistant is not configured yet. Set AGENT_PROVIDER=openrouter with OPENROUTER_API_KEY, or configure OPENAI_API_KEY.");
    }
  } else {
    throw httpError(500, `Unsupported AGENT_PROVIDER '${providerName}'. Use 'openrouter', 'openai-compatible', or 'openai'.`);
  }

  const sharedOwners = await getSharedOwners(userId);
  const sharedWorkflowScope = sharedOwners.flatMap(({ owner, workspaceIds }) => workspaceIds.map((workspace) => ({ owner: owner._id, workspace })));
  const adminWorkflowScope = sharedOwners.filter(({ role }) => role === "admin").flatMap(({ owner, workspaceIds }) => workspaceIds.map((workspace) => ({ owner: owner._id, workspace })));
  const readableWorkflowFilter = { $or: [{ owner: userId }, ...sharedWorkflowScope] };
  const editableWorkflowFilter = { $or: [{ owner: userId }, ...adminWorkflowScope] };

  let selectedWorkspace = null;
  if (workspaceId) {
    if (!mongoose.isValidObjectId(workspaceId)) throw httpError(400, "Choose a valid workspace.");
    selectedWorkspace = await Workspace.findOne({ $or: [{ _id: workspaceId, owner: userId }, { _id: { $in: sharedOwners.flatMap(({ workspaceIds }) => workspaceIds) } }] }).lean();
    if (!selectedWorkspace) throw httpError(404, "Workspace not found or you do not have access to it.");
  }

  let createdWorkflow = null;
  let updatedWorkflow = null;
  let deletedWorkflowId = null;
  let refreshRequired = false;

  const listWorkflows = tool({
    name: "list_accessible_workflows",
    description: "List workflows in the current workspace or across all accessible workspaces.",
    parameters: z.object({
      allWorkspaces: z.boolean().optional().default(false),
    }),
    async execute({ allWorkspaces }) {
      const query = !allWorkspaces && selectedWorkspace
        ? { owner: selectedWorkspace.owner, workspace: selectedWorkspace._id }
        : readableWorkflowFilter;
      const rows = await Workflow.find(query)
        .sort({ updatedAt: -1 })
        .limit(60)
        .select("name description category tags status triggerMode triggerAt recurrence timeZone actions lastRunAt updatedAt workspace owner")
        .lean();
      return JSON.stringify(rows.map((workflow) => ({
        id: String(workflow._id),
        name: workflow.name,
        description: workflow.description,
        category: workflow.category,
        tags: workflow.tags,
        status: workflow.status,
        triggerMode: workflow.triggerMode || (workflow.triggerAt ? "schedule" : "manual"),
        triggerAt: workflow.triggerAt,
        recurrence: workflow.recurrence,
        actionTypes: (workflow.actions || []).map((action) => action.type),
        lastRunAt: workflow.lastRunAt,
        updatedAt: workflow.updatedAt,
      })));
    },
  });

  const getWorkflowDetails = tool({
    name: "get_workflow_details",
    description: "Read the complete step configuration and trigger settings for a specific workflow ID.",
    parameters: z.object({ workflowId: z.string() }),
    async execute({ workflowId }) {
      if (!mongoose.isValidObjectId(workflowId)) return "Invalid workflow ID.";
      const workflow = await Workflow.findOne({ _id: workflowId, ...readableWorkflowFilter }).lean();
      if (!workflow) return "Workflow not found.";
      const isMember = String(workflow.owner) !== String(userId) && !sharedOwners.some(({ owner, role, workspaceIds }) => String(owner._id) === String(workflow.owner) && role === "admin" && workspaceIds.includes(String(workflow.workspace)));
      if (isMember) return JSON.stringify({ id: String(workflow._id), name: workflow.name, status: workflow.status, actionTypes: (workflow.actions || []).map((action) => action.type), details: "Step configuration is private to the workspace owner." });
      return JSON.stringify({
        id: String(workflow._id),
        name: workflow.name,
        description: workflow.description,
        category: workflow.category,
        tags: workflow.tags,
        status: workflow.status,
        triggerMode: workflow.triggerMode,
        triggerAt: workflow.triggerAt,
        recurrence: workflow.recurrence,
        timeZone: workflow.timeZone,
        hasWebhookToken: Boolean(workflow.webhookToken),
        actions: (workflow.actions || []).map((a) => ({
          type: a.type,
          recipientEmail: a.recipientEmail,
          recipientPhone: a.recipientPhone,
          subject: a.subject,
          message: a.message,
          forceSend: Boolean(a.forceSend),
          aiMode: a.aiMode,
          aiPrompt: a.aiPrompt,
          aiInput: a.aiInput,
          aiOutputFormat: a.aiOutputFormat,
          sheetName: a.sheetName,
          agentModel: a.agentModel,
          agentInstructions: a.agentInstructions,
          agentInput: a.agentInput,
          agentTools: a.agentTools,
          agentMemoryMode: a.agentMemoryMode,
          agentMemoryKey: a.agentMemoryKey,
          agentMemoryWindow: a.agentMemoryWindow,
          agentOutputFormat: a.agentOutputFormat,
          agentMaxTurns: a.agentMaxTurns,
          httpMethod: a.httpMethod,
          httpUrl: a.httpUrl,
          conditionSource: a.conditionSource,
          conditionOperator: a.conditionOperator,
          conditionValue: a.conditionValue,
          delaySeconds: a.delaySeconds,
          tableSlug: a.tableSlug,
          tableOperation: a.tableOperation,
          tableRowData: a.tableRowData,
          valueOperation: a.valueOperation,
          valueKey: a.valueKey,
          valueType: a.valueType,
          valueData: a.valueData,
          executionStatus: a.executionStatus,
          executionError: a.executionError,
        })),
      });
    },
  });

  const readWorkflowHistory = tool({
    name: "read_workflow_run_history",
    description: "Read recent execution history for a workflow.",
    parameters: z.object({ workflowId: z.string() }),
    async execute({ workflowId }) {
      if (!mongoose.isValidObjectId(workflowId)) return "Invalid workflow ID.";
      const workflow = await Workflow.findOne({ _id: workflowId, ...readableWorkflowFilter }).select("_id owner workspace").lean();
      if (!workflow) return "That workflow is not available to this account.";
      const member = String(workflow.owner) !== String(userId) && !sharedOwners.some(({ owner, role, workspaceIds }) => String(owner._id) === String(workflow.owner) && role === "admin" && workspaceIds.includes(String(workflow.workspace)));
      if (member) return "Members can view the workflow canvas but cannot access run history.";
      const entries = await ExecutionHistory.find({ workflow: workflow._id, owner: workflow.owner })
        .sort({ attemptedAt: -1 })
        .limit(20)
        .select("actionType triggerType recipient status scheduledFor attemptedAt durationMs output error")
        .lean();
      return JSON.stringify(entries);
    },
  });

  const createWorkflowTool = tool({
    name: "create_workflow",
    description: "Create a workflow in the user's selected owned workspace. Supports email, SMS (MSG91; requires the user-provided approved template ID and VAR variables), call, ai, agent (tool-using AI Agent), http, condition, delay, table, and stored-value steps with manual, schedule, webhook, and chat (On Chat Message Received) trigger modes. Defaults to Paused unless the user explicitly asks to activate it.",
    parameters: z.object({
      name: z.string().min(1).max(100),
      description: z.string().max(500).optional().default(""),
      category: z.string().min(1).max(50).optional().default("General"),
      tags: z.array(z.string().max(30)).max(10).optional().default([]),
      status: z.enum(["Active", "Paused"]).optional().default("Paused"),
      triggerMode: z.enum(["manual", "schedule", "webhook", "chat"]).optional().default("manual"),
      triggerAt: z.string().nullable().optional().default(null),
      recurrence: z.enum(["once", "daily", "weekly", "monthly"]).optional().default("once"),
      timeZone: z.string().optional().default("UTC"),
      actions: z.array(actionSchema(z)).max(15).optional().default([]),
    }),
    async execute(input) {
      try {
        if (!selectedWorkspace) return "Ask the user to select a workspace first.";
        if (String(selectedWorkspace.owner) !== String(userId)) return "Workflows can only be created in a workspace owned by the signed-in user.";
        const inputData = getWorkflowInput(input);
        const webhookToken = inputData.triggerMode === "webhook" ? crypto.randomBytes(24).toString("hex") : "";
        const visualGraph = buildVisualGraphForActions(inputData.triggerMode, inputData.triggerAt, inputData.recurrence, inputData.timeZone, inputData.actions);
        const workflow = await Workflow.create({
          ...inputData,
          webhookToken,
          visualGraph,
          owner: userId,
          workspace: selectedWorkspace._id,
        });
        createdWorkflow = { ...workflow.toObject(), accessRole: "owner" };
        refreshRequired = true;
        return JSON.stringify({ id: String(workflow._id), name: workflow.name, status: workflow.status, triggerMode: workflow.triggerMode });
      } catch (err) {
        return `Could not create workflow: ${err.message}`;
      }
    },
  });

  const updateWorkflowTool = tool({
    name: "update_workflow",
    description: "Update an existing workflow's name, description, status (Active/Paused), trigger, category, tags, or actions immediately.",
    parameters: z.object({
      workflowId: z.string(),
      name: z.string().min(1).max(100).optional(),
      description: z.string().max(500).optional(),
      category: z.string().min(1).max(50).optional(),
      tags: z.array(z.string().max(30)).max(10).optional(),
      status: z.enum(["Active", "Paused"]).optional(),
      triggerMode: z.enum(["manual", "schedule", "webhook", "chat"]).optional(),
      triggerAt: z.string().nullable().optional(),
      recurrence: z.enum(["once", "daily", "weekly", "monthly"]).optional(),
      actions: z.array(actionSchema(z)).max(15).optional(),
    }),
    async execute({ workflowId, ...patch }) {
      try {
        if (!mongoose.isValidObjectId(workflowId)) return "Invalid workflow ID.";
        const existing = await Workflow.findOne({ _id: workflowId, ...editableWorkflowFilter });
        if (!existing) return "Workflow not found or you do not have edit access.";
        const merged = {
          name: patch.name ?? existing.name,
          description: patch.description ?? existing.description,
          category: patch.category ?? existing.category,
          tags: patch.tags ?? existing.tags,
          status: patch.status ?? existing.status,
          triggerMode: patch.triggerMode ?? existing.triggerMode,
          triggerAt: patch.triggerAt !== undefined ? patch.triggerAt : existing.triggerAt,
          recurrence: patch.recurrence ?? existing.recurrence,
          timeZone: existing.timeZone,
          notificationEmail: existing.notificationEmail || "",
          actions: patch.actions ?? existing.actions.map((a) => a.toObject()),
        };
        const validated = getWorkflowInput(merged);
        if (String(existing.owner) !== String(userId) && hasPersonalDataReferences(validated.actions)) {
          return "Only the workspace owner can use personal credentials, variables, data tables, or stored values in a shared workflow.";
        }
        const previousTriggerTime = existing.triggerAt ? new Date(existing.triggerAt).getTime() : null;
        const nextTriggerTime = validated.triggerAt ? new Date(validated.triggerAt).getTime() : null;
        const actionsChanged = JSON.stringify(existing.actions.map(actionSettings))
          !== JSON.stringify(validated.actions.map(actionSettings));
        const reminderChanged = previousTriggerTime !== nextTriggerTime
          || existing.recurrence !== validated.recurrence
          || existing.timeZone !== validated.timeZone
          || actionsChanged
          || existing.notificationEmail !== validated.notificationEmail;
        const metadataChanged = existing.name !== validated.name
          || (existing.description || "") !== (validated.description || "")
          || (existing.category || "General") !== validated.category
          || JSON.stringify(existing.tags || []) !== JSON.stringify(validated.tags || [])
          || existing.status !== validated.status
          || (existing.triggerMode || (existing.triggerAt ? "schedule" : "manual")) !== validated.triggerMode;
        const configChanged = reminderChanged || metadataChanged;

        if (!configChanged) {
          validated.actions = existing.actions.map((action) => action.toObject());
        } else {
          validated.actions = validated.actions.map((action) => ({
            ...action,
            lastAttemptedFor: null,
            executionStatus: "Pending",
            executionError: "",
            lastOutput: "",
          }));
        }

        const webhookToken = validated.triggerMode === "webhook"
          ? (existing.webhookToken || crypto.randomBytes(24).toString("hex"))
          : "";
        if (patch.actions || patch.triggerMode) {
          validated.visualGraph = buildVisualGraphForActions(validated.triggerMode, validated.triggerAt, validated.recurrence, validated.timeZone, validated.actions);
        }
        const saved = await Workflow.findOneAndUpdate(
          { _id: existing._id, owner: existing.owner },
          { ...validated, webhookToken, ...(reminderChanged ? { emailSentAt: null, lastScheduledFor: null } : {}) },
          { new: true, runValidators: true }
        );
        if (reminderChanged) {
          await ExecutionHistory.updateMany(
            { workflow: saved._id, owner: saved.owner, actionType: "call", status: "Ready" },
            { $set: { status: "Cancelled", error: "The workflow schedule or action changed before the companion opened this call." } }
          );
        }
        updatedWorkflow = { ...saved.toObject(), accessRole: String(saved.owner) === String(userId) ? "owner" : "admin" };
        refreshRequired = true;
        return JSON.stringify({ id: String(saved._id), name: saved.name, status: saved.status, message: "Workflow updated." });
      } catch (err) {
        return `Could not update workflow: ${err.message}`;
      }
    },
  });

  const deleteWorkflowTool = tool({
    name: "delete_workflow",
    description: "Permanently delete a workflow when the user asks to delete or remove it.",
    parameters: z.object({ workflowId: z.string() }),
    async execute({ workflowId }) {
      if (!mongoose.isValidObjectId(workflowId)) return "Invalid workflow ID.";
      const deleted = await Workflow.findOneAndDelete({ _id: workflowId, ...editableWorkflowFilter });
      if (!deleted) return "Workflow not found or you do not have permission to delete it.";
      await ExecutionHistory.updateMany(
        { workflow: deleted._id, owner: deleted.owner, actionType: "call", status: "Ready" },
        { $set: { status: "Cancelled", error: "Deleted via Workflow Assistant." } }
      );
      deletedWorkflowId = String(deleted._id);
      refreshRequired = true;
      return `Deleted workflow "${deleted.name}".`;
    },
  });

  const runWorkflowNowTool = tool({
    name: "run_workflow_now",
    description: "Execute a saved workflow immediately and return per-step results and outputs.",
    parameters: z.object({
      workflowId: z.string(),
      triggerPayloadJson: z.string().optional().default(""),
    }),
    async execute({ workflowId, triggerPayloadJson }) {
      if (!mongoose.isValidObjectId(workflowId)) return "Invalid workflow ID.";
      const workflow = await Workflow.findOne({ _id: workflowId, ...editableWorkflowFilter });
      if (!workflow) return "Workflow not found or you do not have permission to run it.";
      if (!workflow.actions?.length && !workflow.notificationEmail) return "This workflow has no steps configured.";
      let payload = null;
      if (triggerPayloadJson) {
        try { payload = JSON.parse(triggerPayloadJson); } catch { payload = triggerPayloadJson; }
      }
      const { results, summaryOutput } = await executeWorkflow(workflow, {
        triggerType: "manual",
        runAt: new Date(),
        triggerPayload: payload,
        blockPersonalData: String(workflow.owner) !== String(userId),
      });
      updatedWorkflow = { ...workflow.toObject(), accessRole: String(workflow.owner) === String(userId) ? "owner" : "admin" };
      refreshRequired = true;
      return JSON.stringify({ workflowName: workflow.name, results, summaryOutput });
    },
  });

  const testStepTool = tool({
    name: "test_workflow_step",
    description: "Run a single-step evaluation test and record it in Personal -> Executions.",
    parameters: z.object({
      action: actionSchema(z),
      sampleInput: z.string().optional().default(""),
      workflowName: z.string().optional().default("Assistant test"),
    }),
    async execute({ action, sampleInput, workflowName }) {
      try {
        if (selectedWorkspace && String(selectedWorkspace.owner) !== String(userId)) {
          const adminAccess = sharedOwners.some(({ owner, role, workspaceIds }) => (
            String(owner._id) === String(selectedWorkspace.owner)
            && role === "admin"
            && workspaceIds.includes(String(selectedWorkspace._id))
          ));
          if (!adminAccess) return "You do not have permission to test steps in this workspace.";
        }
        const result = await testWorkflowAction(action, {
          sampleInput,
          workflowName,
          userId,
          dataOwnerId: selectedWorkspace && String(selectedWorkspace.owner) === String(userId) ? selectedWorkspace.owner : userId,
          workspaceId: selectedWorkspace ? String(selectedWorkspace._id) : null,
        });
        await NodeTestExecution.create({
          owner: userId,
          workspace: selectedWorkspace?._id || null,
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
        refreshRequired = true;
        return JSON.stringify(result);
      } catch (err) {
        return `Step test failed: ${err.message}`;
      }
    },
  });

  const manageWorkspacesTool = tool({
    name: "manage_workspaces",
    description: "List workspaces, create a new owned workspace (max 2), rename an owned workspace, or pause/resume all workflows in a workspace.",
    parameters: z.object({
      operation: z.enum(["list", "create", "rename", "set_all_status"]),
      workspaceId: z.string().optional().default(""),
      name: z.string().max(60).optional().default(""),
      status: z.enum(["Active", "Paused"]).optional().default("Active"),
    }),
    async execute({ operation, workspaceId, name, status }) {
      if (operation === "list") {
        const list = await Workspace.find({ $or: [{ owner: userId }, { _id: { $in: sharedOwners.flatMap(({ workspaceIds }) => workspaceIds) } }] }).sort({ createdAt: 1 }).lean();
        return JSON.stringify(list.map((w) => ({ id: String(w._id), name: w.name, isOwner: String(w.owner) === String(userId) })));
      }
      if (operation === "create") {
        if (!name.trim()) return "Provide a workspace name.";
        if (await Workspace.countDocuments({ owner: userId }) >= 2) return "Workspace limit (2) reached.";
        const ws = await Workspace.create({ owner: userId, name: name.trim() });
        refreshRequired = true;
        return JSON.stringify({ id: String(ws._id), name: ws.name, message: "Workspace created." });
      }
      if (operation === "rename") {
        if (!mongoose.isValidObjectId(workspaceId) || !name.trim()) return "Provide a valid workspaceId and new name.";
        const ws = await Workspace.findOneAndUpdate({ _id: workspaceId, owner: userId }, { name: name.trim() }, { new: true });
        if (!ws) return "Owned workspace not found.";
        refreshRequired = true;
        return `Renamed workspace to "${ws.name}".`;
      }
      if (operation === "set_all_status") {
        const targetId = workspaceId || (selectedWorkspace ? String(selectedWorkspace._id) : "");
        if (!mongoose.isValidObjectId(targetId)) return "Provide a valid workspaceId.";
        const ws = await Workspace.findOne({ $or: [{ _id: targetId, owner: userId }, { _id: { $in: adminWorkflowScope.map(({ workspace }) => workspace) } }] });
        if (!ws) return "Editable workspace not found.";
        const result = await Workflow.updateMany({ workspace: ws._id, owner: ws.owner }, { $set: { status } });
        refreshRequired = true;
        return `Set ${result.modifiedCount} workflow(s) in "${ws.name}" to ${status}.`;
      }
      return "Unsupported workspace operation.";
    },
  });

  const manageVariablesTool = tool({
    name: "manage_variables",
    description: "List Personal Variables (secret values are masked), create/update a variable, or delete a variable.",
    parameters: z.object({
      operation: z.enum(["list", "set", "delete"]),
      key: z.string().max(60).optional().default(""),
      value: z.string().max(4000).optional().default(""),
      description: z.string().max(240).optional().default(""),
      isSecret: z.boolean().optional().default(false),
    }),
    async execute({ operation, key, value, description, isSecret }) {
      if (operation === "list") {
        const vars = await Variable.find({ owner: userId }).select("+value +encryptedValue").sort({ key: 1 });
        for (const variable of vars) {
          if (variable.isSecret && !variable.encryptedValue && variable.value) {
            variable.encryptedValue = encryptSecret(variable.value);
            variable.value = "";
            await variable.save();
          }
        }
        return JSON.stringify(vars.map((v) => ({
          key: v.key,
          value: v.isSecret ? v.maskedPreview : v.value,
          isSecret: v.isSecret,
          description: v.description,
        })));
      }
      if (operation === "set") {
        if (!/^[A-Za-z_][A-Za-z0-9_]{0,59}$/.test(key.trim())) return "Variable key must match ^[A-Za-z_][A-Za-z0-9_]*$.";
        const updated = await Variable.findOneAndUpdate(
          { owner: userId, key: key.trim() },
          {
            value: isSecret ? "" : value,
            encryptedValue: isSecret ? encryptSecret(value) : "",
            maskedPreview: isSecret ? maskSecret(value) : value,
            description,
            isSecret,
          },
          { new: true, upsert: true, setDefaultsOnInsert: true }
        );
        refreshRequired = true;
        return `Saved variable {{var.${updated.key}}}.`;
      }
      if (operation === "delete") {
        const res = await Variable.findOneAndDelete({ owner: userId, key: key.trim() });
        refreshRequired = true;
        return res ? `Deleted variable ${key}.` : "Variable not found.";
      }
      return "Unsupported variable operation.";
    },
  });

  const manageDataTablesTool = tool({
    name: "manage_data_tables",
    description: "List Personal Data Tables, create a table, read rows from a table, or append a JSON row to a table.",
    parameters: z.object({
      operation: z.enum(["list", "create", "read_rows", "append_row"]),
      nameOrSlug: z.string().max(60).optional().default(""),
      columns: z.array(z.string().max(50)).max(20).optional().default([]),
      rowJson: z.string().max(5000).optional().default(""),
    }),
    async execute({ operation, nameOrSlug, columns, rowJson }) {
      const slug = nameOrSlug.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "");
      if (operation === "list") {
        const tables = await DataTable.find({ owner: userId }).sort({ updatedAt: -1 }).lean();
        return JSON.stringify(tables.map((t) => ({ name: t.name, slug: t.slug, columns: t.columns, rowCount: (t.rows || []).length })));
      }
      if (operation === "create") {
        if (!nameOrSlug.trim() || !slug) return "Provide a valid table name.";
        if (await DataTable.countDocuments({ owner: userId }) >= MAX_DATA_TABLES) {
          return `You can create up to ${MAX_DATA_TABLES} data tables.`;
        }
        const cols = (columns.length ? columns : ["Title", "Notes"])
          .map((column) => String(column).trim().slice(0, 50))
          .filter(Boolean)
          .map((column) => ({ name: column, type: "text" }));
        if (!cols.length) return "Add at least one non-empty column name.";
        const table = await DataTable.create({ owner: userId, name: nameOrSlug.trim(), slug, columns: cols, rows: [] });
        refreshRequired = true;
        return JSON.stringify({ name: table.name, slug: table.slug, columns: table.columns });
      }
      if (!slug) return "Provide the table name or slug.";
      const table = await DataTable.findOne({ owner: userId, slug });
      if (!table) return `Data table "${slug}" not found.`;
      if (operation === "read_rows") {
        return JSON.stringify((table.rows || []).slice(-30).map(({ _rowId, ...rest }) => rest));
      }
      if (operation === "append_row") {
        if ((table.rows || []).length >= MAX_DATA_TABLE_ROWS) {
          return `Data table "${table.name}" has reached the ${MAX_DATA_TABLE_ROWS}-row limit.`;
        }
        let parsedRow;
        try { parsedRow = JSON.parse(rowJson || "{}"); } catch { parsedRow = rowJson; }
        const rowObj = parsedRow && typeof parsedRow === "object" && !Array.isArray(parsedRow)
          ? parsedRow
          : { value: parsedRow };
        table.rows.push({ ...rowObj, _rowId: crypto.randomUUID().slice(0, 8) });
        await table.save();
        refreshRequired = true;
        return `Added row to "${table.name}" (${table.rows.length} rows total).`;
      }
      return "Unsupported table operation.";
    },
  });

  const inspectPersonalCredsAndTestsTool = tool({
    name: "inspect_credentials_and_node_tests",
    description: "List the user's registered platform credentials (aliases and platforms only, never secrets) and recent single-node test execution logs.",
    parameters: z.object({}),
    async execute() {
      const [creds, tests] = await Promise.all([
        Credential.find({ owner: userId }).select("name alias platform accountIdentifier authType nodesSupported").lean(),
        NodeTestExecution.find({ owner: userId }).sort({ testedAt: -1 }).limit(15).select("workflowName actionType stepSummary status durationMs error testedAt").lean(),
      ]);
      return JSON.stringify({ credentials: creds, recentNodeTests: tests });
    },
  });

  const autofixTool = tool({
    name: "autofix_workflows",
    description: "List failed workflows, diagnose why a workflow failed, and optionally apply the validated fix immediately.",
    parameters: z.object({
      operation: z.enum(["list_failed", "diagnose", "diagnose_and_apply"]),
      workflowId: z.string().optional().default(""),
    }),
    async execute({ operation, workflowId }) {
      if (operation === "list_failed") {
        return JSON.stringify(await listSuspectedWorkflows(userId));
      }
      if (!workflowId) return "Provide a workflowId to diagnose.";
      const diagnosis = await diagnoseWorkflowFailure(userId, workflowId);
      if (operation === "diagnose_and_apply" && diagnosis.canAutoFix && diagnosis.proposedPatch) {
        const fixed = await applyWorkflowFix(userId, workflowId, diagnosis.proposedPatch, getWorkflowInput);
        updatedWorkflow = { ...fixed.toObject(), accessRole: String(fixed.owner) === String(userId) ? "owner" : "admin" };
        refreshRequired = true;
        return JSON.stringify({ applied: true, workflowName: fixed.name, diagnosis: diagnosis.diagnosis, changes: diagnosis.summaryOfChanges });
      }
      // currentActions can contain raw HTTP headers/secrets and is already
      // available in the editor, so never send it back to the AI provider.
      const { currentActions: _currentActions, ...safeDiagnosis } = diagnosis;
      return JSON.stringify({ applied: false, ...safeDiagnosis });
    },
  });

  const agent = new Agent({
    name: "AutoFlowAI Full-Capability Assistant",
    model,
    instructions: [
      "You are AutoFlowAI's intelligent automation assistant.",
      "You can answer ANY general question (automation design, APIs, JSON, Regex, prompt crafting, troubleshooting, or general knowledge) AND perform ANY AutoFlowAI workspace/workflow/personal action requested by the user using your tools.",
      "When the user commands you to perform an action (create, edit, activate, pause, run, test step, delete, manage variables/tables/workspaces, or autofix), execute it immediately using the appropriate tool and report the exact result.",
      "Never guess facts about the user's account, workflows, run history, variables, or tables—always call the relevant tool first.",
      "Only claim that an operation succeeded when its tool returns a success result. If a tool reports an error, clearly report the failure and do not imply the change was made.",
      "For general questions, distinguish established information from estimates. You do not have live web access; say so when an answer depends on current external facts instead of inventing an up-to-date answer.",
      "Do not infer that an email or SMS was delivered, a phone call was placed, or a remote HTTP change succeeded beyond the exact result returned by the relevant tool.",
      "Available workflow step types: ai, agent (tool-using AI Agent with optional model override, workspace-scoped tools http_request/table_read/table_append/value_get/value_set/value_delete, optional buffer memory, and text/json output), http, condition, delay, email (forceSend=true bypasses the unresolved-variable check; the default blocks sending if a referenced variable is missing or empty), SMS (must use a user-provided approved MSG91 template ID and optional VAR1/VAR2 JSON; never invent a template ID), call, table (including append_many), and value (set/get/delete). Available trigger modes: manual, schedule, webhook, chat (On Chat Message Received; chat workflows provide {{trigger.message}} and {{trigger.sessionId}}).",
      "Dynamic variables supported in steps: {{ai_output}}, {{agent_output}}, {{http.body}}, {{http.status}}, {{trigger.payload}}, {{trigger.message}}, {{trigger.sessionId}}, {{trigger.type}}, {{last_output}}, {{workflow.name}}, {{var.KEY}}, {{cred.ALIAS}}, {{table.SLUG}}.",
      "Never expose or ask for raw secret credentials or passwords; refer to credentials by {{cred.alias}}.",
      "Keep replies clear, well-structured with short headings, **bold** key values, and concise bullet lists.",
      `Current workspace: ${selectedWorkspace?.name || "not selected"} (ID: ${selectedWorkspace ? String(selectedWorkspace._id) : "none"}).`,
    ].join(" "),
    tools: [
      listWorkflows,
      getWorkflowDetails,
      readWorkflowHistory,
      createWorkflowTool,
      updateWorkflowTool,
      deleteWorkflowTool,
      runWorkflowNowTool,
      testStepTool,
      manageWorkspacesTool,
      manageVariablesTool,
      manageDataTablesTool,
      inspectPersonalCredsAndTestsTool,
      autofixTool,
    ],
  });

  const input = [...history, { role: "user", content: message }].map(({ role, content }) => ({
    type: "message",
    role,
    content: [{ type: role === "assistant" ? "output_text" : "input_text", text: content }],
    ...(role === "assistant" ? { status: "completed" } : {}),
  }));

  const result = await run(agent, input, {
    maxTurns: 10,
    toolExecution: { maxFunctionToolConcurrency: 1 },
    tracingDisabled: compatibleProviders.includes(providerName) || process.env.OPENAI_AGENTS_DISABLE_TRACING === "1",
  });

  return {
    reply: String(result.finalOutput || "I couldn't prepare a response. Please try again."),
    createdWorkflow,
    updatedWorkflow,
    deletedWorkflowId,
    refreshRequired,
  };
}

module.exports = { chatWithWorkflowAssistant };
