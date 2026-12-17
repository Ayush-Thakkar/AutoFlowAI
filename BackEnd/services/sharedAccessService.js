const User = require("../models/User");
const Workspace = require("../models/Workspace");

async function getSharedOwners(userId) {
  const owners = await User.find({ "allowedPartners.user": userId }).select("name email allowedPartners");
  return Promise.all(owners.map(async (owner) => {
    const access = owner.allowedPartners.find((partner) => String(partner.user) === String(userId));
    if (!access) return null;
    // Older grants had account-wide access. Narrow those legacy grants to the
    // owner's first workspace so existing collaborators retain limited access.
    let workspaceIds = (access.workspaceIds || []).map((id) => String(id));
    if (!workspaceIds.length) {
      const firstWorkspace = await Workspace.findOne({ owner: owner._id }).sort({ createdAt: 1 }).select("_id").lean();
      if (firstWorkspace) workspaceIds = [String(firstWorkspace._id)];
    }
    const roleForWorkspace = new Map((access.workspaceRoles || []).map((entry) => [String(entry.workspace), entry.role]));
    return workspaceIds.map((workspaceId) => ({
      owner,
      role: roleForWorkspace.get(workspaceId) || access.role,
      workspaceIds: [workspaceId],
    }));
  })).then((entries) => entries.flat().filter(Boolean));
}

async function getSharedOwnerIds(userId) {
  const sharedOwners = await getSharedOwners(userId);
  return sharedOwners.map(({ owner }) => owner._id);
}

module.exports = { getSharedOwners, getSharedOwnerIds };
