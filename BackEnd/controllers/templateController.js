const crypto = require("crypto");
const mongoose = require("mongoose");
const Template = require("../models/Template");
const Workflow = require("../models/Workflow");
const Workspace = require("../models/Workspace");
const { getSharedOwners } = require("../services/sharedAccessService");
const { ensureDefaultWorkspace } = require("../services/workspaceService");
const { getWorkflowInput } = require("./workflowController");

const DUPLICATE_TEMPLATE_MESSAGE = "A template has already been created from this unchanged workflow. Edit and save the workflow to create a new template.";

function serializeTemplate(template) {
  const data = template.toObject ? template.toObject() : template;
  return {
    id: String(data._id),
    name: data.name,
    label: data.name,
    description: data.description || "",
    category: data.category || "General",
    tags: data.tags || [],
    status: data.status || "Active",
    triggerMode: data.triggerMode || "manual",
    triggerAt: data.triggerAt || null,
    recurrence: data.recurrence || "once",
    timeZone: data.timeZone || "UTC",
    actions: data.actions || [],
    visualGraph: data.visualGraph || { nodes: [], edges: [] },
    sourceWorkflow: data.sourceWorkflow ? String(data.sourceWorkflow) : null,
    workspace: data.workspace ? String(data.workspace) : null,
    createdAt: data.createdAt,
    updatedAt: data.updatedAt,
  };
}

function templateDocumentData(input, extra = {}) {
  return {
    name: input.name.trim(),
    description: (input.description || "").trim(),
    category: input.category || "General",
    tags: input.tags || [],
    status: ["Active", "Paused"].includes(input.status) ? input.status : "Active",
    triggerMode: input.triggerMode || "manual",
    triggerAt: input.triggerMode === "schedule" ? input.triggerAt || null : null,
    recurrence: input.triggerMode === "schedule" ? input.recurrence || "once" : "once",
    timeZone: input.timeZone || "UTC",
    actions: input.actions || [],
    visualGraph: input.visualGraph || { nodes: [], edges: [] },
    ...extra,
  };
}

function workflowTemplatePayload(workflow) {
  const data = workflow.toObject ? workflow.toObject() : workflow;
  return {
    name: data.name,
    description: data.description || "",
    category: data.category || "General",
    tags: data.tags || [],
    status: data.status || "Active",
    triggerMode: data.triggerMode || (data.triggerAt ? "schedule" : "manual"),
    triggerAt: data.triggerAt || null,
    recurrence: data.recurrence || "once",
    timeZone: data.timeZone || "UTC",
    notificationEmail: data.notificationEmail || "",
    actions: (data.actions || []).map((action) => ({ ...action })),
    visualGraph: data.visualGraph || { nodes: [], edges: [] },
  };
}

function templateConfigHash(input) {
  const canonical = templateDocumentData(input);
  const stable = {
    name: canonical.name,
    description: canonical.description,
    category: canonical.category,
    tags: [...canonical.tags].sort(),
    status: canonical.status,
    triggerMode: canonical.triggerMode,
    triggerAt: canonical.triggerAt ? new Date(canonical.triggerAt).toISOString() : null,
    recurrence: canonical.recurrence,
    timeZone: canonical.timeZone,
    actions: canonical.actions,
    visualGraph: canonical.visualGraph,
  };
  return crypto.createHash("sha256").update(JSON.stringify(stable)).digest("hex");
}

async function resolveOwnedWorkspaceId(userId, requestedId) {
  if (requestedId) {
    if (!mongoose.isValidObjectId(requestedId)) return { error: "Invalid workspace ID." };
    const workspace = await Workspace.findOne({ _id: requestedId, owner: userId }).select("_id").lean();
    if (!workspace) return { error: "You can create templates only in your own workspace." };
    return { workspaceId: workspace._id };
  }
  const workspace = await ensureDefaultWorkspace(userId);
  return { workspaceId: workspace._id };
}

async function getTemplates(req, res, next) {
  try {
    const filter = { owner: req.user._id };
    if (req.query.workspaceId) {
      if (!mongoose.isValidObjectId(req.query.workspaceId)) {
        return res.status(400).json({ message: "Invalid workspace ID." });
      }
      filter.workspace = req.query.workspaceId;
    }
    const templates = await Template.find(filter).sort({ createdAt: -1 }).lean();
    res.json(templates.map(serializeTemplate));
  } catch (error) {
    next(error);
  }
}

async function createTemplate(req, res, next) {
  try {
    const rawName = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    if (!rawName) return res.status(400).json({ message: "Enter a template name before saving." });
    if (rawName.length > 100) return res.status(400).json({ message: "Template name cannot exceed 100 characters." });

    const workspaceResolution = await resolveOwnedWorkspaceId(req.user._id, req.body?.workspaceId);
    if (workspaceResolution.error) {
      return res.status(workspaceResolution.error === "Invalid workspace ID." ? 400 : 403).json({ message: workspaceResolution.error });
    }

    const input = getWorkflowInput({ ...req.body, name: rawName });
    const template = await Template.create(templateDocumentData(input, {
      owner: req.user._id,
      workspace: workspaceResolution.workspaceId,
    }));
    res.status(201).json(serializeTemplate(template));
  } catch (error) {
    if (error?.name === "ValidationError" || error?.name === "CastError") {
      return res.status(400).json({ message: error.message });
    }
    if (error?.status) return res.status(error.status).json({ message: error.message });
    next(error);
  }
}

async function createTemplateFromWorkflow(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.workflowId)) {
      return res.status(400).json({ message: "Invalid workflow ID." });
    }
    const sharedOwners = await getSharedOwners(req.user._id);
    const sharedScope = sharedOwners.flatMap(({ owner, workspaceIds }) => workspaceIds.map((workspaceId) => ({ owner: owner._id, workspace: workspaceId })));
    const adminScope = sharedOwners
      .filter(({ role }) => role === "admin")
      .flatMap(({ owner, workspaceIds }) => workspaceIds.map((workspaceId) => ({ owner: owner._id, workspace: workspaceId })));
    const workflow = await Workflow.findOne({
      _id: req.params.workflowId,
      $or: [{ owner: req.user._id }, ...adminScope],
    });
    if (!workflow) {
      return res.status(404).json({ message: "Workflow not found or you do not have permission to use it as a template." });
    }

    let workspaceId = null;
    if (req.body?.workspaceId) {
      if (!mongoose.isValidObjectId(req.body.workspaceId)) {
        return res.status(400).json({ message: "Invalid workspace ID." });
      }
      const ownedWorkspace = await Workspace.findOne({ _id: req.body.workspaceId, owner: req.user._id }).select("_id").lean();
      if (ownedWorkspace) {
        workspaceId = ownedWorkspace._id;
      } else {
        const sharedMatch = sharedScope.some((scope) =>
          String(scope.owner) === String(workflow.owner)
          && String(scope.workspace) === String(req.body.workspaceId)
          && String(workflow.workspace) === String(req.body.workspaceId)
        );
        if (!sharedMatch) {
          return res.status(403).json({ message: "Choose one of your own workspaces for the template." });
        }
        workspaceId = req.body.workspaceId;
      }
    }
    if (!workspaceId) {
      if (String(workflow.owner) === String(req.user._id)) {
        workspaceId = workflow.workspace;
      } else {
        const fallbackWorkspace = await ensureDefaultWorkspace(req.user._id);
        workspaceId = fallbackWorkspace._id;
      }
    }

    const input = getWorkflowInput(workflowTemplatePayload(workflow));
    const sourceHash = templateConfigHash(input);
    const existing = await Template.findOne({
      owner: req.user._id,
      sourceWorkflow: workflow._id,
      sourceHash,
    }).lean();
    if (existing) {
      return res.status(409).json({
        message: DUPLICATE_TEMPLATE_MESSAGE,
        template: serializeTemplate(existing),
      });
    }

    const template = await Template.create(templateDocumentData(input, {
      owner: req.user._id,
      workspace: workspaceId,
      sourceWorkflow: workflow._id,
      sourceHash,
    }));
    res.status(201).json(serializeTemplate(template));
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({ message: DUPLICATE_TEMPLATE_MESSAGE });
    }
    if (error?.name === "ValidationError" || error?.name === "CastError") {
      return res.status(400).json({ message: error.message });
    }
    if (error?.status) return res.status(error.status).json({ message: error.message });
    next(error);
  }
}

module.exports = { getTemplates, createTemplate, createTemplateFromWorkflow };
