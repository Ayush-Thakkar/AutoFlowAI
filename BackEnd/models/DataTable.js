const mongoose = require("mongoose");

const columnSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 50 },
    type: { type: String, enum: ["text", "number", "boolean", "date"], default: "text" },
  },
  { _id: false }
);

const dataTableSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 60 },
    slug: { type: String, required: true, trim: true, lowercase: true, maxlength: 60 },
    description: { type: String, trim: true, maxlength: 240, default: "" },
    columns: { type: [columnSchema], default: [] },
    rows: { type: [mongoose.Schema.Types.Mixed], default: [] },
  },
  { timestamps: true }
);

dataTableSchema.index({ owner: 1, slug: 1 }, { unique: true });

module.exports = mongoose.model("DataTable", dataTableSchema);
