const { isEmailConfigured, assertEmailVariablesResolved, sendEmailAction } = require("./emailService");
const { runAiAction, renderVariables, parseAiRows } = require("./aiService");
const { runAgentAction } = require("./agentNodeService");
const { runHttpAction } = require("./httpActionService");
const { evaluateCondition } = require("./workflowExecutionService");
const { loadPersonalContext, runTableAction, runValueAction } = require("./personalContextService");
const DataTable = require("../models/DataTable");
const { isSmsConfigured, sendSmsAction } = require("./smsService");

const ALLOWED_ACTIONS = new Set(["email", "sms", "call", "ai", "agent", "http", "condition", "delay", "table", "value", "sheet"]);

function summarizeTestedStep(action) {
  if (!action) return "";
  if (action.type === "email") return action.recipientEmail || action.subject || "Email step";
  if (action.type === "sms") return action.recipientPhone || "SMS step";
  if (action.type === "call") return action.recipientPhone || "Phone call step";
  if (action.type === "ai") return `AI · ${action.aiMode || "summarize"}`;
  if (action.type === "agent") return `AI Agent · ${action.agentModel || "default model"}`;
  if (action.type === "http") return `${action.httpMethod || "GET"} ${action.httpUrl || ""}`.trim();
  if (action.type === "condition") return `${action.conditionSource || "last_output"} ${action.conditionOperator || "contains"}`;
  if (action.type === "delay") return `${action.delaySeconds || 5}s wait`;
  if (action.type === "table") return `${action.tableOperation || "read"} ${action.tableSlug || "data table"}`;
  if (action.type === "value") return `${action.valueOperation || "set"} ${action.valueKey || "value"}`;
  return action.type;
}

async function testWorkflowAction(action, { sampleInput = "", workflowName = "Workflow test", userId = null, dataOwnerId = null, workspaceId = null } = {}) {
  if (!action || !ALLOWED_ACTIONS.has(action.type)) {
    const error = new Error("Choose a valid workflow action to test.");
    error.status = 400;
    throw error;
  }

  const startedAt = Date.now();
  const storageOwner = dataOwnerId || userId;
  const personalContext = storageOwner ? await loadPersonalContext(storageOwner) : { variables: {}, credentials: {}, tables: {} };
  const context = {
    triggerType: "test",
    triggerPayloadText: sampleInput,
    triggerMessage: sampleInput,
    triggerSessionId: "test",
    aiOutput: sampleInput,
    agentOutput: "",
    httpBody: sampleInput,
    httpStatus: "",
    lastOutput: sampleInput,
    workflowName,
    ownerId: storageOwner,
    workspaceId,
    values: {},
    ...personalContext,
  };
  let output = "";
  let status = "Completed";
  let launchUrl = "";
  let toolTrace = [];

  if (action.type === "email") {
    if (action.recipientFileName) {
      const recipients = Array.isArray(action.recipientEmails) ? action.recipientEmails : [];
      const recipientRows = Array.isArray(action.recipientRows) ? action.recipientRows : [];
      const seen = new Set();
      const errors = Array.isArray(action.recipientImportIssues) ? action.recipientImportIssues : [];
      if (!/\.(csv|xlsx|xls)$/i.test(String(action.recipientFileName))) throw Object.assign(new Error("Use a .csv, .xlsx, or .xls recipient file."), { status: 400 });
      let invalidRecipient = recipients.length > 5000;
      for (const email of recipients) {
        const normalized = String(email).toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized) || seen.has(normalized)) {
          invalidRecipient = true;
          break;
        }
        seen.add(normalized);
      }
      if (invalidRecipient) {
        throw Object.assign(new Error("The uploaded recipient list has invalid or duplicate addresses. Upload it again so AutoFlowAI can validate the rows."), { status: 400 });
      }
      const lines = [
        `File format: ${String(action.recipientFileName).split(".").pop().toUpperCase()} — readable`,
        `Valid unique email addresses: ${recipients.length}`,
        `Invalid or duplicate rows: ${errors.length}`,
        "No email was sent during this test.",
        "A valid format does not guarantee that the mailbox exists or accepts the message; SMTP/provider rejections can still happen during a real run.",
      ];
      const personalizationTokens = [...new Set(`${action.subject || ""}\n${action.message || ""}`.match(/\{\{\s*recipient\.([a-z][a-z0-9_]*)\s*\}\}/gi) || [])];
      if (personalizationTokens.length) {
        const rowByEmail = new Map(recipientRows.map((row) => [String(row.email || "").toLowerCase(), row]));
        const missing = recipients.filter((email) => personalizationTokens.some((token) => {
          const key = token.match(/recipient\.([a-z][a-z0-9_]*)/i)?.[1]?.toLowerCase();
          const row = rowByEmail.get(String(email).toLowerCase());
          const fieldKey = Object.keys(row?.fields || {}).find((field) => field.toLowerCase() === key);
          const value = key === "email" ? email : key === "name" ? row?.name : fieldKey ? row.fields[fieldKey] : undefined;
          return value === undefined || value === null || String(value).trim() === "";
        }));
        lines.push(`Personalization fields checked: ${personalizationTokens.join(", ")}.`);
        if (missing.length) lines.push(`Warning: ${missing.length} recipient(s) lack a value for a used personalization field. With Force send off, those messages will be skipped; with it on, missing fields are blank.`);
      }
      if (action.recipientFileWarning) lines.push(`Warning: ${action.recipientFileWarning}`);
      if (errors.length) {
        lines.push("Rows skipped from the real send:");
        for (const item of errors.slice(0, 25)) lines.push(`Row ${item.row || "?"}: ${item.email || "(blank)"} — ${item.reason || "Invalid email address"}`);
        if (errors.length > 25) lines.push(`…and ${errors.length - 25} more invalid or duplicate rows.`);
      }
      if (!recipients.length) lines.push("Warning: there are no valid recipients to send to.");
      status = errors.length || !recipients.length || action.recipientFileWarning ? "Warning" : "Ready";
      output = lines.join("\n");
      return { test: true, type: action.type, status, output, durationMs: Date.now() - startedAt };
    }
    assertEmailVariablesResolved(action, context);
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
  } else if (action.type === "sms") {
    if (!isSmsConfigured()) throw new Error("SMS is not configured. Add MSG91_AUTH_KEY to the backend environment.");
    const renderedAction = {
      ...action,
      recipientPhone: renderVariables(String(action.recipientPhone || "").trim(), context),
      smsTemplateId: renderVariables(String(action.smsTemplateId || "").trim(), context),
    };
    await sendSmsAction(renderedAction, { context });
    status = "Sent";
    output = `Test SMS accepted by MSG91 for ${renderedAction.recipientPhone}. Provider delivery may take a short time.`;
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
  } else if (action.type === "agent") {
    const agentResult = await runAgentAction(action, context, {
      ownerId: storageOwner,
      workspaceId,
      workflowId: null,
      persistMemory: false,
      testMode: true,
    });
    output = agentResult.output;
    toolTrace = agentResult.trace || [];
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
    if (!["last_output", "ai_output", "agent_output", "http_body", "trigger_payload"].includes(action.conditionSource || "last_output")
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
  } else if (action.type === "sheet") {
    const input = String(action.tableRowData || "").trim();
    const rows = parseAiRows(input ? renderVariables(input, context) : context.lastOutput);
    output = "Spreadsheet preview only. " + rows.length + " rows.\n" + JSON.stringify(rows, null, 2);
    status = "Ready";
  } else if (action.type === "table") {
    if (!userId) {
      const error = new Error("Sign in to test Data Table steps.");
      error.status = 401;
      throw error;
    }
    if (["append", "append_many"].includes(action.tableOperation)) {
      const slug = String(action.tableSlug || "").trim().toLowerCase();
      const table = await DataTable.findOne({ owner: storageOwner, slug }).select("name rows");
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
      if (action.tableOperation === "append_many") {
        let parsed;
        try { parsed = JSON.parse(rendered || context.lastOutput || ""); }
        catch { throw Object.assign(new Error("Bulk append needs a JSON array of row objects."), { status: 400 }); }
        if (!Array.isArray(parsed) || parsed.length < 1 || parsed.length > 100 || parsed.some((row) => !row || typeof row !== "object" || Array.isArray(row))) {
          throw Object.assign(new Error("Bulk append needs 1 to 100 JSON object rows."), { status: 400 });
        }
        if (table.rows.length + parsed.length > 500) throw Object.assign(new Error(`Data table "${table.name}" would exceed its 500-row limit.`), { status: 400 });
        rowPreview = parsed;
      } else if (!rendered) {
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
        } catch { throw Object.assign(new Error("Invalid JSON data."), { status: 400 }); }
      }
      status = "Ready";
      output = `Test preview only — no rows were added to "${table.name}".\n${JSON.stringify(rowPreview, null, 2)}`;
    } else {
      const tableResult = await runTableAction(action, storageOwner, context);
      output = tableResult.output;
    }
  } else if (action.type === "value") {
    if (!userId || !workspaceId) throw Object.assign(new Error("Select a workspace before testing stored values."), { status: 400 });
    if (action.valueOperation === "get") {
      const result = await runValueAction(action, { ownerId: storageOwner, workspaceId, context, preview: true });
      output = result.output;
    } else {
      const result = await runValueAction(action, { ownerId: storageOwner, workspaceId, context, preview: true });
      status = "Ready";
      output = result.output;
    }
  }

  return {
    test: true,
    type: action.type,
    status,
    output,
    launchUrl,
    durationMs: Date.now() - startedAt,
    ...(toolTrace.length ? { toolTrace } : {}),
  };
}

module.exports = { testWorkflowAction, summarizeTestedStep };
