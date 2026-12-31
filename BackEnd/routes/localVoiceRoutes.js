const express = require("express");
const requireAuth = require("../middleware/requireAuth");
const router = express.Router();
router.use(requireAuth);

function serviceError(status, message) {
  return Object.assign(new Error(message), { status });
}

function localVoiceConfig() {
  const raw = String(process.env.LOCAL_VOICE_GATEWAY_URL || "").trim().replace(/\/$/, "");
  if (!raw) throw serviceError(503, "Configure LOCAL_VOICE_GATEWAY_URL in BackEnd/.env.");
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw serviceError(503, "LOCAL_VOICE_GATEWAY_URL must be a valid URL.");
  }
  if (
    !["http:", "https:"].includes(parsed.protocol) ||
    !["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname) ||
    parsed.username ||
    parsed.password
  ) {
    throw serviceError(503, "Local voice gateway must use a loopback address without credentials.");
  }
  // LOCAL_VOICE_GATEWAY_URL points at the OpenAI-compatible /v1 surface; the
  // knowledge and token routes live at /api on the same local server.
  const apiBase = /\/v1$/i.test(parsed.pathname) ? raw.replace(/\/v1$/i, "") : raw;
  return { gatewayBase: raw, apiBase };
}

function gatewayUrl(path) {
  return localVoiceConfig().gatewayBase + path;
}

function voiceApiUrl(path) {
  return localVoiceConfig().apiBase + path;
}

async function readResponse(response) {
  const text = await response.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { message: text.slice(0, 500) };
  }
}

function upstreamMessage(data, fallback) {
  if (data && typeof data === "object") {
    const message = data.detail || data.message;
    if (typeof message === "string" && message.trim()) return message.trim().slice(0, 500);
  }
  return fallback;
}

function forwardError(response, data, fallback) {
  const status = response.status >= 400 && response.status < 600 ? response.status : 502;
  throw serviceError(status, upstreamMessage(data, fallback));
}

async function fetchVoiceApi(path, options = {}) {
  try {
    return await fetch(voiceApiUrl(path), options);
  } catch (error) {
    if (error?.name === "TimeoutError" || error?.name === "AbortError") {
      throw serviceError(504, "The local voice service timed out.");
    }
    throw serviceError(
      503,
      "The local voice service is not reachable. Start the local voice stack and check LOCAL_VOICE_GATEWAY_URL."
    );
  }
}

function positiveId(value, label) {
  const text = String(value ?? "");
  if (!/^\d{1,9}$/.test(text) || Number(text) < 1) throw serviceError(400, `Invalid ${label} ID.`);
  return Number(text);
}

function cleanString(value, { field, max, required = false }) {
  if (value === undefined || value === null) value = "";
  if (typeof value !== "string") throw serviceError(400, `${field} must be text.`);
  const cleaned = value.replace(/\0/g, "").trim();
  if (required && !cleaned) throw serviceError(400, `${field} is required.`);
  if (cleaned.length > max) throw serviceError(400, `${field} must be ${max} characters or fewer.`);
  return cleaned;
}

router.post("/transcribe", express.raw({ type: "multipart/form-data", limit: "12mb" }), async (req, res, next) => {
  try {
    const url = gatewayUrl("/audio/transcriptions");
    if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ message: "Record audio first." });
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": req.headers["content-type"] }, body: req.body, signal: AbortSignal.timeout(60000) });
    if (!response.ok) return res.status(502).json({ message: "Local speech recognition failed. Check the voice gateway and STT model." });
    const data = await response.json();
    res.json({ text: String(data.text || "").slice(0, 2000) });
  } catch (error) { next(error); }
});

router.post("/speak", async (req, res, next) => {
  try {
    const input = String(req.body?.text || "").trim().slice(0, 2000);
    if (!input) return res.status(400).json({ message: "Enter text to speak." });
    const response = await fetch(gatewayUrl("/audio/speech"), {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: "tts-1", voice: "af_nova", input, response_format: "mp3" }),
      signal: AbortSignal.timeout(60000)
    });
    if (!response.ok) return res.status(502).json({ message: "Local speech generation failed." });
    res.type("audio/mpeg").send(Buffer.from(await response.arrayBuffer()));
  } catch (error) { next(error); }
});

// --- Knowledge bases (local SQLite FTS5 store in the voice project) --------

router.get("/knowledge/bases", async (req, res, next) => {
  try {
    const response = await fetchVoiceApi("/api/knowledge/bases", {
      signal: AbortSignal.timeout(15000),
    });
    const data = await readResponse(response);
    if (!response.ok) forwardError(response, data, "Could not list knowledge bases.");
    res.json(data);
  } catch (error) { next(error); }
});

router.post("/knowledge/bases", async (req, res, next) => {
  try {
    const name = cleanString(req.body?.name, { field: "Knowledge base name", max: 80, required: true }).replace(/\s+/g, " ");
    const description = cleanString(req.body?.description, { field: "Description", max: 300 });
    const response = await fetchVoiceApi("/api/knowledge/bases", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, description }),
      signal: AbortSignal.timeout(15000),
    });
    const data = await readResponse(response);
    if (!response.ok) forwardError(response, data, "Could not create the knowledge base.");
    res.status(201).json(data);
  } catch (error) { next(error); }
});

router.delete("/knowledge/bases/:id", async (req, res, next) => {
  try {
    const id = positiveId(req.params.id, "knowledge base");
    const response = await fetchVoiceApi(`/api/knowledge/bases/${id}`, {
      method: "DELETE",
      signal: AbortSignal.timeout(15000),
    });
    const data = await readResponse(response);
    if (!response.ok) forwardError(response, data, "Could not delete the knowledge base.");
    res.json(data);
  } catch (error) { next(error); }
});

router.get("/knowledge/bases/:id/documents", async (req, res, next) => {
  try {
    const id = positiveId(req.params.id, "knowledge base");
    const response = await fetchVoiceApi(`/api/knowledge/bases/${id}/documents`, {
      signal: AbortSignal.timeout(15000),
    });
    const data = await readResponse(response);
    if (!response.ok) forwardError(response, data, "Could not list documents.");
    res.json(data);
  } catch (error) { next(error); }
});

router.post(
  "/knowledge/bases/:id/documents",
  express.raw({ type: "multipart/form-data", limit: "12mb" }),
  async (req, res, next) => {
    try {
      const id = positiveId(req.params.id, "knowledge base");
      const contentType = String(req.headers["content-type"] || "");
      if (!contentType.toLowerCase().startsWith("multipart/form-data")) {
        throw serviceError(400, "Upload a file using multipart form data.");
      }
      if (!Buffer.isBuffer(req.body) || !req.body.length) {
        throw serviceError(400, "Choose a file to upload.");
      }
      const response = await fetchVoiceApi(`/api/knowledge/bases/${id}/documents`, {
        method: "POST",
        headers: { "Content-Type": contentType },
        body: req.body,
        signal: AbortSignal.timeout(120000),
      });
      const data = await readResponse(response);
      if (!response.ok) forwardError(response, data, "Could not upload the document.");
      res.status(201).json(data);
    } catch (error) { next(error); }
  }
);

router.post("/knowledge/bases/:id/text", async (req, res, next) => {
  try {
    const id = positiveId(req.params.id, "knowledge base");
    const title = cleanString(req.body?.title, { field: "Title", max: 200 });
    const content = cleanString(req.body?.content, { field: "Content", max: 500000, required: true });
    const response = await fetchVoiceApi(`/api/knowledge/bases/${id}/documents/text`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, content }),
      signal: AbortSignal.timeout(60000),
    });
    const data = await readResponse(response);
    if (!response.ok) forwardError(response, data, "Could not add the text document.");
    res.status(201).json(data);
  } catch (error) { next(error); }
});

router.delete("/knowledge/documents/:id", async (req, res, next) => {
  try {
    const id = positiveId(req.params.id, "document");
    const response = await fetchVoiceApi(`/api/knowledge/documents/${id}`, {
      method: "DELETE",
      signal: AbortSignal.timeout(15000),
    });
    const data = await readResponse(response);
    if (!response.ok) forwardError(response, data, "Could not delete the document.");
    res.json(data);
  } catch (error) { next(error); }
});

router.post("/knowledge/bases/:id/query", async (req, res, next) => {
  try {
    const id = positiveId(req.params.id, "knowledge base");
    const query = cleanString(req.body?.query, { field: "Query", max: 500, required: true });
    const response = await fetchVoiceApi(`/api/knowledge/bases/${id}/query`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query }),
      signal: AbortSignal.timeout(30000),
    });
    const data = await readResponse(response);
    if (!response.ok) forwardError(response, data, "Could not search the knowledge base.");
    res.json(data);
  } catch (error) { next(error); }
});

module.exports = router;
