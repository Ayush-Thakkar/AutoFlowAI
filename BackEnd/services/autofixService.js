const mongoose = require("mongoose");
const Workflow = require("../models/Workflow");
const ExecutionHistory = require("../models/ExecutionHistory");
const { getSharedOwners } = require("./sharedAccessService");
const { getAiConfig } = require("./aiService");
const { isEmailConfigured } = require("./emailService");

async function getEditableWorkflow(userId, workflowId) {
  if (!mongoose.isValidObjectId(workflowId)) {
    const err = new Error("Invalid workflow ID.");
    err.status = 400;
    throw err;
  }
  const sharedOwners = await getSharedOwners(userId);
  const adminScope = sharedOwners.filter(({ role }) => role === "admin").flatMap(({ owner, workspaceIds }) => workspaceIds.map((workspaceId) => ({ owner: owner._id, workspace: workspaceId })));
  const workflow = await Workflow.findOne({
    _id: workflowId,
    $or: [{ owner: userId }, ...adminScope],
  });
  if (!workflow) {
    const err = new Error("Workflow not found or you do not have permission to fix it.");
    err.status = 404;
    throw err;
  }
  return workflow;
}

async function listSuspectedWorkflows(userId) {
  const sharedOwners = await getSharedOwners(userId);
  const adminScope = sharedOwners.filter(({ role }) => role === "admin").flatMap(({ owner, workspaceIds }) => workspaceIds.map((workspaceId) => ({ owner: owner._id, workspace: workspaceId })));
  const editableScope = { $or: [{ owner: userId }, ...adminScope] };
  const accessibleWorkflows = await Workflow.find(editableScope)
    .sort({ updatedAt: -1 })
    .lean();
  const suspectedWorkflows = accessibleWorkflows.filter((workflow) =>
    (workflow.actions || []).some((action) => action.executionStatus === "Failed")
  );
  const suspectedIds = suspectedWorkflows.map((workflow) => workflow._id);
  const recentFailures = suspectedIds.length
    ? await ExecutionHistory.find({
      workflow: { $in: suspectedIds },
      status: "Failed",
    })
      .sort({ attemptedAt: -1 })
      .limit(200)
      .lean()
    : [];

  const failuresByWorkflow = new Map();
  for (const entry of recentFailures) {
    const key = String(entry.workflow);
    if (!failuresByWorkflow.has(key)) failuresByWorkflow.set(key, []);
    if (failuresByWorkflow.get(key).length < 5) {
      failuresByWorkflow.get(key).push({
        id: String(entry._id),
        actionType: entry.actionType,
        recipient: entry.recipient,
        triggerType: entry.triggerType,
        error: entry.error,
        attemptedAt: entry.attemptedAt,
      });
    }
  }

  return suspectedWorkflows.map((workflow) => {
    const failedSteps = (workflow.actions || [])
      .filter((action) => action.executionStatus === "Failed")
      .map((action) => ({
        type: action.type,
        error: action.executionError || "Step failed",
      }));
    return {
      id: String(workflow._id),
      name: workflow.name,
      status: workflow.status,
      triggerMode: workflow.triggerMode || (workflow.triggerAt ? "schedule" : "manual"),
      updatedAt: workflow.updatedAt,
      lastRunAt: workflow.lastRunAt,
      failedSteps,
      recentFailures: failuresByWorkflow.get(String(workflow._id)) || [],
    };
  });
}

function sanitizeActionsForAi(actions) {
  return (actions || []).map((action, index) => ({
    index,
    type: action.type,
    recipientEmail: action.recipientEmail || "",
    recipientPhone: action.recipientPhone || "",
    subject: action.subject || "",
    message: action.message || "",
    forceSend: Boolean(action.forceSend),
    aiMode: action.aiMode || "summarize",
    aiPrompt: action.aiPrompt || "",
    aiInput: (action.aiInput || "").slice(0, 600),
    agentModel: action.agentModel || "",
    agentInstructions: (action.agentInstructions || "").slice(0, 600),
    agentInput: (action.agentInput || "").slice(0, 600),
    agentTools: action.agentTools || [],
    agentMemoryMode: action.agentMemoryMode || "none",
    agentMemoryKey: action.agentMemoryKey || "",
    agentMemoryWindow: action.agentMemoryWindow || 10,
    agentOutputFormat: action.agentOutputFormat || "text",
    agentMaxTurns: action.agentMaxTurns || 5,
    httpMethod: action.httpMethod || "GET",
    httpUrl: action.httpUrl || "",
    // Mask header values so secrets are never leaked to the LLM.
    httpHeaders: action.httpHeaders ? "[CONFIGURED_HEADERS]" : "",
    httpBody: (action.httpBody || "").slice(0, 600),
    conditionSource: action.conditionSource || "last_output",
    conditionOperator: action.conditionOperator || "contains",
    conditionValue: action.conditionValue || "",
    delaySeconds: action.delaySeconds || 5,
    tableSlug: action.tableSlug || "",
    tableOperation: action.tableOperation || "read",
    tableRowData: (action.tableRowData || "").slice(0, 400),
    valueOperation: action.valueOperation || "set",
    valueKey: action.valueKey || "",
    valueType: action.valueType || "text",
    valueData: (action.valueData || "").slice(0, 400),
    executionStatus: action.executionStatus,
    executionError: action.executionError || "",
  }));
}

async function diagnoseWorkflowFailure(userId, workflowId) {
  const workflow = await getEditableWorkflow(userId, workflowId);
  const failures = await ExecutionHistory.find({
    workflow: workflow._id,
    owner: workflow.owner,
    status: "Failed",
  })
    .sort({ attemptedAt: -1 })
    .limit(10)
    .lean();

  const { apiKey, baseURL, model } = getAiConfig();

  const contextPayload = {
    workflow: {
      name: workflow.name,
      status: workflow.status,
      triggerMode: workflow.triggerMode || "manual",
      recurrence: workflow.recurrence,
      actions: sanitizeActionsForAi(workflow.actions),
    },
    environment: {
      smtpConfigured: isEmailConfigured(),
      aiProviderConfigured: true,
    },
    recentFailures: failures.map((item) => ({
      actionType: item.actionType,
      recipient: item.recipient,
      triggerType: item.triggerType,
      error: item.error,
      attemptedAt: item.attemptedAt,
    })),
  };

  const systemPrompt = [
    "You are AutoFlowAI's Autofix engine.",
    "Inspect the failed workflow configuration and recent failure logs, then return ONLY valid JSON (no markdown fences) with this shape:",
    "{",
    '  "diagnosis": "Clear 1-3 sentence explanation of why the workflow failed.",',
    '  "canAutoFix": true | false,',
    '  "requiredActionHint": "Optional note if user must configure SMTP/.env, external API credentials, or Call Companion.",',
    '  "summaryOfChanges": ["Short description of change 1"],',
    '  "proposedPatch": {',
    '    "status": "Active" | "Paused" (optional),',
    '    "triggerMode": "manual" | "schedule" | "webhook" | "chat" (optional),',
    '    "actions": [ ...full updated actions array keeping untouched fields intact... ] (optional)',
    "  }",
    "}",
    "Rules:",
    "- Never invent fake emails, phone numbers, or API keys/tokens. If SMTP is false or an external API returned 401/403/500 or credentials are missing, set canAutoFix: false and explain what the user needs to fix in requiredActionHint.",
    "- Only set canAutoFix: true when a deterministic workflow configuration change fixes the failure (e.g., missing AI input/prompt -> use {{last_output}} or {{trigger.payload}}, invalid HTTP URL protocol, malformed JSON body, condition source mismatch, missing email message/subject, or triggerMode adjustment).",
    "- Keep valid existing action fields unchanged when building proposedPatch.actions; never copy '[CONFIGURED_HEADERS]' into proposedPatch.",
  ].join("\n");

  const response = await fetch(`${baseURL}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      max_tokens: 1200,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: JSON.stringify(contextPayload, null, 2) },
      ],
    }),
    signal: AbortSignal.timeout(60000),
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error?.message || `AI diagnosis failed (HTTP ${response.status}).`);
  }

  const rawText = String(payload?.choices?.[0]?.message?.content || "").trim();
  const cleaned = rawText.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    parsed = {
      diagnosis: rawText || "Unable to parse structured diagnosis from AI provider.",
      canAutoFix: false,
      requiredActionHint: "Review the failed step settings in the Editor and run Evaluator to test.",
      summaryOfChanges: [],
      proposedPatch: null,
    };
  }

  // Preserve original httpHeaders if the AI emitted placeholder or omitted them.
  if (Array.isArray(parsed?.proposedPatch?.actions)) {
    parsed.proposedPatch.actions = parsed.proposedPatch.actions.map((patched, index) => {
      const original = workflow.actions[index];
      const nextAction = { ...patched };
      if (original && (nextAction.httpHeaders === "[CONFIGURED_HEADERS]" || nextAction.httpHeaders === undefined)) {
        nextAction.httpHeaders = original.httpHeaders || "";
      }
      if (original && original.type === "email" && nextAction.forceSend === undefined) {
        nextAction.forceSend = Boolean(original.forceSend);
      }
      if (original && original.type === "agent") {
        for (const field of ["agentModel", "agentInstructions", "agentInput", "agentTools", "agentMemoryMode", "agentMemoryKey", "agentMemoryWindow", "agentOutputFormat", "agentMaxTurns"]) {
          if (nextAction[field] === undefined) nextAction[field] = original[field];
        }
      }
      return nextAction;
    });
  }

  return {
    workflowId: String(workflow._id),
    workflowName: workflow.name,
    diagnosis: String(parsed.diagnosis || "No diagnosis returned."),
    canAutoFix: Boolean(parsed.canAutoFix && parsed.proposedPatch),
    requiredActionHint: String(parsed.requiredActionHint || ""),
    summaryOfChanges: Array.isArray(parsed.summaryOfChanges) ? parsed.summaryOfChanges.map(String) : [],
    proposedPatch: parsed.proposedPatch || null,
    currentActions: workflow.actions.map((a) => a.toObject()),
  };
}

async function applyWorkflowFix(userId, workflowId, proposedPatch, getWorkflowInput) {
  const workflow = await getEditableWorkflow(userId, workflowId);
  if (!proposedPatch || typeof proposedPatch !== "object") {
    const err = new Error("A valid fix patch is required.");
    err.status = 400;
    throw err;
  }

  const mergedBody = {
    name: workflow.name,
    description: workflow.description,
    category: workflow.category,
    tags: workflow.tags,
    status: ["Active", "Paused"].includes(proposedPatch.status) ? proposedPatch.status : workflow.status,
    triggerMode: ["schedule", "manual", "webhook", "chat"].includes(proposedPatch.triggerMode)
      ? proposedPatch.triggerMode
      : workflow.triggerMode,
    triggerAt: workflow.triggerAt,
    recurrence: workflow.recurrence,
    timeZone: workflow.timeZone,
    notificationEmail: workflow.notificationEmail,
    actions: Array.isArray(proposedPatch.actions)
      ? proposedPatch.actions
      : workflow.actions.map((a) => a.toObject()),
  };

  const validated = getWorkflowInput(mergedBody);
  if (String(workflow.owner) !== String(userId)) {
    const personalReferencePattern = /\{\{\s*(?:cred|var|table|value)\./i;
    const containsPersonalReferences = validated.actions.some((action) => personalReferencePattern.test(JSON.stringify(action ?? {})));
    if (containsPersonalReferences) {
      const err = new Error("Only the workspace owner can use personal credentials, variables, data tables, or stored values in a shared workflow.");
      err.status = 403;
      throw err;
    }
  }
  validated.actions = validated.actions.map((action) => ({
    ...action,
    lastAttemptedFor: null,
    executionStatus: "Pending",
    executionError: "",
    lastOutput: "",
  }));

  const updated = await Workflow.findOneAndUpdate(
    { _id: workflow._id, owner: workflow.owner },
    { ...validated, lastScheduledFor: null, emailSentAt: null },
    { new: true, runValidators: true }
  );

  return updated;
}

module.exports = { listSuspectedWorkflows, diagnoseWorkflowFailure, applyWorkflowFix };
