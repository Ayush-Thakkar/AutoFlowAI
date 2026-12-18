const express = require("express");
const templateController = require("../controllers/templateController");
const requireAuth = require("../middleware/requireAuth");

const router = express.Router();

router.use(requireAuth);

router.get("/", templateController.getTemplates);
router.post("/", templateController.createTemplate);
router.post("/from-workflow/:workflowId", templateController.createTemplateFromWorkflow);

module.exports = router;
