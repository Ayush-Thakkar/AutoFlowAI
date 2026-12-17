const mongoose = require("mongoose");

const storedValueSchema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  workspace: { type: mongoose.Schema.Types.ObjectId, ref: "Workspace", required: true },
  key: { type: String, required: true, trim: true, lowercase: true, maxlength: 60 },
  value: { type: mongoose.Schema.Types.Mixed, default: null },
  valueType: { type: String, enum: ["text", "number", "boolean", "json"], default: "text" },
}, { timestamps: true });

storedValueSchema.index({ owner: 1, workspace: 1, key: 1 }, { unique: true });

module.exports = mongoose.model("StoredValue", storedValueSchema);
