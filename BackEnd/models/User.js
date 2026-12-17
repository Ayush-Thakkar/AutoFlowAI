const mongoose = require("mongoose");

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Name is required."],
      trim: true,
      maxlength: [80, "Name cannot exceed 80 characters."],
    },
    email: {
      type: String,
      required: [true, "Email is required."],
      trim: true,
      lowercase: true,
      unique: true,
      maxlength: 254,
    },
    passwordSalt: { type: String, required: true, select: false },
    passwordHash: { type: String, required: true, select: false },
    notificationPreferences: {
      inviteUpdates: { type: Boolean, default: true },
    },
    allowedPartners: [{
      user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
      role: { type: String, enum: ["member", "admin"], default: "member" },
      workspaceIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "Workspace" }],
      workspaceRoles: [{
        workspace: { type: mongoose.Schema.Types.ObjectId, ref: "Workspace", required: true },
        role: { type: String, enum: ["member", "admin"], required: true },
      }],
    }],
  },
  { timestamps: true }
);

userSchema.index({ "allowedPartners.user": 1 });

module.exports = mongoose.model("User", userSchema);
