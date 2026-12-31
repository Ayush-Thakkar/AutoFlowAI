const crypto = require("crypto");
const { AgentDispatchClient, SipClient } = require("livekit-server-sdk");
const { renderVariables } = require("./aiService");

function voiceConfig() {
  const url = String(process.env.LIVEKIT_URL || "").trim();
  const key = String(process.env.LIVEKIT_API_KEY || "").trim();
  const secret = String(process.env.LIVEKIT_API_SECRET || "").trim();
  const agent = String(process.env.LIVEKIT_AGENT_NAME || "autoflow-voice").trim();
  const trunk = String(process.env.LIVEKIT_SIP_TRUNK_ID || "").trim();
  if (!url || !key || !secret) throw new Error("Configure LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET for voice calls.");
  const parsed = new URL(url);
  if (!["ws:", "wss:", "http:", "https:"].includes(parsed.protocol)) throw new Error("Invalid LiveKit URL.");
  return { url: url.replace(/^ws/, "http"), key, secret, agent, trunk };
}

async function dispatchVoiceCall(action, context = {}, clients = {}) {
  const number = renderVariables(action.recipientPhone || "", context).trim();
  if (!/^\+[1-9]\d{7,14}$/.test(number)) throw new Error("Enter a valid international phone number.");
  const cfg = voiceConfig();
  if (!cfg.trunk) throw new Error("Telephone calls require a configured LIVEKIT_SIP_TRUNK_ID. Local browser voice does not require a phone trunk.");
  const room = "autoflow-" + crypto.randomUUID();
  const metadata = JSON.stringify({
    instructions: renderVariables(action.callInstructions || "", context),
    greeting: renderVariables(action.callGreeting || "", context),
    voice: String(action.callVoice || "").slice(0, 100),
    knowledge_base: renderVariables(action.callKnowledgeBase || "", context).trim().slice(0, 100)
  });
  const dispatch = clients.dispatch || new AgentDispatchClient(cfg.url, cfg.key, cfg.secret);
  const sip = clients.sip || new SipClient(cfg.url, cfg.key, cfg.secret);
  const job = await dispatch.createDispatch(room, cfg.agent, { metadata });
  try {
    await sip.createSipParticipant(cfg.trunk, number, room, { ringingTimeout: 30, maxCallDuration: 300 });
  } catch (error) {
    await dispatch.deleteDispatch(job.id, room).catch(() => {});
    throw error;
  }
  return { room, dispatchId: job.id };
}

module.exports = { voiceConfig, dispatchVoiceCall };
