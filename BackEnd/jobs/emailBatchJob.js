const EmailBatchJob = require("../models/EmailBatchJob");
const ExecutionHistory = require("../models/ExecutionHistory");
const Workflow = require("../models/Workflow");
const { isEmailConfigured, createEmailTransporter, markdownToHtml, markdownToPlainText } = require("../services/emailService");
const { renderVariables, findUnresolvedVariables } = require("../services/aiService");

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
    const concurrency = Math.min(Math.max(Number(process.env.BULK_EMAIL_CONCURRENCY || 20), 1), 50);
    transporter = createEmailTransporter({ pool: true, maxConnections: concurrency });
    const from = process.env.EMAIL_FROM || process.env.SMTP_USER;
    const recipients = job.recipients.filter((recipient) => recipient.status !== "Sent");
    for (let index = 0; index < recipients.length; index += concurrency) {
      const batch = recipients.slice(index, index + concurrency);
      batch.forEach((recipient) => { recipient.status = "Processing"; });
      await job.save();
      await Promise.all(batch.map(async (recipient) => {
        try {
          const context = { recipient: { name: recipient.name || "", email: recipient.email, fields: recipient.fields || {} } };
          const subject = renderVariables(job.subject, context);
          const message = renderVariables(job.message, context);
          const unresolved = findUnresolvedVariables([subject, message], context);
          if (unresolved.length && !job.forceSend) throw new Error(`Missing recipient data for ${unresolved.join(", ")}.`);
          const info = await transporter.sendMail({
            from,
            to: recipient.email,
            subject,
            text: markdownToPlainText(message),
            html: `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6;color:#252631">${markdownToHtml(message)}</div>`,
          });
          const wasRejected = (info.rejected || []).some((address) => String(address).toLowerCase() === recipient.email.toLowerCase());
          if (wasRejected || !(info.accepted || []).length) throw new Error(info.response || "SMTP did not accept this recipient.");
          recipient.status = "Sent";
          recipient.sentAt = new Date();
          recipient.error = "";
        } catch (error) {
          recipient.status = "Failed";
          recipient.error = String(error.message || "SMTP send failed.").slice(0, 500);
        }
      }));
      await job.save();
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
