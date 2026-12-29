const { renderVariables } = require("./aiService");
const { evaluateCondition } = require("./workflowExecutionService");
const { parseStoredValue } = require("./personalContextService");
const { buildTableAppendRows } = require("./tableRowService");
const { getSpreadsheetRows } = require("./spreadsheetService");
const { parseSmsVariables } = require("./smsService");
const { assertEmailVariablesResolved } = require("./emailService");
const DataTable = require("../models/DataTable");
const Variable = require("../models/Variable");
const StoredValue = require("../models/StoredValue");

const TYPES = new Set(["email", "sms", "call", "ai", "agent", "http", "condition", "delay", "table", "value", "sheet"]);
const PHONE = /^\+[1-9]\d{7,14}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function simulateWorkflow(actions, { payload = null, mocks = {}, workflowName = "Simulation", triggerMode = "manual", ownerId, workspaceId } = {}) {
  if (!Array.isArray(actions) || !actions.length || actions.length > 100)
    throw Object.assign(new Error("Provide between 1 and 100 workflow steps."), { status: 400 });
  if (!mocks || typeof mocks !== "object" || Array.isArray(mocks))
    throw Object.assign(new Error("Mocks must be an object keyed by step index."), { status: 400 });
  const payloadText = payload == null ? "" : typeof payload === "string" ? payload : JSON.stringify(payload, null, 2);
  const context = { workflowName, triggerPayloadText: payloadText === "{}" ? "" : payloadText,
    triggerMessage: typeof payload === "string" ? payload : typeof payload?.message === "string" ? payload.message : "",
    triggerSessionId: typeof payload?.sessionId === "string" ? payload.sessionId : "",
    triggerType: triggerMode || "manual", lastOutput: "", aiOutput: "", agentOutput: "", httpBody: "", httpStatus: "",
    variables: {}, credentials: {}, tables: {}, values: {} };
  const rows = [];
  if (ownerId) {
    const variables = await Variable.find({ owner: ownerId, isSecret: false }).select("+value key").lean();
    context.variables = Object.fromEntries(variables.map(item => [item.key, item.value || ""]));
    if (workspaceId) {
      const values = await StoredValue.find({ owner: ownerId, workspace: workspaceId }).lean();
      context.values = Object.fromEntries(values.map(item => [item.key, item.value]));
    }
  }
  const tableCache = new Map();
  let stopped = false;
  for (const [index, action] of actions.entries()) {
    const type = action?.type || action?.actionType || "";
    const entry = { index, type, status: "Completed", input: context.lastOutput, output: "", detail: "" };
    rows.push(entry);
    if (stopped) { entry.status = "Skipped"; entry.detail = "An earlier step stopped the sequence."; continue; }
    try {
      if (!TYPES.has(type)) throw new Error("Unsupported workflow step.");
      const render = (value) => renderVariables(value || "", context);
      if (["ai", "agent", "http"].includes(type)) {
        entry.input = type === "http" ? render(action.httpUrl) : render(type === "ai" ? action.aiInput : action.agentInput) || context.lastOutput || context.triggerPayloadText;
        const mock = Object.prototype.hasOwnProperty.call(mocks, index) ? mocks[index] : undefined;
        if (mock === undefined || mock === null || mock === "") {
          entry.status = "Needs mock"; entry.detail = "Provide a sample output for this step to continue."; stopped = true; continue;
        }
        if (type === "http" && typeof mock === "object" && !Array.isArray(mock) && Object.hasOwn(mock, "body") && Object.hasOwn(mock, "status")) {
          if (!Number.isInteger(mock.status) || mock.status < 100 || mock.status > 599) throw new Error("Mock HTTP status must be an integer from 100 to 599.");
          context.httpStatus = String(mock.status);
          if (Number(mock.status) < 200 || Number(mock.status) >= 300) throw new Error("Mock HTTP response indicates failure.");
          entry.output = typeof mock.body === "string" ? mock.body : JSON.stringify(mock.body, null, 2);
        } else {
          entry.output = typeof mock === "string" ? mock : JSON.stringify(mock, null, 2);
          if (type === "http") context.httpStatus = "200";
        }
        if (type === "ai") context.aiOutput = entry.output;
        if (type === "agent") context.agentOutput = entry.output;
        if (type === "http") context.httpBody = entry.output;
        context.lastOutput = type === "http" ? context.httpBody : entry.output;
        entry.detail = "Used supplied sample output. No external request was made.";
      } else if (type === "condition") {
        const matched = evaluateCondition({ ...action, conditionValue: render(action.conditionValue) }, context);
        entry.output = matched ? "Condition matched — continuing workflow." : "Condition did not match — stopped remaining steps.";
        if (!matched) { entry.status = "Not matched"; stopped = true; }
      } else if (type === "delay") {
        const seconds = Math.min(Math.max(Number(action.delaySeconds || 5), 1), 300);
        entry.output = `Waited ${seconds} second${seconds === 1 ? "" : "s"}.`;
        entry.detail = "Wait simulated immediately.";
      } else if (["email", "sms", "call"].includes(type)) {
        if (type === "email") {
          if (!String(action.message || "").trim()) throw new Error("Add an email message.");
          if (!action.recipientFileName) assertEmailVariablesResolved(action, context);
        }
        const recipient = render(type === "email" ? action.recipientEmail : action.recipientPhone).trim();
        entry.input = recipient;
        if (type === "email" && action.recipientFileName) {
          if (!Array.isArray(action.recipientEmails) || !action.recipientEmails.length || action.recipientEmails.length > 5000 ||
              action.recipientEmails.some(email => !EMAIL.test(String(email)))) throw new Error("The bulk email recipient list is empty or contains invalid addresses.");
          entry.input = `${action.recipientEmails.length} recipients`;
        } else if (type === "email" ? !EMAIL.test(recipient) : !PHONE.test(recipient)) {
          throw new Error(type === "email" ? "The rendered email address is invalid." : "Enter a valid international phone number, such as +919876543210.");
        }
        if (type === "sms") {
          if (!/^[A-Za-z0-9_-]{3,100}$/.test(render(action.smsTemplateId).trim())) throw new Error("Enter the approved MSG91 template ID.");
          parseSmsVariables(action.smsVariablesJson, context);
        }
        entry.status = "Preview";
        entry.output = `Simulated ${type} action.`;
        entry.detail = "No message or call was sent.";
      } else if (type === "value") {
        const key = String(action.valueKey || "").trim().toLowerCase();
        if (!/^[a-z][a-z0-9_-]{0,59}$/.test(key) || ["constructor", "prototype"].includes(key)) throw new Error("Use a key starting with a letter, followed by letters, numbers, underscores, or hyphens.");
        const operation = ["get", "delete"].includes(action.valueOperation) ? action.valueOperation : "set";
        if (operation === "get") {
          if (!Object.hasOwn(context.values, key)) throw new Error(`No simulated stored value exists for "${key}". Set it earlier in the sequence.`);
          const value = context.values[key];
          entry.output = typeof value === "string" ? value : JSON.stringify(value);
        } else if (operation === "delete") {
          delete context.values[key]; entry.output = `Deleted stored value "${key}".`;
        } else {
          const valueType = ["text", "number", "boolean", "json"].includes(action.valueType) ? action.valueType : "text";
          context.values[key] = parseStoredValue(action.valueData, valueType, context);
          entry.output = `Stored value "${key}" (${valueType}).`;
        }
        context.lastOutput = entry.output;
        entry.detail = "Changes are held in this simulation only.";
      } else if (type === "sheet") {
        entry.input = render(action.tableRowData) || context.lastOutput;
        const data = getSpreadsheetRows(action, context);
        entry.output = `Spreadsheet preview: ${data.length} rows.`;
        entry.status = "Preview"; entry.detail = "No spreadsheet was saved.";
        context.lastOutput = entry.output;
      } else if (type === "table") {
        const slug = String(action.tableSlug || "").trim().toLowerCase();
        if (!slug) throw new Error("Select a Data Table for this step.");
        if (!ownerId) throw new Error("A signed-in owner is required to preview a Data Table.");
        if (!tableCache.has(slug)) {
          const table = await DataTable.findOne({ owner: ownerId, slug }).lean();
          if (!table) throw new Error(`Data table "${slug}" was not found in your Personal Data Tables.`);
          tableCache.set(slug, table);
        }
        const table = tableCache.get(slug);
        const operation = ["append", "append_many"].includes(action.tableOperation) ? action.tableOperation : "read";
        const cleanRows = () => table.rows.map(({ _rowId, ...rest }) => rest);
        if (operation === "read") entry.output = JSON.stringify(cleanRows().slice(-50), null, 2);
        else {
          entry.input = render(action.tableRowData).trim() || context.lastOutput || context.aiOutput || context.httpBody || context.triggerPayloadText;
          const appended = buildTableAppendRows({ operation, renderedRaw: render(action.tableRowData).trim(),
            fallbackText: context.lastOutput || context.aiOutput || context.httpBody || context.triggerPayloadText || "",
            columns: table.columns, tableName: table.name });
          if (table.rows.length + appended.length > 500) throw new Error(`Data table "${table.name}" can hold up to 500 rows.`);
          table.rows.push(...appended);
          entry.output = `Appended ${appended.length} row${appended.length === 1 ? "" : "s"} to "${table.name}" (${table.rows.length} total rows).`;
        }
        entry.status = "Preview"; entry.detail = "Table changes are held in this simulation only.";
        context.lastOutput = entry.output;
      }
    } catch (error) { entry.status = "Failed"; entry.detail = error.message; stopped = true; }
  }
  return { steps: rows, status: rows.some(row => row.status === "Failed" || row.status === "Needs mock") ? "Incomplete" : stopped ? "Stopped" : "Completed" };
}
module.exports = { simulateWorkflow };
