const express = require("express");
const workflowController = require("../controllers/workflowController");
const requireAuth = require("../middleware/requireAuth");

const router = express.Router();

router.use(requireAuth);

router.post("/test-action", workflowController.testWorkflowActionController);
router.get("/calls/ready", workflowController.getReadyCalls);
router.post("/calls/:runId/opened", workflowController.markCallOpened);
router.post("/", workflowController.createWorkflow);
router.get("/", workflowController.getWorkflows);
router.get("/:id/history", workflowController.getWorkflowHistory);
router.post("/:id/run", workflowController.runWorkflowNow);
router.post("/:id/chat", workflowController.chatWithWorkflow);
router.post("/:id/webhook/regenerate", workflowController.regenerateWebhookToken);
router.post("/:id/duplicate", workflowController.duplicateWorkflow);
router.get("/:id", workflowController.getWorkflow);
router.patch("/:id/workspace", workflowController.moveWorkflow);
router.put("/:id", workflowController.updateWorkflow);
router.delete("/:id", workflowController.deleteWorkflow);

module.exports = router;
