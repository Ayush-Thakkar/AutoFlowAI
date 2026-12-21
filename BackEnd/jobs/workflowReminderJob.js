const Workflow = require("../models/Workflow");
const { isEmailConfigured } = require("../services/emailService");
const { executeWorkflow } = require("../services/workflowExecutionService");

let checkInProgress = false;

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
  await executeWorkflow(workflow, {
    triggerType: "scheduled",
    runAt: workflow.triggerAt,
    onComplete: async () => {
      if (!["daily", "weekly", "monthly"].includes(workflow.recurrence)) return;
      let next = nextOccurrence(workflow.triggerAt, workflow.recurrence, workflow.timeZone, workflow.recurrenceDayOfMonth);
      const now = new Date();
      while (next <= now) next = nextOccurrence(next, workflow.recurrence, workflow.timeZone, workflow.recurrenceDayOfMonth);
      workflow.triggerAt = next;
      workflow.lastScheduledFor = null;
      workflow.emailSentAt = null;
      for (const action of workflow.actions || []) {
        action.lastAttemptedFor = null;
        action.executionStatus = "Pending";
        action.executionError = "";
      }
      await workflow.save();
    },
  });
}

async function checkDueWorkflowReminders() {
  if (checkInProgress) return;
  checkInProgress = true;
  try {
    const dueWorkflows = await Workflow.find({
      status: "Active",
      triggerAt: { $lte: new Date() },
      $or: [
        { triggerMode: "schedule" },
        { triggerMode: { $exists: false } },
      ],
      $and: [{
        $or: [
          { "actions.0": { $exists: true } },
          { notificationEmail: { $ne: "" }, emailSentAt: null },
          { recurrence: { $in: ["daily", "weekly", "monthly"] } },
        ],
      }],
    });

    for (const workflow of dueWorkflows) {
      const alreadyRanOnce = workflow.recurrence === "once"
        && workflow.lastScheduledFor
        && new Date(workflow.lastScheduledFor).getTime() === new Date(workflow.triggerAt).getTime();
      if (alreadyRanOnce) continue;
      try {
        await processWorkflow(workflow);
      } catch (error) {
        if (error.code === "WORKFLOW_ALREADY_RUNNING") continue;
        console.error(`Could not run scheduled workflow "${workflow.name}": ${error.message}`);
      }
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
