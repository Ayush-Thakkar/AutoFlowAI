const mongoose = require("mongoose");

const partnerInviteSchema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  workspace: { type: mongoose.Schema.Types.ObjectId, ref: "Workspace", required: false, index: true },
  email: { type: String, required: true, lowercase: true, trim: true },
  role: { type: String, enum: ["member", "admin"], required: true },
  status: { type: String, enum: ["pending", "rejected"], default: "pending", index: true },
  rejectedAt: { type: Date, default: null },
  cooldownClearedAt: { type: Date, default: null },
  // Retained to satisfy the unique index created by the earlier link-invite version.
  // New invitations use inbox actions; this random value is never sent to recipients.
  tokenHash: { type: String, required: true, unique: true, select: false },
  expiresAt: { type: Date, required: true, index: { expires: 0 } },
}, { timestamps: true });

partnerInviteSchema.index({ owner: 1, email: 1 }, { unique: true });
module.exports = mongoose.model("PartnerInvite", partnerInviteSchema);
