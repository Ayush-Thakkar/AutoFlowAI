const ExecutionHistory = require("../models/ExecutionHistory");
const { isEmailConfigured, sendWorkflowReminder, sendEmailAction } = require("./emailService");
const { runAiAction, renderVariables } = require("./aiService");
const { runHttpAction } = require("./httpActionService");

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

function stepRecipientLabel(action) {
  if (action.type === "email") return action.recipientEmail;
  if (action.type === "call") return action.recipientPhone;
  if (action.type === "ai") return action.aiMode || "summarize";
  if (action.type === "http") return `${action.httpMethod || "POST"} ${action.httpUrl || ""}`.trim();
  if (action.type === "condition") return `${action.conditionSource || "last_output"} ${action.conditionOperator || "contains"}`;
  if (action.type === "delay") return `${action.delaySeconds || 5}s wait`;
  return action.type;
}

async function runSingleAction(workflow, action, { triggerType, runAt, context }) {
  if (triggerType === "scheduled" && sameInstant(action.lastAttemptedFor, workflow.triggerAt)) {
    return { skipped: true, haltFlow: false };
  }

  const startedAt = Date.now();
  if (triggerType === "scheduled") {
    action.lastAttemptedFor = workflow.triggerAt;
  }
  action.executionStatus = action.type === "call" ? "Ready" : "Processing";
  action.executionError = "";
  await workflow.save();

  // The local Windows companion watches for Ready call actions and opens the
  // tel: handler on the user's computer. The server never places the call.
  if (action.type === "call") {
    const durationMs = Date.now() - startedAt;
    await ExecutionHistory.create({
      workflow: workflow._id,
      owner: workflow.owner,
      workspace: workflow.workspace,
      actionId: action._id,
      actionType: "call",
      triggerType,
      recipient: action.recipientPhone,
      status: "Ready",
      scheduledFor: runAt,
      durationMs,
    });
    return {
      skipped: false,
      haltFlow: false,
      result: {
        actionId: String(action._id),
        type: "call",
        recipient: action.recipientPhone,
        status: "Ready",
        durationMs,
      },
    };
  }

  let outputText = "";
  let haltFlow = false;

  try {
    if (action.type === "email") {
      if (!isEmailConfigured()) {
        throw new Error("Email is not configured. Add the SMTP settings to the backend environment.");
      }
      const renderedAction = {
        ...action.toObject(),
        subject: renderVariables(action.subject, context),
        message: renderVariables(action.message, context),
      };
      await sendEmailAction(renderedAction, workflow);
      action.executionStatus = "Sent";
    } else if (action.type === "ai") {
      outputText = await runAiAction(action, context);
      action.lastOutput = outputText;
      action.executionStatus = "Completed";
      context.aiOutput = outputText;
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
      const matched = evaluateCondition(action, context);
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
    }
  } catch (error) {
    action.executionStatus = "Failed";
    action.executionError = error.message;
    console.error(`Could not run ${action.type} action for "${workflow.name}": ${error.message}`);
  }

  const durationMs = Date.now() - startedAt;
  const recipientLabel = stepRecipientLabel(action);

  await workflow.save();
  await ExecutionHistory.create({
    workflow: workflow._id,
    owner: workflow.owner,
    workspace: workflow.workspace,
    actionId: action._id,
    actionType: action.type,
    triggerType,
    recipient: recipientLabel,
    status: action.executionStatus,
    scheduledFor: runAt,
    durationMs,
    output: outputText,
    error: action.executionError,
  });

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
    },
  };
}

async function executeWorkflow(workflow, { triggerType = "scheduled", runAt = new Date(), triggerPayload = null } = {}) {
  const results = [];
  const context = {
    triggerType,
    triggerPayloadText: serializePayload(triggerPayload),
    aiOutput: "",
    httpBody: "",
    httpStatus: "",
    lastOutput: "",
    workflowName: workflow.name,
  };

  if (workflow.actions?.length) {
    for (const action of workflow.actions) {
      const outcome = await runSingleAction(workflow, action, { triggerType, runAt, context });
      if (!outcome.skipped && outcome.result) {
        results.push(outcome.result);
      }
      if (outcome.haltFlow) {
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
  await workflow.save();

  return { results, summaryOutput: context.aiOutput || context.lastOutput };
}

module.exports = { executeWorkflow };
