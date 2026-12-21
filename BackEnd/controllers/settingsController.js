const crypto = require("crypto");
const mongoose = require("mongoose");
const User = require("../models/User");
const PartnerInvite = require("../models/PartnerInvite");
const Workspace = require("../models/Workspace");
const { createPasswordHash, passwordMatches } = require("../services/authService");
const { sendPartnerInvite, sendPartnerAccepted } = require("../services/emailService");
const { getSharedOwners } = require("../services/sharedAccessService");

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const INVITATION_COOLDOWN_DAYS = 7;
const safeUser = (user) => ({ id: String(user._id), name: user.name, email: user.email, notificationPreferences: user.notificationPreferences || { inviteUpdates: true } });
const isValidId = (id) => mongoose.isValidObjectId(id);

async function getAccessOwner(req, ownerId) {
  const id = ownerId || String(req.user._id);
  if (!isValidId(id)) return null;
  const isSelf = id === String(req.user._id);
  if (isSelf) return User.findById(id);
  return User.findOne({
    _id: id,
    allowedPartners: {
      $elemMatch: {
        user: req.user._id,
        $or: [{ role: "admin" }, { workspaceRoles: { $elemMatch: { role: "admin" } } }],
      },
    },
  });
}

async function canManageWorkspace(req, ownerId, workspaceId) {
  if (!workspaceId || !mongoose.isValidObjectId(workspaceId)) return false;
  if (String(ownerId) === String(req.user._id)) {
    return Boolean(await Workspace.exists({ _id: workspaceId, owner: req.user._id }));
  }
  const shared = (await getSharedOwners(req.user._id)).find(({ owner, role, workspaceIds }) =>
    String(owner._id) === String(ownerId) && role === "admin" && workspaceIds.includes(String(workspaceId))
  );
  return Boolean(shared);
}

async function updateProfile(req, res, next) {
  try {
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    if (!name || name.length > 80) return res.status(400).json({ message: "Enter a name up to 80 characters." });
    req.user.name = name;
    await req.user.save();
    res.json({ user: safeUser(req.user) });
  } catch (error) { next(error); }
}

async function changePassword(req, res, next) {
  try {
    const { currentPassword, newPassword } = req.body || {};
    if (typeof currentPassword !== "string" || currentPassword.length > 128) {
      return res.status(400).json({ message: "Current password is incorrect." });
    }
    if (typeof newPassword !== "string" || newPassword.length < 8 || newPassword.length > 128) {
      return res.status(400).json({ message: "New password must be between 8 and 128 characters." });
    }
    const user = await User.findById(req.user._id).select("+passwordSalt +passwordHash");
    if (!user || !await passwordMatches(currentPassword, user.passwordSalt, user.passwordHash)) {
      return res.status(400).json({ message: "Current password is incorrect." });
    }
    const hash = await createPasswordHash(newPassword);
    user.passwordSalt = hash.passwordSalt;
    user.passwordHash = hash.passwordHash;
    await user.save();
    res.json({ message: "Password updated. Other active sessions remain signed in until they expire." });
  } catch (error) { next(error); }
}

async function updateNotifications(req, res, next) {
  try {
    const inviteUpdates = req.body?.inviteUpdates;
    if (typeof inviteUpdates !== "boolean") return res.status(400).json({ message: "Choose whether to receive invitation update emails." });
    req.user.notificationPreferences = { ...(req.user.notificationPreferences?.toObject?.() || req.user.notificationPreferences || {}), inviteUpdates };
    await req.user.save();
    res.json({ user: safeUser(req.user) });
  } catch (error) { next(error); }
}

async function listPartners(req, res, next) {
  try {
    const owner = await getAccessOwner(req, req.query.ownerId);
    if (!owner) return res.status(403).json({ message: "Only the account owner or an admin can manage access." });
    const sharedOwners = await getSharedOwners(req.user._id);
    let allowedIds;
    if (String(owner._id) === String(req.user._id)) {
      allowedIds = (await Workspace.find({ owner: owner._id }).sort({ createdAt: 1 }).select("_id name")).map((ws) => ({ id: String(ws._id), name: ws.name }));
    } else {
      const workspaceIds = sharedOwners.filter(({ owner: item, role }) => String(item._id) === String(owner._id) && role === "admin").flatMap(({ workspaceIds: ids }) => ids);
      allowedIds = (await Workspace.find({ _id: { $in: workspaceIds } }).select("_id name")).map((ws) => ({ id: String(ws._id), name: ws.name }));
    }
    const selectedWorkspaceId = allowedIds.some((ws) => ws.id === req.query.workspaceId) ? req.query.workspaceId : allowedIds[0]?.id;
    const user = await owner.populate("allowedPartners.user", "name email");
    const pending = await PartnerInvite.find({ owner: owner._id, workspace: selectedWorkspaceId, expiresAt: { $gt: new Date() }, $or: [{ status: "pending" }, { status: { $exists: false } }] }).select("email role status expiresAt rejectedAt createdAt workspace");
    const adminOwners = [...new Map(sharedOwners.filter(({ role }) => role === "admin").map(({ owner }) => [String(owner._id), owner])).values()];
    const accessAccounts = [{ id: String(req.user._id), name: "My account" }, ...adminOwners.map((account) => ({ id: String(account._id), name: `${account.name}'s account` }))];
    res.json({ partners: (user.allowedPartners || []).filter((p) => p.user && ((p.workspaceIds || []).length ? p.workspaceIds.some((id) => String(id) === selectedWorkspaceId) : selectedWorkspaceId === allowedIds[0]?.id)).map((p) => ({ id: String(p.user._id), name: p.user.name, email: p.user.email, role: (p.workspaceRoles || []).find((item) => String(item.workspace) === selectedWorkspaceId)?.role || p.role })), pending, accessAccounts, workspaces: allowedIds, workspaceId: selectedWorkspaceId || "" });
  } catch (error) { next(error); }
}

async function invitePartner(req, res, next) {
  try {
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    const role = req.body?.role;
    if (!emailPattern.test(email) || email.length > 254) return res.status(400).json({ message: "Enter a valid email address." });
    if (!["member", "admin"].includes(role)) return res.status(400).json({ message: "Choose member or admin access." });
    const owner = await getAccessOwner(req, req.body.ownerId);
    if (!owner) return res.status(403).json({ message: "Only the account owner or an admin can manage access." });
    const workspaceId = String(req.body.workspaceId || "");
    const sharedAccess = String(owner._id) === String(req.user._id) ? null : (await getSharedOwners(req.user._id)).find(({ owner: item, role, workspaceIds: ids }) => String(item._id) === String(owner._id) && role === "admin" && ids.includes(workspaceId));
    const permittedWorkspaceIds = String(owner._id) === String(req.user._id)
      ? (await Workspace.find({ owner: owner._id }).select("_id")).map((ws) => String(ws._id))
      : sharedAccess?.workspaceIds || [];
    if (!workspaceId || !permittedWorkspaceIds.includes(workspaceId)) return res.status(400).json({ message: "Choose a workspace you can manage." });
    if (email === owner.email) return res.status(400).json({ message: "You cannot invite the account owner." });
    const existing = await User.findOne({ email }).select("_id");
    if (existing) {
      const existingAccess = owner.allowedPartners.find((entry) => String(entry.user) === String(existing._id));
      let alreadyHasWorkspace = (existingAccess?.workspaceIds || []).some((id) => String(id) === workspaceId);
      if (existingAccess && !(existingAccess.workspaceIds || []).length) {
        const firstWorkspace = await Workspace.findOne({ owner: owner._id }).sort({ createdAt: 1 }).select("_id").lean();
        alreadyHasWorkspace = String(firstWorkspace?._id || "") === workspaceId;
      }
      if (alreadyHasWorkspace) return res.status(409).json({ message: "This account already has access to that workspace." });
    }

    const priorInvite = await PartnerInvite.findOne({ owner: owner._id, email }).select("+tokenHash");
    const now = new Date();
    if (priorInvite?.status === "pending" && priorInvite.expiresAt > now) {
      return res.status(409).json({ message: "An invitation to this email is already pending. Cancel or wait for it before sending another." });
    }
    if (priorInvite?.status === "rejected" && !priorInvite.cooldownClearedAt && priorInvite.expiresAt > now) {
      return res.status(429).json({ message: `This person rejected the invitation. You can invite them again after ${priorInvite.expiresAt.toLocaleString()}.` });
    }

    const inviteValues = {
      owner: owner._id,
      workspace: workspaceId,
      email,
      role,
      status: "pending",
      rejectedAt: null,
      cooldownClearedAt: null,
      tokenHash: crypto.createHash("sha256").update(crypto.randomBytes(32)).digest("hex"),
      expiresAt: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000),
    };
    const previousInvite = priorInvite ? {
      workspace: priorInvite.workspace,
      role: priorInvite.role,
      status: priorInvite.status,
      rejectedAt: priorInvite.rejectedAt,
      cooldownClearedAt: priorInvite.cooldownClearedAt,
      tokenHash: priorInvite.tokenHash,
      expiresAt: priorInvite.expiresAt,
    } : null;
    let invite;
    try {
      invite = priorInvite
        ? await PartnerInvite.findOneAndUpdate({ _id: priorInvite._id }, inviteValues, { new: true, runValidators: true })
        : await PartnerInvite.create(inviteValues);
    } catch (error) {
      if (error.code === 11000) return res.status(409).json({ message: "An invitation to this email is already being processed. Refresh and try again." });
      throw error;
    }
    const appUrl = (process.env.FRONTEND_ORIGIN || "http://localhost:5173").split(",")[0].trim().replace(/\/$/, "");
    try {
      await sendPartnerInvite({ email, ownerName: owner.name, role, appUrl });
    } catch (error) {
      if (previousInvite) await PartnerInvite.updateOne({ _id: invite._id }, previousInvite).catch(() => {});
      else await PartnerInvite.deleteOne({ _id: invite._id }).catch(() => {});
      return res.status(503).json({ message: error.message });
    }
    res.status(201).json({ message: `Invitation sent to ${email}.` });
  } catch (error) { next(error); }
}

async function getIncomingInvitations(req, res, next) {
  try {
    const invites = await PartnerInvite.find({ email: req.user.email, expiresAt: { $gt: new Date() }, $or: [{ status: "pending" }, { status: { $exists: false } }] })
      .populate("owner", "name email")
      .populate("workspace", "name")
      .sort({ createdAt: -1 });
    res.json(invites.filter((invite) => invite.owner).map((invite) => ({
      id: String(invite._id),
      ownerName: invite.owner.name,
      ownerEmail: invite.owner.email,
      workspaceName: invite.workspace?.name || "Shared workspace",
      role: invite.role,
      createdAt: invite.createdAt,
      expiresAt: invite.expiresAt,
    })));
  } catch (error) { next(error); }
}

async function getBlockedInvitations(req, res, next) {
  try {
    const blocked = await PartnerInvite.find({
      email: req.user.email,
      status: "rejected",
      cooldownClearedAt: null,
      expiresAt: { $gt: new Date() },
    }).populate("owner", "name email").sort({ rejectedAt: -1 });
    res.json(blocked.filter((invite) => invite.owner).map((invite) => ({
      id: String(invite._id),
      ownerName: invite.owner.name,
      ownerEmail: invite.owner.email,
      rejectedAt: invite.rejectedAt,
      cooldownUntil: invite.expiresAt,
    })));
  } catch (error) { next(error); }
}

async function unblockInvitationSender(req, res, next) {
  try {
    if (!isValidId(req.params.inviteId)) return res.status(400).json({ message: "Invalid invitation ID." });
    const invite = await PartnerInvite.findOneAndUpdate({
      _id: req.params.inviteId,
      email: req.user.email,
      status: "rejected",
      cooldownClearedAt: null,
      expiresAt: { $gt: new Date() },
    }, { $set: { cooldownClearedAt: new Date() } }, { new: true });
    if (!invite) return res.status(404).json({ message: "This invitation cooldown is no longer active." });
    res.json({ message: "Sender unblocked. They can send you a new invitation; no invitation was sent automatically." });
  } catch (error) { next(error); }
}

async function acceptInvite(req, res, next) {
  try {
    if (!isValidId(req.params.inviteId)) return res.status(400).json({ message: "Invalid invitation ID." });
    const invite = await PartnerInvite.findOne({ _id: req.params.inviteId, email: req.user.email, expiresAt: { $gt: new Date() }, $or: [{ status: "pending" }, { status: { $exists: false } }] });
    if (!invite) return res.status(404).json({ message: "This invitation is no longer available." });
    const workspace = invite.workspace ? await Workspace.findOne({ _id: invite.workspace, owner: invite.owner }).select("_id") : await Workspace.findOne({ owner: invite.owner }).sort({ createdAt: 1 }).select("_id");
    if (!workspace) return res.status(404).json({ message: "The shared workspace no longer exists." });
    const owner = await User.findById(invite.owner);
    if (!owner) return res.status(404).json({ message: "The inviting account no longer exists." });
    const existingAccess = owner.allowedPartners.find((entry) => String(entry.user) === String(req.user._id));
    if (existingAccess) {
      if (!(existingAccess.workspaceIds || []).length) {
        const legacyWorkspace = await Workspace.findOne({ owner: owner._id }).sort({ createdAt: 1 }).select("_id");
        if (legacyWorkspace) existingAccess.workspaceIds.push(legacyWorkspace._id);
      }
      if (!(existingAccess.workspaceRoles || []).length) {
        existingAccess.workspaceRoles = (existingAccess.workspaceIds || []).map((id) => ({ workspace: id, role: existingAccess.role }));
      }
      if (!(existingAccess.workspaceIds || []).some((id) => String(id) === String(workspace._id))) existingAccess.workspaceIds.push(workspace._id);
      const workspaceRole = existingAccess.workspaceRoles.find((item) => String(item.workspace) === String(workspace._id));
      if (workspaceRole) workspaceRole.role = invite.role;
      else existingAccess.workspaceRoles.push({ workspace: workspace._id, role: invite.role });
      await owner.save();
    } else {
      owner.allowedPartners.push({ user: req.user._id, role: invite.role, workspaceIds: [workspace._id], workspaceRoles: [{ workspace: workspace._id, role: invite.role }] });
      await owner.save();
    }
    await PartnerInvite.deleteOne({ _id: invite._id });
    if (owner?.notificationPreferences?.inviteUpdates) {
      try { await sendPartnerAccepted({ email: owner.email, partnerName: req.user.name }); }
      catch (error) { console.warn(`Could not send invitation update email: ${error.message}`); }
    }
    res.json({ message: "Invitation accepted. The shared workspace is now available.", ownerId: String(invite.owner), workspaceId: String(workspace._id), role: invite.role });
  } catch (error) { next(error); }
}

async function rejectInvite(req, res, next) {
  try {
    if (!isValidId(req.params.inviteId)) return res.status(400).json({ message: "Invalid invitation ID." });
    const rejectedAt = new Date();
    const cooldownUntil = new Date(rejectedAt.getTime() + INVITATION_COOLDOWN_DAYS * 24 * 60 * 60 * 1000);
    const invite = await PartnerInvite.findOneAndUpdate(
      { _id: req.params.inviteId, email: req.user.email, expiresAt: { $gt: rejectedAt }, $or: [{ status: "pending" }, { status: { $exists: false } }] },
      { status: "rejected", rejectedAt, cooldownClearedAt: null, expiresAt: cooldownUntil },
      { new: true }
    );
    if (!invite) return res.status(404).json({ message: "This invitation is no longer available." });
    res.json({ message: `Invitation rejected. The sender can invite you again after ${cooldownUntil.toLocaleString()}.`, cooldownUntil });
  } catch (error) { next(error); }
}

async function changePartnerRole(req, res, next) {
  try {
    if (!isValidId(req.params.partnerId)) return res.status(400).json({ message: "Invalid partner ID." });
    if (!["member", "admin"].includes(req.body?.role)) return res.status(400).json({ message: "Choose member or admin access." });
    const owner = await getAccessOwner(req, req.query.ownerId);
    if (!owner) return res.status(403).json({ message: "Only the account owner or an admin can manage access." });
    if (!await canManageWorkspace(req, owner._id, req.query.workspaceId)) return res.status(403).json({ message: "Choose a workspace you can manage." });
    const partner = owner.allowedPartners.find((entry) => String(entry.user) === req.params.partnerId);
    if (!partner) return res.status(404).json({ message: "Partner not found." });
    if (!(partner.workspaceRoles || []).length) {
      let workspaceIds = (partner.workspaceIds || []).map((id) => String(id));
      if (!workspaceIds.length) {
        const legacyWorkspace = await Workspace.findOne({ owner: owner._id }).sort({ createdAt: 1 }).select("_id");
        if (legacyWorkspace) {
          partner.workspaceIds.push(legacyWorkspace._id);
          workspaceIds = [String(legacyWorkspace._id)];
        }
      }
      partner.workspaceRoles = workspaceIds.map((id) => ({ workspace: id, role: partner.role }));
    }
    const selectedRole = partner.workspaceRoles.find((item) => String(item.workspace) === String(req.query.workspaceId));
    if (selectedRole) selectedRole.role = req.body.role;
    else partner.workspaceRoles.push({ workspace: req.query.workspaceId, role: req.body.role });
    await owner.save();
    res.json({ message: "Partner access updated." });
  } catch (error) { next(error); }
}

async function removePartner(req, res, next) {
  try {
    if (!isValidId(req.params.partnerId)) return res.status(400).json({ message: "Invalid partner ID." });
    const owner = await getAccessOwner(req, req.query.ownerId);
    if (!owner) return res.status(403).json({ message: "Only the account owner or an admin can manage access." });
    const workspaceId = String(req.query.workspaceId || "");
    if (!await canManageWorkspace(req, owner._id, workspaceId)) return res.status(403).json({ message: "Choose a workspace you can manage." });
    const index = owner.allowedPartners.findIndex((entry) => String(entry.user) === req.params.partnerId);
    const partner = owner.allowedPartners[index];
    if (!partner) return res.status(404).json({ message: "Partner not found." });
    if (!(partner.workspaceIds || []).length) {
      const legacyWorkspace = await Workspace.findOne({ owner: owner._id }).sort({ createdAt: 1 }).select("_id");
      if (legacyWorkspace) partner.workspaceIds.push(legacyWorkspace._id);
    }
    partner.workspaceIds = (partner.workspaceIds || []).filter((id) => String(id) !== workspaceId);
    partner.workspaceRoles = (partner.workspaceRoles || []).filter((item) => String(item.workspace) !== workspaceId);
    if (!partner.workspaceIds.length) owner.allowedPartners.splice(index, 1);
    await owner.save();
    res.json({ message: "Partner access removed." });
  } catch (error) { next(error); }
}

async function cancelInvite(req, res, next) {
  try {
    if (!isValidId(req.params.inviteId)) return res.status(400).json({ message: "Invalid invitation ID." });
    const owner = await getAccessOwner(req, req.query.ownerId);
    if (!owner) return res.status(403).json({ message: "Only the account owner or an admin can manage access." });
    const workspaceId = String(req.query.workspaceId || "");
    if (!await canManageWorkspace(req, owner._id, workspaceId)) return res.status(403).json({ message: "Choose a workspace you can manage." });
    const result = await PartnerInvite.findOneAndDelete({ _id: req.params.inviteId, owner: owner._id, workspace: workspaceId, $or: [{ status: "pending" }, { status: { $exists: false } }] });
    if (!result) return res.status(404).json({ message: "Invitation not found." });
    res.json({ message: "Invitation cancelled." });
  } catch (error) { next(error); }
}

module.exports = { updateProfile, changePassword, updateNotifications, listPartners, invitePartner, getIncomingInvitations, getBlockedInvitations, unblockInvitationSender, acceptInvite, rejectInvite, changePartnerRole, removePartner, cancelInvite };
