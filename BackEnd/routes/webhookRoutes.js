const crypto = require("crypto");
const express = require("express");
const mongoose = require("mongoose");
const Workflow = require("../models/Workflow");
const { executeWorkflow } = require("../services/workflowExecutionService");

const router = express.Router();

function tokensMatch(expected, received) {
  if (!expected || !received) return false;
  const a = Buffer.from(String(expected), "utf8");
  const b = Buffer.from(String(received), "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

router.post("/:id/:token", async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: "Invalid workflow ID." });
    }
    const workflow = await Workflow.findById(req.params.id);
    if (!workflow || workflow.triggerMode !== "webhook" || !tokensMatch(workflow.webhookToken, req.params.token)) {
      return res.status(404).json({ message: "Webhook endpoint not found." });
    }
    if (workflow.status !== "Active") {
      return res.status(409).json({ message: "This workflow is paused. Activate it to accept webhook runs." });
    }
    if (!workflow.actions?.length && !workflow.notificationEmail) {
      return res.status(400).json({ message: "Workflow has no actions configured." });
    }

    const { results, summaryOutput } = await executeWorkflow(workflow, {
      triggerType: "webhook",
      runAt: new Date(),
      triggerPayload: req.body,
    });

    const failedCount = results.filter((item) => item.status === "Failed").length;
    res.json({
      message: failedCount
        ? `Webhook ran with ${failedCount} failed step${failedCount === 1 ? "" : "s"}.`
        : `Webhook triggered "${workflow.name}" successfully.`,
      workflowId: String(workflow._id),
      results,
      summaryOutput,
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
