const crypto = require("crypto");
const mongoose = require("mongoose");
const { normalizeTableColumns, normalizeTableRow } = require("../services/tableRowService");
const Credential = require("../models/Credential");
const Variable = require("../models/Variable");
const DataTable = require("../models/DataTable");
const NodeTestExecution = require("../models/NodeTestExecution");
const { encryptSecret, decryptSecret, maskSecret } = require("../services/cryptoService");
const { isEmailConfigured } = require("../services/emailService");
const { getAiConfig } = require("../services/aiService");
const { getWorkflowInput } = require("./workflowController");
const { listSuspectedWorkflows, diagnoseWorkflowFailure, applyWorkflowFix } = require("../services/autofixService");

const MAX_TABLE_ROWS = 500;
const MAX_TABLES = 25;

function normalizeAlias(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 50);
}

function badRequest(message) {
  return Object.assign(new Error(message), { status: 400 });
}

function getPlatformCapabilities() {
  let aiProvider = (process.env.AGENT_PROVIDER || "openai").trim().toLowerCase();
  let aiModel = process.env.AGENT_MODEL || process.env.OPENAI_AGENT_MODEL || "gpt-4.1-mini";
  let aiConfigured = false;
  try {
    const cfg = getAiConfig();
    aiConfigured = Boolean(cfg.apiKey && cfg.model);
    aiModel = cfg.model;
  } catch {
    aiConfigured = false;
  }

  return [
    {
      id: "smtp",
      platform: "SMTP Email Delivery",
      nodeType: "email",
      configured: isEmailConfigured(),
      account: isEmailConfigured() ? "SMTP configured" : "Not configured",
      detail: isEmailConfigured()
        ? "Outbound email delivery is configured on the server."
        : "Set SMTP_HOST, SMTP_USER, and SMTP_PASS in BackEnd/.env",
    },
    {
      id: "ai",
      platform: `AI Provider (${aiProvider})`,
      nodeType: "ai",
      configured: aiConfigured,
      account: aiModel,
      detail: aiConfigured
        ? `Active model: ${aiModel}`
        : "Add OPENROUTER_API_KEY, AGENT_API_KEY, or OPENAI_API_KEY in BackEnd/.env",
    },
    {
      id: "call_companion",
      platform: "Windows Call Companion",
      nodeType: "call",
      configured: null,
      statusLabel: "Local app",
      account: "Signed in via local DPAPI Windows helper",
      detail: "The API cannot verify whether the Windows companion is installed or running. Check its status on this PC.",
    },
  ];
}

// --- Credentials ---
async function listCredentials(req, res, next) {
  try {
    const rows = await Credential.find({ owner: req.user._id }).sort({ createdAt: -1 }).lean();
    res.json({
      capabilities: getPlatformCapabilities(),
      credentials: rows.map((item) => ({
        id: String(item._id),
        name: item.name,
        alias: item.alias,
        platform: item.platform,
        accountIdentifier: item.accountIdentifier,
        authType: item.authType,
        nodesSupported: item.nodesSupported || ["http"],
        maskedPreview: item.maskedPreview,
        notes: item.notes,
        lastUsedAt: item.lastUsedAt,
        createdAt: item.createdAt,
      })),
    });
  } catch (error) {
    next(error);
  }
}

async function createCredential(req, res, next) {
  try {
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    const platform = typeof req.body?.platform === "string" ? req.body.platform.trim() : "";
    const alias = normalizeAlias(req.body?.alias || name || platform);
    const accountIdentifier = typeof req.body?.accountIdentifier === "string" ? req.body.accountIdentifier.trim() : "";
    const authType = ["api_key", "bearer", "basic", "oauth_note", "webhook_secret", "custom"].includes(req.body?.authType)
      ? req.body.authType
      : "api_key";
    const secret = typeof req.body?.secret === "string" ? req.body.secret.trim() : "";
    const notes = typeof req.body?.notes === "string" ? req.body.notes.trim() : "";
    const nodesSupported = Array.isArray(req.body?.nodesSupported) && req.body.nodesSupported.length
      ? req.body.nodesSupported.map(String)
      : ["http"];

    if (!name || !platform || !alias) {
      return res.status(400).json({ message: "Credential name and platform are required." });
    }
    if (authType !== "oauth_note" && !secret) {
      return res.status(400).json({ message: "Enter the API key, token, or secret to store." });
    }

    const doc = await Credential.create({
      owner: req.user._id,
      name,
      alias,
      platform,
      accountIdentifier,
      authType,
      nodesSupported,
      encryptedSecret: secret ? encryptSecret(secret) : "",
      maskedPreview: secret ? maskSecret(secret) : "Registered account",
      notes,
    });

    res.status(201).json({
      id: String(doc._id),
      name: doc.name,
      alias: doc.alias,
      platform: doc.platform,
      accountIdentifier: doc.accountIdentifier,
      authType: doc.authType,
      nodesSupported: doc.nodesSupported,
      maskedPreview: doc.maskedPreview,
      notes: doc.notes,
      createdAt: doc.createdAt,
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ message: "You already have a credential with that alias." });
    }
    next(error);
  }
}

async function updateCredential(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: "Invalid credential ID." });
    const cred = await Credential.findOne({ _id: req.params.id, owner: req.user._id });
    if (!cred) return res.status(404).json({ message: "Credential not found." });

    if (typeof req.body?.name === "string" && req.body.name.trim()) cred.name = req.body.name.trim();
    if (typeof req.body?.platform === "string" && req.body.platform.trim()) cred.platform = req.body.platform.trim();
    if (typeof req.body?.accountIdentifier === "string") cred.accountIdentifier = req.body.accountIdentifier.trim();
    if (typeof req.body?.notes === "string") cred.notes = req.body.notes.trim();
    if (typeof req.body?.secret === "string" && req.body.secret.trim()) {
      const secret = req.body.secret.trim();
      cred.encryptedSecret = encryptSecret(secret);
      cred.maskedPreview = maskSecret(secret);
    }

    await cred.save();
    res.json({
      id: String(cred._id),
      name: cred.name,
      alias: cred.alias,
      platform: cred.platform,
      accountIdentifier: cred.accountIdentifier,
      authType: cred.authType,
      nodesSupported: cred.nodesSupported,
      maskedPreview: cred.maskedPreview,
      notes: cred.notes,
      createdAt: cred.createdAt,
    });
  } catch (error) {
    next(error);
  }
}

async function deleteCredential(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: "Invalid credential ID." });
    const deleted = await Credential.findOneAndDelete({ _id: req.params.id, owner: req.user._id });
    if (!deleted) return res.status(404).json({ message: "Credential not found." });
    res.json({ message: "Credential removed." });
  } catch (error) {
    next(error);
  }
}

// --- Node Test Executions ---
async function listNodeExecutions(req, res, next) {
  try {
    const query = { owner: req.user._id };
    const actionType = typeof req.query.actionType === "string" ? req.query.actionType : "";
    const status = typeof req.query.status === "string" ? req.query.status : "";
    if (actionType && actionType !== "all") {
      query.actionType = actionType;
    }
    if (status && status !== "all") {
      query.status = status;
    }
    const entries = await NodeTestExecution.find(query)
      .sort({ testedAt: -1 })
      .limit(150)
      .lean();
    res.json(entries.map((entry) => ({ ...entry, id: String(entry._id) })));
  } catch (error) {
    next(error);
  }
}

async function clearNodeExecutions(req, res, next) {
  try {
    await NodeTestExecution.deleteMany({ owner: req.user._id });
    res.json({ message: "Node test execution history cleared." });
  } catch (error) {
    next(error);
  }
}

// --- Variables ---
async function listVariables(req, res, next) {
  try {
    const vars = await Variable.find({ owner: req.user._id }).select("+value +encryptedValue").sort({ key: 1 });
    for (const variable of vars) {
      if (variable.isSecret && !variable.encryptedValue && variable.value) {
        variable.encryptedValue = encryptSecret(variable.value);
        variable.value = "";
        await variable.save();
      }
    }
    res.json(
      vars.map((item) => ({
        id: String(item._id),
        key: item.key,
        value: item.isSecret ? "" : item.value,
        maskedPreview: item.isSecret ? item.maskedPreview : item.value,
        description: item.description,
        isSecret: Boolean(item.isSecret),
        updatedAt: item.updatedAt,
      }))
    );
  } catch (error) {
    next(error);
  }
}

async function createVariable(req, res, next) {
  try {
    const key = String(req.body?.key || "").trim();
    const value = String(req.body?.value ?? "");
    const description = String(req.body?.description || "").trim();
    const isSecret = Boolean(req.body?.isSecret);
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,59}$/.test(key)) {
      return res.status(400).json({ message: "Variable key must start with a letter/underscore and use letters, numbers, or underscores only." });
    }
    const created = await Variable.create({
      owner: req.user._id,
      key,
      value: isSecret ? "" : value,
      encryptedValue: isSecret ? encryptSecret(value) : "",
      maskedPreview: isSecret ? maskSecret(value) : value,
      description,
      isSecret,
    });
    res.status(201).json({
      id: String(created._id),
      key: created.key,
      value: created.isSecret ? "" : created.value,
      maskedPreview: created.maskedPreview,
      description: created.description,
      isSecret: created.isSecret,
      updatedAt: created.updatedAt,
    });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: "A variable with this key already exists." });
    next(error);
  }
}

async function updateVariable(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: "Invalid variable ID." });
    const variable = await Variable.findOne({ _id: req.params.id, owner: req.user._id }).select("+value +encryptedValue");
    if (!variable) return res.status(404).json({ message: "Variable not found." });

    if (typeof req.body?.description === "string") variable.description = req.body.description.trim();
    const nextIsSecret = typeof req.body?.isSecret === "boolean" ? req.body.isSecret : variable.isSecret;
    let currentValue = variable.isSecret
      ? (variable.encryptedValue ? decryptSecret(variable.encryptedValue) : variable.value || "")
      : variable.value || "";
    if (typeof req.body?.value === "string" && (!variable.isSecret || req.body.value !== "")) currentValue = req.body.value;
    variable.isSecret = nextIsSecret;
    if (nextIsSecret) {
      variable.encryptedValue = encryptSecret(currentValue);
      variable.value = "";
    } else {
      variable.value = currentValue;
      variable.encryptedValue = "";
    }
    variable.maskedPreview = variable.isSecret ? maskSecret(currentValue) : currentValue;
    await variable.save();

    res.json({
      id: String(variable._id),
      key: variable.key,
      value: variable.isSecret ? "" : variable.value,
      maskedPreview: variable.maskedPreview,
      description: variable.description,
      isSecret: variable.isSecret,
      updatedAt: variable.updatedAt,
    });
  } catch (error) {
    next(error);
  }
}

async function deleteVariable(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: "Invalid variable ID." });
    const deleted = await Variable.findOneAndDelete({ _id: req.params.id, owner: req.user._id });
    if (!deleted) return res.status(404).json({ message: "Variable not found." });
    res.json({ message: "Variable deleted." });
  } catch (error) {
    next(error);
  }
}

// --- Data Tables ---
function formatTable(table) {
  return {
    id: String(table._id),
    name: table.name,
    slug: table.slug,
    description: table.description || "",
    columns: table.columns || [],
    rows: table.rows || [],
    updatedAt: table.updatedAt,
  };
}

async function listTables(req, res, next) {
  try {
    const tables = await DataTable.find({ owner: req.user._id }).sort({ updatedAt: -1 }).lean();
    res.json(tables.map(formatTable));
  } catch (error) {
    next(error);
  }
}

async function createTable(req, res, next) {
  try {
    const count = await DataTable.countDocuments({ owner: req.user._id });
    if (count >= MAX_TABLES) return res.status(403).json({ message: `You can create up to ${MAX_TABLES} data tables.` });
    const name = String(req.body?.name || "").trim();
    const slug = normalizeAlias(req.body?.slug || name);
    const description = String(req.body?.description || "").trim();
    if (!name || !slug) return res.status(400).json({ message: "Enter a valid table name." });

    const rawColumns = Array.isArray(req.body?.columns) ? req.body.columns : [{ name: "Title", type: "text" }];
    const columns = normalizeTableColumns(rawColumns);

    const created = await DataTable.create({
      owner: req.user._id,
      name,
      slug,
      description,
      columns,
      rows: [],
    });
    res.status(201).json(formatTable(created));
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: "You already have a data table with that slug/name." });
    next(error);
  }
}

async function updateTable(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: "Invalid table ID." });
    const table = await DataTable.findOne({ _id: req.params.id, owner: req.user._id });
    if (!table) return res.status(404).json({ message: "Data table not found." });

    if (typeof req.body?.name === "string" && req.body.name.trim()) table.name = req.body.name.trim();
    if (typeof req.body?.description === "string") table.description = req.body.description.trim();
    const hasColumns = req.body?.columns !== undefined;
    if (hasColumns) {
      if (!Array.isArray(req.body.columns)) throw badRequest("Columns must be an array.");
      table.columns = normalizeTableColumns(req.body.columns);
    }
    if (req.body?.rows !== undefined) {
      if (!Array.isArray(req.body.rows)) throw badRequest("Rows must be an array.");
      if (req.body.rows.length > MAX_TABLE_ROWS) {
        throw badRequest(`Tables can hold up to ${MAX_TABLE_ROWS} rows.`);
      }
      const seenIds = new Set();
      table.rows = req.body.rows.map((row) => {
        const normalized = normalizeTableRow(row, table.columns);
        let rowId = row?._rowId;
        if (rowId === undefined || rowId === null) {
          do { rowId = crypto.randomUUID().slice(0, 8); } while (seenIds.has(rowId));
        } else {
          if (typeof rowId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(rowId.trim())) {
            throw badRequest("Row IDs may contain only letters, numbers, underscores, and hyphens (up to 64 characters).");
          }
          rowId = rowId.trim();
          if (seenIds.has(rowId)) throw badRequest("Row IDs must be unique.");
        }
        seenIds.add(rowId);
        return { ...normalized, _rowId: rowId };
      });
    } else if (hasColumns && (table.rows || []).length) {
      const seenIds = new Set();
      table.rows = (table.rows || []).map((row) => {
        const raw = row && typeof row.toObject === "function" ? row.toObject() : row;
        const normalized = normalizeTableRow(raw, table.columns);
        let rowId = raw?._rowId;
        if (typeof rowId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(rowId.trim())) {
          rowId = crypto.randomUUID().slice(0, 8);
        } else {
          rowId = rowId.trim();
        }
        while (seenIds.has(rowId)) rowId = crypto.randomUUID().slice(0, 8);
        seenIds.add(rowId);
        return { ...normalized, _rowId: rowId };
      });
    }
    await table.save();
    res.json(formatTable(table));
  } catch (error) {
    next(error);
  }
}

async function addTableRow(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: "Invalid table ID." });
    const table = await DataTable.findOne({ _id: req.params.id, owner: req.user._id });
    if (!table) return res.status(404).json({ message: "Data table not found." });
    if ((table.rows || []).length >= MAX_TABLE_ROWS) {
      return res.status(400).json({ message: `Tables can hold up to ${MAX_TABLE_ROWS} rows.` });
    }
    const rowInput = normalizeTableRow(req.body?.row, table.columns);
    const newRow = { ...rowInput, _rowId: crypto.randomUUID().slice(0, 8) };
    table.rows.push(newRow);
    await table.save();
    res.status(201).json(formatTable(table));
  } catch (error) {
    next(error);
  }
}

async function deleteTableRow(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: "Invalid table ID." });
    const table = await DataTable.findOne({ _id: req.params.id, owner: req.user._id });
    if (!table) return res.status(404).json({ message: "Data table not found." });
    table.rows = (table.rows || []).filter((row) => String(row._rowId) !== String(req.params.rowId));
    await table.save();
    res.json(formatTable(table));
  } catch (error) {
    next(error);
  }
}

async function deleteTable(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: "Invalid table ID." });
    const deleted = await DataTable.findOneAndDelete({ _id: req.params.id, owner: req.user._id });
    if (!deleted) return res.status(404).json({ message: "Data table not found." });
    res.json({ message: "Data table deleted." });
  } catch (error) {
    next(error);
  }
}

// --- Autofix ---
async function getAutofixCandidates(req, res, next) {
  try {
    const items = await listSuspectedWorkflows(req.user._id);
    res.json(items);
  } catch (error) {
    next(error);
  }
}

async function diagnoseAutofix(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.workflowId)) return res.status(400).json({ message: "Invalid workflow ID." });
    const result = await diagnoseWorkflowFailure(req.user._id, req.params.workflowId);
    res.json(result);
  } catch (error) {
    next(error);
  }
}

async function applyAutofix(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.workflowId)) return res.status(400).json({ message: "Invalid workflow ID." });
    const updated = await applyWorkflowFix(req.user._id, req.params.workflowId, req.body?.proposedPatch, getWorkflowInput);
    res.json({ message: `Applied Autofix to "${updated.name}".`, workflow: updated });
  } catch (error) {
    next(error);
  }
}

module.exports = {
  listCredentials,
  createCredential,
  updateCredential,
  deleteCredential,
  listNodeExecutions,
  clearNodeExecutions,
  listVariables,
  createVariable,
  updateVariable,
  deleteVariable,
  listTables,
  createTable,
  updateTable,
  addTableRow,
  deleteTableRow,
  deleteTable,
  getAutofixCandidates,
  diagnoseAutofix,
  applyAutofix,
};
