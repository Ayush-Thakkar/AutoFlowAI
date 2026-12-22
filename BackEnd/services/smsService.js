const { renderVariables } = require("./aiService");

function isSmsConfigured() {
  return Boolean(String(process.env.MSG91_AUTH_KEY || "").trim());
}

function parseSmsVariables(raw, context = {}) {
  let parsed = {};
  try {
    parsed = JSON.parse(String(raw || "{}").trim() || "{}");
  } catch {
    throw Object.assign(new Error("SMS variables must be a valid JSON object, such as {\"VAR1\":\"value\"}."), { status: 400 });
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw Object.assign(new Error("SMS variables must be a JSON object."), { status: 400 });
  }
  const entries = Object.entries(parsed);
  if (entries.length > 20 || entries.some(([key, value]) => !/^VAR\d{1,2}$/i.test(key) || !["string", "number", "boolean"].includes(typeof value))) {
    throw Object.assign(new Error("Use up to 20 MSG91 template variables named VAR1, VAR2, and so on, with text values."), { status: 400 });
  }
  return Object.fromEntries(entries.map(([key, value]) => [key.toUpperCase(), renderVariables(String(value), context)]));
}

async function sendSmsAction(action, { context = {} } = {}) {
  const authKey = String(process.env.MSG91_AUTH_KEY || "").trim();
  if (!authKey) throw new Error("SMS is not configured. Add MSG91_AUTH_KEY to the backend environment.");
  const phone = renderVariables(String(action.recipientPhone || "").trim(), context);
  if (!/^\+[1-9]\d{7,14}$/.test(phone)) throw Object.assign(new Error("Enter a valid recipient phone number in international format, such as +919876543210."), { status: 400 });
  const templateId = renderVariables(String(action.smsTemplateId || "").trim(), context);
  if (!/^[A-Za-z0-9_-]{3,100}$/.test(templateId)) throw Object.assign(new Error("Enter the MSG91 template ID approved for this message."), { status: 400 });
  const variables = parseSmsVariables(action.smsVariablesJson, context);
  const payload = { template_id: templateId, realTimeResponse: "1", recipients: [{ mobiles: phone.slice(1), ...variables }] };
  let response;
  try {
    response = await fetch("https://control.msg91.com/api/v5/flow", {
      method: "POST",
      headers: { accept: "application/json", authkey: authKey, "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000),
    });
  } catch (error) {
    throw new Error(error.name === "TimeoutError" ? "MSG91 did not respond within 15 seconds." : "Could not connect to MSG91. Check the backend internet connection.");
  }
  let result = {};
  try { result = await response.json(); } catch { /* MSG91 may return a plain-text error. */ }
  if (!response.ok) throw new Error(String(result?.message || `MSG91 returned HTTP ${response.status}.`));
  if (String(result?.type || "").toLowerCase() !== "success") throw new Error(String(result?.message || "MSG91 did not confirm that it accepted this SMS request."));
  return { requestId: typeof result?.message === "string" ? result.message : "" };
}

module.exports = { isSmsConfigured, parseSmsVariables, sendSmsAction };
