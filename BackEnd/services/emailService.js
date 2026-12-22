const nodemailer = require("nodemailer");
const { findUnresolvedVariables } = require("./aiService");

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function markdownInline(value) {
  return escapeHtml(value)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>");
}

function markdownToHtml(markdown) {
  const blocks = String(markdown || "").trim().split(/\n\s*\n/).filter(Boolean);
  return blocks.map((block) => {
    const lines = block.split(/\r?\n/);
    if (lines.every((line) => /^\s*[-*]\s+/.test(line))) {
      return `<ul>${lines.map((line) => `<li>${markdownInline(line.replace(/^\s*[-*]\s+/, ""))}</li>`).join("")}</ul>`;
    }
    return `<p>${lines.map(markdownInline).join("<br>")}</p>`;
  }).join("\n");
}

function markdownToPlainText(markdown) {
  return String(markdown || "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1");
}

function isEmailConfigured() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

function createEmailTransporter({ pool = false, maxConnections = 5 } = {}) {
  if (!isEmailConfigured()) throw new Error("Email is not configured. Add the SMTP settings to the backend environment.");
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === "true",
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    ...(pool ? { pool: true, maxConnections, maxMessages: 100 } : {}),
  });
}

async function sendWorkflowReminder(workflow) {
  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === "true",
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });

  await transporter.sendMail({
    from: process.env.EMAIL_FROM || process.env.SMTP_USER,
    to: workflow.notificationEmail,
    subject: `AutoFlow AI reminder: ${workflow.name}`,
    text: [
      `Your workflow "${workflow.name}" is due.`,
      workflow.description ? `\n${workflow.description}` : "",
      "\nThis reminder was sent by AutoFlow AI.",
    ].join(""),
  });
}

function unresolvedReferenceError(unresolved, fieldLabel = "") {
  const listed = unresolved.length === 1
    ? unresolved[0]
    : `${unresolved.slice(0, -1).join(", ")} and ${unresolved[unresolved.length - 1]}`;
  const field = fieldLabel ? ` (${fieldLabel})` : "";
  const suggestion = fieldLabel
    ? "Check the recipient value or referenced data; Force send cannot bypass an unresolved recipient."
    : "Check the previous steps or referenced data, or enable Force send on this Email step to send it anyway.";
  const error = new Error(
    `Email was not sent because ${listed}${field} could not be resolved to a non-empty value. ${suggestion}`
  );
  error.status = 400;
  return error;
}

function assertEmailVariablesResolved(action, context = {}) {
  const unresolvedRecipient = findUnresolvedVariables(action.recipientEmail, context);
  if (unresolvedRecipient.length) {
    throw unresolvedReferenceError(unresolvedRecipient, "recipient email");
  }
  if (action.forceSend) return;
  const unresolved = findUnresolvedVariables([
    action.subject,
    action.message,
  ], context);
  if (unresolved.length) throw unresolvedReferenceError(unresolved);
}

async function sendEmailAction(action, workflow) {
  const transporter = createEmailTransporter();

  const message = String(action.message || "");
  await transporter.sendMail({
    from: process.env.EMAIL_FROM || process.env.SMTP_USER,
    to: action.recipientEmail,
    subject: action.subject || `AutoFlowAI: ${workflow.name}`,
    text: markdownToPlainText(message),
    html: `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6;color:#252631">${markdownToHtml(message)}</div>`,
  });
}

async function sendPartnerInvite({ email, ownerName, role, appUrl }) {
  if (!isEmailConfigured()) throw new Error("Email invitations require SMTP settings in the backend environment.");
  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === "true",
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
  await transporter.sendMail({
    from: process.env.EMAIL_FROM || process.env.SMTP_USER,
    to: email,
    subject: `${ownerName} invited you to AutoFlowAI`,
    text: `${ownerName} invited you to collaborate on AutoFlowAI as a ${role}.\n\nOpen AutoFlowAI at ${appUrl} and sign in with this email address. Then open Settings > Notifications to accept or reject the invitation. If you do not have an account yet, create one with this email address first.\n\nThis invitation expires in 7 days.`,
  });
}

async function sendPartnerAccepted({ email, partnerName }) {
  if (!isEmailConfigured()) return;
  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === "true",
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
  await transporter.sendMail({
    from: process.env.EMAIL_FROM || process.env.SMTP_USER,
    to: email,
    subject: "AutoFlowAI invitation accepted",
    text: `${partnerName} accepted your AutoFlowAI invitation and can access shared workflows.`,
  });
}

module.exports = { isEmailConfigured, createEmailTransporter, assertEmailVariablesResolved, sendWorkflowReminder, sendEmailAction, sendPartnerInvite, sendPartnerAccepted, markdownToHtml, markdownToPlainText };
