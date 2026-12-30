const crypto = require("crypto");
const ExecutionHistory = require("../models/ExecutionHistory");
const WorkflowExecutionLock = require("../models/WorkflowExecutionLock");
const { isEmailConfigured, assertEmailVariablesResolved, sendWorkflowReminder, sendEmailAction } = require("./emailService");
const { runAiAction, renderVariables, renderVariablesForRecipient } = require("./aiService");
const { runAgentAction } = require("./agentNodeService");
const { runHttpAction } = require("./httpActionService");
const { loadPersonalContext, runTableAction, runValueAction } = require("./personalContextService");
const { sendSmsAction } = require("./smsService");
const EmailBatchJob = require("../models/EmailBatchJob");
const { saveSpreadsheet } = require("./spreadsheetService");
const { dispatchVoiceCall } = require("./voiceCallService");

function sameInstant(first, second) {
  return first && second && new Date(first).getTime() === new Date(second).getTime();
}

function serializePayload(payload) {
  if (payload === undefined || payload === null) return "";
  if (typeof payload === "string") return payload;
  try {
    const json = JSON.stringify(payload, null, 2);
    return json === "{}" ? "" : json;
  } catch {
    return String(payload);
  }
}

function evaluateCondition(action, context) {
  const source = action.conditionSource || "last_output";
  let sourceValue = context.lastOutput || "";
  if (source === "ai_output") sourceValue = context.aiOutput || "";
  if (source === "agent_output") sourceValue = context.agentOutput || "";
  if (source === "http_body") sourceValue = context.httpBody || "";
  if (source === "trigger_payload") sourceValue = context.triggerPayloadText || "";

  const actual = String(sourceValue);
  const target = String(action.conditionValue || "");
  const operator = action.conditionOperator || "contains";

  if (operator === "not_empty") return actual.trim().length > 0;
  if (operator === "contains") return actual.toLowerCase().includes(target.toLowerCase());
  if (operator === "not_contains") return !actual.toLowerCase().includes(target.toLowerCase());
  if (operator === "equals") return actual.trim().toLowerCase() === target.trim().toLowerCase();
  if (operator === "not_equals") return actual.trim().toLowerCase() !== target.trim().toLowerCase();
  return false;
}

function stepRecipientLabel(action, context = {}) {
  if (action.type === "email" && action.recipientFileName) return `${(action.recipientEmails || []).length} recipients`;
  if (action.type === "email") return renderVariables(action.recipientEmail || "", context).trim();
  if (action.type === "sms") return renderVariables(action.recipientPhone || "", context).trim();
  if (action.type === "call") return renderVariables(action.recipientPhone || "", context).trim();
  if (action.type === "ai") return action.aiMode || "summarize";
  if (action.type === "agent") return action.agentModel || "default model";
  if (action.type === "http") return `${action.httpMethod || "GET"} ${action.httpUrl || ""}`.trim();
  if (action.type === "condition") return `${action.conditionSource || "last_output"} ${action.conditionOperator || "contains"}`;
  if (action.type === "delay") return `${action.delaySeconds || 5}s wait`;
  if (action.type === "table") return `${action.tableOperation || "read"} ${action.tableSlug || "table"}`;
  if (action.type === "value") return `${action.valueOperation || "set"} ${action.valueKey || "value"}`;
  return action.type;
}

async function runSingleAction(workflow, action, { triggerType, runAt, context, dataOwnerId = workflow.owner }) {
  if (triggerType === "scheduled" && sameInstant(action.lastAttemptedFor, workflow.triggerAt)) {
    return { skipped: true, haltFlow: false };
  }

  const startedAt = Date.now();
  if (triggerType === "scheduled") {
    action.lastAttemptedFor = workflow.triggerAt;
  }
  action.executionStatus = "Processing";
  action.executionError = "";
  action.lastOutput = "";
  await workflow.save();

  // Voice calls require an explicitly configured LiveKit SIP trunk.
  if (action.type === "call") {
    const recipientPhone = renderVariables(action.recipientPhone || "", context).trim();
    if (!/^\+[1-9]\d{7,14}$/.test(recipientPhone)) {
      const errorMessage = "The rendered call number is invalid. Use an international number such as +14155552671.";
      action.executionStatus = "Failed";
      action.executionError = errorMessage;
      const durationMs = Date.now() - startedAt;
      await workflow.save();
      await ExecutionHistory.create({
        workflow: workflow._id,
        owner: workflow.owner,
        workspace: workflow.workspace,
        actionId: action._id,
        actionType: "call",
        triggerType,
        recipient: recipientPhone,
        status: "Failed",
        scheduledFor: runAt,
        durationMs,
        error: errorMessage,
      });
      return {
        skipped: false,
        haltFlow: true,
        result: { actionId: String(action._id), type: "call", recipient: recipientPhone, status: "Failed", durationMs, error: errorMessage },
      };
    }
    try {
      const dispatch = await dispatchVoiceCall(action, context);
      action.executionStatus = "Completed";
      action.lastOutput = `Voice call dispatched to room ${dispatch.room}.`;
      context.lastOutput = action.lastOutput;
    } catch (error) {
      action.executionStatus = "Failed";
      action.executionError = error.message;
    }
    const durationMs = Date.now() - startedAt;
    await workflow.save();
    await ExecutionHistory.create({
      workflow: workflow._id,
      owner: workflow.owner,
      workspace: workflow.workspace,
      actionId: action._id,
      actionType: "call",
      triggerType,
      recipient: recipientPhone,
      status: action.executionStatus,
      output: action.lastOutput || "",
      error: action.executionError,
      scheduledFor: runAt,
      durationMs,
    });
    return {
      skipped: false,
      haltFlow: action.executionStatus === "Failed",
      result: {
        actionId: String(action._id),
        type: "call",
        recipient: recipientPhone,
        status: action.executionStatus,
        output: action.lastOutput || "",
        error: action.executionError,
        durationMs,
      },
    };
  }

  let outputText = "";
  let haltFlow = false;
  let toolTrace = [];
  let emailBatchJobId = null;

  try {
    if (action.type === "email") {
      if (!isEmailConfigured()) {
        throw new Error("Email is not configured. Add the SMTP settings to the backend environment.");
      }
      if (action.recipientFileName) {
        const recipientEmails = Array.isArray(action.recipientEmails) ? action.recipientEmails : [];
        if (!recipientEmails.length || recipientEmails.length > 5000) throw new Error("The bulk email recipient list is empty or exceeds the 5,000 address limit.");
        const rowByEmail = new Map((action.recipientRows || []).map((row) => [String(row.email || "").toLowerCase(), row]));
        const job = await EmailBatchJob.create({
          workflow: workflow._id,
          owner: workflow.owner,
          workspace: workflow.workspace,
          actionId: action._id,
          triggerType,
          scheduledFor: runAt,
          subject: renderVariablesForRecipient(action.subject || `AutoFlowAI: ${workflow.name}`, context),
          message: renderVariablesForRecipient(action.message, context),
          forceSend: action.forceSend,
          recipients: recipientEmails.map((email) => {
            const row = rowByEmail.get(String(email).toLowerCase()) || {};
            return { email, name: row.name || "", fields: row.fields || {}, status: "Pending" };
          }),
          status: "Queued",
        });
        emailBatchJobId = job._id;
        outputText = `Queued ${recipientEmails.length} individual emails. Invalid and duplicate file rows were skipped during import.`;
        action.lastOutput = outputText;
        action.executionStatus = "Queued";
        context.lastOutput = outputText;
      } else {
        assertEmailVariablesResolved(action, context);
      const renderedAction = {
        ...action.toObject(),
        recipientEmail: renderVariables(action.recipientEmail || "", context).trim(),
        subject: renderVariables(action.subject, context),
        message: renderVariables(action.message, context),
      };
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(renderedAction.recipientEmail)) {
        throw new Error("The rendered email address is invalid. Check the recipient or variable value.");
      }
      await sendEmailAction(renderedAction, workflow);
      action.executionStatus = "Sent";
      }
    } else if (action.type === "sms") {
      const renderedAction = {
        ...action.toObject(),
        recipientPhone: renderVariables(action.recipientPhone || "", context).trim(),
        smsTemplateId: renderVariables(action.smsTemplateId || "", context).trim(),
      };
      await sendSmsAction(renderedAction, { context });
      outputText = `SMS accepted by MSG91 for ${renderedAction.recipientPhone}.`;
      action.lastOutput = outputText;
      action.executionStatus = "Sent";
    } else if (action.type === "ai") {
      outputText = await runAiAction(action, context);
      action.lastOutput = outputText;
      action.executionStatus = "Completed";
      context.aiOutput = outputText;
      context.lastOutput = outputText;
    } else if (action.type === "agent") {
      const agentResult = await runAgentAction(action, context, {
        ownerId: dataOwnerId,
        workspaceId: workflow.workspace,
        workflowId: workflow._id,
      });
      outputText = agentResult.output;
      toolTrace = agentResult.trace || [];
      action.lastOutput = outputText;
      action.executionStatus = "Completed";
      context.agentOutput = outputText;
      context.lastOutput = outputText;
    } else if (action.type === "http") {
      const response = await runHttpAction(action, context);
      outputText = response.body || `HTTP ${response.status} OK`;
      action.lastOutput = outputText;
      action.executionStatus = "Completed";
      context.httpStatus = String(response.status);
      context.httpBody = response.body;
      context.lastOutput = response.body;
    } else if (action.type === "condition") {
      const matched = evaluateCondition({
        ...action.toObject(),
        conditionValue: renderVariables(action.conditionValue || "", context),
      }, context);
      if (matched) {
        outputText = "Condition matched — continuing workflow.";
        action.lastOutput = outputText;
        action.executionStatus = "Completed";
      } else {
        outputText = "Condition did not match — stopped remaining steps.";
        action.lastOutput = outputText;
        action.executionStatus = "Skipped";
        haltFlow = true;
      }
    } else if (action.type === "delay") {
      const seconds = Math.min(Math.max(Number(action.delaySeconds || 5), 1), 300);
      await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
      outputText = `Waited ${seconds} second${seconds === 1 ? "" : "s"}.`;
      action.lastOutput = outputText;
      action.executionStatus = "Completed";
    } else if (action.type === "sheet") {
      if (!dataOwnerId) throw new Error("Spreadsheet steps can only run when the workflow owner runs the workflow.");
      const result = await saveSpreadsheet(action, context, dataOwnerId, workflow.workspace, workflow._id);
      outputText = result.output;
      action.lastOutput = outputText;
      action.executionStatus = "Completed";
      context.lastOutput = outputText;
    } else if (action.type === "table") {
      if (!dataOwnerId) throw new Error("Personal Data Table steps can only run when the workflow owner runs the workflow.");
      const tableResult = await runTableAction(action, dataOwnerId, context);
      outputText = tableResult.output;
      action.lastOutput = outputText;
      action.executionStatus = "Completed";
      context.lastOutput = outputText;
    } else if (action.type === "value") {
      if (!dataOwnerId) throw new Error("Stored Value steps can only run when the workflow owner runs the workflow.");
      const valueResult = await runValueAction(action, { ownerId: dataOwnerId, workspaceId: workflow.workspace, context });
      outputText = valueResult.output;
      action.lastOutput = outputText;
      action.executionStatus = "Completed";
      context.lastOutput = outputText;
    }
  } catch (error) {
    action.executionStatus = "Failed";
    action.executionError = error.message;
    haltFlow = true;
    console.error(`Could not run ${action.type} action for "${workflow.name}": ${error.message}`);
  }

  const durationMs = Date.now() - startedAt;
  const recipientLabel = stepRecipientLabel(action, context);

  await workflow.save();
  const historyEntry = await ExecutionHistory.create({
    workflow: workflow._id,
    owner: workflow.owner,
    workspace: workflow.workspace,
    actionId: action._id,
    ...(emailBatchJobId ? { emailBatchJob: emailBatchJobId } : {}),
    actionType: action.type,
    triggerType,
    recipient: recipientLabel,
    status: action.executionStatus,
    scheduledFor: runAt,
    durationMs,
    output: outputText,
    error: action.executionError,
    ...(action.type === "agent" ? { toolTrace } : {}),
  });
  if (emailBatchJobId) await EmailBatchJob.updateOne({ _id: emailBatchJobId }, { $set: { executionHistory: historyEntry._id } });

  return {
    skipped: false,
    haltFlow,
    result: {
      actionId: String(action._id),
      type: action.type,
      recipient: recipientLabel,
      status: action.executionStatus,
      durationMs,
      output: outputText,
      error: action.executionError,
      ...(emailBatchJobId ? { emailBatchJobId: String(emailBatchJobId) } : {}),
      ...(toolTrace.length ? { toolTrace } : {}),
    },
  };
}

async function executeWorkflowUnlocked(workflow, {
  triggerType = "scheduled",
  runAt = new Date(),
  triggerPayload = null,
  triggerMessage = null,
  triggerSessionId = null,
  blockPersonalData = false,
} = {}) {
  const results = [];
  // Non-owner workspace admins may run shared workflows, but those runs must
  // never resolve the owner's private credentials, variables, or tables.
  const dataOwnerId = blockPersonalData ? null : workflow.owner;
  const personalContext = await loadPersonalContext(dataOwnerId);
  const payloadObject = triggerPayload && typeof triggerPayload === "object" && !Array.isArray(triggerPayload) ? triggerPayload : null;
  const resolvedMessage = triggerMessage !== null && triggerMessage !== undefined
    ? String(triggerMessage)
    : typeof triggerPayload === "string"
      ? triggerPayload
      : typeof payloadObject?.message === "string" ? payloadObject.message : "";
  const resolvedSessionId = triggerSessionId !== null && triggerSessionId !== undefined
    ? String(triggerSessionId)
    : typeof payloadObject?.sessionId === "string" ? payloadObject.sessionId : "";
  const context = {
    triggerType,
    triggerPayloadText: serializePayload(triggerPayload),
    triggerMessage: resolvedMessage,
    triggerSessionId: resolvedSessionId,
    aiOutput: "",
    agentOutput: "",
    httpBody: "",
    httpStatus: "",
    lastOutput: "",
    workflowName: workflow.name,
    ownerId: dataOwnerId,
    workspaceId: workflow.workspace,
    values: {},
    ...personalContext,
  };

  if (workflow.actions?.length) {
    for (let actionIndex = 0; actionIndex < workflow.actions.length; actionIndex += 1) {
      const action = workflow.actions[actionIndex];
      const outcome = await runSingleAction(workflow, action, { triggerType, runAt, context, dataOwnerId });
      if (!outcome.skipped && outcome.result) {
        results.push(outcome.result);
      }
      if (outcome.haltFlow) {
        const reason = outcome.result?.status === "Failed"
          ? "Not run because an earlier step failed."
          : "Not run because an earlier condition did not match.";
        const skippedActions = workflow.actions.slice(actionIndex + 1);
        for (const skippedAction of skippedActions) {
          if (triggerType === "scheduled") skippedAction.lastAttemptedFor = workflow.triggerAt;
          skippedAction.executionStatus = "Skipped";
          skippedAction.executionError = reason;
          await ExecutionHistory.create({
            workflow: workflow._id,
            owner: workflow.owner,
            workspace: workflow.workspace,
            actionId: skippedAction._id,
            actionType: skippedAction.type,
            triggerType,
            recipient: stepRecipientLabel(skippedAction, context),
            status: "Skipped",
            scheduledFor: runAt,
            output: reason,
            error: "",
          });
          results.push({
            actionId: String(skippedAction._id),
            type: skippedAction.type,
            recipient: stepRecipientLabel(skippedAction, context),
            status: "Skipped",
            durationMs: 0,
            output: reason,
            error: "",
          });
        }
        if (skippedActions.length) await workflow.save();
        break;
      }
    }
  } else if (workflow.notificationEmail && (triggerType === "manual" || !workflow.emailSentAt)) {
    const startedAt = Date.now();
    if (!isEmailConfigured()) {
      const errorMessage = "Email is not configured. Add the SMTP settings to the backend environment.";
      const durationMs = Date.now() - startedAt;
      await ExecutionHistory.create({
        workflow: workflow._id,
        owner: workflow.owner,
        workspace: workflow.workspace,
        actionType: "email",
        triggerType,
        recipient: workflow.notificationEmail,
        status: "Failed",
        scheduledFor: runAt,
        durationMs,
        error: errorMessage,
      });
      results.push({ type: "email", recipient: workflow.notificationEmail, status: "Failed", durationMs, error: errorMessage });
    } else {
      try {
        await sendWorkflowReminder(workflow);
        if (triggerType === "scheduled") {
          workflow.emailSentAt = new Date();
        }
        const durationMs = Date.now() - startedAt;
        await ExecutionHistory.create({
          workflow: workflow._id,
          owner: workflow.owner,
          workspace: workflow.workspace,
          actionType: "email",
          triggerType,
          recipient: workflow.notificationEmail,
          status: "Sent",
          scheduledFor: runAt,
          durationMs,
        });
        results.push({ type: "email", recipient: workflow.notificationEmail, status: "Sent", durationMs });
      } catch (error) {
        const durationMs = Date.now() - startedAt;
        await ExecutionHistory.create({
          workflow: workflow._id,
          owner: workflow.owner,
          workspace: workflow.workspace,
          actionType: "email",
          triggerType,
          recipient: workflow.notificationEmail,
          status: "Failed",
          scheduledFor: runAt,
          durationMs,
          error: error.message,
        });
        results.push({ type: "email", recipient: workflow.notificationEmail, status: "Failed", durationMs, error: error.message });
      }
    }
  }

  workflow.lastRunAt = new Date();
  if (triggerType === "scheduled") workflow.lastScheduledFor = runAt;
  await workflow.save();

  return { results, summaryOutput: context.agentOutput || context.aiOutput || context.lastOutput };
}

async function acquireWorkflowExecutionLock(workflowId) {
  const token = crypto.randomUUID();
  const now = new Date();
  try {
    await WorkflowExecutionLock.findOneAndUpdate(
      { _id: workflowId, $or: [{ expiresAt: { $lte: now } }, { expiresAt: { $exists: false } }] },
      { $set: { token, expiresAt: new Date(now.getTime() + 60000) } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
  } catch (error) {
    if (error.code === 11000) {
      const busyError = new Error("This workflow is already running. Wait for the current run to finish.");
      busyError.status = 409;
      busyError.code = "WORKFLOW_ALREADY_RUNNING";
      throw busyError;
    }
    throw error;
  }

  const heartbeat = setInterval(() => {
    WorkflowExecutionLock.updateOne(
      { _id: workflowId, token },
      { $set: { expiresAt: new Date(Date.now() + 60000) } }
    ).catch((error) => console.error(`Could not renew workflow execution lock: ${error.message}`));
  }, 15000);
  heartbeat.unref?.();
  return { token, heartbeat };
}

async function releaseWorkflowExecutionLock(workflowId, lock) {
  clearInterval(lock.heartbeat);
  await WorkflowExecutionLock.deleteOne({ _id: workflowId, token: lock.token });
}

async function executeWorkflow(workflow, options = {}) {
  const lock = await acquireWorkflowExecutionLock(workflow._id);
  try {
    const result = await executeWorkflowUnlocked(workflow, options);
    if (typeof options.onComplete === "function") await options.onComplete(result);
    return result;
  } finally {
    try { await releaseWorkflowExecutionLock(workflow._id, lock); }
    catch (error) { console.error(`Could not release workflow execution lock: ${error.message}`); }
  }
}

module.exports = { executeWorkflow, evaluateCondition, acquireWorkflowExecutionLock, releaseWorkflowExecutionLock };
