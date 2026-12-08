const Workspace = require("../models/Workspace");
const Workflow = require("../models/Workflow");

async function ensureDefaultWorkspace(ownerId) {
  let workspace = await Workspace.findOne({ owner: ownerId }).sort({ createdAt: 1 });
  if (!workspace) {
    try {
      workspace = await Workspace.create({ owner: ownerId, name: "My Workspace" });
    } catch (error) {
      if (error.code !== 11000) throw error;
      workspace = await Workspace.findOne({ owner: ownerId }).sort({ createdAt: 1 });
    }
  }

  await Workflow.updateMany(
    { owner: ownerId, $or: [{ workspace: { $exists: false } }, { workspace: null }] },
    { $set: { workspace: workspace._id } }
  );
  return workspace;
}

module.exports = { ensureDefaultWorkspace };
