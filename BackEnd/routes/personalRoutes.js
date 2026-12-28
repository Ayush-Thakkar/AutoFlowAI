const express = require("express");
const requireAuth = require("../middleware/requireAuth");
const personalController = require("../controllers/personalController");
const documentController = require("../controllers/documentController");

const router = express.Router();
const documentExtractionsByUser = new Map();

function documentExtractionRateLimit(req, res, next) {
  const key = String(req.user._id);
  const now = Date.now();
  const recent = (documentExtractionsByUser.get(key) || []).filter((time) => now - time < 60_000);
  if (recent.length >= 10) {
    return res.status(429).json({ message: "Please wait a minute before extracting more documents." });
  }
  recent.push(now);
  documentExtractionsByUser.set(key, recent);
  next();
}

router.use(requireAuth);
router.post("/documents/extract", documentExtractionRateLimit, documentController.extract);
router.get("/spreadsheets", documentController.list);
router.get("/spreadsheets/:id", documentController.get);
router.put("/spreadsheets/:id", documentController.update);
router.get("/spreadsheets/:id/download", documentController.download);
router.delete("/spreadsheets/:id", documentController.remove);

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
