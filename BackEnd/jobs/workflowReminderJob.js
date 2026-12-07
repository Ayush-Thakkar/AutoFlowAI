const Workflow = require("../models/Workflow");
const { isEmailConfigured, sendWorkflowReminder, sendEmailAction } = require("../services/emailService");

let checkInProgress = false;

function sameInstant(first, second) {
  return first && second && new Date(first).getTime() === new Date(second).getTime();
}

async function runAction(workflow, action) {
  if (sameInstant(action.lastAttemptedFor, workflow.triggerAt)) return;

  action.lastAttemptedFor = workflow.triggerAt;
  action.executionStatus = action.type === "call" ? "Ready" : "Processing";
  action.executionError = "";
  await workflow.save();

  // The local Windows companion watches for Ready actions and opens the
  // tel: handler on the user's computer. The server never places the call.
  if (action.type === "call") return;

  try {
    if (action.type === "email") {
      if (!isEmailConfigured()) throw new Error("Email is not configured. Add the SMTP settings to the backend environment.");
      await sendEmailAction(action, workflow);
    }

    action.executionStatus = "Sent";
  } catch (error) {
    action.executionStatus = "Failed";
    action.executionError = error.message;
    console.error(`Could not run ${action.type} action for "${workflow.name}": ${error.message}`);
  }

  await workflow.save();
}

async function processWorkflow(workflow) {
  if (workflow.actions?.length) {
    for (const action of workflow.actions) {
      await runAction(workflow, action);
    }
    return;
  }

  // Compatibility for email reminders saved before actions were introduced.
  if (workflow.notificationEmail && !workflow.emailSentAt && isEmailConfigured()) {
    try {
      await sendWorkflowReminder(workflow);
      workflow.emailSentAt = new Date();
      await workflow.save();
      console.log(`Sent legacy reminder email for workflow "${workflow.name}"`);
    } catch (error) {
      console.error(`Could not send legacy reminder for "${workflow.name}": ${error.message}`);
    }
  }
}

async function checkDueWorkflowReminders() {
  if (checkInProgress) return;
  checkInProgress = true;
  try {
    const dueWorkflows = await Workflow.find({
      status: "Active",
      triggerAt: { $lte: new Date() },
      $or: [
        { "actions.0": { $exists: true } },
        { notificationEmail: { $ne: "" }, emailSentAt: null },
      ],
    });

    for (const workflow of dueWorkflows) {
      await processWorkflow(workflow);
    }
  } catch (error) {
    console.error(`Could not check due workflow actions: ${error.message}`);
  } finally {
    checkInProgress = false;
  }
}

function startWorkflowReminderJob() {
  if (!isEmailConfigured()) {
    console.warn("Email actions are off. Configure SMTP settings to enable them.");
  }
  const configuredInterval = Number(process.env.EMAIL_CHECK_INTERVAL_MS || 60000);
  const interval = Number.isFinite(configuredInterval) ? Math.max(configuredInterval, 5000) : 60000;
  checkDueWorkflowReminders();
  setInterval(checkDueWorkflowReminders, interval);
}

module.exports = { startWorkflowReminderJob, checkDueWorkflowReminders, processWorkflow };
