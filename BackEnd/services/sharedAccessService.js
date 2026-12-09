const User = require("../models/User");

async function getSharedOwners(userId) {
  const owners = await User.find({ "allowedPartners.user": userId }).select("name email allowedPartners");
  return owners.map((owner) => {
    const access = owner.allowedPartners.find((partner) => String(partner.user) === String(userId));
    return access ? { owner, role: access.role } : null;
  }).filter(Boolean);
}

async function getSharedOwnerIds(userId) {
  const sharedOwners = await getSharedOwners(userId);
  return sharedOwners.map(({ owner }) => owner._id);
}

module.exports = { getSharedOwners, getSharedOwnerIds };
