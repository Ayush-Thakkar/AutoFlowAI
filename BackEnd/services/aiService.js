function getAiConfig() {
  const providerName = (process.env.AGENT_PROVIDER || "openai").trim().toLowerCase();

  if (["openrouter", "openai-compatible", "kodekey", "kodekloud"].includes(providerName)) {
    const apiKey = providerName === "openrouter"
      ? process.env.OPENROUTER_API_KEY
      : process.env.AGENT_API_KEY || process.env.KODEKEY_API_KEY;
    if (!apiKey) {
      throw new Error(`AI action is not configured. Add ${providerName === "openrouter" ? "OPENROUTER_API_KEY" : "AGENT_API_KEY"} to BackEnd/.env.`);
    }
    const model = process.env.AGENT_MODEL || (providerName === "openrouter" ? "openrouter/free" : "");
    if (!model) throw new Error("AI action is not configured. Add AGENT_MODEL with the model ID from your AI service.");
    return {
      apiKey,
      baseURL: (process.env.AGENT_BASE_URL || (providerName === "openrouter" ? "https://openrouter.ai/api/v1" : "https://api.ai.kodekloud.com/v1")).replace(/\/$/, ""),
      model,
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

  throw new Error(`Unsupported AGENT_PROVIDER '${providerName}'. Use 'openrouter', 'openai-compatible', or 'openai'.`);
}

function buildSystemInstruction(mode, customPrompt) {
  if (mode === "action_items") {
    return "You extract clear, concise action items and next steps from the provided text. Use short bullet points.";
  }
  if (mode === "classify") {
    return `You classify or evaluate the provided input according to the user's criteria. Reply concisely with the classification label or short decision.${customPrompt ? ` Criteria: ${customPrompt}` : ""}`;
  }
  if (mode === "custom") {
    return "You are an automation assistant executing a workflow step. Follow the user's instruction accurately and concisely.";
  }
  const extra = customPrompt ? ` Additional instruction: ${customPrompt}` : "";
  return `You summarize documents and notes into a clear, concise summary with key takeaways.${extra}`;
}

function formatVariableValue(value) {
  if (value === undefined || value === null) return "";
  return typeof value === "string" ? value : JSON.stringify(value);
}

function resolveVariableReference(reference, context = {}) {
  const simpleReferences = {
    ai_output: context.aiOutput,
    "http.body": context.httpBody,
    "http.status": context.httpStatus,
    "trigger.payload": context.triggerPayloadText,
    "trigger.message": context.triggerMessage,
    "trigger.sessionId": context.triggerSessionId,
    "trigger.type": context.triggerType,
    agent_output: context.agentOutput,
    last_output: context.lastOutput,
    "workflow.name": context.workflowName,
  };
  if (Object.prototype.hasOwnProperty.call(simpleReferences, reference)) {
    return { recognized: true, value: simpleReferences[reference] == null ? "" : String(simpleReferences[reference]) };
  }

  let match = /^var\.([A-Za-z0-9_]+)$/.exec(reference);
  if (match) {
    const key = match[1];
    const value = context.variables && Object.prototype.hasOwnProperty.call(context.variables, key)
      ? context.variables[key]
      : "";
    return { recognized: true, value: value == null ? "" : String(value) };
  }

  match = /^cred\.([a-z0-9_-]+)$/i.exec(reference);
  if (match) {
    const key = match[1].toLowerCase();
    const value = context.credentials && Object.prototype.hasOwnProperty.call(context.credentials, key)
      ? context.credentials[key]
      : "";
    return { recognized: true, value: value == null ? "" : String(value) };
  }

  match = /^table\.([a-z0-9_-]+)$/i.exec(reference);
  if (match) {
    const key = match[1].toLowerCase();
    const value = context.tables && Object.prototype.hasOwnProperty.call(context.tables, key)
      ? context.tables[key]
      : "";
    return { recognized: true, value: value == null ? "" : String(value) };
  }

  match = /^value\.([a-z][a-z0-9_-]{0,59})$/i.exec(reference);
  if (match) {
    const key = match[1].toLowerCase();
    const value = context.values && Object.prototype.hasOwnProperty.call(context.values, key)
      ? context.values[key]
      : "";
    return { recognized: true, value: formatVariableValue(value) };
  }

  return { recognized: false, value: "" };
}

function findUnresolvedVariables(templates, context = {}) {
  const texts = Array.isArray(templates) ? templates : [templates];
  const unresolved = [];
  const seen = new Set();
  for (const template of texts) {
    const text = String(template ?? "");
    for (const match of text.matchAll(/\{\{([^{}]*)\}\}/g)) {
      const token = match[0];
      if (seen.has(token)) continue;
      seen.add(token);
      const reference = resolveVariableReference(match[1], context);
      if (!reference.recognized || reference.value.trim() === "") unresolved.push(token);
    }
  }
  return unresolved;
}

function renderVariables(text, context = {}) {
  if (!text) return "";
  let rendered = String(text)
    .replaceAll("{{ai_output}}", formatVariableValue(context.aiOutput))
    .replaceAll("{{http.body}}", formatVariableValue(context.httpBody))
    .replaceAll("{{http.status}}", formatVariableValue(context.httpStatus))
    .replaceAll("{{trigger.payload}}", formatVariableValue(context.triggerPayloadText))
    .replaceAll("{{trigger.message}}", formatVariableValue(context.triggerMessage))
    .replaceAll("{{trigger.sessionId}}", formatVariableValue(context.triggerSessionId))
    .replaceAll("{{trigger.type}}", formatVariableValue(context.triggerType))
    .replaceAll("{{agent_output}}", formatVariableValue(context.agentOutput))
    .replaceAll("{{last_output}}", formatVariableValue(context.lastOutput))
    .replaceAll("{{workflow.name}}", formatVariableValue(context.workflowName));

  rendered = rendered.replace(/\{\{var\.([A-Za-z0-9_]+)\}\}/g, (_, key) => (
    context.variables && Object.prototype.hasOwnProperty.call(context.variables, key)
      ? String(context.variables[key] ?? "")
      : ""
  ));

  rendered = rendered.replace(/\{\{cred\.([a-z0-9_-]+)\}\}/gi, (_, alias) => {
    const key = String(alias).toLowerCase();
    return context.credentials && Object.prototype.hasOwnProperty.call(context.credentials, key)
      ? String(context.credentials[key] ?? "")
      : "";
  });

  rendered = rendered.replace(/\{\{table\.([a-z0-9_-]+)\}\}/gi, (_, slug) => {
    const key = String(slug).toLowerCase();
    return context.tables && Object.prototype.hasOwnProperty.call(context.tables, key)
      ? String(context.tables[key] ?? "")
      : "";
  });

  rendered = rendered.replace(/\{\{value\.([a-z][a-z0-9_-]{0,59})\}\}/gi, (_, name) => {
    const key = String(name).toLowerCase();
    const value = context.values && Object.prototype.hasOwnProperty.call(context.values, key) ? context.values[key] : "";
    return formatVariableValue(value);
  });

  return rendered;
}

async function runAiAction(action, context = {}) {
  const { apiKey, baseURL, model } = getAiConfig();
  const mode = action.aiMode || "summarize";
  const customPrompt = renderVariables((action.aiPrompt || "").trim(), context);
  let rawInput = renderVariables((action.aiInput || "").trim(), context);

  if (!rawInput) {
    rawInput = (context.lastOutput || context.triggerPayloadText || "").trim();
  }

  if (!rawInput && !customPrompt) {
    throw new Error("Add text to process or a prompt for the AI action.");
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

module.exports = { runAiAction, renderVariables, findUnresolvedVariables, getAiConfig };
