const mongoose = require("mongoose");

const workspaceSchema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 60 },
}, { timestamps: true });

workspaceSchema.index({ owner: 1, name: 1 }, { unique: true });
module.exports = mongoose.model("Workspace", workspaceSchema);
