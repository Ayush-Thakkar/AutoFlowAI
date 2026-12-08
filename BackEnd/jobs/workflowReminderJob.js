const Workflow = require("../models/Workflow");
const ExecutionHistory = require("../models/ExecutionHistory");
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
  if (action.type === "call") {
    await ExecutionHistory.create({
      workflow: workflow._id, owner: workflow.owner, workspace: workflow.workspace,
      actionId: action._id, actionType: "call", recipient: action.recipientPhone,
      status: "Ready", scheduledFor: workflow.triggerAt,
    });
    return;
  }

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
  await ExecutionHistory.create({
    workflow: workflow._id, owner: workflow.owner, workspace: workflow.workspace,
    actionId: action._id, actionType: "email", recipient: action.recipientEmail,
    status: action.executionStatus, scheduledFor: workflow.triggerAt,
    error: action.executionError,
  });
}

function getLocalParts(date, timeZone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  return Object.fromEntries(parts.map(({ type, value }) => [type, value]));
}

function localDateTimeToUtc(parts, timeZone) {
  const target = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second || 0));
  let guess = target;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const local = getLocalParts(new Date(guess), timeZone);
    const represented = Date.UTC(Number(local.year), Number(local.month) - 1, Number(local.day), Number(local.hour), Number(local.minute), Number(local.second));
    guess += target - represented;
  }
  return new Date(guess);
}

function nextOccurrence(triggerAt, recurrence, timeZone, recurrenceDayOfMonth) {
  const zone = timeZone || "UTC";
  const local = getLocalParts(triggerAt, zone);
  const day = new Date(Date.UTC(Number(local.year), Number(local.month) - 1, Number(local.day)));
  if (recurrence === "daily") day.setUTCDate(day.getUTCDate() + 1);
  if (recurrence === "weekly") day.setUTCDate(day.getUTCDate() + 7);
  if (recurrence === "monthly") {
    const originalDay = recurrenceDayOfMonth || day.getUTCDate();
    day.setUTCDate(1);
    day.setUTCMonth(day.getUTCMonth() + 1);
    const finalDay = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 0)).getUTCDate();
    day.setUTCDate(Math.min(originalDay, finalDay));
  }
  return localDateTimeToUtc({ ...local, year: day.getUTCFullYear(), month: day.getUTCMonth() + 1, day: day.getUTCDate() }, zone);
}

async function processWorkflow(workflow) {
  if (workflow.actions?.length) {
    for (const action of workflow.actions) {
      await runAction(workflow, action);
    }
  } else if (workflow.notificationEmail && !workflow.emailSentAt && isEmailConfigured()) {
    // Compatibility for email reminders saved before actions were introduced.
    try {
      await sendWorkflowReminder(workflow);
      workflow.emailSentAt = new Date();
      await workflow.save();
      await ExecutionHistory.create({ workflow: workflow._id, owner: workflow.owner, workspace: workflow.workspace, actionType: "email", recipient: workflow.notificationEmail, status: "Sent", scheduledFor: workflow.triggerAt });
      console.log(`Sent legacy reminder email for workflow "${workflow.name}"`);
    } catch (error) {
      await ExecutionHistory.create({ workflow: workflow._id, owner: workflow.owner, workspace: workflow.workspace, actionType: "email", recipient: workflow.notificationEmail, status: "Failed", scheduledFor: workflow.triggerAt, error: error.message });
      console.error(`Could not send legacy reminder for "${workflow.name}": ${error.message}`);
    }
  }

  if (["daily", "weekly", "monthly"].includes(workflow.recurrence)) {
    let next = nextOccurrence(workflow.triggerAt, workflow.recurrence, workflow.timeZone, workflow.recurrenceDayOfMonth);
    const now = new Date();
    while (next <= now) next = nextOccurrence(next, workflow.recurrence, workflow.timeZone, workflow.recurrenceDayOfMonth);
    workflow.triggerAt = next;
    workflow.emailSentAt = null;
    for (const action of workflow.actions || []) {
      action.lastAttemptedFor = null;
      action.executionStatus = "Pending";
      action.executionError = "";
    }
    await workflow.save();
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
        { recurrence: { $in: ["daily", "weekly", "monthly"] } },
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

module.exports = { startWorkflowReminderJob, checkDueWorkflowReminders, processWorkflow, nextOccurrence };
