const mongoose = require("mongoose");
const Workflow = require("../models/Workflow");
const Workspace = require("../models/Workspace");
const { ensureDefaultWorkspace } = require("../services/workspaceService");

function isValidId(id) {
  return mongoose.isValidObjectId(id);
}

function getWorkflowInput(body) {
  const triggerAt = body.triggerAt || null;
  const legacyEmail = (body.notificationEmail || "").trim();

  if (triggerAt && Number.isNaN(new Date(triggerAt).getTime())) {
    const error = new Error("Reminder time must be a valid date and time.");
    error.status = 400;
    throw error;
  }

  const actions = Array.isArray(body.actions) ? body.actions.map((action) => ({
    type: action.type,
    recipientEmail: (action.recipientEmail || "").trim(),
    recipientPhone: (action.recipientPhone || "").trim(),
    subject: (action.subject || "").trim(),
    message: (action.message || "").trim(),
  })) : [];

  // Keep workflows created with the old email-reminder form working.
  if (actions.length === 0 && legacyEmail) {
    actions.push({
      type: "email",
      recipientEmail: legacyEmail,
      subject: `AutoFlowAI reminder: ${body.name || "Workflow"}`,
      message: body.description || "Your workflow is due.",
    });
  }

  if (actions.length > 0 && !triggerAt) {
    const error = new Error("Set a run time before adding email or call actions.");
    error.status = 400;
    throw error;
  }

  for (const action of actions) {
    if (action.type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(action.recipientEmail)) {
      const error = new Error("Enter a valid email address for the email action.");
      error.status = 400;
      throw error;
    }
    if (action.type === "call" && !/^\+[1-9]\d{7,14}$/.test(action.recipientPhone)) {
      const error = new Error("Enter the call recipient's phone number in international format, such as +14155552671.");
      error.status = 400;
      throw error;
    }
    if (action.type === "email" && !action.message) {
      const error = new Error("Add a message to every email action.");
      error.status = 400;
      throw error;
    }
  }

  return {
    name: body.name,
    description: body.description,
    status: body.status,
    triggerAt,
    actions,
    // Retained for older records and older clients.
    notificationEmail: actions.length === 0 ? legacyEmail : "",
  };
}

function handleValidationError(error, res, next) {
  if (error.name === "ValidationError" || error.name === "CastError") {
    return res.status(400).json({ message: error.message });
  }
  return next(error);
}

async function createWorkflow(req, res, next) {
  try {
    let workspace;
    if (req.body?.workspaceId) {
      if (!isValidId(req.body.workspaceId)) return res.status(400).json({ message: "Invalid workspace ID." });
      workspace = await Workspace.findOne({ _id: req.body.workspaceId, owner: req.user._id });
      if (!workspace) return res.status(403).json({ message: "You can create workflows only in your own workspace." });
    } else {
      workspace = await ensureDefaultWorkspace(req.user._id);
    }
    const workflow = await Workflow.create({ ...getWorkflowInput(req.body), owner: req.user._id, workspace: workspace._id });
    res.status(201).json(workflow);
  } catch (error) {
    handleValidationError(error, res, next);
  }
}

async function getWorkflows(req, res, next) {
  try {
    const allowedPartners = req.user.allowedPartners || [];
    const ownerRoles = new Map(allowedPartners.map((partner) => [String(partner.user), partner.role]));
    let query = { owner: { $in: [req.user._id, ...ownerRoles.keys()] } };
    let workspaceRoleById = new Map();
    if (req.query.workspaceId) {
      if (!isValidId(req.query.workspaceId)) return res.status(400).json({ message: "Invalid workspace ID." });
      const workspace = await Workspace.findOne({ _id: req.query.workspaceId, owner: { $in: [req.user._id, ...ownerRoles.keys()] } });
      if (!workspace) return res.status(404).json({ message: "Workspace not found." });
      query = { owner: workspace.owner, workspace: workspace._id };
      workspaceRoleById.set(String(workspace.owner), String(workspace.owner) === String(req.user._id) ? "owner" : ownerRoles.get(String(workspace.owner)));
    }
    const workflows = await Workflow.find(query).sort({ createdAt: -1 });
    for (const workflow of workflows) {
      workflow._doc.accessRole = workspaceRoleById.size
        ? workspaceRoleById.get(String(workflow.owner))
        : String(workflow.owner) === String(req.user._id) ? "owner" : ownerRoles.get(String(workflow.owner));
    }
    res.json(workflows);
  } catch (error) {
    next(error);
  }
}

async function getWorkflow(req, res, next) {
  try {
    if (!isValidId(req.params.id)) {
      return res.status(400).json({ message: "Invalid workflow ID." });
    }
    const workflow = await Workflow.findOne({ _id: req.params.id, owner: { $in: [req.user._id, ...(req.user.allowedPartners || []).map((p) => p.user)] } });
    if (!workflow) return res.status(404).json({ message: "Workflow not found." });
    res.json(workflow);
  } catch (error) {
    next(error);
  }
}

async function updateWorkflow(req, res, next) {
  try {
    if (!isValidId(req.params.id)) {
      return res.status(400).json({ message: "Invalid workflow ID." });
    }

    const input = getWorkflowInput(req.body);
    const existingWorkflow = await Workflow.findOne({ _id: req.params.id, owner: { $in: [req.user._id, ...(req.user.allowedPartners || []).filter((p) => p.role === "admin").map((p) => p.user)] } });
    if (!existingWorkflow) return res.status(404).json({ message: "Workflow not found." });

    const previousTriggerTime = existingWorkflow.triggerAt ? existingWorkflow.triggerAt.getTime() : null;
    const nextTriggerTime = input.triggerAt ? new Date(input.triggerAt).getTime() : null;
    const oldActions = JSON.stringify(existingWorkflow.actions.map((action) => ({
      type: action.type,
      recipientEmail: action.recipientEmail,
      recipientPhone: action.recipientPhone,
      subject: action.subject,
      message: action.message,
    })));
    const newActions = JSON.stringify(input.actions);
    const reminderChanged = previousTriggerTime !== nextTriggerTime || oldActions !== newActions ||
      existingWorkflow.notificationEmail !== input.notificationEmail;
    if (reminderChanged) {
      input.actions = input.actions.map((action) => ({ ...action, lastAttemptedFor: null, executionStatus: "Pending", executionError: "" }));
    } else {
      input.actions = existingWorkflow.actions.map((action) => action.toObject());
    }

    const workflow = await Workflow.findOneAndUpdate(
      { _id: req.params.id, owner: existingWorkflow.owner },
      { ...input, ...(reminderChanged ? { emailSentAt: null } : {}) },
      { new: true, runValidators: true }
    );
    res.json(workflow);
  } catch (error) {
    handleValidationError(error, res, next);
  }
}

async function deleteWorkflow(req, res, next) {
  try {
    if (!isValidId(req.params.id)) {
      return res.status(400).json({ message: "Invalid workflow ID." });
    }
    const workflow = await Workflow.findOneAndDelete({ _id: req.params.id, owner: { $in: [req.user._id, ...(req.user.allowedPartners || []).filter((p) => p.role === "admin").map((p) => p.user)] } });
    if (!workflow) return res.status(404).json({ message: "Workflow not found." });
    res.json({ message: "Workflow deleted successfully." });
  } catch (error) {
    next(error);
  }
}

async function moveWorkflow(req, res, next) {
  try {
    if (!isValidId(req.params.id) || !isValidId(req.body?.workspaceId)) {
      return res.status(400).json({ message: "A valid workflow and workspace are required." });
    }
    const workflow = await Workflow.findOne({ _id: req.params.id, owner: req.user._id });
    if (!workflow) return res.status(404).json({ message: "Only workflows you own can be moved." });
    if (String(workflow.workspace) === String(req.body.workspaceId)) {
      return res.status(400).json({ message: "This workflow is already in that workspace." });
    }
    const target = await Workspace.findOne({ _id: req.body.workspaceId, owner: req.user._id });
    if (!target) return res.status(404).json({ message: "Target workspace not found." });
    workflow.workspace = target._id;
    await workflow.save();
    workflow._doc.accessRole = "owner";
    res.json(workflow);
  } catch (error) { handleValidationError(error, res, next); }
}

module.exports = { createWorkflow, getWorkflows, getWorkflow, updateWorkflow, deleteWorkflow, moveWorkflow };
