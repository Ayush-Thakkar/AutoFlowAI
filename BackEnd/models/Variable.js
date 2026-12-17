const mongoose = require("mongoose");

const variableSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    key: { type: String, required: true, trim: true, maxlength: 60 },
    value: { type: String, default: "", maxlength: 4000, select: false },
    encryptedValue: { type: String, default: "", select: false },
    maskedPreview: { type: String, default: "" },
    description: { type: String, trim: true, maxlength: 240, default: "" },
    isSecret: { type: Boolean, default: false },
  },
  { timestamps: true }
);

variableSchema.index({ owner: 1, key: 1 }, { unique: true });

module.exports = mongoose.model("Variable", variableSchema);
