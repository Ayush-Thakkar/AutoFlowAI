const test = require("node:test");
const assert = require("node:assert/strict");
const { dispatchVoiceCall } = require("../services/voiceCallService");

test("voice dispatch requires explicit LiveKit and SIP configuration", async () => {
  const previous = { ...process.env };
  try {
    delete process.env.LIVEKIT_URL;
    await assert.rejects(dispatchVoiceCall({ recipientPhone: "+919876543210" }), /Configure LIVEKIT/);
  } finally { process.env = previous; }
});

test("voice dispatch passes instructions and cleans up when dialing fails", async () => {
  const previous = { ...process.env };
  Object.assign(process.env, { LIVEKIT_URL: "ws://127.0.0.1:7880", LIVEKIT_API_KEY: "devkey", LIVEKIT_API_SECRET: "secret", LIVEKIT_SIP_TRUNK_ID: "trunk", LIVEKIT_AGENT_NAME: "autoflow-voice" });
  try {
    let metadata, deleted = false;
    const clients = {
      dispatch: { createDispatch: async (_room, _agent, options) => { metadata = JSON.parse(options.metadata); return { id: "dispatch" }; },
        deleteDispatch: async () => { deleted = true; } },
      sip: { createSipParticipant: async () => { throw new Error("dial failed"); } }
    };
    await assert.rejects(dispatchVoiceCall({ recipientPhone: "+919876543210", callInstructions: "Say {{ai_output}}", callGreeting: "Hi {{ai_output}}", callVoice: "af_nova", callKnowledgeBase: "{{ai_output}} FAQ" }, { aiOutput: "hello" }, clients), /dial failed/);
    assert.equal(metadata.instructions, "Say hello");
    assert.equal(metadata.greeting, "Hi hello");
    assert.equal(metadata.voice, "af_nova");
    assert.equal(metadata.knowledge_base, "hello FAQ");
    assert.equal(deleted, true);
  } finally { process.env = previous; }
});
