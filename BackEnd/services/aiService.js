const AI_REQUEST_TIMEOUT_MS = 60000;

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

function parseAiRows(text) {
  const cleaned = String(text || "").trim().replace(/^\x60\x60\x60(?:json)?\s*/i, "").replace(/\s*\x60\x60\x60$/, "");
  let rows;
  try { rows = JSON.parse(cleaned); }
  catch { throw new Error("AI did not return valid JSON rows. Check the AI input and requested fields."); }
  if (!Array.isArray(rows) || !rows.length || rows.length > 100 ||
      rows.some(row => !row || typeof row !== "object" || Array.isArray(row) ||
        Object.entries(row).some(([key, value]) =>
          !/^[a-zA-Z][a-zA-Z0-9 _-]{0,59}$/.test(key) ||
          ["constructor", "prototype"].includes(key) ||
          !["string", "number", "boolean"].includes(typeof value) ||
          (typeof value === "number" && !Number.isFinite(value)) || String(value).length > 2000))) {
    throw new Error("Rows must contain 1 to 100 objects with simple column names and text, number or boolean values up to 2,000 characters.");
  }
  return rows;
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
    return { recognized: true, value: formatVariableValue(simpleReferences[reference]) };
  }

  const recipientReference = /^recipient\.([a-z][a-z0-9_]*)$/i.exec(reference);
  if (recipientReference) {
    const key = recipientReference[1];
    const recipient = context.recipient || {};
    const fieldKey = Object.keys(recipient.fields || {}).find((field) => field.toLowerCase() === key.toLowerCase());
    const value = key.toLowerCase() === "name"
      ? recipient.name
      : key.toLowerCase() === "email"
        ? recipient.email
        : fieldKey ? recipient.fields[fieldKey] : undefined;
    return { recognized: true, value: formatVariableValue(value) };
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
      const reference = resolveVariableReference(String(match[1]).trim(), context);
      if (!reference.recognized || reference.value.trim() === "") unresolved.push(token);
    }
  }
  return unresolved;
}

// Render every placeholder in a single pass over the original template so that
// substituted values (which may come from untrusted triggers, AI output, or
// external HTTP responses) are never re-expanded as additional placeholders.
function renderVariables(text, context = {}) {
  if (!text) return "";
  return String(text).replace(/\{\{([^{}]*)\}\}/g, (token, rawReference) => {
    const resolved = resolveVariableReference(String(rawReference).trim(), context);
    return resolved.recognized ? resolved.value : token;
  });
}

// Bulk email content is queued before a recipient is selected. Resolve workflow
// variables now, but keep per-recipient variables intact for the batch worker.
function renderVariablesForRecipient(text, context = {}) {
  const preserved = [];
  const protectedText = String(text ?? "").replace(/\{\{\s*(recipient\.[a-z][a-z0-9_]*)\s*\}\}/gi, (token) => {
    const marker = `\u0000RECIPIENT_${preserved.length}\u0000`;
    preserved.push(token);
    return marker;
  });
  let rendered = renderVariables(protectedText, context);
  preserved.forEach((token, index) => {
    rendered = rendered.replace(`\u0000RECIPIENT_${index}\u0000`, token);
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
    signal: AbortSignal.timeout(AI_REQUEST_TIMEOUT_MS),
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: buildSystemInstruction(mode, customPrompt) + (action.aiOutputFormat === "rows" ? "\nReturn only a valid JSON array of 1 to 100 objects, one object per record. Use consistent field names and scalar values. No Markdown or commentary." : "") },
        { role: "user", content: userContent },
      ],
      temperature: 0.3,
      max_tokens: action.aiOutputFormat === "rows" ? 4096 : 900,
    }),
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = payload?.error?.message || payload?.message || `HTTP ${response.status}`;
    throw new Error(`AI request failed: ${detail}`);
  }

  const content = payload?.choices?.[0]?.message?.content;
  if (payload?.choices?.[0]?.finish_reason === "length") {
    throw new Error("AI output reached the model's token limit. Request fewer rows or shorten the input.");
  }
  const output = typeof content === "string" ? content.trim() : "";
  if (!output) {
    throw new Error("The AI model returned an empty response.");
  }
  return action.aiOutputFormat === "rows" ? JSON.stringify(parseAiRows(output)) : output;
}

module.exports = { runAiAction, renderVariables, renderVariablesForRecipient, findUnresolvedVariables, getAiConfig, parseAiRows };
