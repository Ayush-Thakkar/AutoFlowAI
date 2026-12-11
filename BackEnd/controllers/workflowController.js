const mongoose = require("mongoose");
const Workflow = require("../models/Workflow");
const Workspace = require("../models/Workspace");
const { ensureDefaultWorkspace } = require("../services/workspaceService");
const ExecutionHistory = require("../models/ExecutionHistory");
const { getSharedOwners } = require("../services/sharedAccessService");

function isValidId(id) {
  return mongoose.isValidObjectId(id);
}

function getWorkflowInput(body) {
  const triggerAt = body.triggerAt || null;
  const recurrence = body.recurrence || "once";
  const timeZone = body.timeZone || "UTC";
  const category = typeof body.category === "string" ? body.category.trim() : "General";
  const rawTags = Array.isArray(body.tags) ? body.tags : typeof body.tags === "string" ? body.tags.split(",") : [];
  const tags = [...new Set(rawTags.map((tag) => String(tag).trim().toLowerCase()).filter(Boolean))];
  const legacyEmail = (body.notificationEmail || "").trim();

  if (!category || category.length > 50) {
    const error = new Error("Enter a category between 1 and 50 characters.");
    error.status = 400;
    throw error;
  }
  if (rawTags.length > 10 || tags.some((tag) => tag.length > 30)) {
    const error = new Error("Add up to 10 tags, with each tag no longer than 30 characters.");
    error.status = 400;
    throw error;
  }

  if (!["once", "daily", "weekly", "monthly"].includes(recurrence)) {
    const error = new Error("Choose a valid repeat schedule.");
    error.status = 400;
    throw error;
  }
  try { new Intl.DateTimeFormat("en-US", { timeZone }).format(new Date()); }
  catch {
    const error = new Error("Choose a valid timezone for this schedule.");
    error.status = 400;
    throw error;
  }
  if (triggerAt && Number.isNaN(new Date(triggerAt).getTime())) {
    const error = new Error("Reminder time must be a valid date and time.");
    error.status = 400;
    throw error;
  }
  const recurrenceDayOfMonth = recurrence === "monthly" && triggerAt
    ? Number(new Intl.DateTimeFormat("en-US", { timeZone, day: "2-digit" }).format(new Date(triggerAt)))
    : null;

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

  if ((actions.length > 0 || recurrence !== "once") && !triggerAt) {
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
    category,
    tags,
    status: body.status,
    triggerAt,
    recurrence,
    recurrenceDayOfMonth,
    timeZone,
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
    const sharedOwners = await getSharedOwners(req.user._id);
    const ownerRoles = new Map(sharedOwners.map(({ owner, role }) => [String(owner._id), role]));
    const accessibleOwnerIds = [req.user._id, ...sharedOwners.map(({ owner }) => owner._id)];
    let query = { owner: { $in: accessibleOwnerIds } };
    let workspaceRoleById = new Map();
    if (req.query.workspaceId) {
      if (!isValidId(req.query.workspaceId)) return res.status(400).json({ message: "Invalid workspace ID." });
      const workspace = await Workspace.findOne({ _id: req.query.workspaceId, owner: { $in: accessibleOwnerIds } });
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
    const sharedOwners = await getSharedOwners(req.user._id);
    const workflow = await Workflow.findOne({ _id: req.params.id, owner: { $in: [req.user._id, ...sharedOwners.map(({ owner }) => owner._id)] } });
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
    const sharedOwners = await getSharedOwners(req.user._id);
    const adminOwnerIds = sharedOwners.filter(({ role }) => role === "admin").map(({ owner }) => owner._id);
    const existingWorkflow = await Workflow.findOne({ _id: req.params.id, owner: { $in: [req.user._id, ...adminOwnerIds] } });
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
    if (previousTriggerTime === nextTriggerTime && existingWorkflow.recurrence === input.recurrence && existingWorkflow.timeZone === input.timeZone) {
      input.recurrenceDayOfMonth = existingWorkflow.recurrenceDayOfMonth;
    }
    const reminderChanged = previousTriggerTime !== nextTriggerTime || oldActions !== newActions ||
      existingWorkflow.recurrence !== input.recurrence || existingWorkflow.timeZone !== input.timeZone ||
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
    if (reminderChanged) {
      await ExecutionHistory.updateMany(
        { workflow: workflow._id, owner: workflow.owner, actionType: "call", status: "Ready" },
        { $set: { status: "Cancelled", error: "The workflow schedule or action changed before the companion opened this call." } }
      );
    }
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
    const sharedOwners = await getSharedOwners(req.user._id);
    const adminOwnerIds = sharedOwners.filter(({ role }) => role === "admin").map(({ owner }) => owner._id);
    const workflow = await Workflow.findOneAndDelete({ _id: req.params.id, owner: { $in: [req.user._id, ...adminOwnerIds] } });
    if (!workflow) return res.status(404).json({ message: "Workflow not found." });
    await ExecutionHistory.updateMany({ workflow: workflow._id, owner: workflow.owner, actionType: "call", status: "Ready" }, { $set: { status: "Cancelled", error: "The workflow was deleted before the companion opened this call." } });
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

async function duplicateWorkflow(req, res, next) {
  try {
    if (!isValidId(req.params.id) || !isValidId(req.body?.workspaceId)) {
      return res.status(400).json({ message: "A valid workflow and destination workspace are required." });
    }
    const sharedOwners = await getSharedOwners(req.user._id);
    const adminOwnerIds = sharedOwners.filter(({ role }) => role === "admin").map(({ owner }) => owner._id);
    const source = await Workflow.findOne({ _id: req.params.id, owner: { $in: [req.user._id, ...adminOwnerIds] } });
    if (!source) return res.status(404).json({ message: "Workflow not found or you do not have permission to copy it." });
    const workspace = await Workspace.findOne({ _id: req.body.workspaceId, owner: req.user._id });
    if (!workspace) return res.status(404).json({ message: "Choose one of your own workspaces for the copy." });
    const copy = await Workflow.create({
      owner: req.user._id,
      workspace: workspace._id,
      name: `${source.name} (Copy)`.slice(0, 100),
      description: source.description,
      category: source.category || "General",
      tags: source.tags || [],
      status: "Paused",
      triggerAt: null,
      recurrence: "once",
      timeZone: source.timeZone || "UTC",
      notificationEmail: "",
      actions: source.actions.map((action) => ({
        type: action.type,
        recipientEmail: action.recipientEmail,
        recipientPhone: action.recipientPhone,
        subject: action.subject,
        message: action.message,
      })),
    });
    copy._doc.accessRole = "owner";
    res.status(201).json(copy);
  } catch (error) { handleValidationError(error, res, next); }
}

async function getWorkflowHistory(req, res, next) {
  try {
    if (!isValidId(req.params.id)) return res.status(400).json({ message: "Invalid workflow ID." });
    const sharedOwners = await getSharedOwners(req.user._id);
    const workflow = await Workflow.findOne({ _id: req.params.id, owner: { $in: [req.user._id, ...sharedOwners.map(({ owner }) => owner._id)] } }).select("_id owner");
    if (!workflow) return res.status(404).json({ message: "Workflow not found." });
    const entries = await ExecutionHistory.find({ workflow: workflow._id, owner: workflow.owner }).sort({ attemptedAt: -1 }).limit(100).lean();
    res.json(entries);
  } catch (error) { next(error); }
}

async function getReadyCalls(req, res, next) {
  try {
    const legacyDue = await Workflow.find({ owner: req.user._id, status: "Active", triggerAt: { $lte: new Date() }, "actions.type": "call", "actions.executionStatus": "Ready" });
    for (const workflow of legacyDue) {
      for (const action of workflow.actions.filter((item) => item.type === "call" && item.executionStatus === "Ready")) {
        const exists = await ExecutionHistory.exists({ workflow: workflow._id, actionId: action._id, scheduledFor: workflow.triggerAt });
        if (!exists) await ExecutionHistory.create({ workflow: workflow._id, owner: workflow.owner, workspace: workflow.workspace, actionId: action._id, actionType: "call", recipient: action.recipientPhone, status: "Ready", scheduledFor: workflow.triggerAt });
      }
    }
    const entries = await ExecutionHistory.find({ owner: req.user._id, actionType: "call", status: "Ready" })
      .populate("workflow", "name status")
      .sort({ attemptedAt: 1 }).limit(100).lean();
    res.json(entries.filter((entry) => entry.workflow?.status === "Active").map((entry) => ({
      id: String(entry._id), workflowId: String(entry.workflow._id), workflowName: entry.workflow.name,
      actionId: String(entry.actionId), recipientPhone: entry.recipient, scheduledFor: entry.scheduledFor,
    })));
  } catch (error) { next(error); }
}

async function markCallOpened(req, res, next) {
  try {
    if (!isValidId(req.params.runId)) return res.status(400).json({ message: "Invalid call run ID." });
    const entry = await ExecutionHistory.findOneAndUpdate(
      { _id: req.params.runId, owner: req.user._id, actionType: "call", status: "Ready" },
      { $set: { status: "Opened" } }, { new: true }
    );
    if (!entry) return res.status(404).json({ message: "Ready call was not found." });
    const currentWorkflow = await Workflow.findOne({
      _id: entry.workflow, owner: req.user._id, triggerAt: entry.scheduledFor,
      "actions._id": entry.actionId, "actions.lastAttemptedFor": entry.scheduledFor,
    });
    if (currentWorkflow) {
      const currentAction = currentWorkflow.actions.id(entry.actionId);
      if (currentAction) {
        currentAction.executionStatus = "Opened";
        await currentWorkflow.save();
      }
    }
    res.json({ message: "Call launch recorded." });
  } catch (error) { next(error); }
}

module.exports = { createWorkflow, getWorkflowInput, getWorkflows, getWorkflow, updateWorkflow, deleteWorkflow, moveWorkflow, duplicateWorkflow, getWorkflowHistory, getReadyCalls, markCallOpened };
