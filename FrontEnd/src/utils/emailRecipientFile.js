const EMAIL_ADDRESS_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function readEmailRecipientFile(file) {
  if (!/\.(csv|xlsx|xls)$/i.test(file.name)) throw new Error("Choose a .csv, .xlsx, or .xls recipient file.");
  if (file.size > 5 * 1024 * 1024) throw new Error("Choose a CSV or Excel file smaller than 5 MB.");
  const XLSX = await import("xlsx");
  const workbook = XLSX.read(await file.arrayBuffer(), { type: "array", cellText: true, cellDates: false });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet) throw new Error("The selected file does not contain a worksheet.");
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: "", blankrows: false });
  if (!rows.length || rows.length > 5001) throw new Error("Add between 1 and 5,000 recipient rows to the first sheet.");
  const headers = rows[0] || [];
  const headerIndex = headers.findIndex((value) => /^(e-?mail(?: address)?|recipient(?: email)?)$/i.test(String(value).trim()));
  const emailColumn = headerIndex >= 0 ? headerIndex : 0;
  const hasHeader = headerIndex >= 0 || headers.some((value) => /^(name|first name|last name|company|organization)$/i.test(String(value).trim()));
  const startRow = hasHeader ? 1 : 0;
  const headerNames = hasHeader ? headers.map((value) => String(value || "").trim()) : [];
  const nameColumn = headerNames.findIndex((value) => /^(name|full name|first name)$/i.test(value));
  const recipients = [];
  const recipientRows = [];
  const issues = [];
  const seen = new Set();
  for (let index = startRow; index < rows.length; index += 1) {
    const raw = String(rows[index]?.[emailColumn] ?? "").trim();
    if (!raw) continue;
    const normalized = raw.toLowerCase();
    let reason = "";
    if (raw.length > 254 || !EMAIL_ADDRESS_PATTERN.test(raw)) reason = "Invalid email address";
    else if (seen.has(normalized)) reason = "Duplicate address";
    if (reason) issues.push({ row: index + 1, email: raw.slice(0, 254), reason });
    else {
      seen.add(normalized);
      recipients.push(normalized);
      const fields = {};
      headerNames.forEach((header, columnIndex) => {
        if (!header) return;
        const key = header.toLowerCase().replace(/[^a-z0-9]+(.)/g, (_, next) => next.toUpperCase()).replace(/[^a-z0-9_]/g, "");
        if (!key || key.length > 60 || columnIndex === emailColumn) return;
        const value = String(rows[index]?.[columnIndex] ?? "").trim();
        if (value) fields[key] = value.slice(0, 500);
      });
      recipientRows.push({ email: normalized, name: nameColumn >= 0 ? String(rows[index]?.[nameColumn] ?? "").trim().slice(0, 200) : "", fields });
    }
  }
  if (recipients.length > 5000) throw new Error("A file can contain up to 5,000 unique email addresses.");
  return {
    recipients,
    recipientRows,
    issues,
    emailColumn,
    headerFound: hasHeader,
    rowCount: rows.length - startRow,
    warning: headerIndex < 0 ? "No Email column header was found; the first column was checked for addresses." : "",
  };
}
