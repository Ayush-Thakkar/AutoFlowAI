const crypto = require("crypto");

const SESSION_COOKIE = "autoflow_session";
const SESSION_DURATION_SECONDS = 7 * 24 * 60 * 60;

function getSecret() {
  const secret = process.env.AUTH_SECRET || "";
  if (secret.length < 32) throw new Error("AUTH_SECRET must contain at least 32 characters.");
  return secret;
}

function encode(value) {
  return Buffer.from(value).toString("base64url");
}

function hashPassword(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (error, derivedKey) => {
      if (error) reject(error);
      else resolve(derivedKey);
    });
  });
}

async function createPasswordHash(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const passwordHash = (await hashPassword(password, salt)).toString("hex");
  return { passwordSalt: salt, passwordHash };
}

async function passwordMatches(password, salt, savedHash) {
  const expected = Buffer.from(savedHash, "hex");
  const actual = await hashPassword(password, salt);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function createSessionToken(userId) {
  const header = encode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = encode(JSON.stringify({
    sub: String(userId),
    exp: Math.floor(Date.now() / 1000) + SESSION_DURATION_SECONDS,
  }));
  const unsignedToken = `${header}.${payload}`;
  const signature = crypto.createHmac("sha256", getSecret()).update(unsignedToken).digest("base64url");
  return `${unsignedToken}.${signature}`;
}

function verifySessionToken(token) {
  try {
    const [header, payload, signature, extra] = String(token || "").split(".");
    if (!header || !payload || !signature || extra) return null;

    const unsignedToken = `${header}.${payload}`;
    const expected = crypto.createHmac("sha256", getSecret()).update(unsignedToken).digest();
    const received = Buffer.from(signature, "base64url");
    if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) return null;

    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!claims.sub || !Number.isFinite(claims.exp) || claims.exp <= Math.floor(Date.now() / 1000)) return null;
    return claims.sub;
  } catch {
    return null;
  }
}

function readCookie(req, cookieName) {
  const cookies = (req.headers.cookie || "").split(";");
  const cookie = cookies.find((item) => item.trim().startsWith(`${cookieName}=`));
  return cookie ? cookie.trim().slice(cookieName.length + 1) : "";
}

function sessionCookieOptions() {
  const isProduction = process.env.NODE_ENV === "production";
  // SameSite=None is only used when explicitly requested (for a genuinely
  // cross-site frontend). Defaulting to Lax blocks cross-site CSRF requests.
  const requestedSameSite = String(process.env.COOKIE_SAME_SITE || "lax").trim().toLowerCase();
  const sameSite = ["lax", "strict", "none"].includes(requestedSameSite) ? requestedSameSite : "lax";
  return {
    httpOnly: true,
    secure: isProduction || sameSite === "none",
    sameSite,
    path: "/",
    maxAge: SESSION_DURATION_SECONDS * 1000,
  };
}

function setSessionCookie(res, userId) {
  res.cookie(SESSION_COOKIE, createSessionToken(userId), sessionCookieOptions());
}

function clearSessionCookie(res) {
  const { maxAge, ...options } = sessionCookieOptions();
  res.clearCookie(SESSION_COOKIE, options);
}

module.exports = {
  SESSION_COOKIE,
  createPasswordHash,
  passwordMatches,
  createSessionToken,
  verifySessionToken,
  readCookie,
  setSessionCookie,
  clearSessionCookie,
  getSecret,
};
