const { parseAiRows } = require("./aiService");

function fail(message) {
  throw Object.assign(new Error(message), { status: 400 });
}

function normalizeTableColumns(rawColumns) {
  if (!Array.isArray(rawColumns) || !rawColumns.length) fail("Add at least one column.");
  if (rawColumns.length > 20) fail("Tables can have up to 20 columns.");
  const columns = [];
  const seen = new Set();
  for (const raw of rawColumns) {
    const name = String(raw?.name || "").trim().slice(0, 50);
    if (!name) fail("Column names cannot be empty.");
    const key = name.toLowerCase();
    if (seen.has(key)) fail(`Duplicate column name "${name}".`);
    seen.add(key);
    columns.push({
      name,
      type: ["text", "number", "boolean", "date"].includes(raw?.type) ? raw.type : "text",
    });
  }
  return columns;
}

function normalizeTableRow(row, columns) {
  if (!row || typeof row !== "object" || Array.isArray(row)) fail("Provide a row object.");
  const result = {};
  const names = new Set(columns.map(column => column.name));
  for (const key of Object.keys(row)) {
    if (key !== "_rowId" && !names.has(key)) fail('Unknown column "' + key + '".');
  }
  for (const column of columns) {
    const value = row[column.name];
    if (value === undefined || value === null || value === "") continue;
    if (column.type === "number") {
      if (!["string", "number"].includes(typeof value) || String(value).trim() === "" || !Number.isFinite(Number(value))) fail(column.name + " must be a number.");
      result[column.name] = Number(value);
    } else if (column.type === "boolean") {
      if (typeof value === "boolean") result[column.name] = value;
      else if (typeof value === "string" && /^(true|false)$/i.test(value.trim())) result[column.name] = value.trim().toLowerCase() === "true";
      else fail(column.name + " must be true or false.");
    } else if (column.type === "date") {
      if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) fail(column.name + " must be a valid date in YYYY-MM-DD format.");
      result[column.name] = value;
    } else {
      if (typeof value !== "string") fail(column.name + " must be text.");
      result[column.name] = value;
    }
  }
  return result;
}

function findColumn(columns, names) {
  for (const name of names) {
    const match = columns.find(column => String(column.name || "").toLowerCase() === name.toLowerCase());
    if (match) return match;
  }
  return null;
}

function fallbackRowForValue(value, columns, preferredNames, tableName) {
  const column = findColumn(columns, preferredNames) || (columns.length === 1 ? columns[0] : null);
  if (!column) {
    fail(`This row does not match the columns in "${tableName || "the data table"}". Enter a JSON object using its column names, or add an "output" or "value" column.`);
  }
  return { [column.name]: value };
}

// Builds the rows a runtime append would write and validates them against the
// table schema so execution and step previews agree on what is accepted.
function buildTableAppendRows({ operation, renderedRaw, fallbackText = "", columns = [], tableName = "the data table" }) {
  if (operation === "append_many") {
    let rows;
    try {
      rows = parseAiRows(renderedRaw || fallbackText || "");
    } catch (error) {
      fail(error.message);
    }
    return rows.map(row => normalizeTableRow(row, columns));
  }

  if (!renderedRaw) {
    const value = fallbackText || "";
    const outputColumn = findColumn(columns, ["output", "value"]) || (columns.length === 1 ? columns[0] : null);
    if (!outputColumn) {
      fail(`This row does not match the columns in "${tableName}". Enter a JSON object using its column names, or add an "output" or "value" column.`);
    }
    const row = { [outputColumn.name]: value };
    const createdAtColumn = findColumn(columns, ["createdAt", "created_at"]);
    if (createdAtColumn && createdAtColumn.name !== outputColumn.name && ["text", "date"].includes(createdAtColumn.type)) {
      const now = new Date();
      row[createdAtColumn.name] = createdAtColumn.type === "date" ? now.toISOString().slice(0, 10) : now.toISOString();
    }
    return [normalizeTableRow(row, columns)];
  }

  let parsed;
  try {
    parsed = JSON.parse(renderedRaw);
  } catch {
    return [normalizeTableRow(fallbackRowForValue(renderedRaw, columns, ["value", "output"], tableName), columns)];
  }
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    return [normalizeTableRow(parsed, columns)];
  }
  return [normalizeTableRow(fallbackRowForValue(parsed, columns, ["value", "output"], tableName), columns)];
}

module.exports = { normalizeTableColumns, normalizeTableRow, buildTableAppendRows };
