const mongoose = require("mongoose");
const schema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  workspace: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  workflow: { type: mongoose.Schema.Types.ObjectId, default: null },
  name: { type: String, required: true },
  rows: { type: [mongoose.Schema.Types.Mixed], default: [] },
}, { timestamps: true });
module.exports = mongoose.model("Spreadsheet", schema);
