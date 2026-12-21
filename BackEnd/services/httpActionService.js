const dns = require("dns").promises;
const http = require("http");
const https = require("https");
const { isIP } = require("net");
const { renderVariables } = require("./aiService");

const REQUEST_TIMEOUT_MS = 15000;
const MAX_RESPONSE_BYTES = 1024 * 1024;
const MAX_REDIRECTS = 3;

function parseHeaders(rawHeaders, context) {
  if (!rawHeaders || !rawHeaders.trim()) return {};
  const rendered = renderVariables(rawHeaders.trim(), context);
  let parsed;
  try {
    parsed = JSON.parse(rendered);
  } catch {
    throw new Error('HTTP headers must be a valid JSON object, e.g. {"Authorization": "Bearer ..."}.');
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("HTTP headers must be a JSON object.");
  }
  const restrictedHeaders = new Set(["host", "content-length", "transfer-encoding", "connection", "proxy-authorization", "upgrade"]);
  const cleanHeaders = {};
  for (const [key, value] of Object.entries(parsed)) {
    const normalized = key.trim().toLowerCase();
    if (!normalized) continue;
    if (restrictedHeaders.has(normalized)) throw new Error(`The ${key} header is managed by AutoFlowAI and cannot be set manually.`);
    cleanHeaders[key.trim()] = String(value);
  }
  return cleanHeaders;
}

function inIpv4Range(address, network, prefix) {
  const toInt = (ip) => ip.split(".").reduce((value, part) => ((value << 8) | Number(part)) >>> 0, 0);
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (toInt(address) & mask) === (toInt(network) & mask);
}

function expandIpv6(address) {
  let value = address.toLowerCase().split("%")[0];
  if (value.includes(".")) {
    const lastColon = value.lastIndexOf(":");
    const ipv4 = value.slice(lastColon + 1);
    if (!isIP(ipv4)) return null;
    const octets = ipv4.split(".").map(Number);
    value = `${value.slice(0, lastColon)}:${((octets[0] << 8) | octets[1]).toString(16)}:${((octets[2] << 8) | octets[3]).toString(16)}`;
  }
  const halves = value.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = 8 - left.length - right.length;
  if ((halves.length === 1 && fill !== 0) || fill < 0) return null;
  return [...left, ...Array(fill).fill("0"), ...right].map((part) => Number.parseInt(part || "0", 16));
}

function isPublicAddress(address) {
  const family = isIP(address);
  if (family === 4) {
    const blockedRanges = [
      ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
      ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
      ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
      ["224.0.0.0", 4], ["240.0.0.0", 4],
    ];
    return !blockedRanges.some(([network, prefix]) => inIpv4Range(address, network, prefix));
  }
  if (family !== 6) return false;
  const groups = expandIpv6(address);
  if (!groups) return false;
  const isV4Mapped = groups.slice(0, 5).every((part) => part === 0) && groups[5] === 0xffff;
  if (isV4Mapped) {
    const mappedV4 = `${groups[6] >> 8}.${groups[6] & 255}.${groups[7] >> 8}.${groups[7] & 255}`;
    return isPublicAddress(mappedV4);
  }
  const isUnspecified = groups.every((part) => part === 0);
  const isLoopback = groups.slice(0, 7).every((part) => part === 0) && groups[7] === 1;
  const isUniqueLocal = (groups[0] & 0xfe00) === 0xfc00;
  const isLinkLocal = (groups[0] & 0xffc0) === 0xfe80;
  const isMulticast = (groups[0] & 0xff00) === 0xff00;
  const isDocumentation = groups[0] === 0x2001 && groups[1] === 0x0db8;
  const isTransitionRange = (groups[0] === 0x2001 && groups[1] <= 0x01ff) || groups[0] === 0x2002;
  const isGlobalUnicast = (groups[0] & 0xe000) === 0x2000;
  return isGlobalUnicast && !isUnspecified && !isLoopback && !isUniqueLocal && !isLinkLocal && !isMulticast && !isDocumentation && !isTransitionRange;
}

async function resolvePublicAddresses(url) {
  const hostname = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!hostname || hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local") || hostname.endsWith(".internal")) {
    throw new Error("HTTP Request URLs cannot target local or internal hosts.");
  }
  const records = isIP(hostname)
    ? [{ address: hostname, family: isIP(hostname) }]
    : await dns.lookup(hostname, { all: true, verbatim: true });
  if (!records.length || records.some(({ address }) => !isPublicAddress(address))) {
    throw new Error("HTTP Request URLs must resolve only to public IP addresses.");
  }
  return records;
}

function pinnedLookup(resolvedAddresses) {
  return (_hostname, options, callback) => {
    if (typeof options === "function") {
      callback = options;
      options = {};
    }
    const requestedFamily = typeof options === "number" ? options : options?.family;
    const candidates = requestedFamily === 4 || requestedFamily === 6
      ? resolvedAddresses.filter(({ family }) => family === requestedFamily)
      : resolvedAddresses;
    if (!candidates.length) {
      const error = new Error("No matching public IP address was found for the HTTP Request URL.");
      error.code = "ENOTFOUND";
      callback(error);
      return;
    }
    if (options && typeof options === "object" && options.all) {
      callback(null, candidates.map(({ address, family }) => ({ address, family })));
      return;
    }
    callback(null, candidates[0].address, candidates[0].family);
  };
}

async function requestOnce(url, method, headers, body, resolvedAddresses) {
  const transport = url.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    const request = transport.request(url, {
      method,
      headers,
      lookup: pinnedLookup(resolvedAddresses),
    }, (response) => {
      const chunks = [];
      let totalBytes = 0;
      response.on("data", (chunk) => {
        totalBytes += chunk.length;
        if (totalBytes > MAX_RESPONSE_BYTES) {
          response.destroy(new Error("HTTP response exceeded the 1 MB limit."));
          return;
        }
        chunks.push(chunk);
      });
      response.on("end", () => resolve({
        status: response.statusCode || 0,
        statusText: response.statusMessage || "",
        headers: response.headers,
        body: Buffer.concat(chunks).toString("utf8"),
      }));
      response.on("error", reject);
    });
    request.setTimeout(REQUEST_TIMEOUT_MS, () => request.destroy(new Error("HTTP Request timed out after 15 seconds.")));
    request.on("error", reject);
    request.end(body);
  });
}

async function runHttpAction(action, context = {}) {
  let method = (action.httpMethod || "GET").toUpperCase();
  let rawUrl = renderVariables((action.httpUrl || "").trim(), context);
  if (!rawUrl) throw new Error("HTTP Request URL is required.");
  let url;
  try { url = new URL(rawUrl); }
  catch { throw new Error("Enter a valid http:// or https:// URL for the HTTP Request step."); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new Error("HTTP Request URL must use http:// or https:// and cannot contain embedded credentials.");
  }

  const headers = parseHeaders(action.httpHeaders || "", context);
  let body = null;
  if (!["GET", "HEAD"].includes(method)) {
    const bodyText = renderVariables(action.httpBody || "", context);
    if (bodyText) {
      body = bodyText;
      if (!Object.keys(headers).some((key) => key.toLowerCase() === "content-type")) {
        try { JSON.parse(bodyText); headers["Content-Type"] = "application/json"; }
        catch { headers["Content-Type"] = "text/plain; charset=utf-8"; }
      }
    }
  }

  let response;
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
    const resolvedAddresses = await resolvePublicAddresses(url);
    response = await requestOnce(url, method, headers, body, resolvedAddresses);
    const location = response.headers.location;
    const isRedirect = [301, 302, 303, 307, 308].includes(response.status) && location;
    if (!isRedirect) break;
    if (redirects === MAX_REDIRECTS) throw new Error("HTTP Request exceeded the 3-redirect limit.");
    const nextUrl = new URL(location, url);
    if (!["http:", "https:"].includes(nextUrl.protocol) || nextUrl.username || nextUrl.password) {
      throw new Error("HTTP redirects must use http:// or https:// and cannot contain embedded credentials.");
    }
    if (nextUrl.origin !== url.origin) throw new Error("Cross-origin HTTP redirects are not followed.");
    if ([301, 302, 303].includes(response.status) && method !== "GET" && method !== "HEAD") {
      method = "GET";
      body = null;
      for (const key of Object.keys(headers)) {
        if (["content-type", "content-encoding"].includes(key.toLowerCase())) delete headers[key];
      }
    }
    url = nextUrl;
  }

  const truncatedBody = response.body.length > 4000 ? `${response.body.slice(0, 4000)}…` : response.body;
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`HTTP ${response.status} ${response.statusText}${truncatedBody ? `: ${truncatedBody.slice(0, 200)}` : ""}`);
  }
  return { status: response.status, body: truncatedBody };
}

module.exports = { runHttpAction };
