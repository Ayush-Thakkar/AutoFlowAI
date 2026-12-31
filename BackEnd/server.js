require("dotenv").config();

const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const workflowRoutes = require("./routes/workflowRoutes");
const authRoutes = require("./routes/authRoutes");
const workspaceRoutes = require("./routes/workspaceRoutes");
const agentRoutes = require("./routes/agentRoutes");
const webhookRoutes = require("./routes/webhookRoutes");
const personalRoutes = require("./routes/personalRoutes");
const templateRoutes = require("./routes/templateRoutes");
const { getSecret } = require("./services/authService");
const { startWorkflowReminderJob } = require("./jobs/workflowReminderJob");
const { startEmailBatchJob } = require("./jobs/emailBatchJob");

const app = express();
const port = process.env.PORT || 5000;

const allowedOrigins = (process.env.FRONTEND_ORIGIN || "http://localhost:5173")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
    return callback(new Error("This website is not allowed to access the API."));
  },
  credentials: true,
}));
app.use(express.json({ limit: "5mb" }));

const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const FORM_CONTENT_TYPES = new Set(["application/x-www-form-urlencoded", "multipart/form-data", "text/plain"]);
const INTERNAL_ERROR_NAMES = new Set([
  "CastError", "ValidationError", "ValidatorError", "MongoServerError", "MongoError",
  "BSONError", "StrictModeError", "TypeError", "ReferenceError", "SyntaxError", "RangeError",
]);

app.use("/api", (req, res, next) => {
  if (!UNSAFE_METHODS.has(req.method)) return next();
  // Webhook triggers are authenticated by their own secret URL token and are
  // intended for external callers.
  if (req.originalUrl.startsWith("/api/webhooks/")) return next();
  const origin = req.headers.origin;
  if (origin && !allowedOrigins.includes(origin)) {
    return res.status(403).json({ message: "This website is not allowed to make changes to the API." });
  }
  const contentType = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
  // The transcription endpoint receives an audio file as multipart data.
  // Authentication and the origin check above still apply.
  if (req.method === "POST" && req.path === "/local-voice/transcribe" && contentType === "multipart/form-data") return next();
  // Knowledge-base document uploads also pass the file through as raw multipart.
  if (req.method === "POST" && /^\/local-voice\/knowledge\/bases\/\d+\/documents$/.test(req.path) && contentType === "multipart/form-data") return next();
  if (FORM_CONTENT_TYPES.has(contentType)) {
    return res.status(403).json({ message: "State-changing API requests must use JSON." });
  }
  next();
});

app.get("/", (req, res) => {
  res.json({ message: "AutoFlow AI API is running" });
});

app.use("/api/auth", authRoutes);
app.use("/api/workspaces", workspaceRoutes);
app.use("/api/workflows", workflowRoutes);
app.use("/api/agent", agentRoutes);
app.use("/api/local-voice", require("./routes/localVoiceRoutes"));
app.use("/api/webhooks", webhookRoutes);
app.use("/api/personal", personalRoutes);
app.use("/api/templates", templateRoutes);

app.use((err, req, res, next) => {
  console.error(err);
  const status = Number.isInteger(err.status) && err.status >= 400 && err.status < 600 ? err.status : 500;
  const internalError = INTERNAL_ERROR_NAMES.has(err.name) || String(err.name || "").startsWith("Mongo");
  res.status(status).json({
    message: internalError ? "Something went wrong on the server." : (err.message || "Something went wrong on the server."),
  });
});

async function startServer() {
  try {
    getSecret();
    if (!process.env.MONGODB_URI) {
      throw new Error("MONGODB_URI is missing. Add it to your .env file.");
    }

    await mongoose.connect(process.env.MONGODB_URI);
    console.log("Connected to MongoDB");

    app.listen(port, () => {
      console.log(`Server is running at http://localhost:${port}`);
      startWorkflowReminderJob();
      startEmailBatchJob().catch((error) => console.error(`Could not start bulk email worker: ${error.message}`));
    });
  } catch (error) {
    console.error(`Could not start server: ${error.message}`);
    process.exit(1);
  }
}

startServer();
