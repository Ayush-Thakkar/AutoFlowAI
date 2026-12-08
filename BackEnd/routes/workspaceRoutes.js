const express = require("express");
const requireAuth = require("../middleware/requireAuth");
const workspaceController = require("../controllers/workspaceController");

const router = express.Router();
router.use(requireAuth);
router.get("/", workspaceController.listWorkspaces);
router.post("/", workspaceController.createWorkspace);
router.patch("/:id", workspaceController.renameWorkspace);
router.delete("/:id", workspaceController.deleteWorkspace);
router.patch("/:id/workflows/status", workspaceController.setWorkspaceWorkflowStatus);
router.get("/:id", workspaceController.getWorkspace);

module.exports = router;
