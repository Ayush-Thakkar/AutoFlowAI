const { renderVariables } = require("./aiService");

function parseHeaders(rawHeaders, context) {
  if (!rawHeaders || !rawHeaders.trim()) return {};
  const rendered = renderVariables(rawHeaders.trim(), context);
  let parsed;
  try {
    parsed = JSON.parse(rendered);
  } catch {
    throw new Error("HTTP headers must be a valid JSON object, e.g. {\"Authorization\": \"Bearer ...\"}.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("HTTP headers must be a JSON object.");
  }
  const cleanHeaders = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (key.trim()) cleanHeaders[key.trim()] = String(value);
  }
  return cleanHeaders;
}

async function runHttpAction(action, context = {}) {
  const method = (action.httpMethod || "POST").toUpperCase();
  const rawUrl = renderVariables((action.httpUrl || "").trim(), context);
  let parsedUrl;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    throw new Error("Enter a valid http:// or https:// URL for the HTTP Request step.");
  }
  if (!["http:", "https:"].includes(parsedUrl.protocol)) {
    throw new Error("HTTP Request URL must start with http:// or https://.");
  }

  const headers = parseHeaders(action.httpHeaders || "", context);
  const fetchOptions = {
    method,
    headers,
    signal: AbortSignal.timeout(15000),
  };

  if (!["GET", "HEAD"].includes(method)) {
    const bodyText = renderVariables(action.httpBody || "", context);
    if (bodyText) {
      fetchOptions.body = bodyText;
      if (!Object.keys(headers).some((key) => key.toLowerCase() === "content-type")) {
        try {
          JSON.parse(bodyText);
          fetchOptions.headers["Content-Type"] = "application/json";
        } catch {
          fetchOptions.headers["Content-Type"] = "text/plain; charset=utf-8";
        }
      }
    }
  }

  const response = await fetch(parsedUrl.toString(), fetchOptions);
  const text = await response.text();
  const truncatedBody = text.length > 4000 ? `${text.slice(0, 4000)}…` : text;

  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${response.statusText}${truncatedBody ? `: ${truncatedBody.slice(0, 200)}` : ""}`);
  }

  return {
    status: response.status,
    body: truncatedBody,
  };
}

module.exports = { runHttpAction };
