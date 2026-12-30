const express = require("express");
const requireAuth = require("../middleware/requireAuth");
const router = express.Router();
router.use(requireAuth);

function gatewayUrl(path) {
  const base = String(process.env.LOCAL_VOICE_GATEWAY_URL || "").trim().replace(/\/$/, "");
  if (!base) throw Object.assign(new Error("Configure LOCAL_VOICE_GATEWAY_URL in BackEnd/.env."), { status: 503 });
  const url = new URL(base);
  if (!["http:", "https:"].includes(url.protocol) || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    throw Object.assign(new Error("Local voice gateway must use a loopback address."), { status: 503 });
  return base + path;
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
module.exports = router;
