const mongoose = require("mongoose");

const credentialSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    alias: { type: String, required: true, trim: true, lowercase: true, maxlength: 50 },
    platform: { type: String, required: true, trim: true, maxlength: 80 },
    accountIdentifier: { type: String, trim: true, maxlength: 160, default: "" },
    authType: {
      type: String,
      enum: ["api_key", "bearer", "basic", "oauth_note", "webhook_secret", "custom"],
      default: "api_key",
    },
    nodesSupported: { type: [String], default: ["http"] },
    encryptedSecret: { type: String, default: "", select: false },
    maskedPreview: { type: String, default: "" },
    notes: { type: String, trim: true, maxlength: 400, default: "" },
    lastUsedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

credentialSchema.index({ owner: 1, alias: 1 }, { unique: true });

module.exports = mongoose.model("Credential", credentialSchema);
