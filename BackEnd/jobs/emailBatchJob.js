const EmailBatchJob = require("../models/EmailBatchJob");
const ExecutionHistory = require("../models/ExecutionHistory");
const Workflow = require("../models/Workflow");
const { isEmailConfigured, createEmailTransporter, markdownToHtml, markdownToPlainText } = require("../services/emailService");

let timer = null;
let processing = false;

async function finishJob(job) {
  job.failedCount = job.recipients.filter((recipient) => recipient.status === "Failed").length;
  job.sentCount = job.recipients.filter((recipient) => recipient.status === "Sent").length;
  job.status = job.failedCount === 0 ? "Sent" : job.sentCount > 0 ? "Partial" : "Failed";
  job.completedAt = new Date();
  await job.save();
  const failures = job.recipients.filter((recipient) => recipient.status === "Failed");
  const output = `Bulk email complete: ${job.sentCount} of ${job.recipients.length} sent; ${job.failedCount} failed.${failures.length ? `\nFailed addresses: ${failures.slice(0, 50).map((item) => `${item.email} (${item.error})`).join("; ")}${failures.length > 50 ? `; and ${failures.length - 50} more` : ""}` : ""}`;
  if (job.executionHistory) {
    await ExecutionHistory.findByIdAndUpdate(job.executionHistory, {
      $set: { status: job.status, output, error: job.failedCount ? `${job.failedCount} recipient(s) failed.` : "" },
    });
  }
  await Workflow.updateOne(
    { _id: job.workflow, "actions._id": job.actionId },
    { $set: {
      "actions.$.executionStatus": job.sentCount > 0 ? "Sent" : "Failed",
      "actions.$.executionError": job.failedCount ? `${job.failedCount} recipient(s) failed.` : "",
      "actions.$.lastOutput": output,
    } }
  );
}

async function processEmailBatch() {
  if (processing || !isEmailConfigured()) return;
  processing = true;
  let transporter;
  let activeJob;
  try {
    const job = await EmailBatchJob.findOneAndUpdate(
      { status: "Queued" },
      { $set: { status: "Processing", startedAt: new Date() } },
      { new: true, sort: { createdAt: 1 } }
    );
    if (!job) return;
    activeJob = job;
    transporter = createEmailTransporter();
    const from = process.env.EMAIL_FROM || process.env.SMTP_USER;
    const intervalMs = Math.min(Math.max(Number(process.env.BULK_EMAIL_INTERVAL_MS || 250), 0), 10000);
    for (let index = 0; index < job.recipients.length; index += 1) {
      const recipient = job.recipients[index];
      if (recipient.status === "Sent") continue;
      recipient.status = "Processing";
      await job.save();
      try {
        await transporter.sendMail({
          from,
          to: recipient.email,
          subject: job.subject,
          text: markdownToPlainText(job.message),
          html: `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6;color:#252631">${markdownToHtml(job.message)}</div>`,
        });
        recipient.status = "Sent";
        recipient.sentAt = new Date();
        recipient.error = "";
      } catch (error) {
        recipient.status = "Failed";
        recipient.error = String(error.message || "SMTP send failed.").slice(0, 500);
      }
      await job.save();
      if (intervalMs > 0 && index < job.recipients.length - 1) await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
    await finishJob(job);
  } catch (error) {
    console.error(`Bulk email worker error: ${error.message}`);
    if (activeJob) {
      activeJob.recipients.forEach((recipient) => { if (recipient.status === "Processing") recipient.status = "Pending"; });
      activeJob.status = "Queued";
      await activeJob.save().catch((saveError) => console.error(`Could not requeue bulk email: ${saveError.message}`));
    }
    if (transporter?.close) transporter.close();
  } finally {
    if (transporter?.close) transporter.close();
    processing = false;
  }
}

async function startEmailBatchJob() {
  await EmailBatchJob.updateMany({ status: "Processing" }, { $set: { status: "Queued" } });
  if (!timer) {
    timer = setInterval(processEmailBatch, 1000);
    timer.unref?.();
    processEmailBatch();
  }
}

module.exports = { startEmailBatchJob, processEmailBatch };
