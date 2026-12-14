const ExecutionHistory = require("../models/ExecutionHistory");
const { isEmailConfigured, sendWorkflowReminder, sendEmailAction } = require("./emailService");
const { runAiAction } = require("./aiService");

function sameInstant(first, second) {
  return first && second && new Date(first).getTime() === new Date(second).getTime();
}

function applyTemplate(text, aiOutput) {
  if (!text) return "";
  return String(text).replaceAll("{{ai_output}}", aiOutput || "");
}

async function runSingleAction(workflow, action, { triggerType, runAt, latestAiOutput }) {
  if (triggerType === "scheduled" && sameInstant(action.lastAttemptedFor, workflow.triggerAt)) {
    return { skipped: true, aiOutput: latestAiOutput };
  }

  if (triggerType === "scheduled") {
    action.lastAttemptedFor = workflow.triggerAt;
  }
  action.executionStatus = action.type === "call" ? "Ready" : "Processing";
  action.executionError = "";
  await workflow.save();

  // The local Windows companion watches for Ready call actions and opens the
  // tel: handler on the user's computer. The server never places the call.
  if (action.type === "call") {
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
    });
    return {
      skipped: false,
      aiOutput: latestAiOutput,
      result: {
        actionId: String(action._id),
        type: "call",
        recipient: action.recipientPhone,
        status: "Ready",
      },
    };
  }

  let outputText = "";
  let nextAiOutput = latestAiOutput;

  try {
    if (action.type === "email") {
      if (!isEmailConfigured()) {
        throw new Error("Email is not configured. Add the SMTP settings to the backend environment.");
      }
      const renderedAction = {
        ...action.toObject(),
        subject: applyTemplate(action.subject, latestAiOutput),
        message: applyTemplate(action.message, latestAiOutput),
      };
      await sendEmailAction(renderedAction, workflow);
      action.executionStatus = "Sent";
    } else if (action.type === "ai") {
      outputText = await runAiAction(action, latestAiOutput);
      action.lastOutput = outputText;
      action.executionStatus = "Completed";
      nextAiOutput = outputText;
    }
  } catch (error) {
    action.executionStatus = "Failed";
    action.executionError = error.message;
    console.error(`Could not run ${action.type} action for "${workflow.name}": ${error.message}`);
  }

  await workflow.save();
  await ExecutionHistory.create({
    workflow: workflow._id,
    owner: workflow.owner,
    workspace: workflow.workspace,
    actionId: action._id,
    actionType: action.type,
    triggerType,
    recipient: action.type === "email" ? action.recipientEmail : action.aiMode || "summarize",
    status: action.executionStatus,
    scheduledFor: runAt,
    output: outputText,
    error: action.executionError,
  });

  return {
    skipped: false,
    aiOutput: nextAiOutput,
    result: {
      actionId: String(action._id),
      type: action.type,
      recipient: action.type === "email" ? action.recipientEmail : action.aiMode || "summarize",
      status: action.executionStatus,
      output: outputText,
      error: action.executionError,
    },
  };
}

async function executeWorkflow(workflow, { triggerType = "scheduled", runAt = new Date() } = {}) {
  const results = [];
  let latestAiOutput = "";

  if (workflow.actions?.length) {
    for (const action of workflow.actions) {
      const outcome = await runSingleAction(workflow, action, { triggerType, runAt, latestAiOutput });
      latestAiOutput = outcome.aiOutput;
      if (!outcome.skipped && outcome.result) {
        results.push(outcome.result);
      }
    }
  } else if (workflow.notificationEmail && (triggerType === "manual" || !workflow.emailSentAt)) {
    if (!isEmailConfigured()) {
      const errorMessage = "Email is not configured. Add the SMTP settings to the backend environment.";
      await ExecutionHistory.create({
        workflow: workflow._id,
        owner: workflow.owner,
        workspace: workflow.workspace,
        actionType: "email",
        triggerType,
        recipient: workflow.notificationEmail,
        status: "Failed",
        scheduledFor: runAt,
        error: errorMessage,
      });
      results.push({ type: "email", recipient: workflow.notificationEmail, status: "Failed", error: errorMessage });
    } else {
      try {
        await sendWorkflowReminder(workflow);
        if (triggerType === "scheduled") {
          workflow.emailSentAt = new Date();
        }
        await ExecutionHistory.create({
          workflow: workflow._id,
          owner: workflow.owner,
          workspace: workflow.workspace,
          actionType: "email",
          triggerType,
          recipient: workflow.notificationEmail,
          status: "Sent",
          scheduledFor: runAt,
        });
        results.push({ type: "email", recipient: workflow.notificationEmail, status: "Sent" });
      } catch (error) {
        await ExecutionHistory.create({
          workflow: workflow._id,
          owner: workflow.owner,
          workspace: workflow.workspace,
          actionType: "email",
          triggerType,
          recipient: workflow.notificationEmail,
          status: "Failed",
          scheduledFor: runAt,
          error: error.message,
        });
        results.push({ type: "email", recipient: workflow.notificationEmail, status: "Failed", error: error.message });
      }
    }
  }

  workflow.lastRunAt = new Date();
  await workflow.save();

  return { results, summaryOutput: latestAiOutput };
}

module.exports = { executeWorkflow };
