const mongoose = require("mongoose");
const Workspace = require("../models/Workspace");
const Workflow = require("../models/Workflow");
const { ensureDefaultWorkspace } = require("../services/workspaceService");
const { getSharedOwners } = require("../services/sharedAccessService");

async function listWorkspaces(req, res, next) {
  try {
    const sharedOwners = await getSharedOwners(req.user._id);
    const rolesByWorkspace = new Map(sharedOwners.flatMap(({ owner, role, workspaceIds }) => workspaceIds.map((workspaceId) => [workspaceId, role])));
    await ensureDefaultWorkspace(req.user._id);

    const sharedWorkspaceIds = sharedOwners.flatMap(({ workspaceIds }) => workspaceIds);
    const workspaces = await Workspace.find({ $or: [{ owner: req.user._id }, { _id: { $in: sharedWorkspaceIds } }] }).populate("owner", "name email").sort({ createdAt: 1 });
    const ownedCount = workspaces.filter((workspace) => String(workspace.owner?._id || workspace.owner) === String(req.user._id)).length;
    const counts = await Promise.all(workspaces.map((workspace) => Workflow.countDocuments({ workspace: workspace._id })));
    res.json({
      workspaces: workspaces.map((workspace, index) => ({
        id: String(workspace._id),
        ownerId: String(workspace.owner?._id || workspace.owner),
        name: workspace.name,
        ownerName: workspace.owner?.name || "",
        accessRole: String(workspace.owner?._id || workspace.owner) === String(req.user._id) ? "owner" : rolesByWorkspace.get(String(workspace._id)),
        isOwner: String(workspace.owner?._id || workspace.owner) === String(req.user._id),
        workflowCount: counts[index],
      })),
      ownedCount,
      maxWorkspaces: 2,
    });
  } catch (error) { next(error); }
}

async function renameWorkspace(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: "Invalid workspace ID." });
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    if (!name || name.length > 60) return res.status(400).json({ message: "Enter a workspace name up to 60 characters." });
    const workspace = await Workspace.findOneAndUpdate(
      { _id: req.params.id, owner: req.user._id },
      { name },
      { new: true, runValidators: true }
    );
    if (!workspace) return res.status(404).json({ message: "Workspace not found." });
    res.json({ workspace: { id: String(workspace._id), name: workspace.name } });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: "You already have a workspace with that name." });
    if (error.name === "ValidationError") return res.status(400).json({ message: error.message });
    next(error);
  }
}

async function deleteWorkspace(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: "Invalid workspace ID." });
    const workspace = await Workspace.findOne({ _id: req.params.id, owner: req.user._id });
    if (!workspace) return res.status(404).json({ message: "Workspace not found." });
    if (await Workspace.countDocuments({ owner: req.user._id }) <= 1) {
      return res.status(400).json({ message: "Keep at least one workspace on your account." });
    }

    const workflowCount = await Workflow.countDocuments({ workspace: workspace._id, owner: req.user._id });
    let movedCount = 0;
    if (workflowCount > 0) {
      const targetId = req.body?.moveToWorkspaceId;
      if (!mongoose.isValidObjectId(targetId) || String(targetId) === String(workspace._id)) {
        return res.status(400).json({ message: "Choose another workspace to move these workflows into." });
      }
      const target = await Workspace.findOne({ _id: targetId, owner: req.user._id });
      if (!target) return res.status(400).json({ message: "Workflows can only be moved into one of your own workspaces." });
      const result = await Workflow.updateMany({ workspace: workspace._id, owner: req.user._id }, { $set: { workspace: target._id } });
      movedCount = result.modifiedCount;
    }

    await Workspace.deleteOne({ _id: workspace._id, owner: req.user._id });
    res.json({ message: movedCount ? `Workspace deleted. ${movedCount} workflow(s) moved.` : "Empty workspace deleted.", movedCount });
  } catch (error) { next(error); }
}

async function createWorkspace(req, res, next) {
  try {
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    if (!name || name.length > 60) return res.status(400).json({ message: "Enter a workspace name up to 60 characters." });
    const ownedCount = await Workspace.countDocuments({ owner: req.user._id });
    if (ownedCount >= 2) return res.status(403).json({ message: "Your account can have up to two workspaces." });

    const workspace = await Workspace.create({ owner: req.user._id, name });
    res.status(201).json({ workspace: { id: String(workspace._id), ownerId: String(workspace.owner), name: workspace.name, accessRole: "owner", isOwner: true } });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: "You already have a workspace with that name." });
    if (error.name === "ValidationError") return res.status(400).json({ message: error.message });
    next(error);
  }
}

async function getWorkspace(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: "Invalid workspace ID." });
    const sharedOwners = await getSharedOwners(req.user._id);
    const allowedWorkspaceIds = sharedOwners.flatMap(({ workspaceIds }) => workspaceIds);
    const workspace = await Workspace.findOne({ $or: [{ _id: req.params.id, owner: req.user._id }, { _id: { $in: allowedWorkspaceIds } }] });
    if (!workspace) return res.status(404).json({ message: "Workspace not found." });
    res.json(workspace);
  } catch (error) { next(error); }
}

async function setWorkspaceWorkflowStatus(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: "Invalid workspace ID." });
    const status = req.body?.status;
    if (!["Active", "Paused"].includes(status)) return res.status(400).json({ message: "Choose Active or Paused." });
    const workspace = await Workspace.findById(req.params.id);
    if (!workspace) return res.status(404).json({ message: "Workspace not found." });
    const ownerId = String(workspace.owner);
    const isOwner = ownerId === String(req.user._id);
    const sharedOwners = await getSharedOwners(req.user._id);
    const isAdmin = sharedOwners.some(({ owner: sharedOwner, role, workspaceIds }) => String(sharedOwner._id) === ownerId && role === "admin" && workspaceIds.includes(String(workspace._id)));
    if (!isOwner && !isAdmin) return res.status(403).json({ message: "Only workspace owners and admins can manage workflows." });
    const result = await Workflow.updateMany({ workspace: workspace._id, owner: workspace.owner }, { $set: { status } });
    res.json({ status, modifiedCount: result.modifiedCount, message: `All workflows are now ${status.toLowerCase()}.` });
  } catch (error) { next(error); }
}

module.exports = { listWorkspaces, createWorkspace, getWorkspace, renameWorkspace, deleteWorkspace, setWorkspaceWorkflowStatus };
