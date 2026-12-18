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
app.use(express.json());

app.get("/", (req, res) => {
  res.json({ message: "AutoFlow AI API is running" });
});

app.use("/api/auth", authRoutes);
app.use("/api/workspaces", workspaceRoutes);
app.use("/api/workflows", workflowRoutes);
app.use("/api/agent", agentRoutes);
app.use("/api/webhooks", webhookRoutes);
app.use("/api/personal", personalRoutes);
app.use("/api/templates", templateRoutes);

app.use((err, req, res, next) => {
  console.error(err);
  res.status(err.status || 500).json({
    message: err.message || "Something went wrong on the server.",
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
    });
  } catch (error) {
    console.error(`Could not start server: ${error.message}`);
    process.exit(1);
  }
}

startServer();
