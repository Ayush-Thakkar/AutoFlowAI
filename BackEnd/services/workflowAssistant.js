const mongoose = require("mongoose");
const Workflow = require("../models/Workflow");
const Workspace = require("../models/Workspace");
const ExecutionHistory = require("../models/ExecutionHistory");
const { getSharedOwners } = require("./sharedAccessService");
const { getWorkflowInput } = require("../controllers/workflowController");

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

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
    if (!modelId) {
      throw httpError(503, "Set AGENT_MODEL to the model ID provided by your AI service.");
    }
    model = await provider.getModel(modelId);
  } else if (providerName === "openai") {
    if (!process.env.OPENAI_API_KEY) {
      throw httpError(503, "Workflow Assistant is not configured yet. Set AGENT_PROVIDER=openrouter with OPENROUTER_API_KEY, or configure OPENAI_API_KEY.");
    }
  } else {
    throw httpError(500, `Unsupported AGENT_PROVIDER '${providerName}'. Use 'openrouter' or 'openai'.`);
  }
  const sharedOwners = await getSharedOwners(userId);
  const accessibleOwnerIds = [userId, ...sharedOwners.map(({ owner }) => owner._id)];
  let selectedWorkspace = null;
  if (workspaceId) {
    if (!mongoose.isValidObjectId(workspaceId)) throw httpError(400, "Choose a valid workspace.");
    selectedWorkspace = await Workspace.findOne({ _id: workspaceId, owner: { $in: accessibleOwnerIds } }).lean();
    if (!selectedWorkspace) throw httpError(404, "Workspace not found or you do not have access to it.");
  }

  let createdWorkflow = null;
  const listWorkflows = tool({
    name: "list_accessible_workflows",
    description: "List workflows in the current workspace that the signed-in user is allowed to see. Use this before answering questions about workflow status or content.",
    parameters: z.object({}),
    async execute() {
      const query = selectedWorkspace
        ? { owner: selectedWorkspace.owner, workspace: selectedWorkspace._id }
        : { owner: { $in: accessibleOwnerIds } };
      const rows = await Workflow.find(query).sort({ updatedAt: -1 }).limit(50).select("name description category tags status triggerAt recurrence timeZone actions updatedAt workspace owner").lean();
      return JSON.stringify(rows.map((workflow) => ({
        id: String(workflow._id), name: workflow.name, description: workflow.description,
        category: workflow.category, tags: workflow.tags, status: workflow.status,
        triggerAt: workflow.triggerAt, recurrence: workflow.recurrence,
        actionTypes: (workflow.actions || []).map((action) => action.type),
        updatedAt: workflow.updatedAt,
      })));
    },
  });

  const readWorkflowHistory = tool({
    name: "read_workflow_run_history",
    description: "Read recent execution history for a workflow visible to the signed-in user. Ask the workflow list tool for IDs first.",
    parameters: z.object({ workflowId: z.string().describe("MongoDB ID of a workflow visible to the current user") }),
    async execute({ workflowId }) {
      if (!mongoose.isValidObjectId(workflowId)) return "Invalid workflow ID.";
      const workflow = await Workflow.findOne({ _id: workflowId, owner: { $in: accessibleOwnerIds } }).select("_id owner").lean();
      if (!workflow) return "That workflow is not available to this account.";
      const entries = await ExecutionHistory.find({ workflow: workflow._id, owner: workflow.owner })
        .sort({ attemptedAt: -1 }).limit(20).select("actionType recipient status scheduledFor attemptedAt error").lean();
      return JSON.stringify(entries);
    },
  });

  const draftWorkflow = tool({
    name: "save_paused_workflow_draft",
    description: "Create a workflow in the signed-in user's own selected workspace with status Paused. This never activates or runs the workflow. Ask follow-up questions first when required details are missing. Call only after the user clearly asks to create/save a workflow and has confirmed its schedule and actions.",
    parameters: z.object({
      name: z.string().min(1).max(100),
      description: z.string().max(500).optional().default(""),
      category: z.string().min(1).max(50).optional().default("General"),
      tags: z.array(z.string().max(30)).max(10).optional().default([]),
      triggerAt: z.string().datetime().nullable().optional().default(null),
      recurrence: z.enum(["once", "daily", "weekly", "monthly"]).optional().default("once"),
      timeZone: z.string().optional().default("UTC"),
      actions: z.array(z.object({
        type: z.enum(["email", "call"]),
        recipientEmail: z.string().optional().default(""),
        recipientPhone: z.string().optional().default(""),
        subject: z.string().max(160).optional().default(""),
        message: z.string().max(1000).optional().default(""),
      })).max(10).optional().default([]),
    }),
    async execute(input) {
      if (!selectedWorkspace) return "Ask the user to select a workspace before saving a draft.";
      if (String(selectedWorkspace.owner) !== String(userId)) return "Drafts can only be saved in a workspace owned by the signed-in user.";
      const incompleteEmail = input.actions.some((action) => action.type === "email" && (!action.recipientEmail.trim() || !action.subject.trim() || !action.message.trim()));
      const incompleteCall = input.actions.some((action) => action.type === "call" && !action.recipientPhone.trim());
      if (incompleteEmail) return "The email action needs a recipient email, subject, and message. Ask the user for the missing details before saving.";
      if (incompleteCall) return "The call action needs a phone number in international format. Ask the user for it before saving.";
      if (input.actions.length && !input.triggerAt) return "An action needs a run date and time. Ask the user to provide it before saving.";
      const inputData = getWorkflowInput({ ...input, status: "Paused" });
      const workflow = await Workflow.create({
        ...inputData,
        owner: userId,
        workspace: selectedWorkspace._id,
        status: "Paused",
      });
      createdWorkflow = { ...workflow.toObject(), accessRole: "owner" };
      return JSON.stringify({ id: String(workflow._id), name: workflow.name, status: workflow.status, message: "Saved paused for the user to review. It has not been scheduled or run." });
    },
  });

  const agent = new Agent({
    name: "AutoFlowAI Workflow Assistant",
    model,
    instructions: `You are AutoFlowAI's workflow assistant. Help the signed-in user understand workflows, categories, schedules, and recent run history. Use tools for account data; never guess facts about their workflows. You may save a draft only when the user clearly asks to create one and all required details have been confirmed. Drafts always remain Paused. Never claim a draft is active, never activate a workflow, never trigger email or phone actions, and never ask for passwords, API keys, or other credentials. For email actions require a recipient, subject, and message. For call actions require a phone number in international format. If a workspace is shared/read-only, explain that drafts can only be saved in a workspace the user owns. Keep replies concise and ask one follow-up question at a time. Format replies for comfortable reading with short headings when useful, **bold** key labels or important values, and short bullet lists for multiple points. Avoid dense paragraphs and raw technical jargon unless the user asks for it. Current workspace: ${selectedWorkspace?.name || "not selected"}.`,
    tools: [listWorkflows, readWorkflowHistory, draftWorkflow],
  });
  const input = [...history, { role: "user", content: message }].map(({ role, content }) => ({
    type: "message",
    role,
    content: [{ type: role === "assistant" ? "output_text" : "input_text", text: content }],
    ...(role === "assistant" ? { status: "completed" } : {}),
  }));
  const result = await run(agent, input, {
    maxTurns: 6,
    toolExecution: { maxFunctionToolConcurrency: 1 },
    tracingDisabled: compatibleProviders.includes(providerName) || process.env.OPENAI_AGENTS_DISABLE_TRACING === "1",
  });
  return { reply: String(result.finalOutput || "I couldn't prepare a response. Please try again."), createdWorkflow };
}

module.exports = { chatWithWorkflowAssistant };
