const { isEmailConfigured, sendEmailAction } = require("./emailService");
const { runAiAction, renderVariables } = require("./aiService");
const { runHttpAction } = require("./httpActionService");
const { evaluateCondition } = require("./workflowExecutionService");
const { loadPersonalContext, runTableAction } = require("./personalContextService");
const DataTable = require("../models/DataTable");

const ALLOWED_ACTIONS = new Set(["email", "call", "ai", "http", "condition", "delay", "table"]);

function summarizeTestedStep(action) {
  if (!action) return "";
  if (action.type === "email") return action.recipientEmail || action.subject || "Email step";
  if (action.type === "call") return action.recipientPhone || "Phone call step";
  if (action.type === "ai") return `AI · ${action.aiMode || "summarize"}`;
  if (action.type === "http") return `${action.httpMethod || "GET"} ${action.httpUrl || ""}`.trim();
  if (action.type === "condition") return `${action.conditionSource || "last_output"} ${action.conditionOperator || "contains"}`;
  if (action.type === "delay") return `${action.delaySeconds || 5}s wait`;
  if (action.type === "table") return `${action.tableOperation || "read"} ${action.tableSlug || "data table"}`;
  return action.type;
}

async function testWorkflowAction(action, { sampleInput = "", workflowName = "Workflow test", userId = null } = {}) {
  if (!action || !ALLOWED_ACTIONS.has(action.type)) {
    const error = new Error("Choose a valid workflow action to test.");
    error.status = 400;
    throw error;
  }

  const startedAt = Date.now();
  const personalContext = userId ? await loadPersonalContext(userId) : { variables: {}, credentials: {}, tables: {} };
  const context = {
    triggerType: "test",
    triggerPayloadText: sampleInput,
    aiOutput: sampleInput,
    httpBody: sampleInput,
    httpStatus: "",
    lastOutput: sampleInput,
    workflowName,
    ...personalContext,
  };
  let output = "";
  let status = "Completed";
  let launchUrl = "";

  if (action.type === "email") {
    const renderedRecipient = renderVariables(String(action.recipientEmail || "").trim(), context);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(renderedRecipient)) {
      const error = new Error("Enter a valid recipient email before testing this email step.");
      error.status = 400;
      throw error;
    }
    if (!String(action.message || "").trim()) {
      const error = new Error("Add an email message before testing this email step.");
      error.status = 400;
      throw error;
    }
    if (!isEmailConfigured()) throw new Error("Email is not configured. Add the SMTP settings to the backend environment.");
    const renderedAction = {
      ...action,
      recipientEmail: renderedRecipient,
      subject: renderVariables(action.subject || `AutoFlowAI test: ${workflowName}`, context),
      message: renderVariables(action.message, context),
    };
    await sendEmailAction(renderedAction, { name: workflowName });
    output = `Test email sent to ${renderedAction.recipientEmail}.`;
    status = "Sent";
  } else if (action.type === "call") {
    const phone = renderVariables(String(action.recipientPhone || "").trim(), context);
    if (!/^\+[1-9]\d{7,14}$/.test(phone)) {
      const error = new Error("Enter a valid international phone number before testing this call step.");
      error.status = 400;
      throw error;
    }
    launchUrl = `tel:${phone}`;
    status = "Ready";
    output = "The phone app is ready to open. AutoFlowAI will not place the call; confirm it in your phone app.";
  } else if (action.type === "ai") {
    if (!["summarize", "action_items", "classify", "custom"].includes(action.aiMode || "summarize")) {
      const error = new Error("Choose a valid AI task mode before testing this step.");
      error.status = 400;
      throw error;
    }
    output = await runAiAction(action, context);
  } else if (action.type === "http") {
    if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(String(action.httpMethod || "GET").toUpperCase())) {
      const error = new Error("Choose a supported HTTP method before testing this step.");
      error.status = 400;
      throw error;
    }
    const response = await runHttpAction(action, context);
    context.httpStatus = String(response.status);
    output = `HTTP ${response.status}\n\n${response.body || "The endpoint returned an empty response."}`;
  } else if (action.type === "condition") {
    if (!["last_output", "ai_output", "http_body", "trigger_payload"].includes(action.conditionSource || "last_output")
      || !["contains", "not_contains", "equals", "not_equals", "not_empty"].includes(action.conditionOperator || "contains")) {
      const error = new Error("Choose a valid condition source and operator before testing this step.");
      error.status = 400;
      throw error;
    }
    const matched = evaluateCondition({
      ...action,
      conditionValue: renderVariables(action.conditionValue || "", context),
    }, context);
    status = matched ? "Matched" : "Not matched";
    output = `Checked ${action.conditionSource || "last_output"} using ${action.conditionOperator || "contains"}. ${matched ? "The condition passes." : "The condition does not pass."}`;
  } else if (action.type === "delay") {
    const seconds = Number(action.delaySeconds);
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > 300) {
      const error = new Error("Set the delay to a whole number from 1 to 300 seconds.");
      error.status = 400;
      throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
    output = `The delay completed after ${seconds} second${seconds === 1 ? "" : "s"}.`;
  } else if (action.type === "table") {
    if (!userId) {
      const error = new Error("Sign in to test Data Table steps.");
      error.status = 401;
      throw error;
    }
    if (action.tableOperation === "append") {
      const slug = String(action.tableSlug || "").trim().toLowerCase();
      const table = await DataTable.findOne({ owner: userId, slug }).select("name rows");
      if (!table) {
        const error = new Error(`Data table "${slug || ""}" was not found in your Personal Data Tables.`);
        error.status = 400;
        throw error;
      }
      if ((table.rows || []).length >= 500) {
        const error = new Error(`Data table "${table.name}" has reached the 500-row limit.`);
        error.status = 400;
        throw error;
      }

      const rendered = renderVariables(String(action.tableRowData || "").trim(), context);
      let rowPreview;
      if (!rendered) {
        rowPreview = {
          output: context.lastOutput || context.aiOutput || context.httpBody || context.triggerPayloadText || "",
          createdAt: "<test timestamp>",
        };
      } else {
        try {
          const parsed = JSON.parse(rendered);
          rowPreview = parsed && typeof parsed === "object" && !Array.isArray(parsed)
            ? parsed
            : { value: parsed };
        } catch {
          rowPreview = { value: rendered };
        }
      }
      status = "Ready";
      output = `Test preview only — no row was added to "${table.name}".\n${JSON.stringify(rowPreview, null, 2)}`;
    } else {
      const tableResult = await runTableAction(action, userId, context);
      output = tableResult.output;
    }
  }

  return { test: true, type: action.type, status, output, launchUrl, durationMs: Date.now() - startedAt };
}

module.exports = { testWorkflowAction, summarizeTestedStep };
