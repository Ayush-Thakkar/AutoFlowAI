const crypto = require("crypto");
const Credential = require("../models/Credential");
const Variable = require("../models/Variable");
const DataTable = require("../models/DataTable");
const { decryptSecret } = require("./cryptoService");
const { renderVariables } = require("./aiService");

async function loadPersonalContext(ownerId) {
  if (!ownerId) return { variables: {}, credentials: {}, tables: {} };

  const [vars, creds, tables] = await Promise.all([
    Variable.find({ owner: ownerId }).select("+value key").lean(),
    Credential.find({ owner: ownerId }).select("+encryptedSecret alias").lean(),
    DataTable.find({ owner: ownerId }).select("slug rows").lean(),
  ]);

  const variables = {};
  for (const item of vars) {
    variables[item.key] = item.value || "";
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
    tablesMap[table.slug] = JSON.stringify(cleanRows.slice(0, 50));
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

  const operation = action.tableOperation === "append" ? "append" : "read";
  if (operation === "read") {
    const cleanRows = (table.rows || []).map(({ _rowId, ...rest }) => rest);
    const json = JSON.stringify(cleanRows.slice(-50), null, 2);
    return {
      output: json,
      tableSlug: slug,
      rowCount: cleanRows.length,
    };
  }

  if ((table.rows || []).length >= 500) {
    throw new Error(`Data table "${table.name}" has reached the 500-row limit.`);
  }

  const renderedRaw = renderVariables(String(action.tableRowData || "").trim(), context);
  let rowObj;
  if (!renderedRaw) {
    rowObj = {
      output: context.lastOutput || context.aiOutput || context.httpBody || context.triggerPayloadText || "",
      createdAt: new Date().toISOString(),
    };
  } else {
    try {
      const parsed = JSON.parse(renderedRaw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        rowObj = parsed;
      } else {
        rowObj = { value: parsed };
      }
    } catch {
      rowObj = { value: renderedRaw };
    }
  }

  const newRow = { ...rowObj, _rowId: crypto.randomUUID().slice(0, 8) };
  table.rows.push(newRow);
  await table.save();

  if (context.tables) {
    const cleanRows = (table.rows || []).map(({ _rowId, ...rest }) => rest);
    context.tables[slug] = JSON.stringify(cleanRows.slice(0, 50));
  }

  return {
    output: `Appended row to "${table.name}" (${table.rows.length} total rows):\n${JSON.stringify(rowObj, null, 2)}`,
    tableSlug: slug,
    rowCount: table.rows.length,
  };
}

module.exports = { loadPersonalContext, runTableAction };
