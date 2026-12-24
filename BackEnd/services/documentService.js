const path = require("path");
const XLSX = require("xlsx");
const { PDFParse } = require("pdf-parse");
const mammoth = require("mammoth");

async function extractDocument(name, data) {
  const ext = path.extname(String(name || "")).toLowerCase();
  if (![".pdf", ".docx", ".csv", ".xls", ".xlsx", ".txt", ".md", ".json", ".log"].includes(ext)) {
    throw Object.assign(new Error("Unsupported document format."), { status: 400 });
  }
  const buffer = Buffer.from(String(data || ""), "base64");
  if (!buffer.length || buffer.length > 3 * 1024 * 1024) throw Object.assign(new Error("Choose a document up to 3 MB."), { status: 400 });
  let text;
  if (ext === ".pdf") {
    const parser = new PDFParse({ data: buffer });
    try { text = (await parser.getText()).text; } finally { await parser.destroy(); }
  } else if (ext === ".docx") {
    text = (await mammoth.extractRawText({ buffer })).value;
  } else if ([".csv", ".xls", ".xlsx"].includes(ext)) {
    const book = XLSX.read(buffer, { type: "buffer" });
    text = book.SheetNames.map(name => "Sheet: " + name + "\n" + JSON.stringify(XLSX.utils.sheet_to_json(book.Sheets[name], { defval: "" }))).join("\n\n");
  } else text = buffer.toString("utf8");
  if (!text.trim()) throw Object.assign(new Error("No text found. Scanned PDFs need OCR before upload."), { status: 400 });
  return { text: text.slice(0, 15000), truncated: text.length > 15000 };
}

module.exports = { extractDocument };
