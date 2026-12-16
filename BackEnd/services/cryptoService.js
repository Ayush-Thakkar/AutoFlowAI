const crypto = require("crypto");
const { getSecret } = require("./authService");

function getEncryptionKey() {
  const raw = process.env.CREDENTIALS_KEY || getSecret();
  return crypto.createHash("sha256").update(String(raw)).digest();
}

function encryptSecret(plainText) {
  const value = String(plainText || "");
  if (!value) return "";
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

function decryptSecret(payload) {
  if (!payload) return "";
  const [ivPart, tagPart, dataPart] = String(payload).split(".");
  if (!ivPart || !tagPart || !dataPart) return "";
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    getEncryptionKey(),
    Buffer.from(ivPart, "base64url")
  );
  decipher.setAuthTag(Buffer.from(tagPart, "base64url"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataPart, "base64url")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

function maskSecret(plainText) {
  const value = String(plainText || "");
  if (!value) return "";
  if (value.length <= 4) return "••••";
  return `••••${value.slice(-4)}`;
}

module.exports = { encryptSecret, decryptSecret, maskSecret };
