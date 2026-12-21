const crypto = require("crypto");
const Credential = require("../models/Credential");
const Variable = require("../models/Variable");
const DataTable = require("../models/DataTable");
const StoredValue = require("../models/StoredValue");
const { encryptSecret, decryptSecret } = require("./cryptoService");
const { renderVariables } = require("./aiService");

async function loadPersonalContext(ownerId) {
  if (!ownerId) return { variables: {}, credentials: {}, tables: {} };

  const [vars, creds, tables] = await Promise.all([
    Variable.find({ owner: ownerId }).select("+value +encryptedValue key isSecret"),
    Credential.find({ owner: ownerId }).select("+encryptedSecret alias").lean(),
    DataTable.find({ owner: ownerId }).select("slug rows").lean(),
  ]);

  const variables = {};
  for (const item of vars) {
    if (item.isSecret) {
      try {
        if (item.encryptedValue) {
          variables[item.key] = decryptSecret(item.encryptedValue);
        } else {
          // Migrate legacy masked-only secrets on first workflow use.
          variables[item.key] = item.value || "";
          item.encryptedValue = encryptSecret(item.value || "");
          item.value = "";
          await item.save();
        }
      } catch {
        variables[item.key] = "";
      }
    } else {
      variables[item.key] = item.value || "";
    }
  }

  const credentials = {};
  for (const item of creds) {
    try {
      credentials[item.alias] = item.encryptedSecret ? decryptSecret(item.encryptedSecret) : "";
    } catch {
      credentials[item.alias] = "";
    }
  }

  const tablesMap = {};
  for (const table of tables) {
    const cleanRows = (table.rows || []).map(({ _rowId, ...rest }) => rest);
    tablesMap[table.slug] = JSON.stringify(cleanRows.slice(-50));
  }

  return { variables, credentials, tables: tablesMap };
}

async function runTableAction(action, ownerId, context = {}) {
  const slug = String(action.tableSlug || "").trim().toLowerCase();
  if (!slug) {
    throw new Error("Select a Data Table for this step.");
  }
  const table = await DataTable.findOne({ owner: ownerId, slug });
  if (!table) {
    throw new Error(`Data table "${slug}" was not found in your Personal Data Tables.`);
  }

  const operation = ["append", "append_many"].includes(action.tableOperation) ? action.tableOperation : "read";
  if (operation === "read") {
    const cleanRows = (table.rows || []).map(({ _rowId, ...rest }) => rest);
    const json = JSON.stringify(cleanRows.slice(-50), null, 2);
    return {
      output: json,
      tableSlug: slug,
      rowCount: cleanRows.length,
    };
  }

  const renderedRaw = renderVariables(String(action.tableRowData || "").trim(), context);
  let rowsToAppend;
  if (operation === "append_many") {
    let parsed;
    try { parsed = JSON.parse(renderedRaw || context.lastOutput || ""); }
    catch { throw Object.assign(new Error("Bulk append needs a JSON array of row objects."), { status: 400 }); }
    if (!Array.isArray(parsed) || parsed.length === 0 || parsed.length > 100) {
      throw Object.assign(new Error("Bulk append needs an array containing 1 to 100 rows."), { status: 400 });
    }
    if (parsed.some((row) => !row || typeof row !== "object" || Array.isArray(row))) {
      throw Object.assign(new Error("Every bulk row must be a JSON object."), { status: 400 });
    }
    rowsToAppend = parsed;
  }
  if (operation === "append" && !renderedRaw) {
    rowsToAppend = [{ output: context.lastOutput || context.aiOutput || context.httpBody || context.triggerPayloadText || "", createdAt: new Date().toISOString() }];
  } else if (operation === "append") {
    try {
      const parsed = JSON.parse(renderedRaw);
      rowsToAppend = [parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : { value: parsed }];
    } catch { rowsToAppend = [{ value: renderedRaw }]; }
  }
  if ((table.rows || []).length + rowsToAppend.length > 500) {
    throw new Error(`Data table "${table.name}" can hold up to 500 rows; this append would exceed the limit.`);
  }
  table.rows.push(...rowsToAppend.map((row) => ({ ...row, _rowId: crypto.randomUUID().slice(0, 8) })));
  await table.save();

  if (context.tables) {
    const cleanRows = (table.rows || []).map(({ _rowId, ...rest }) => rest);
    context.tables[slug] = JSON.stringify(cleanRows.slice(-50));
  }

  return {
    output: `Appended ${rowsToAppend.length} row${rowsToAppend.length === 1 ? "" : "s"} to "${table.name}" (${table.rows.length} total rows).`,
    tableSlug: slug,
    rowCount: table.rows.length,
  };
}

function parseStoredValue(raw, type, context) {
  const rendered = renderVariables(String(raw ?? ""), context);
  if (type === "number") {
    const value = Number(rendered);
    if (!rendered.trim() || !Number.isFinite(value)) throw new Error("Enter a valid number to store.");
    return value;
  }
  if (type === "boolean") {
    if (!["true", "false"].includes(rendered.trim().toLowerCase())) throw new Error("Boolean values must be true or false.");
    return rendered.trim().toLowerCase() === "true";
  }
  if (type === "json") {
    try { return JSON.parse(rendered); }
    catch { throw Object.assign(new Error("Enter valid JSON to store."), { status: 400 }); }
  }
  return rendered;
}

async function runValueAction(action, { ownerId, workspaceId, context = {}, preview = false } = {}) {
  const key = String(action.valueKey || "").trim().toLowerCase();
  if (!/^[a-z][a-z0-9_-]{0,59}$/.test(key) || ["__proto__", "constructor", "prototype"].includes(key)) throw new Error("Use a key starting with a letter, followed by letters, numbers, underscores, or hyphens.");
  if (!ownerId || !workspaceId) throw new Error("A workflow workspace is required to use stored values.");
  const operation = ["set", "get", "delete"].includes(action.valueOperation) ? action.valueOperation : "set";
  const scope = { owner: ownerId, workspace: workspaceId, key };
  if (operation === "get") {
    const record = await StoredValue.findOne(scope).lean();
    if (!record) throw new Error(`No stored value exists for "${key}" in this workspace.`);
    context.values = context.values || {};
    context.values[key] = record.value;
    return { output: typeof record.value === "string" ? record.value : JSON.stringify(record.value), value: record.value };
  }
  if (operation === "delete") {
    if (!preview) await StoredValue.deleteOne(scope);
    if (context.values) delete context.values[key];
    return { output: preview ? `Test preview only — "${key}" would be deleted.` : `Deleted stored value "${key}".` };
  }
  const type = ["text", "number", "boolean", "json"].includes(action.valueType) ? action.valueType : "text";
  const value = parseStoredValue(action.valueData, type, context);
  if (!preview) await StoredValue.findOneAndUpdate(scope, { $set: { value, valueType: type } }, { upsert: true, new: true, runValidators: true });
  context.values = context.values || {};
  context.values[key] = value;
  return { output: preview ? `Test preview only — "${key}" can be stored as ${type}.` : `Stored value "${key}" (${type}).`, value };
}

module.exports = { loadPersonalContext, runTableAction, runValueAction };
