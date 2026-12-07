const User = require("../models/User");
const { SESSION_COOKIE, readCookie, verifySessionToken } = require("../services/authService");

async function requireAuth(req, res, next) {
  const sessionToken = readCookie(req, SESSION_COOKIE);
  const userId = verifySessionToken(sessionToken);
  if (!userId) return res.status(401).json({ message: "Please sign in to continue." });

  try {
    const user = await User.findById(userId).select("name email allowedPartners notificationPreferences");
    if (!user) return res.status(401).json({ message: "Your session is no longer valid. Please sign in again." });
    req.user = user;
    return next();
  } catch (error) {
    return next(error);
  }
}

module.exports = requireAuth;
