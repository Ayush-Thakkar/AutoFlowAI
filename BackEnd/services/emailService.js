const nodemailer = require("nodemailer");

function isEmailConfigured() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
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

async function sendEmailAction(action, workflow) {
  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === "true",
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });

  await transporter.sendMail({
    from: process.env.EMAIL_FROM || process.env.SMTP_USER,
    to: action.recipientEmail,
    subject: action.subject || `AutoFlowAI: ${workflow.name}`,
    text: action.message,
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

module.exports = { isEmailConfigured, sendWorkflowReminder, sendEmailAction, sendPartnerInvite, sendPartnerAccepted };
