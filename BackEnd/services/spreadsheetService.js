const XLSX = require("xlsx");
const Spreadsheet = require("../models/Spreadsheet");
const { parseAiRows, renderVariables } = require("./aiService");

function getSpreadsheetRows(action, context) {
  const input = String(action.tableRowData || "").trim();
  return parseAiRows(input ? renderVariables(input, context) : context.lastOutput || "");
}

async function saveSpreadsheet(action, context, owner, workspace, workflow) {
  if (!owner || !workspace) throw new Error("A workspace owner is required to create a spreadsheet.");
  const rows = getSpreadsheetRows(action, context);
  const sheet = await Spreadsheet.create({ owner, workspace, workflow, name: action.sheetName || "Workflow spreadsheet", rows });
  return { id: sheet._id, output: "Spreadsheet created: " + sheet.name + " (" + rows.length + " rows). Open Personal > Spreadsheets to download it." };
}

function spreadsheetBuffer(sheet, format) {
  const book = XLSX.utils.book_new();
  const tab = XLSX.utils.json_to_sheet(sheet.rows);
  XLSX.utils.book_append_sheet(book, tab, "Data");
  return XLSX.write(book, { type: "buffer", bookType: format === "csv" ? "csv" : "xlsx" });
}
module.exports = { getSpreadsheetRows, saveSpreadsheet, spreadsheetBuffer };
