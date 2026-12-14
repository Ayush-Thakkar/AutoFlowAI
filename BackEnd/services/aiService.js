function getAiConfig() {
  const providerName = (process.env.AGENT_PROVIDER || "openai").trim().toLowerCase();

  if (providerName === "openrouter") {
    if (!process.env.OPENROUTER_API_KEY) {
      throw new Error("AI action is not configured. Add OPENROUTER_API_KEY to BackEnd/.env.");
    }
    return {
      apiKey: process.env.OPENROUTER_API_KEY,
      baseURL: (process.env.AGENT_BASE_URL || "https://openrouter.ai/api/v1").replace(/\/$/, ""),
      model: process.env.AGENT_MODEL || "openrouter/free",
    };
  }

  if (providerName === "openai") {
    if (!process.env.OPENAI_API_KEY) {
      throw new Error("AI action is not configured. Add OPENROUTER_API_KEY or OPENAI_API_KEY to BackEnd/.env.");
    }
    return {
      apiKey: process.env.OPENAI_API_KEY,
      baseURL: "https://api.openai.com/v1",
      model: process.env.OPENAI_AGENT_MODEL || "gpt-4.1-mini",
    };
  }

  throw new Error(`Unsupported AGENT_PROVIDER '${providerName}'. Use 'openrouter' or 'openai'.`);
}

function buildSystemInstruction(mode, customPrompt) {
  if (mode === "action_items") {
    return "You extract clear, concise action items and next steps from the provided text. Use short bullet points.";
  }
  if (mode === "custom") {
    return "You are an automation assistant executing a workflow step. Follow the user's instruction accurately and concisely.";
  }
  const extra = customPrompt ? ` Additional instruction: ${customPrompt}` : "";
  return `You summarize documents and notes into a clear, concise summary with key takeaways.${extra}`;
}

async function runAiAction(action, previousOutput = "") {
  const { apiKey, baseURL, model } = getAiConfig();
  const mode = action.aiMode || "summarize";
  const customPrompt = (action.aiPrompt || "").trim();
  const rawInput = (action.aiInput || "").replaceAll("{{ai_output}}", previousOutput || "").trim();

  if (!rawInput && !customPrompt) {
    throw new Error("Add text to summarize or a prompt for the AI action.");
  }

  const userContent = mode === "custom"
    ? [customPrompt, rawInput ? `\n\nContext:\n${rawInput}` : ""].filter(Boolean).join("")
    : rawInput || customPrompt;

  const response = await fetch(`${baseURL}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: buildSystemInstruction(mode, customPrompt) },
        { role: "user", content: userContent },
      ],
      temperature: 0.3,
      max_tokens: 900,
    }),
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = payload?.error?.message || payload?.message || `HTTP ${response.status}`;
    throw new Error(`AI request failed: ${detail}`);
  }

  const content = payload?.choices?.[0]?.message?.content;
  const output = typeof content === "string" ? content.trim() : "";
  if (!output) {
    throw new Error("The AI model returned an empty response.");
  }
  return output;
}

module.exports = { runAiAction };
