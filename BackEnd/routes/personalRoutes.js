const express = require("express");
const requireAuth = require("../middleware/requireAuth");
const personalController = require("../controllers/personalController");

const router = express.Router();
router.use(requireAuth);

// Credentials
router.get("/credentials", personalController.listCredentials);
router.post("/credentials", personalController.createCredential);
router.patch("/credentials/:id", personalController.updateCredential);
router.delete("/credentials/:id", personalController.deleteCredential);

// Node test executions
router.get("/executions", personalController.listNodeExecutions);
router.delete("/executions", personalController.clearNodeExecutions);

// Variables
router.get("/variables", personalController.listVariables);
router.post("/variables", personalController.createVariable);
router.patch("/variables/:id", personalController.updateVariable);
router.delete("/variables/:id", personalController.deleteVariable);

// Data tables
router.get("/tables", personalController.listTables);
router.post("/tables", personalController.createTable);
router.patch("/tables/:id", personalController.updateTable);
router.post("/tables/:id/rows", personalController.addTableRow);
router.delete("/tables/:id/rows/:rowId", personalController.deleteTableRow);
router.delete("/tables/:id", personalController.deleteTable);

// Autofix
router.get("/autofix", personalController.getAutofixCandidates);
router.post("/autofix/:workflowId/diagnose", personalController.diagnoseAutofix);
router.post("/autofix/:workflowId/apply", personalController.applyAutofix);

module.exports = router;
