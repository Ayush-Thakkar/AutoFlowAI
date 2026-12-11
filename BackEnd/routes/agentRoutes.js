const express = require("express");
const requireAuth = require("../middleware/requireAuth");
const { chatWithWorkflowAssistant } = require("../services/workflowAssistant");

const router = express.Router();
router.use(requireAuth);
const requestsByUser = new Map();

router.post("/chat", async (req, res, next) => {
  try {
    const now = Date.now();
    const recentRequests = (requestsByUser.get(String(req.user._id)) || []).filter((time) => now - time < 60_000);
    if (recentRequests.length >= 10) return res.status(429).json({ message: "Please wait a minute before sending more assistant messages." });
    recentRequests.push(now);
    requestsByUser.set(String(req.user._id), recentRequests);
    const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
    if (!message || message.length > 2000) {
      return res.status(400).json({ message: "Enter a message (up to 2,000 characters)." });
    }
    const history = Array.isArray(req.body?.history) ? req.body.history.slice(-12) : [];
    const validHistory = history.every((item) =>
      item && ["user", "assistant"].includes(item.role) && typeof item.content === "string" && item.content.length <= 2000
    );
    if (!validHistory) return res.status(400).json({ message: "Conversation history is invalid." });
    const result = await chatWithWorkflowAssistant({
      userId: req.user._id,
      message,
      history,
      workspaceId: req.body?.workspaceId,
    });
    res.json(result);
  } catch (error) { next(error); }
});

module.exports = router;
