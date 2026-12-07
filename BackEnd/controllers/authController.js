const User = require("../models/User");
const {
  createPasswordHash,
  passwordMatches,
  setSessionCookie,
  clearSessionCookie,
} = require("../services/authService");

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function safeUser(user) {
  return { id: String(user._id), name: user.name, email: user.email, notificationPreferences: user.notificationPreferences || { inviteUpdates: true } };
}

function validateCredentials({ name, email, password }, requireName) {
  const cleanName = typeof name === "string" ? name.trim() : "";
  const cleanEmail = typeof email === "string" ? email.trim().toLowerCase() : "";

  if (requireName && (!cleanName || cleanName.length > 80)) {
    return { error: "Enter your name (up to 80 characters)." };
  }
  if (!cleanEmail || cleanEmail.length > 254 || !emailPattern.test(cleanEmail)) {
    return { error: "Enter a valid email address." };
  }
  if (typeof password !== "string" || password.length < 8 || password.length > 128) {
    return { error: "Password must be between 8 and 128 characters." };
  }
  return { name: cleanName, email: cleanEmail, password };
}

async function signup(req, res, next) {
  const credentials = validateCredentials(req.body || {}, true);
  if (credentials.error) return res.status(400).json({ message: credentials.error });

  try {
    const existing = await User.findOne({ email: credentials.email }).select("_id");
    if (existing) return res.status(409).json({ message: "An account with this email already exists." });

    const { passwordSalt, passwordHash } = await createPasswordHash(credentials.password);
    const user = await User.create({
      name: credentials.name,
      email: credentials.email,
      passwordSalt,
      passwordHash,
    });
    setSessionCookie(res, user._id);
    return res.status(201).json({ user: safeUser(user) });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: "An account with this email already exists." });
    return next(error);
  }
}

async function login(req, res, next) {
  const credentials = validateCredentials(req.body || {}, false);
  if (credentials.error) return res.status(400).json({ message: credentials.error });

  try {
    const user = await User.findOne({ email: credentials.email }).select("+passwordSalt +passwordHash");
    const matches = user && await passwordMatches(credentials.password, user.passwordSalt, user.passwordHash);
    if (!matches) return res.status(401).json({ message: "Email or password is incorrect." });

    setSessionCookie(res, user._id);
    return res.json({ user: safeUser(user) });
  } catch (error) {
    return next(error);
  }
}

function logout(req, res) {
  clearSessionCookie(res);
  return res.json({ message: "You have signed out." });
}

function me(req, res) {
  return res.json({ user: safeUser(req.user) });
}

module.exports = { signup, login, logout, me };
