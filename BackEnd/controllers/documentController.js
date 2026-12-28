const mongoose = require("mongoose");
const { extractDocument } = require("../services/documentService");
const Spreadsheet = require("../models/Spreadsheet");
const { spreadsheetBuffer } = require("../services/spreadsheetService");
const { parseAiRows } = require("../services/aiService");

async function extract(req, res, next) {
  try { res.json(await extractDocument(req.body.name, req.body.data)); }
  catch (error) { next(error); }
}
async function list(req, res, next) {
  try {
    const sheets = await Spreadsheet.find({ owner: req.user.id }).select("name createdAt rows").sort({ createdAt: -1 }).lean();
    res.json(sheets.map(({ _id, name, createdAt, rows }) => ({ _id, name, createdAt, rowCount: (rows || []).length })));
  } catch (error) { next(error); }
}
async function download(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: "Invalid spreadsheet ID." });
    const sheet = await Spreadsheet.findOne({ _id: req.params.id, owner: req.user.id });
    if (!sheet) return res.status(404).json({ message: "Spreadsheet not found." });
    const format = req.query.format === "csv" ? "csv" : "xlsx";
    res.type(format === "csv" ? "text/csv" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.attachment((sheet.name.replace(/[^a-z0-9_-]/gi, "_") || "spreadsheet") + "." + format);
    res.send(spreadsheetBuffer(sheet, format));
  } catch (error) { next(error); }
}
async function update(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: "Invalid spreadsheet ID." });
    let rows;
    try { rows = parseAiRows(JSON.stringify(req.body.rows)); }
    catch (error) { return res.status(400).json({ message: error.message }); }
    const sheet = await Spreadsheet.findOneAndUpdate(
      { _id: req.params.id, owner: req.user.id }, { $set: { rows } }, { new: true }
    );
    if (!sheet) return res.status(404).json({ message: "Spreadsheet not found." });
    res.json(sheet);
  } catch (error) { next(error); }
}
async function get(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: "Invalid spreadsheet ID." });
    const sheet = await Spreadsheet.findOne({ _id: req.params.id, owner: req.user.id });
    if (!sheet) return res.status(404).json({ message: "Spreadsheet not found." });
    res.json(sheet);
  } catch (error) { next(error); }
}
async function remove(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: "Invalid spreadsheet ID." });
    const result = await Spreadsheet.deleteOne({ _id: req.params.id, owner: req.user.id });
    if (!result.deletedCount) return res.status(404).json({ message: "Spreadsheet not found." });
    res.json({ message: "Spreadsheet deleted." });
  } catch (error) { next(error); }
}
module.exports = { extract, list, get, update, download, remove };
