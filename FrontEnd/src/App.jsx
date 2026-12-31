import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import logo from "../Logo.png";
import AssistantMessageContent from "./components/AssistantMessageContent.jsx";
import VoiceComposerControls from "./components/VoiceComposerControls.jsx";
import { readEmailRecipientFile } from "./utils/emailRecipientFile.js";
import { extractAiDocument } from "./utils/documentUpload.js";
import { randomUuid } from "./utils/randomId.js";
const LandingPage = lazy(() => import("./components/LandingPage.jsx"));
const WorkflowCanvas = lazy(() => import("./components/WorkflowCanvas.jsx"));
const PersonalPanel = lazy(() => import("./components/PersonalPanel.jsx"));
import { AGENT_TOOL_OPTIONS, WORKFLOW_TEMPLATES, buildGraphFromForm, defaultActionData, extractOrderedActions, serializeAction } from "./utils/workflowGraph.js";
import {
  Activity,
  ArrowLeft,
  ArrowDownUp,
  Bell,
  Bot,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Clock3,
  Command,
  Copy,
  Database,
  FlaskConical,
  GitBranch,
  Globe,
  Hourglass,
  Layers,
  LogOut,
  Mail,
  MessageSquare,
  MoreHorizontal,
  Play,
  Plus,
  Phone,
  Search,
  Settings,
  Sparkles,
  Table2,
  Trash2,
  User,
  Webhook,
  Workflow as WorkflowIcon,
  X,
} from "lucide-react";

const apiBaseUrl = (import.meta.env.VITE_API_URL || "http://localhost:5000/api").replace(/\/$/, "");
const api = axios.create({
  baseURL: apiBaseUrl,
  withCredentials: true,
});
api.interceptors.response.use(
  (response) => response,
  (error) => {
    const url = String(error?.config?.url || "");
    if (error?.response?.status === 401 && !/\/auth\/(login|signup)$/.test(url)) {
      window.dispatchEvent(new CustomEvent("autoflow:unauthorized"));
    }
    return Promise.reject(error);
  }
);

const browserTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
const emptyForm = { name: "", description: "", category: "General", tagsText: "", status: "Active", triggerMode: "manual", triggerAt: "", recurrence: "once", timeZone: browserTimeZone, actions: [], visualGraph: { nodes: [], edges: [] } };
const INITIAL_ASSISTANT_MESSAGES = [{ role: "assistant", content: "Hi! I can answer any question and manage your workflows, steps, variables, data tables, or autofixes immediately. What would you like to do?" }];
const THEME_OPTIONS = [
  { id: "light", name: "Light", note: "Pearl, ink navy, coral", colors: ["#f4f1ea", "#ffffff", "#ff5a4e"] },
  { id: "dark", name: "Dark", note: "Ink navy, pearl, coral", colors: ["#141b2d", "#222e4b", "#ff5a4e"] },
];

function actionLabel(type) {
  if (type === "email") return "Email";
  if (type === "sms") return "SMS";
  if (type === "call") return "Call";
  if (type === "ai") return "AI";
  if (type === "agent") return "AI Agent";
  if (type === "http") return "HTTP";
  if (type === "condition") return "Filter";
  if (type === "delay") return "Delay";
  if (type === "sheet") return "Spreadsheet";
  if (type === "table") return "Data Table";
  if (type === "value") return "Stored Value";
  return type;
}

function ActionIcon({ type, size = 11 }) {
  if (type === "email") return <Mail size={size} />;
  if (type === "sms") return <MessageSquare size={size} />;
  if (type === "call") return <Phone size={size} />;
  if (type === "ai") return <Sparkles size={size} />;
  if (type === "agent") return <Bot size={size} />;
  if (type === "http") return <Globe size={size} />;
  if (type === "condition") return <GitBranch size={size} />;
  if (type === "delay") return <Hourglass size={size} />;
  if (type === "table" || type === "sheet") return <Table2 size={size} />;
  if (type === "value") return <Database size={size} />;
  return <WorkflowIcon size={size} />;
}

function friendlyError(error) {
  return error.response?.data?.message || "Could not reach the backend. Check that the API and MongoDB are running.";
}

function customTemplateStorageKey(userId) {
  return `autoflow-custom-templates-${userId}`;
}

function readLocalCustomTemplates(userId) {
  if (!userId) return [];
  try {
    const parsed = JSON.parse(localStorage.getItem(customTemplateStorageKey(userId)) || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalCustomTemplates(userId, templates) {
  if (!userId) return false;
  try {
    localStorage.setItem(customTemplateStorageKey(userId), JSON.stringify(templates));
    return true;
  } catch {
    return false;
  }
}

function templateWithoutRuntimeFields(template) {
  const runtimeFields = new Set(["_id", "owner", "workspaceId", "notificationEmail", "webhookToken", "emailSentAt", "lastRunAt", "lastScheduledFor", "accessRole"]);
  return {
    ...Object.fromEntries(Object.entries(template).filter(([key]) => !runtimeFields.has(key))),
    actions: (template.actions || []).map((rawAction) => {
      const action = rawAction?.toObject?.() || rawAction || {};
      const actionRuntimeFields = new Set(["_id", "clientKey", "lastOutput", "lastAttemptedFor", "executionStatus", "executionError"]);
      return Object.fromEntries(Object.entries(action).filter(([key]) => !actionRuntimeFields.has(key)));
    }),
  };
}

function templateForTransfer(template) {
  const sensitiveKey = /(password|secret|token|credential|authorization|api.?key)/i;
  const clean = (value) => {
    if (Array.isArray(value)) return value.map(clean);
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value)
      .filter(([key]) => !sensitiveKey.test(key))
      .map(([key, nested]) => [key, clean(nested)]));
  };
  return clean(templateWithoutRuntimeFields(template));
}

function buildCustomTemplate(template) {
  const label = template.label || template.name || "Custom template";
  const description = template.description || "Custom workflow template";
  const build = (timeZone) => ({
    name: label,
    description: template.description || "",
    category: template.category || "General",
    tagsText: (template.tags || []).join(", "),
    status: template.status || "Active",
    triggerMode: template.triggerMode || "manual",
    triggerAt: "",
    recurrence: template.recurrence || "once",
    timeZone: template.timeZone || timeZone,
    actions: (template.actions || []).map((action) => ({
      clientKey: randomUuid(),
      ...defaultActionData(action.type, label),
      ...serializeAction(action),
      type: action.type,
    })),
    visualGraph: template.visualGraph || { nodes: [], edges: [] },
  });
  return {
    id: `custom-${template.id}`,
    label,
    description,
    custom: true,
    sourceWorkflow: template.sourceWorkflow || null,
    build,
  };
}

function AuthBackButton({ onBack }) {
  return <button type="button" className="auth-back-link" onClick={onBack}><ArrowLeft size={14} />Back to home</button>;
}

function getProfileName(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length > 1) return `${parts[0]} ${parts[parts.length - 1]}`;
  return parts[0] || "Account";
}

function App() {
  const [user, setUser] = useState(null);
  const [appEntered, setAppEntered] = useState(false);
  const [authChecking, setAuthChecking] = useState(true);
  const [publicView, setPublicView] = useState("landing");
  const [authMode, setAuthMode] = useState("signup");
  const [authForm, setAuthForm] = useState({ name: "", email: "", password: "", confirmPassword: "" });
  const [authSaving, setAuthSaving] = useState(false);
  const [workflows, setWorkflows] = useState([]);
  const [workspaces, setWorkspaces] = useState([]);
  const [activeWorkspace, setActiveWorkspace] = useState(null);
  const [ownedWorkspaceCount, setOwnedWorkspaceCount] = useState(0);
  const [maxWorkspaces, setMaxWorkspaces] = useState(2);
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false);
  const [workspaceDialogOpen, setWorkspaceDialogOpen] = useState(false);
  const [workspaceName, setWorkspaceName] = useState("");
  const [workspaceSaving, setWorkspaceSaving] = useState(false);
  const [workspaceError, setWorkspaceError] = useState("");
  const [workspaceMessage, setWorkspaceMessage] = useState("");
  const [workspaceManagerOpen, setWorkspaceManagerOpen] = useState(false);
  const [workspaceNames, setWorkspaceNames] = useState({});
  const [workspacePendingDelete, setWorkspacePendingDelete] = useState(null);
  const [workspaceDeleteTarget, setWorkspaceDeleteTarget] = useState("");
  const [workflowPendingDelete, setWorkflowPendingDelete] = useState(null);
  const [workflowToMove, setWorkflowToMove] = useState(null);
  const [customTemplates, setCustomTemplates] = useState([]);
  const templateImportRef = useRef(null);
  const [templateMode, setTemplateMode] = useState(false);
  const [templatesMessage, setTemplatesMessage] = useState("");
  const [workflowForTemplate, setWorkflowForTemplate] = useState(null);
  const [workflowTemplateBusy, setWorkflowTemplateBusy] = useState(false);
  const [workflowTemplateMessage, setWorkflowTemplateMessage] = useState("");
  const [historyWorkflow, setHistoryWorkflow] = useState(null);
  const [historyItems, setHistoryItems] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [moveTargetId, setMoveTargetId] = useState("");
  const [workspaceActionSaving, setWorkspaceActionSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [activePage, setActivePage] = useState("workflows");
  const [builderTab, setBuilderTab] = useState("editor");
  const [simulationInput, setSimulationInput] = useState("{}");
  const [simulationMocks, setSimulationMocks] = useState("{}");
  const [simulationResult, setSimulationResult] = useState(null);
  const [simulationBusy, setSimulationBusy] = useState(false);
  const [simulationError, setSimulationError] = useState("");
  const [personalTab, setPersonalTab] = useState("credentials");
  const [spreadsheets, setSpreadsheets] = useState([]);
  const [personalBusy, setPersonalBusy] = useState(false);
  const [personalError, setPersonalError] = useState("");
  const [personalMessage, setPersonalMessage] = useState("");
  const [credentialsData, setCredentialsData] = useState({ capabilities: [], credentials: [] });
  const [nodeExecutions, setNodeExecutions] = useState([]);
  const [variables, setVariables] = useState([]);
  const [tables, setTables] = useState([]);
  const [autofixCandidates, setAutofixCandidates] = useState([]);
  const [inlineExecHistory, setInlineExecHistory] = useState([]);
  const [assistantMessages, setAssistantMessages] = useState(INITIAL_ASSISTANT_MESSAGES);
  const [assistantInput, setAssistantInput] = useState("");
  const [assistantBusy, setAssistantBusy] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [accountDialog, setAccountDialog] = useState("");
  const [settingsSection, setSettingsSection] = useState("Profile");
  const [settingsMessage, setSettingsMessage] = useState("");
  const [settingsError, setSettingsError] = useState("");
  const [knowledgeBases, setKnowledgeBases] = useState([]);
  const [knowledgeBaseId, setKnowledgeBaseId] = useState("");
  const [knowledgeDocuments, setKnowledgeDocuments] = useState([]);
  const [knowledgeBusy, setKnowledgeBusy] = useState(false);
  const [knowledgeError, setKnowledgeError] = useState("");
  const [knowledgeMessage, setKnowledgeMessage] = useState("");
  const [knowledgeForm, setKnowledgeForm] = useState({ name: "", description: "" });
  const [knowledgeTextForm, setKnowledgeTextForm] = useState({ title: "", content: "" });
  const [knowledgeQuery, setKnowledgeQuery] = useState("");
  const [knowledgeQueryResult, setKnowledgeQueryResult] = useState(null);
  const [knowledgeQueryBusy, setKnowledgeQueryBusy] = useState(false);
  const [profileForm, setProfileForm] = useState({ name: "" });
  const [passwordForm, setPasswordForm] = useState({ currentPassword: "", newPassword: "", confirmPassword: "" });
  const [partners, setPartners] = useState([]);
  const [pendingInvites, setPendingInvites] = useState([]);
  const [accessAccounts, setAccessAccounts] = useState([]);
  const [accessOwnerId, setAccessOwnerId] = useState("");
  const [accessWorkspaceId, setAccessWorkspaceId] = useState("");
  const [accessWorkspaces, setAccessWorkspaces] = useState([]);
  const [partnerForm, setPartnerForm] = useState({ email: "", role: "member" });
  const [partnerLoading, setPartnerLoading] = useState(false);
  const [incomingInvitations, setIncomingInvitations] = useState([]);
  const [blockedInvitations, setBlockedInvitations] = useState([]);
  const [invitationLoading, setInvitationLoading] = useState(false);
  const [editing, setEditing] = useState(null);
  const [readOnlyWorkflow, setReadOnlyWorkflow] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [builderMode, setBuilderMode] = useState("visual");
  const [canvasNodes, setCanvasNodes] = useState([]);
  const [canvasEdges, setCanvasEdges] = useState([]);
  const [selectedNodeId, setSelectedNodeId] = useState("trigger");
  const [runningWorkflowId, setRunningWorkflowId] = useState(null);
  const [runResult, setRunResult] = useState(null);
  const [nodeTestDialog, setNodeTestDialog] = useState(null);
  const [chatWorkflow, setChatWorkflow] = useState(null);
  const [chatSessionId, setChatSessionId] = useState("");
  const [chatMessages, setChatMessages] = useState([]);
  const [chatInput, setChatInput] = useState("");
  const [chatBusy, setChatBusy] = useState(false);
  const [chatError, setChatError] = useState("");
  const [copiedOutput, setCopiedOutput] = useState(false);
  const [saving, setSaving] = useState(false);
  const [theme, setTheme] = useState(() => localStorage.getItem("autoflow-theme") === "light" ? "light" : "dark");
  const workflowLoadRef = useRef(0);
  const templateLoadRef = useRef(0);
  const personalTabLoadRef = useRef(0);
  const partnersLoadRef = useRef(0);
  const historyLoadRef = useRef(0);
  const knowledgeDocsRequestRef = useRef(0);
  const sessionGenerationRef = useRef(0);
  const webhookBusyRef = useRef(false);
  const deletingWorkflowRef = useRef(false);
  const authSavingRef = useRef(false);
  const workspaceSavingRef = useRef(false);
  const workspaceActionSavingRef = useRef(false);
  const partnerLoadingRef = useRef(false);
  const savingRef = useRef(false);
  const profileSavingRef = useRef(false);
  const passwordSavingRef = useRef(false);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("autoflow-theme", theme);
  }, [theme]);

  useEffect(() => {
    if (!user) return undefined;
    const refresh = async () => {
      try {
        const { data } = await api.get("/auth/invitations");
        setIncomingInvitations(data);
      } catch { /* Keep the last notification count if a refresh is temporarily unavailable. */ }
    };
    const timer = window.setInterval(refresh, 30000);
    return () => window.clearInterval(timer);
  }, [user]);

  async function loadWorkflows(workspaceId = activeWorkspace?.id) {
    const requestId = ++workflowLoadRef.current;
    const generation = sessionGenerationRef.current;
    if (!workspaceId) {
      setWorkflows([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const { data } = await api.get("/workflows", { params: { workspaceId } });
      if (requestId === workflowLoadRef.current && generation === sessionGenerationRef.current) setWorkflows(data);
    } catch (requestError) {
      if (requestId !== workflowLoadRef.current || generation !== sessionGenerationRef.current) return;
      setError(friendlyError(requestError));
    } finally {
      if (requestId === workflowLoadRef.current) setLoading(false);
    }
  }

  async function loadWorkspaces(preferredId = localStorage.getItem("autoflow-workspace")) {
    const generation = sessionGenerationRef.current;
    setError("");
    try {
      const { data } = await api.get("/workspaces");
      if (generation !== sessionGenerationRef.current) return null;
      const available = data.workspaces || [];
      setWorkspaces(available);
      setOwnedWorkspaceCount(data.ownedCount || 0);
      setMaxWorkspaces(data.maxWorkspaces || 2);
      const selected = available.find((workspace) => workspace.id === preferredId || workspace.ownerId === preferredId)
        || available.find((workspace) => workspace.isOwner)
        || available[0]
        || null;
      setActiveWorkspace(selected);
      if (selected) {
        localStorage.setItem("autoflow-workspace", selected.id);
        setWorkflows([]);
        setCustomTemplates([]);
        await loadWorkflows(selected.id);
        await loadTemplates(selected.id);
      } else {
        localStorage.removeItem("autoflow-workspace");
        setWorkflows([]);
        setCustomTemplates([]);
      }
      return selected;
    } catch (requestError) {
      if (generation === sessionGenerationRef.current) setError(friendlyError(requestError));
      return null;
    }
  }

  async function selectWorkspace(workspace) {
    sessionGenerationRef.current += 1;
    setWorkspaceMenuOpen(false);
    setActiveWorkspace(workspace);
    localStorage.setItem("autoflow-workspace", workspace.id);
    setActivePage("workflows");
    setWorkflows([]);
    setCustomTemplates([]);
    setEditing(null);
    setNodeTestDialog(null);
    setHistoryWorkflow(null);
    setRunResult(null);
    setAssistantMessages([{ role: "assistant", content: "Hi! I can help you check your workflows or prepare a paused draft. What would you like to do?" }]);
    setEditing(null);
    setTemplateMode(false);
    setTemplatesMessage("");
    setWorkflowForTemplate(null);
    setWorkflowTemplateMessage("");
    setSearch("");
    setStatusFilter("all");
    setCategoryFilter("all");
    await loadWorkflows(workspace.id);
    await loadTemplates(workspace.id);
  }

  async function createWorkspace(event) {
    event.preventDefault();
    if (workspaceSavingRef.current) return;
    workspaceSavingRef.current = true;
    setWorkspaceSaving(true);
    setWorkspaceError("");
    try {
      const { data } = await api.post("/workspaces", { name: workspaceName });
      setWorkspaceDialogOpen(false);
      setWorkspaceName("");
      setWorkspaceMenuOpen(false);
      await loadWorkspaces(data.workspace.id);
    } catch (requestError) {
      setWorkspaceError(friendlyError(requestError));
    } finally {
      workspaceSavingRef.current = false;
      setWorkspaceSaving(false);
    }
  }

  function openWorkspaceManager() {
    setWorkspaceError("");
    setWorkspaceMessage("");
    setWorkspaceNames(Object.fromEntries(workspaces.filter((workspace) => workspace.isOwner).map((workspace) => [workspace.id, workspace.name])));
    setWorkspaceMenuOpen(false);
    setWorkspaceManagerOpen(true);
  }

  async function renameWorkspace(workspace) {
    const name = (workspaceNames[workspace.id] || "").trim();
    if (!name || name === workspace.name || workspaceActionSavingRef.current) return;
    workspaceActionSavingRef.current = true;
    setWorkspaceActionSaving(true);
    setWorkspaceError("");
    setWorkspaceMessage("");
    try {
      await api.patch(`/workspaces/${workspace.id}`, { name });
      setWorkspaceNames((current) => ({ ...current, [workspace.id]: name }));
      setWorkspaceMessage(`Renamed workspace to â€œ${name}â€.`);
      await loadWorkspaces(activeWorkspace?.id);
    } catch (requestError) { setWorkspaceError(friendlyError(requestError)); }
    finally {
      workspaceActionSavingRef.current = false;
      setWorkspaceActionSaving(false);
    }
  }

  function requestWorkspaceDelete(workspace) {
    const target = workspaces.find((item) => item.isOwner && item.id !== workspace.id);
    setWorkspaceDeleteTarget(target?.id || "");
    setWorkspacePendingDelete(workspace);
    setWorkspaceError("");
  }

  async function confirmWorkspaceDelete() {
    if (!workspacePendingDelete || workspaceActionSavingRef.current) return;
    workspaceActionSavingRef.current = true;
    setWorkspaceActionSaving(true);
    setWorkspaceError("");
    try {
      const deletedId = workspacePendingDelete.id;
      const destinationId = workspaceDeleteTarget;
      const { data } = await api.delete(`/workspaces/${deletedId}`, { data: { moveToWorkspaceId: destinationId } });
      setWorkspaceMessage(data.message);
      setWorkspacePendingDelete(null);
      setWorkspaceNames((current) => { const next = { ...current }; delete next[deletedId]; return next; });
      await loadWorkspaces(activeWorkspace?.id === deletedId ? destinationId : activeWorkspace?.id);
    } catch (requestError) { setWorkspaceError(friendlyError(requestError)); }
    finally {
      workspaceActionSavingRef.current = false;
      setWorkspaceActionSaving(false);
    }
  }

  function openMoveWorkflow(workflow) {
    const destinations = workspaces.filter((workspace) => workspace.isOwner && workspace.id !== activeWorkspace?.id);
    if (!destinations.length) return;
    setError("");
    setWorkflowToMove(workflow);
    setMoveTargetId(destinations[0].id);
  }

  async function moveWorkflow() {
    if (!workflowToMove || !moveTargetId || workspaceActionSavingRef.current) return;
    workspaceActionSavingRef.current = true;
    setWorkspaceActionSaving(true);
    setError("");
    try {
      await api.patch(`/workflows/${workflowToMove._id}/workspace`, { workspaceId: moveTargetId });
      setWorkflows((items) => items.filter((item) => item._id !== workflowToMove._id));
      setWorkflowToMove(null);
    } catch (requestError) { setError(friendlyError(requestError)); }
    finally {
      workspaceActionSavingRef.current = false;
      setWorkspaceActionSaving(false);
    }
  }

  async function loadTemplates(workspaceId = activeWorkspace?.id) {
    const requestId = ++templateLoadRef.current;
    const generation = sessionGenerationRef.current;
    if (!workspaceId) {
      setCustomTemplates([]);
      return;
    }
    const localTemplates = readLocalCustomTemplates(user?.id).filter((template) => String(template.workspace || "") === String(workspaceId));
    if (requestId === templateLoadRef.current && generation === sessionGenerationRef.current) setCustomTemplates(localTemplates);
    try {
      const { data } = await api.get("/templates", { params: { workspaceId } });
      if (requestId !== templateLoadRef.current || generation !== sessionGenerationRef.current) return;
      const merged = [...localTemplates];
      for (const template of Array.isArray(data) ? data : []) {
        if (!merged.some((existing) => String(existing.id) === String(template.id))) merged.push(template);
      }
      setCustomTemplates(merged);
      writeLocalCustomTemplates(user?.id, merged);
    } catch {
      // Keep the built-in templates available if custom templates cannot load.
    }
  }

  function exportCustomTemplates() {
    const templates = customTemplates.map(templateForTransfer);
    const payload = { app: "AutoFlowAI", kind: "custom-templates", version: 1, exportedAt: new Date().toISOString(), templates };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `autoflow-templates-${new Date().toISOString().slice(0, 10)}.json`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setTemplatesMessage(`${templates.length} custom template${templates.length === 1 ? "" : "s"} exported. Keep the file somewhere you can access from the other browser.`);
  }

  async function importCustomTemplates(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!activeWorkspace?.isOwner) {
      setTemplatesMessage("Switch to a workspace you own before importing templates.");
      return;
    }
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error("The template file is larger than 5 MB.");
      const payload = JSON.parse(await file.text());
      if (payload?.app !== "AutoFlowAI" || payload?.kind !== "custom-templates" || payload?.version !== 1 || !Array.isArray(payload.templates)) {
        throw new Error("This is not a supported AutoFlowAI template export file.");
      }
      if (payload.templates.length > 100) throw new Error("Import up to 100 templates at a time.");
      const validTemplates = payload.templates.filter((item) => item && typeof item === "object" && typeof (item.name || item.label) === "string" && Array.isArray(item.actions) && item.actions.length <= 100 && item.actions.every((action) => action && typeof action.type === "string") && (!item.visualGraph || (Array.isArray(item.visualGraph.nodes) && Array.isArray(item.visualGraph.edges))));
      if (validTemplates.length !== payload.templates.length) throw new Error("Some templates have an invalid name or action configuration. No templates were imported.");

      const imported = validTemplates.map((item) => ({
        ...templateForTransfer(item),
        id: `local-${randomUuid()}`,
        workspace: activeWorkspace.id,
        sourceWorkflow: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }));
      const nextTemplates = [...imported, ...customTemplates];
      if (!writeLocalCustomTemplates(user?.id, nextTemplates)) throw new Error("Could not save these templates in this browser. Check available browser storage and try again.");
      setCustomTemplates(nextTemplates);
      setTemplatesMessage(`Imported ${imported.length} custom template${imported.length === 1 ? "" : "s"} into â€œ${activeWorkspace.name}â€.`);
    } catch (error) {
      setTemplatesMessage(error instanceof SyntaxError ? "The selected file is not valid JSON." : error.message || "Could not import this template file.");
    }
  }

  async function loadPersonalContextData() {
    const generation = sessionGenerationRef.current;
    const [credsRes, varsRes, tablesRes, autofixRes] = await Promise.allSettled([
      api.get("/personal/credentials"),
      api.get("/personal/variables"),
      api.get("/personal/tables"),
      api.get("/personal/autofix"),
    ]);
    if (generation !== sessionGenerationRef.current) return;
    if (credsRes.status === "fulfilled") setCredentialsData(credsRes.value.data || { capabilities: [], credentials: [] });
    if (varsRes.status === "fulfilled") setVariables(varsRes.value.data || []);
    if (tablesRes.status === "fulfilled") setTables(tablesRes.value.data || []);
    if (autofixRes.status === "fulfilled") setAutofixCandidates(autofixRes.value.data || []);
  }

  function knowledgeErrorText(error) {
    return error?.response?.data?.message || error?.response?.data?.detail || "Could not reach the local voice service. Check that it is running.";
  }

  async function loadKnowledgeBases(preferredId = "") {
    const generation = sessionGenerationRef.current;
    try {
      const { data } = await api.get("/local-voice/knowledge/bases");
      if (generation !== sessionGenerationRef.current) return "";
      const bases = Array.isArray(data) ? data : [];
      const wanted = String(preferredId || knowledgeBaseId || "");
      const resolved = wanted && bases.some((base) => String(base.id) === wanted)
        ? wanted
        : (bases.length ? String(bases[0].id) : "");
      setKnowledgeBases(bases);
      setKnowledgeBaseId(resolved);
      return resolved;
    } catch (error) {
      // The local voice stack is optional; keep existing configuration usable
      // when it is not running, but tell the user why the list is empty.
      setKnowledgeError(knowledgeErrorText(error));
      return "";
    }
  }

  async function loadKnowledgeDocuments(kbId = knowledgeBaseId) {
    const requestId = ++knowledgeDocsRequestRef.current;
    if (!kbId) { setKnowledgeDocuments([]); return; }
    try {
      const { data } = await api.get(`/local-voice/knowledge/bases/${kbId}/documents`);
      if (requestId === knowledgeDocsRequestRef.current) {
        setKnowledgeDocuments(Array.isArray(data) ? data : []);
      }
    } catch (error) {
      if (requestId !== knowledgeDocsRequestRef.current) return;
      setKnowledgeDocuments([]);
      setKnowledgeError(knowledgeErrorText(error));
    }
  }

  async function refreshKnowledgeSection(preferredId = knowledgeBaseId) {
    setKnowledgeError("");
    const resolved = await loadKnowledgeBases(preferredId);
    await loadKnowledgeDocuments(resolved);
  }

  async function createKnowledgeBase(event) {
    event.preventDefault();
    const name = knowledgeForm.name.trim();
    if (!name) return;
    setKnowledgeBusy(true);
    setKnowledgeError("");
    setKnowledgeMessage("");
    try {
      const { data } = await api.post("/local-voice/knowledge/bases", {
        name,
        description: knowledgeForm.description.trim(),
      });
      setKnowledgeForm({ name: "", description: "" });
      setKnowledgeMessage(`Created "${data.name}".`);
      setKnowledgeQueryResult(null);
      setKnowledgeBaseId(String(data.id));
      await loadKnowledgeBases(String(data.id));
      setKnowledgeDocuments([]);
    } catch (error) {
      setKnowledgeError(knowledgeErrorText(error));
    } finally {
      setKnowledgeBusy(false);
    }
  }

  async function deleteKnowledgeBase(base) {
    if (!base || !window.confirm(`Delete "${base.name}" and all of its documents?`)) return;
    setKnowledgeBusy(true);
    setKnowledgeError("");
    setKnowledgeMessage("");
    try {
      await api.delete(`/local-voice/knowledge/bases/${base.id}`);
      const remaining = knowledgeBases.filter((item) => item.id !== base.id);
      setKnowledgeBases(remaining);
      const nextId = remaining.length ? String(remaining[0].id) : "";
      setKnowledgeBaseId(nextId);
      setKnowledgeDocuments([]);
      setKnowledgeQueryResult(null);
      setKnowledgeMessage(`Deleted "${base.name}".`);
      if (nextId) await loadKnowledgeDocuments(nextId);
    } catch (error) {
      setKnowledgeError(knowledgeErrorText(error));
    } finally {
      setKnowledgeBusy(false);
    }
  }

  async function uploadKnowledgeFile(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !knowledgeBaseId) return;
    const formData = new FormData();
    formData.append("file", file);
    setKnowledgeBusy(true);
    setKnowledgeError("");
    setKnowledgeMessage("");
    try {
      const { data } = await api.post(`/local-voice/knowledge/bases/${knowledgeBaseId}/documents`, formData);
      setKnowledgeMessage(`Indexed "${data.filename}" (${data.chunk_count} chunks).`);
      await loadKnowledgeDocuments(knowledgeBaseId);
      await loadKnowledgeBases(knowledgeBaseId);
    } catch (error) {
      setKnowledgeError(knowledgeErrorText(error));
    } finally {
      setKnowledgeBusy(false);
    }
  }

  async function addKnowledgeText(event) {
    event.preventDefault();
    if (!knowledgeBaseId || !knowledgeTextForm.content.trim()) return;
    setKnowledgeBusy(true);
    setKnowledgeError("");
    setKnowledgeMessage("");
    try {
      const { data } = await api.post(`/local-voice/knowledge/bases/${knowledgeBaseId}/text`, {
        title: knowledgeTextForm.title.trim(),
        content: knowledgeTextForm.content,
      });
      setKnowledgeTextForm({ title: "", content: "" });
      setKnowledgeMessage(`Indexed "${data.title}" (${data.chunk_count} chunks).`);
      await loadKnowledgeDocuments(knowledgeBaseId);
      await loadKnowledgeBases(knowledgeBaseId);
    } catch (error) {
      setKnowledgeError(knowledgeErrorText(error));
    } finally {
      setKnowledgeBusy(false);
    }
  }

  async function deleteKnowledgeDocument(document) {
    if (!document || !window.confirm(`Remove "${document.filename}" from this knowledge base?`)) return;
    setKnowledgeBusy(true);
    setKnowledgeError("");
    setKnowledgeMessage("");
    try {
      await api.delete(`/local-voice/knowledge/documents/${document.id}`);
      setKnowledgeMessage(`Removed "${document.filename}".`);
      await loadKnowledgeDocuments(knowledgeBaseId);
      await loadKnowledgeBases(knowledgeBaseId);
    } catch (error) {
      setKnowledgeError(knowledgeErrorText(error));
    } finally {
      setKnowledgeBusy(false);
    }
  }

  async function testKnowledgeQuery(event) {
    event.preventDefault();
    if (!knowledgeBaseId || !knowledgeQuery.trim()) return;
    setKnowledgeQueryBusy(true);
    setKnowledgeError("");
    try {
      const { data } = await api.post(`/local-voice/knowledge/bases/${knowledgeBaseId}/query`, {
        query: knowledgeQuery.trim(),
      });
      setKnowledgeQueryResult(data);
    } catch (error) {
      setKnowledgeQueryResult(null);
      setKnowledgeError(knowledgeErrorText(error));
    } finally {
      setKnowledgeQueryBusy(false);
    }
  }

  async function refreshAutofixCandidates() {
    const generation = sessionGenerationRef.current;
    try {
      const { data } = await api.get("/personal/autofix");
      if (generation === sessionGenerationRef.current) setAutofixCandidates(data || []);
    } catch {
      // Autofix badge can refresh again on the next personal tab load.
    }
  }

  async function loadPersonalTab(tab = personalTab) {
    const requestId = ++personalTabLoadRef.current;
    const generation = sessionGenerationRef.current;
    setPersonalBusy(true);
    setPersonalError("");
    try {
      if (tab === "credentials") {
        const { data } = await api.get("/personal/credentials");
        if (requestId === personalTabLoadRef.current && generation === sessionGenerationRef.current) setCredentialsData(data || { capabilities: [], credentials: [] });
      } else if (tab === "executions") {
        const { data } = await api.get("/personal/executions");
        if (requestId === personalTabLoadRef.current && generation === sessionGenerationRef.current) setNodeExecutions(data || []);
      } else if (tab === "variables") {
        const { data } = await api.get("/personal/variables");
        if (requestId === personalTabLoadRef.current && generation === sessionGenerationRef.current) setVariables(data || []);
      } else if (tab === "tables") {
        const { data } = await api.get("/personal/tables");
        if (requestId === personalTabLoadRef.current && generation === sessionGenerationRef.current) setTables(data || []);
      } else if (tab === "spreadsheets") {
        const { data } = await api.get("/personal/spreadsheets");
        if (requestId === personalTabLoadRef.current && generation === sessionGenerationRef.current) setSpreadsheets(data || []);
      } else if (tab === "autofix") {
        const { data } = await api.get("/personal/autofix");
        if (requestId === personalTabLoadRef.current && generation === sessionGenerationRef.current) setAutofixCandidates(data || []);
      }
    } catch (requestError) {
      if (requestId === personalTabLoadRef.current && generation === sessionGenerationRef.current) setPersonalError(friendlyError(requestError));
    } finally {
      if (requestId === personalTabLoadRef.current) setPersonalBusy(false);
    }
  }

  function openPersonalSection(tab) {
    setPersonalTab(tab);
    setPersonalError("");
    setPersonalMessage("");
    setActivePage("personal");
    loadPersonalTab(tab);
  }

  async function createPersonalCredential(payload) {
    const generation = sessionGenerationRef.current;
    setPersonalBusy(true);
    setPersonalError("");
    try {
      await api.post("/personal/credentials", payload);
      if (generation !== sessionGenerationRef.current) return false;
      setPersonalMessage("Credential saved.");
      await loadPersonalTab("credentials");
      return generation === sessionGenerationRef.current;
    } catch (requestError) {
      if (generation === sessionGenerationRef.current) setPersonalError(friendlyError(requestError));
      return false;
    } finally {
      if (generation === sessionGenerationRef.current) setPersonalBusy(false);
    }
  }

  async function deletePersonalCredential(id) {
    const generation = sessionGenerationRef.current;
    setPersonalBusy(true);
    setPersonalError("");
    try {
      await api.delete(`/personal/credentials/${id}`);
      if (generation !== sessionGenerationRef.current) return;
      setPersonalMessage("Credential removed.");
      await loadPersonalTab("credentials");
    } catch (requestError) {
      if (generation === sessionGenerationRef.current) setPersonalError(friendlyError(requestError));
    } finally {
      if (generation === sessionGenerationRef.current) setPersonalBusy(false);
    }
  }

  async function clearPersonalNodeExecutions() {
    const generation = sessionGenerationRef.current;
    setPersonalBusy(true);
    setPersonalError("");
    try {
      await api.delete("/personal/executions");
      if (generation !== sessionGenerationRef.current) return;
      setNodeExecutions([]);
      setPersonalMessage("Node test execution history cleared.");
    } catch (requestError) {
      if (generation === sessionGenerationRef.current) setPersonalError(friendlyError(requestError));
    } finally {
      if (generation === sessionGenerationRef.current) setPersonalBusy(false);
    }
  }

  async function createPersonalVariable(payload) {
    const generation = sessionGenerationRef.current;
    setPersonalBusy(true);
    setPersonalError("");
    try {
      await api.post("/personal/variables", payload);
      if (generation !== sessionGenerationRef.current) return false;
      setPersonalMessage(`Variable {{var.${payload.key.trim()}}} saved.`);
      await loadPersonalTab("variables");
      return generation === sessionGenerationRef.current;
    } catch (requestError) {
      if (generation === sessionGenerationRef.current) setPersonalError(friendlyError(requestError));
      return false;
    } finally {
      if (generation === sessionGenerationRef.current) setPersonalBusy(false);
    }
  }

  async function deletePersonalVariable(id) {
    const generation = sessionGenerationRef.current;
    setPersonalBusy(true);
    setPersonalError("");
    try {
      await api.delete(`/personal/variables/${id}`);
      if (generation !== sessionGenerationRef.current) return;
      setPersonalMessage("Variable deleted.");
      await loadPersonalTab("variables");
    } catch (requestError) {
      if (generation === sessionGenerationRef.current) setPersonalError(friendlyError(requestError));
    } finally {
      if (generation === sessionGenerationRef.current) setPersonalBusy(false);
    }
  }

  async function createPersonalTable(payload) {
    const generation = sessionGenerationRef.current;
    setPersonalBusy(true);
    setPersonalError("");
    try {
      const { data } = await api.post("/personal/tables", payload);
      if (generation !== sessionGenerationRef.current) return null;
      setPersonalMessage(`Data table "${data.name}" created.`);
      await loadPersonalTab("tables");
      return generation === sessionGenerationRef.current ? data : null;
    } catch (requestError) {
      if (generation === sessionGenerationRef.current) setPersonalError(friendlyError(requestError));
      return null;
    } finally {
      if (generation === sessionGenerationRef.current) setPersonalBusy(false);
    }
  }

  async function addPersonalTableRow(tableId, row) {
    const generation = sessionGenerationRef.current;
    setPersonalBusy(true);
    setPersonalError("");
    try {
      await api.post(`/personal/tables/${tableId}/rows`, { row });
      if (generation !== sessionGenerationRef.current) return false;
      await loadPersonalTab("tables");
      return generation === sessionGenerationRef.current;
    } catch (requestError) {
      if (generation === sessionGenerationRef.current) setPersonalError(friendlyError(requestError));
      return false;
    } finally {
      if (generation === sessionGenerationRef.current) setPersonalBusy(false);
    }
  }

  async function deletePersonalTableRow(tableId, rowId) {
    const generation = sessionGenerationRef.current;
    setPersonalBusy(true);
    setPersonalError("");
    try {
      await api.delete(`/personal/tables/${tableId}/rows/${rowId}`);
      if (generation !== sessionGenerationRef.current) return false;
      await loadPersonalTab("tables");
      return generation === sessionGenerationRef.current;
    } catch (requestError) {
      if (generation === sessionGenerationRef.current) setPersonalError(friendlyError(requestError));
      return false;
    } finally {
      if (generation === sessionGenerationRef.current) setPersonalBusy(false);
    }
  }

  async function updatePersonalTable(tableId, payload) {
    const generation = sessionGenerationRef.current;
    setPersonalBusy(true);
    setPersonalError("");
    try {
      await api.patch("/personal/tables/" + tableId, payload);
      if (generation !== sessionGenerationRef.current) return false;
      await loadPersonalTab("tables");
      return generation === sessionGenerationRef.current;
    } catch (error) {
      if (generation === sessionGenerationRef.current) setPersonalError(friendlyError(error));
      return false;
    } finally {
      if (generation === sessionGenerationRef.current) setPersonalBusy(false);
    }
  }

  async function deletePersonalTable(tableId) {
    const generation = sessionGenerationRef.current;
    setPersonalBusy(true);
    setPersonalError("");
    try {
      await api.delete(`/personal/tables/${tableId}`);
      if (generation !== sessionGenerationRef.current) return false;
      setPersonalMessage("Data table deleted.");
      await loadPersonalTab("tables");
      return generation === sessionGenerationRef.current;
    } catch (requestError) {
      if (generation === sessionGenerationRef.current) setPersonalError(friendlyError(requestError));
      return false;
    } finally {
      if (generation === sessionGenerationRef.current) setPersonalBusy(false);
    }
  }

  async function diagnosePersonalAutofix(workflowId) {
    const generation = sessionGenerationRef.current;
    setPersonalError("");
    try {
      const { data } = await api.post(`/personal/autofix/${workflowId}/diagnose`);
      if (generation !== sessionGenerationRef.current) return null;
      return data;
    } catch (requestError) {
      if (generation === sessionGenerationRef.current) setPersonalError(friendlyError(requestError));
      return null;
    }
  }

  async function applyPersonalAutofix(workflowId, proposedPatch) {
    const generation = sessionGenerationRef.current;
    setPersonalError("");
    try {
      const { data } = await api.post(`/personal/autofix/${workflowId}/apply`, { proposedPatch });
      if (generation !== sessionGenerationRef.current) return false;
      setPersonalMessage(data.message);
      await loadPersonalTab("autofix");
      if (generation !== sessionGenerationRef.current) return false;
      await loadWorkflows(activeWorkspace?.id);
      return generation === sessionGenerationRef.current;
    } catch (requestError) {
      if (generation === sessionGenerationRef.current) setPersonalError(friendlyError(requestError));
      return false;
    }
  }

  const loadWorkspacesRef = useRef(loadWorkspaces);
  loadWorkspacesRef.current = loadWorkspaces;
  const loadKnowledgeBasesRef = useRef(loadKnowledgeBases);
  loadKnowledgeBasesRef.current = loadKnowledgeBases;

  useEffect(() => {
    let cancelled = false;
    const generation = sessionGenerationRef.current;
    api.get("/auth/me")
      .then(async ({ data: session }) => {
        if (!cancelled) {
          setUser(session.user);
          setAuthMode("login");
          await loadWorkspacesRef.current();
          if (!cancelled && generation === sessionGenerationRef.current) {
            await loadIncomingInvitations();
            await loadPersonalContextData();
            await loadKnowledgeBasesRef.current();
          }
        }
      })
      .catch((requestError) => {
        if (!cancelled) {
          if (requestError.response?.status === 401) {
            setAuthMode("signup");
          } else {
            setError(friendlyError(requestError));
          }
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
          setAuthChecking(false);
        }
      });
    return () => { cancelled = true; };
  }, []);

  function openPublicAuth(mode = "signup") {
    setError("");
    setAuthMode(mode);
    setPublicView("auth");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function openWorkspaceFromLanding() {
    if (user) {
      setActivePage("workflows");
      setAppEntered(true);
      return;
    }
    openPublicAuth("login");
  }

  function renderLandingPage() {
    return (
      <Suspense fallback={<div className="empty-state"><div className="loader" /><strong>Loading AutoFlowAI</strong></div>}>
      <LandingPage
        theme={theme}
        signedIn={Boolean(user)}
        onToggleTheme={() => setTheme((current) => current === "light" ? "dark" : "light")}
        onOpenAuth={openPublicAuth}
        onOpenWorkspace={openWorkspaceFromLanding}
      />
      </Suspense>
    );
  }

  async function submitAuth(event) {
    event.preventDefault();
    if (authSavingRef.current) return;
    setError("");
    if (authMode === "signup" && authForm.password !== authForm.confirmPassword) {
      setError("The passwords do not match.");
      return;
    }

    authSavingRef.current = true;
    setAuthSaving(true);
    try {
      const endpoint = authMode === "signup" ? "/auth/signup" : "/auth/login";
      const { data } = await api.post(endpoint, {
        ...(authMode === "signup" ? { name: authForm.name } : {}),
        email: authForm.email,
        password: authForm.password,
      });
      setUser(data.user);
      setAppEntered(true);
      setActivePage("workflows");
      setAssistantMessages(INITIAL_ASSISTANT_MESSAGES);
      setAuthForm({ name: "", email: "", password: "", confirmPassword: "" });
      setAuthMode("login");
      await loadWorkspaces();
      await loadIncomingInvitations();
      await loadPersonalContextData();
      await loadKnowledgeBases();
    } catch (requestError) {
      if (requestError.response?.status === 401) {
        setUser(null);
        setAuthMode("login");
        setWorkflows([]);
      }
      setError(friendlyError(requestError));
    } finally {
      authSavingRef.current = false;
      setAuthSaving(false);
    }
  }

  function resetSessionState() {
    sessionGenerationRef.current += 1;
    webhookBusyRef.current = false;
    deletingWorkflowRef.current = false;
    authSavingRef.current = false;
    workspaceSavingRef.current = false;
    workspaceActionSavingRef.current = false;
    partnerLoadingRef.current = false;
    savingRef.current = false;
    profileSavingRef.current = false;
    passwordSavingRef.current = false;
    setWorkflows([]);
    setWorkspaces([]);
    setActiveWorkspace(null);
    setOwnedWorkspaceCount(0);
    setMaxWorkspaces(2);
    setWorkspaceMenuOpen(false);
    setWorkspaceDialogOpen(false);
    setWorkspaceName("");
    setWorkspaceSaving(false);
    setAuthSaving(false);
    setWorkspaceError("");
    setWorkspaceMessage("");
    setWorkspaceManagerOpen(false);
    setWorkspaceNames({});
    setWorkspacePendingDelete(null);
    setWorkspaceDeleteTarget("");
    setWorkflowPendingDelete(null);
    setWorkflowToMove(null);
    setCustomTemplates([]);
    setTemplateMode(false);
    setTemplatesMessage("");
    setWorkflowForTemplate(null);
    setWorkflowTemplateBusy(false);
    setWorkflowTemplateMessage("");
    setHistoryWorkflow(null);
    setHistoryItems([]);
    setHistoryLoading(false);
    setMoveTargetId("");
    setWorkspaceActionSaving(false);
    setSearch("");
    setStatusFilter("all");
    setCategoryFilter("all");
    setActivePage("workflows");
    setBuilderTab("editor");
    setPersonalTab("credentials");
    setPersonalBusy(false);
    setPersonalError("");
    setPersonalMessage("");
    setCredentialsData({ capabilities: [], credentials: [] });
    setNodeExecutions([]);
    setVariables([]);
    setTables([]);
    setSpreadsheets([]);
    setAutofixCandidates([]);
    setInlineExecHistory([]);
    setAssistantMessages(INITIAL_ASSISTANT_MESSAGES);
    setAssistantInput("");
    setAssistantBusy(false);
    setProfileMenuOpen(false);
    setAccountDialog("");
    setSettingsSection("Profile");
    setSettingsMessage("");
    setSettingsError("");
    setKnowledgeBases([]);
    setKnowledgeBaseId("");
    setKnowledgeDocuments([]);
    setKnowledgeBusy(false);
    setKnowledgeError("");
    setKnowledgeMessage("");
    setKnowledgeForm({ name: "", description: "" });
    setKnowledgeTextForm({ title: "", content: "" });
    setKnowledgeQuery("");
    setKnowledgeQueryResult(null);
    setKnowledgeQueryBusy(false);
    setProfileForm({ name: "" });
    setPasswordForm({ currentPassword: "", newPassword: "", confirmPassword: "" });
    setAuthForm({ name: "", email: "", password: "", confirmPassword: "" });
    setPartners([]);
    setPendingInvites([]);
    setAccessAccounts([]);
    setAccessOwnerId("");
    setAccessWorkspaceId("");
    setAccessWorkspaces([]);
    setPartnerForm({ email: "", role: "member" });
    setPartnerLoading(false);
    setIncomingInvitations([]);
    setBlockedInvitations([]);
    setInvitationLoading(false);
    setEditing(null);
    setReadOnlyWorkflow(false);
    setForm(emptyForm);
    setBuilderMode("visual");
    setCanvasNodes([]);
    setCanvasEdges([]);
    setSelectedNodeId("trigger");
    setRunningWorkflowId(null);
    setRunResult(null);
    setNodeTestDialog(null);
    setChatWorkflow(null);
    setChatSessionId("");
    setChatMessages([]);
    setChatInput("");
    setChatBusy(false);
    setChatError("");
    setCopiedOutput(false);
    setSaving(false);
    setError("");
    setAppEntered(false);
    localStorage.removeItem("autoflow-workspace");
  }

  const resetSessionRef = useRef(resetSessionState);
  resetSessionRef.current = resetSessionState;
  useEffect(() => {
    function handleUnauthorized() {
      setUser(null);
      setAuthMode("login");
      setPublicView("landing");
      resetSessionRef.current();
    }
    window.addEventListener("autoflow:unauthorized", handleUnauthorized);
    return () => window.removeEventListener("autoflow:unauthorized", handleUnauthorized);
  }, []);

  async function signOut() {
    try {
      await api.post("/auth/logout");
    } catch {
      // Proceed with local sign-out even if the session was already cleared.
    } finally {
      setUser(null);
      resetSessionState();
      setAuthMode("login");
      setPublicView("landing");
      setAuthForm({ name: "", email: "", password: "", confirmPassword: "" });
    }
  }

  function openAccountDialog(name) {
    setProfileMenuOpen(false);
    setAccountDialog(name);
    setSettingsError("");
    setSettingsMessage("");
    if (name === "settings") {
      setSettingsSection("Profile");
      setProfileForm({ name: user?.name || "" });
      setAccessOwnerId(user?.id || "");
      setAccessWorkspaceId("");
      setPartners([]);
      setPendingInvites([]);
      setAccessAccounts([]);
      setAccessWorkspaces([]);
      setIncomingInvitations([]);
      setBlockedInvitations([]);
      setKnowledgeError("");
      setKnowledgeMessage("");
      setKnowledgeQueryResult(null);
      loadPartners(user?.id || "", "");
      loadIncomingInvitations();
      refreshKnowledgeSection();
    }
  }

  function openNotifications() {
    openAccountDialog("settings");
    setSettingsSection("Notifications");
  }

  async function loadPartners(ownerId = accessOwnerId || user?.id, workspaceId = accessWorkspaceId) {
    const requestId = ++partnersLoadRef.current;
    const generation = sessionGenerationRef.current;
    try {
      const params = { ...(ownerId ? { ownerId } : {}), ...(workspaceId ? { workspaceId } : {}) };
      const { data } = await api.get("/auth/partners", { params });
      if (requestId !== partnersLoadRef.current || generation !== sessionGenerationRef.current) return;
      setPartners(data.partners || []);
      setPendingInvites(data.pending || []);
      setAccessAccounts(data.accessAccounts || []);
      setAccessWorkspaces(data.workspaces || []);
      if (data.workspaceId && data.workspaceId !== accessWorkspaceId) setAccessWorkspaceId(data.workspaceId);
    } catch (requestError) {
      if (requestId === partnersLoadRef.current && generation === sessionGenerationRef.current) setSettingsError(friendlyError(requestError));
    }
  }

  async function loadIncomingInvitations() {
    const generation = sessionGenerationRef.current;
    setInvitationLoading(true);
    setSettingsError("");
    try {
      const [incoming, blocked] = await Promise.all([
        api.get("/auth/invitations"),
        api.get("/auth/invitations/blocked"),
      ]);
      if (generation !== sessionGenerationRef.current) return [];
      setIncomingInvitations(incoming.data);
      setBlockedInvitations(blocked.data);
      return incoming.data;
    } catch (requestError) {
      if (generation === sessionGenerationRef.current) setSettingsError(friendlyError(requestError));
      return [];
    } finally {
      if (generation === sessionGenerationRef.current) setInvitationLoading(false);
    }
  }

  async function respondToInvitation(invitation, response) {
    setSettingsError("");
    setSettingsMessage("");
    try {
      const { data } = await api.post(`/auth/invitations/${invitation.id}/${response}`);
      setSettingsMessage(data.message);
      await loadIncomingInvitations();
      if (response === "accept") await loadWorkspaces(data.workspaceId);
    } catch (requestError) { setSettingsError(friendlyError(requestError)); }
  }

  async function unblockInvitation(invitation) {
    setSettingsError("");
    setSettingsMessage("");
    try {
      const { data } = await api.post(`/auth/invitations/${invitation.id}/unblock`);
      setSettingsMessage(data.message);
      await loadIncomingInvitations();
    } catch (requestError) { setSettingsError(friendlyError(requestError)); }
  }

  async function saveProfile(event) {
    event.preventDefault();
    if (profileSavingRef.current) return;
    profileSavingRef.current = true;
    try {
      const { data } = await api.patch("/auth/profile", profileForm);
      setUser((current) => ({ ...current, ...data.user }));
      setSettingsMessage("Profile updated.");
      setSettingsError("");
    } catch (requestError) { setSettingsError(friendlyError(requestError)); }
    finally { profileSavingRef.current = false; }
  }

  async function changePassword(event) {
    event.preventDefault();
    if (passwordSavingRef.current) return;
    if (passwordForm.newPassword !== passwordForm.confirmPassword) return setSettingsError("The new passwords do not match.");
    passwordSavingRef.current = true;
    try {
      const { data } = await api.patch("/auth/password", passwordForm);
      setPasswordForm({ currentPassword: "", newPassword: "", confirmPassword: "" });
      setSettingsMessage(data.message);
      setSettingsError("");
    } catch (requestError) { setSettingsError(friendlyError(requestError)); }
    finally { passwordSavingRef.current = false; }
  }

  async function invitePartner(event) {
    event.preventDefault();
    if (partnerLoadingRef.current) return;
    partnerLoadingRef.current = true;
    setPartnerLoading(true);
    setSettingsError("");
    try {
      const { data } = await api.post("/auth/partners/invites", { ...partnerForm, ownerId: accessOwnerId, workspaceId: accessWorkspaceId });
      setSettingsMessage(data.message);
      setPartnerForm({ email: "", role: "member" });
      await loadPartners();
    } catch (requestError) { setSettingsError(friendlyError(requestError)); }
    finally {
      partnerLoadingRef.current = false;
      setPartnerLoading(false);
    }
  }

  async function updatePartner(partner, role) {
    try { await api.patch(`/auth/partners/${partner.id}`, { role }, { params: { ownerId: accessOwnerId, workspaceId: accessWorkspaceId } }); await loadPartners(); setSettingsMessage("Partner access updated."); }
    catch (requestError) { setSettingsError(friendlyError(requestError)); }
  }

  async function removePartner(partner) {
    try { await api.delete(`/auth/partners/${partner.id}`, { params: { ownerId: accessOwnerId, workspaceId: accessWorkspaceId } }); await loadPartners(); setSettingsMessage("Partner access removed from this workspace."); }
    catch (requestError) { setSettingsError(friendlyError(requestError)); }
  }

  async function cancelInvite(invite) {
    try { await api.delete(`/auth/partners/invites/${invite._id}`, { params: { ownerId: accessOwnerId, workspaceId: accessWorkspaceId } }); await loadPartners(); setSettingsMessage("Invitation cancelled."); }
    catch (requestError) { setSettingsError(friendlyError(requestError)); }
  }

  async function updateInviteNotifications(enabled) {
    try {
      const { data } = await api.patch("/auth/notifications", { inviteUpdates: enabled });
      setUser((current) => ({ ...current, ...data.user }));
      setSettingsError("");
      setSettingsMessage("Notification preference saved.");
    } catch (requestError) { setSettingsError(friendlyError(requestError)); }
  }

  function exportData() {
    const data = JSON.stringify({ exportedAt: new Date().toISOString(), account: user, workflows }, null, 2);
    const url = URL.createObjectURL(new Blob([data], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "autoflowai-data.json";
    link.click();
    URL.revokeObjectURL(url);
  }

  const visibleWorkflows = useMemo(() => {
    const query = search.trim().toLowerCase();
    return workflows.filter((workflow) => {
      const matchesSearch = `${workflow.name} ${workflow.description} ${workflow.category || "General"} ${(workflow.tags || []).join(" ")}`.toLowerCase().includes(query);
      const matchesStatus = statusFilter === "all" || workflow.status.toLowerCase() === statusFilter;
      const matchesCategory = categoryFilter === "all" || (workflow.category || "General") === categoryFilter;
      return matchesSearch && matchesStatus && matchesCategory;
    });
  }, [workflows, search, statusFilter, categoryFilter]);

  const allTemplates = useMemo(
    () => [...WORKFLOW_TEMPLATES, ...customTemplates.map(buildCustomTemplate)],
    [customTemplates]
  );

  const workflowCategories = [...new Set(workflows.map((workflow) => workflow.category || "General"))].sort((a, b) => a.localeCompare(b));

  function openCreate() {
    if (!activeWorkspace?.isOwner) {
      setError("You can create workflows in your own workspaces. Shared workspaces are read-only here.");
      return;
    }
    setEditing(null);
    setReadOnlyWorkflow(false);
    setTemplateMode(false);
    setTemplatesMessage("");
    setWorkflowTemplateMessage("");
    const nextForm = { ...emptyForm, _includeTrigger: false };
    setForm(nextForm);
    const initialGraph = buildGraphFromForm(nextForm, { includeTrigger: false });
    setCanvasNodes(initialGraph.nodes);
    setCanvasEdges(initialGraph.edges);
    setSelectedNodeId(null);
    setBuilderMode("visual");
    setBuilderTab("editor");
    setInlineExecHistory([]);
    setError("");
    setActivePage("create");
    loadPersonalContextData();
  }

  function openCreateTemplate() {
    if (!activeWorkspace?.isOwner) {
      setError("You can create templates in your own workspaces. Shared workspaces are read-only here.");
      return;
    }
    setEditing(null);
    setReadOnlyWorkflow(false);
    setTemplateMode(true);
    setTemplatesMessage("");
    setWorkflowTemplateMessage("");
    const nextForm = { ...emptyForm, _includeTrigger: false };
    setForm(nextForm);
    const initialGraph = buildGraphFromForm(nextForm, { includeTrigger: false });
    setCanvasNodes(initialGraph.nodes);
    setCanvasEdges(initialGraph.edges);
    setSelectedNodeId(null);
    setBuilderMode("visual");
    setBuilderTab("editor");
    setInlineExecHistory([]);
    setError("");
    setActivePage("create");
    loadPersonalContextData();
  }

  function openEdit(workflow, destinationPage = "create", initialTab = "editor") {
    setReadOnlyWorkflow(false);
    setTemplateMode(false);
    setTemplatesMessage("");
    setWorkflowTemplateMessage("");
    setError("");
    setEditing(workflow);
    const existingActions = workflow.actions?.length
      ? workflow.actions.map((action) => ({
        clientKey: randomUuid(),
        ...serializeAction(action),
      }))
      : workflow.notificationEmail ? [{
        clientKey: randomUuid(),
        ...defaultActionData("email", workflow.name),
        type: "email",
        recipientEmail: workflow.notificationEmail,
        subject: `AutoFlowAI reminder: ${workflow.name}`,
        message: workflow.description || `Your workflow ${workflow.name} is due.`,
      }] : [];
    const nextForm = {
      name: workflow.name,
      description: workflow.description || "",
      category: workflow.category || "General",
      tagsText: (workflow.tags || []).join(", "),
      status: workflow.status || "Active",
      triggerMode: workflow.triggerMode || (workflow.triggerAt ? "schedule" : "manual"),
      triggerAt: toLocalDateTime(workflow.triggerAt),
      recurrence: workflow.recurrence || "once",
      timeZone: workflow.timeZone || browserTimeZone,
      _includeTrigger: true,
      actions: existingActions,
      visualGraph: workflow.visualGraph || { nodes: [], edges: [] },
    };
    setForm(nextForm);
    const initialGraph = buildGraphFromForm(nextForm, { includeTrigger: true });
    setCanvasNodes(initialGraph.nodes);
    setCanvasEdges(initialGraph.edges);
    setSelectedNodeId(null);
    setBuilderMode("visual");
    setBuilderTab(initialTab);
    setInlineExecHistory([]);
    setActivePage(destinationPage);
    loadPersonalContextData();
    if (workflow?._id) {
      api.get(`/workflows/${workflow._id}/history`).then(({ data }) => setInlineExecHistory(data || [])).catch(() => {});
    }
  }

  function openWorkflowCanvas(workflow) {
    const nextForm = {
      name: workflow.name,
      description: workflow.description || "",
      category: workflow.category || "General",
      tagsText: (workflow.tags || []).join(", "),
      status: workflow.status || "Paused",
      triggerMode: workflow.triggerMode || (workflow.triggerAt ? "schedule" : "manual"),
      triggerAt: toLocalDateTime(workflow.triggerAt),
      recurrence: workflow.recurrence || "once",
      timeZone: workflow.timeZone || browserTimeZone,
      _includeTrigger: true,
      actions: (workflow.actions || []).map((action) => ({ ...defaultActionData(action.type, workflow.name), ...serializeAction(action) })),
      visualGraph: workflow.visualGraph || { nodes: [], edges: [] },
    };
    const graph = buildGraphFromForm(nextForm, { includeTrigger: true });
    setEditing(workflow);
    setForm(nextForm);
    setCanvasNodes(graph.nodes);
    setCanvasEdges(graph.edges);
    setSelectedNodeId(null);
    setReadOnlyWorkflow(true);
    setActivePage("canvas");
  }

  function applyTemplate(template) {
    if (!activeWorkspace?.isOwner) {
      setError("Switch to one of your own workspaces to use a template.");
      return;
    }
    const nextForm = { ...template.build(browserTimeZone), _includeTrigger: true };
    setEditing(null);
    setReadOnlyWorkflow(false);
    setTemplateMode(false);
    setTemplatesMessage("");
    setWorkflowTemplateMessage("");
    setForm(nextForm);
    const rebuilt = buildGraphFromForm(nextForm, { includeTrigger: true });
    setCanvasNodes(rebuilt.nodes);
    setCanvasEdges(rebuilt.edges);
    setSelectedNodeId(null);
    setBuilderMode("visual");
    setBuilderTab("editor");
    setInlineExecHistory([]);
    setError("");
    setActivePage("create");
    loadPersonalContextData();
  }

  async function regenerateWebhook() {
    if (!editing || webhookBusyRef.current) return;
    webhookBusyRef.current = true;
    const workflowId = editing._id;
    const generation = sessionGenerationRef.current;
    setError("");
    try {
      const { data } = await api.post(`/workflows/${workflowId}/webhook/regenerate`);
      if (generation !== sessionGenerationRef.current) return;
      setEditing((current) => (current && current._id === data._id ? data : current));
      setWorkflows((items) => items.map((item) => item._id === data._id ? data : item));
    } catch (requestError) {
      setError(friendlyError(requestError));
    } finally {
      webhookBusyRef.current = false;
    }
  }

  async function duplicateWorkflow(workflow) {
    setError("");
    const sourceWorkspaceId = activeWorkspace?.id || null;
    try {
      const destination = activeWorkspace?.isOwner ? activeWorkspace.id : workspaces.find((workspace) => workspace.isOwner)?.id;
      if (!destination) throw new Error("Create a personal workspace before copying this workflow.");
      const { data } = await api.post(`/workflows/${workflow._id}/duplicate`, { workspaceId: destination });
      if (destination === sourceWorkspaceId) {
        setWorkflows((items) => [data, ...items]);
        openEdit(data);
      } else {
        await loadWorkspaces(destination);
        openEdit(data);
      }
    } catch (requestError) { setError(friendlyError(requestError)); }
  }

  async function runSimulation() {
    setSimulationError("");
    setSimulationResult(null);
    try {
      const payload = JSON.parse(simulationInput || "{}");
      const mocks = JSON.parse(simulationMocks || "{}");
      if (!mocks || typeof mocks !== "object" || Array.isArray(mocks)) throw new Error("Mocks must be a JSON object keyed by step number starting at zero.");
      setSimulationBusy(true);
      const { data } = await api.post("/workflows/simulate", { actions: form.actions, payload, mocks, workflowName: form.name, triggerMode: form.triggerMode, workspaceId: activeWorkspace?.isOwner ? activeWorkspace.id : undefined });
      setSimulationResult(data);
    } catch (error) { setSimulationError(error.response?.data?.message || error.message); }
    finally { setSimulationBusy(false); }
  }

  async function runWorkflowNow(workflow) {
    if (runningWorkflowId) return;
    const generation = sessionGenerationRef.current;
    setError("");
    setRunningWorkflowId(workflow._id);
    try {
      const { data } = await api.post(`/workflows/${workflow._id}/run`);
      if (generation !== sessionGenerationRef.current) return;
      if (data.workflow) {
        setWorkflows((items) => items.map((item) => item._id === data.workflow._id ? data.workflow : item));
        if (editing?._id === data.workflow._id) setEditing(data.workflow);
      }
      setCopiedOutput(false);
      setRunResult({
        workflowName: workflow.name,
        message: data.message,
        results: data.results || [],
        summaryOutput: data.summaryOutput || "",
      });
      if (editing?._id === workflow._id) {
        const historyId = ++historyLoadRef.current;
        api.get(`/workflows/${workflow._id}/history`).then(({ data: hist }) => {
          if (historyId === historyLoadRef.current && generation === sessionGenerationRef.current) setInlineExecHistory(hist || []);
        }).catch(() => {});
      }
      loadPersonalContextData();
    } catch (requestError) {
      setError(friendlyError(requestError));
    } finally {
      setRunningWorkflowId(null);
    }
  }

  function openNodeTest(action) {
    const normalizedAction = { ...serializeAction(action), type: action.type || action.actionType };
    setNodeTestDialog({
      action: normalizedAction,
      sampleInput: "Sample output from the previous step.",
      busy: false,
      result: null,
      error: "",
    });
  }

  async function executeNodeTest() {
    if (!nodeTestDialog || nodeTestDialog.busy) return;
    const generation = sessionGenerationRef.current;
    setNodeTestDialog((current) => ({ ...current, busy: true, result: null, error: "" }));
    try {
      const { data } = await api.post("/workflows/test-action", {
        action: nodeTestDialog.action,
        sampleInput: nodeTestDialog.sampleInput,
        workflowName: form.name || editing?.name || "Workflow draft",
        workflowId: editing?._id || null,
        workspaceId: activeWorkspace?.id || null,
      });
      if (generation !== sessionGenerationRef.current) return;
      setNodeTestDialog((current) => (current ? { ...current, busy: false, result: data } : current));
    } catch (requestError) {
      if (generation !== sessionGenerationRef.current) return;
      setNodeTestDialog((current) => (current ? { ...current, busy: false, error: friendlyError(requestError) } : current));
    }
  }

  function openWorkflowChat(workflow) {
    sessionGenerationRef.current += 1;
    setChatWorkflow(workflow);
    setChatSessionId(randomUuid());
    setChatMessages([]);
    setChatInput("");
    setChatError("");
  }

  async function sendWorkflowChat(event) {
    event?.preventDefault();
    const message = chatInput.trim();
    if (!message || chatBusy || !chatWorkflow) return;
    const generation = sessionGenerationRef.current;
    setChatError("");
    setChatInput("");
    setChatMessages((items) => [...items, { role: "user", content: message }]);
    setChatBusy(true);
    try {
      const { data } = await api.post(`/workflows/${chatWorkflow._id}/chat`, {
        message,
        sessionId: chatSessionId,
      });
      if (generation !== sessionGenerationRef.current) return;
      const reply = data.reply
        || [...(data.results || [])].reverse().find((item) => item.output)?.output
        || "The workflow finished without a text reply.";
      setChatMessages((items) => [...items, { role: "assistant", content: reply, results: data.results || [] }]);
      if (data.workflow) {
        setWorkflows((items) => items.map((item) => item._id === data.workflow._id ? data.workflow : item));
        setChatWorkflow(data.workflow);
        if (editing?._id === data.workflow._id) setEditing(data.workflow);
      }
    } catch (requestError) {
      if (generation === sessionGenerationRef.current) setChatError(friendlyError(requestError));
    } finally {
      if (generation === sessionGenerationRef.current) setChatBusy(false);
      refreshAutofixCandidates();
    }
  }

  async function openWorkflowHistory(workflow) {
    const requestId = ++historyLoadRef.current;
    setHistoryWorkflow(workflow);
    setHistoryItems([]);
    setHistoryLoading(true);
    try {
      const { data } = await api.get(`/workflows/${workflow._id}/history`);
      if (requestId === historyLoadRef.current) setHistoryItems(data || []);
    } catch (requestError) {
      if (requestId === historyLoadRef.current) {
        setHistoryItems([]);
        setError(friendlyError(requestError));
      }
    } finally {
      if (requestId === historyLoadRef.current) setHistoryLoading(false);
    }
  }

  async function setWorkspaceWorkflowStatus(workspace, status) {
    if (workspaceActionSavingRef.current) return;
    workspaceActionSavingRef.current = true;
    setWorkspaceActionSaving(true);
    setWorkspaceError("");
    setWorkspaceMessage("");
    try {
      const { data } = await api.patch(`/workspaces/${workspace.id}/workflows/status`, { status });
      setWorkspaceMessage(data.message);
      await loadWorkspaces(activeWorkspace?.id);
    } catch (requestError) { setWorkspaceError(friendlyError(requestError)); }
    finally {
      workspaceActionSavingRef.current = false;
      setWorkspaceActionSaving(false);
    }
  }

  function handleFormMetaChange(changes) {
    setForm((current) => {
      const next = { ...current, ...changes };
      const isTriggerNode = (node) =>
        node.type === "triggerNode" || node.type === "chatTriggerNode" || node.id === "trigger" || node.id === "chat-trigger";
      const hasTriggerNode = (current.visualGraph?.nodes || []).some(isTriggerNode);
      if (hasTriggerNode) {
        const triggerMode = next.triggerMode || "manual";
        const isChat = triggerMode === "chat";
        const nextTriggerId = isChat ? "chat-trigger" : "trigger";
        const idMap = new Map();
        const nodes = current.visualGraph.nodes.map((node) => {
          if (!isTriggerNode(node)) return node;
          if (node.id !== nextTriggerId) idMap.set(node.id, nextTriggerId);
          return {
            ...node,
            id: nextTriggerId,
            type: isChat ? "chatTriggerNode" : "triggerNode",
            data: isChat
              ? { triggerMode: "chat", triggerAt: "", recurrence: "once", timeZone: next.timeZone || "UTC" }
              : {
                triggerMode,
                triggerAt: next.triggerAt || "",
                recurrence: next.recurrence || "once",
                timeZone: next.timeZone || "UTC",
              },
          };
        });
        const edges = (current.visualGraph.edges || []).map((edge) => ({
          ...edge,
          source: idMap.get(edge.source) || edge.source,
          target: idMap.get(edge.target) || edge.target,
        }));
        next.visualGraph = { ...current.visualGraph, nodes, edges };
      }
      if (Object.prototype.hasOwnProperty.call(changes, "triggerMode")) {
        next._includeTrigger = changes.triggerMode !== "manual" || Boolean(current._includeTrigger);
      }
      return next;
    });
  }

  async function uploadFormDocument(event, clientKey) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const generation = sessionGenerationRef.current;
    try {
      const { text, truncated } = await extractAiDocument(file);
      if (generation !== sessionGenerationRef.current) return;
      updateAction(clientKey, { aiInput: text, aiDocumentWarning: truncated ? "Document exceeded 15,000 characters. Only the first 15,000 characters were imported." : "" });
      if (truncated) setError("Document input was limited to 15,000 characters.");
    } catch (error) {
      if (generation === sessionGenerationRef.current) setError(error.message);
    }
  }

  async function downloadSpreadsheet(id, format, name) {
    const generation = sessionGenerationRef.current;
    try {
      const response = await api.get("/personal/spreadsheets/" + id + "/download?format=" + format, { responseType: "blob" });
      if (generation !== sessionGenerationRef.current) return;
      const url = URL.createObjectURL(response.data);
      const link = document.createElement("a");
      link.href = url;
      link.download = (name || "spreadsheet").replace(/[^a-z0-9_-]/gi, "_") + "." + format;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      if (generation === sessionGenerationRef.current) setPersonalError(friendlyError(error));
    }
  }

  async function deleteSpreadsheet(id) {
    const generation = sessionGenerationRef.current;
    try {
      await api.delete("/personal/spreadsheets/" + id);
      if (generation !== sessionGenerationRef.current) return;
      await loadPersonalTab("spreadsheets");
    } catch (error) {
      if (generation === sessionGenerationRef.current) setPersonalError(friendlyError(error));
    }
  }

  async function readSpreadsheet(id) {
    const generation = sessionGenerationRef.current;
    const { data } = await api.get("/personal/spreadsheets/" + id);
    if (generation !== sessionGenerationRef.current) throw new Error("Your session changed. Please try again.");
    return data;
  }

  async function saveSpreadsheet(id, rows) {
    const generation = sessionGenerationRef.current;
    const { data } = await api.put("/personal/spreadsheets/" + id, { rows });
    if (generation !== sessionGenerationRef.current) throw new Error("Your session changed. Please try again.");
    await loadPersonalTab("spreadsheets");
    return data;
  }

  function handleCanvasChange(nextNodes, nextEdges) {
    const nodeIds = new Set(nextNodes.map((node) => node.id));
    nextEdges = nextEdges.filter((edge) => nodeIds.has(edge.source) && nodeIds.has(edge.target));
    setCanvasNodes(nextNodes);
    setCanvasEdges(nextEdges);
    const orderedActions = extractOrderedActions(nextNodes, nextEdges);
    const serializedGraph = {
      nodes: nextNodes.map(({ id, type, position, data }) => {
        const isTrigger = type === "triggerNode" || type === "chatTriggerNode" || id === "trigger" || id === "chat-trigger";
        const isChat = type === "chatTriggerNode" || id === "chat-trigger";
        return {
          id,
          type,
          position,
          data: isTrigger
            ? (isChat
              ? { triggerMode: "chat", triggerAt: "", recurrence: "once", timeZone: form.timeZone || "UTC" }
              : {
                triggerMode: form.triggerMode === "chat" ? "manual" : (form.triggerMode || "manual"),
                triggerAt: form.triggerAt || "",
                recurrence: form.recurrence || "once",
                timeZone: form.timeZone || "UTC",
              })
            : {
              ...serializeAction({ ...data, type: data?.actionType }),
              actionType: data?.actionType,
            },
        };
      }),
      edges: nextEdges.map(({ id, source, target }) => ({ id, source, target })),
    };
    setForm((current) => ({
      ...current,
      _includeTrigger: nextNodes.some((node) => node.type === "triggerNode" || node.type === "chatTriggerNode" || node.id === "trigger" || node.id === "chat-trigger"),
      actions: orderedActions,
      visualGraph: serializedGraph,
    }));
  }

  function switchBuilderMode(nextMode) {
    if (nextMode === builderMode) return;
    if (nextMode === "visual") {
      const includeTrigger = form._includeTrigger !== undefined
        ? Boolean(form._includeTrigger) || form.triggerMode === "chat" || form.triggerMode === "schedule" || form.triggerMode === "webhook"
        : form.triggerMode !== "manual";
      const rebuilt = buildGraphFromForm(form, { includeTrigger });
      setCanvasNodes(rebuilt.nodes);
      setCanvasEdges(rebuilt.edges);
      setSelectedNodeId(null);
    }
    setBuilderMode(nextMode);
  }

  function addAction(type) {
    setForm((current) => ({
      ...current,
      visualGraph: { nodes: [], edges: [] },
      actions: [...current.actions, {
        clientKey: randomUuid(),
        ...defaultActionData(type, current.name),
        type,
      }],
    }));
  }

  function updateAction(clientKey, changes) {
    setForm((current) => ({
      ...current,
      visualGraph: { nodes: [], edges: [] },
      actions: current.actions.map((action) => action.clientKey === clientKey ? { ...action, ...changes } : action),
    }));
  }

  function removeAction(clientKey) {
    setForm((current) => ({
      ...current,
      visualGraph: { nodes: [], edges: [] },
      actions: current.actions.filter((action) => action.clientKey !== clientKey),
    }));
  }

  async function saveWorkflow(event, stayOnTab = null) {
    event?.preventDefault();
    if (savingRef.current) return null;
    setError("");
    if (!form.name.trim()) {
      setError(templateMode ? "Enter a template name before saving." : "Enter a workflow name before saving.");
      return null;
    }
    if (templateMode && !activeWorkspace?.isOwner) {
      setError("Switch to one of your own workspaces to create a template.");
      return null;
    }
    if (form.triggerMode === "schedule" && !form.triggerAt) {
      setError("Set a run time when using a scheduled trigger.");
      return null;
    }
    for (let index = 0; index < form.actions.length; index += 1) {
      const action = form.actions[index];
      if (action.type === "email" && action.recipientFileName) {
        if (!Array.isArray(action.recipientEmails) || action.recipientEmails.length < 1 || action.recipientEmails.length > 5000) {
          setError("Upload a recipient file with 1 to 5,000 valid unique email addresses.");
          return null;
        }
      } else if (action.type === "email") {
        const emailVal = (action.recipientEmail || "").trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailVal) && !/\{\{.+\}\}/.test(emailVal)) {
          setError("Enter a valid recipient email for every Email step.");
          return null;
        }
      }
      if (action.type === "email" && !(action.message || "").trim()) {
        setError("Add a message for every Email step.");
        return null;
      }
      if (action.type === "call") {
        const phoneVal = (action.recipientPhone || "").trim();
        if (!/^\+[1-9]\d{7,14}$/.test(phoneVal) && !/\{\{.+\}\}/.test(phoneVal)) {
          setError("Enter an international phone number (e.g. +14155552671) for every Call step.");
          return null;
        }
      }
      if (action.type === "sms") {
        const phoneVal = (action.recipientPhone || "").trim();
        if (!/^\+[1-9]\d{7,14}$/.test(phoneVal) && !/\{\{.+\}\}/.test(phoneVal)) {
          setError("Enter an international phone number (e.g. +919876543210) for every SMS step.");
          return null;
        }
        if (!(action.smsTemplateId || "").trim()) {
          setError("Enter the approved MSG91 template ID for every SMS step.");
          return null;
        }
        try {
          const variables = JSON.parse(action.smsVariablesJson || "{}");
          if (!variables || typeof variables !== "object" || Array.isArray(variables) || Object.entries(variables).some(([key, value]) => !/^VAR\d{1,2}$/i.test(key) || !["string", "number", "boolean"].includes(typeof value))) throw new Error();
        } catch {
          setError("SMS template variables must be a JSON object using names such as VAR1 and VAR2.");
          return null;
        }
      }
      const hasUpstreamData = ["webhook", "chat"].includes(form.triggerMode) || form.actions.slice(0, index).some((prev) =>
        prev.type === "http" || prev.type === "ai" || prev.type === "agent"
        || (prev.type === "table" && (prev.tableOperation || "read") === "read")
        || (prev.type === "value" && prev.valueOperation === "get")
      );
      if (action.type === "ai" && !(action.aiInput || "").trim() && !(action.aiPrompt || "").trim() && !hasUpstreamData) {
        setError("Add text to summarize or a prompt for every AI Summarize step.");
        return null;
      }
      if (action.type === "agent" && !(action.agentInstructions || "").trim() && !(action.agentInput || "").trim() && !hasUpstreamData) {
        setError("Add instructions or input for every AI Agent step.");
        return null;
      }
      if (action.type === "http") {
        let validUrl = false;
        try {
          const parsed = new URL((action.httpUrl || "").trim());
          validUrl = ["http:", "https:"].includes(parsed.protocol);
        } catch {
          // Invalid URL handled below.
        }
        if (!validUrl) {
          setError("Enter a valid http:// or https:// URL for every HTTP Request step.");
          return null;
        }
      }
      if (action.type === "table" && !(action.tableSlug || "").trim()) {
        setError("Choose a Data Table for every Data Table step.");
        return null;
      }
      if (action.type === "value") {
        if (!/^[a-z][a-z0-9_-]{0,59}$/i.test((action.valueKey || "").trim())) {
          setError("Stored value keys must start with a letter and contain only letters, numbers, underscores, or hyphens.");
          return null;
        }
        if (action.valueOperation === "set" && !(action.valueData || "").trim()) {
          setError("Enter a value to store.");
          return null;
        }
      }
    }
    savingRef.current = true;
    setSaving(true);
    const generation = sessionGenerationRef.current;
    try {
      const saveInput = {
        ...form,
        name: form.name.trim(),
        tags: form.tagsText.split(",").map((tag) => tag.trim()).filter(Boolean),
        workspaceId: activeWorkspace.id,
        triggerAt: form.triggerMode === "schedule" && form.triggerAt ? new Date(form.triggerAt).toISOString() : null,
        notificationEmail: "",
        actions: form.actions.map((action) => {
          const actionInput = { ...action };
          delete actionInput.clientKey;
          return actionInput;
        }),
      };
      delete saveInput.tagsText;
      delete saveInput._includeTrigger;
      if (templateMode) {
        const data = templateWithoutRuntimeFields({
          ...saveInput,
          id: `local-${randomUuid()}`,
          workspace: activeWorkspace.id,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        if (generation !== sessionGenerationRef.current) return data;
        const nextTemplates = [data, ...customTemplates.filter((item) => item.id !== data.id)];
        if (!writeLocalCustomTemplates(user?.id, nextTemplates)) {
          setError("Could not save this template in this browser. Check available browser storage and try again.");
          return null;
        }
        setCustomTemplates(nextTemplates);
        setEditing(null);
        setTemplateMode(false);
        setTemplatesMessage(`Template â€œ${data.name}â€ saved in this browser.`);
        setWorkflowTemplateMessage("");
        setActivePage("templates");
        return data;
      }
      let saved;
      if (editing) {
        const { data } = await api.put(`/workflows/${editing._id}`, saveInput);
        saved = data;
        if (generation !== sessionGenerationRef.current) return saved;
        setWorkflows((items) => items.map((item) => item._id === data._id ? data : item));
      } else {
        const { data } = await api.post("/workflows", saveInput);
        saved = data;
        if (generation !== sessionGenerationRef.current) return saved;
        setWorkflows((items) => [data, ...items]);
      }
      refreshAutofixCandidates();
      if (stayOnTab) {
        setEditing(saved);
        setBuilderTab(stayOnTab);
      } else {
        setActivePage("workflows");
      }
      return saved;
    } catch (requestError) {
      if (requestError.response?.status === 401) {
        setUser(null);
        setAuthMode("login");
        setWorkflows([]);
        setCustomTemplates([]);
      }
      setError(friendlyError(requestError));
      return null;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function sendAssistantMessage(event) {
    event?.preventDefault();
    const content = assistantInput.trim();
    if (!content || assistantBusy) return;
    const generation = sessionGenerationRef.current;
    const requestWorkspaceId = activeWorkspace?.id;
    const previousMessages = assistantMessages;
    setAssistantInput("");
    setAssistantMessages((items) => [...items, { role: "user", content }]);
    setAssistantBusy(true);
    try {
      const { data } = await api.post("/agent/chat", {
        message: content,
        history: previousMessages.filter((item) => item.role === "user" || item.role === "assistant").slice(-12).map(({ role, content: text }) => ({ role, content: text })),
        workspaceId: requestWorkspaceId,
      });
      if (generation !== sessionGenerationRef.current) return;
      if (data.createdWorkflow && String(data.createdWorkflow.workspace) === String(requestWorkspaceId)) {
        setWorkflows((items) => [data.createdWorkflow, ...items.filter((item) => item._id !== data.createdWorkflow._id)]);
      }
      if (data.updatedWorkflow) {
        setWorkflows((items) => items.map((item) => item._id === data.updatedWorkflow._id ? data.updatedWorkflow : item));
      }
      if (data.deletedWorkflowId) {
        setWorkflows((items) => items.filter((item) => item._id !== data.deletedWorkflowId));
      }
      if (data.refreshRequired) {
        loadWorkspaces(requestWorkspaceId);
        loadPersonalContextData();
      }
      setAssistantMessages((items) => [...items, { role: "assistant", content: data.reply, workflow: data.createdWorkflow || data.updatedWorkflow || null }]);
    } catch (requestError) {
      if (generation === sessionGenerationRef.current) setAssistantMessages((items) => [...items, { role: "assistant", content: friendlyError(requestError) }]);
    } finally {
      if (generation === sessionGenerationRef.current) setAssistantBusy(false);
    }
  }

  async function deleteWorkflow() {
    if (!workflowPendingDelete || deletingWorkflowRef.current) return;
    deletingWorkflowRef.current = true;
    const target = workflowPendingDelete;
    const generation = sessionGenerationRef.current;
    setError("");
    try {
      await api.delete(`/workflows/${target._id}`);
      if (generation !== sessionGenerationRef.current) return;
      setWorkflows((items) => items.filter((item) => item._id !== target._id));
      setWorkflowPendingDelete(null);
      refreshAutofixCandidates();
    } catch (requestError) {
      if (generation === sessionGenerationRef.current) setError(friendlyError(requestError));
    } finally {
      deletingWorkflowRef.current = false;
    }
  }

  function openWorkflowTemplateDialog(workflow) {
    setWorkflowForTemplate(workflow);
    setWorkflowTemplateMessage("");
    setWorkflowTemplateBusy(false);
  }

  async function createTemplateFromWorkflow() {
    if (!workflowForTemplate || workflowTemplateBusy) return;
    if (!activeWorkspace?.id) {
      setWorkflowTemplateMessage("Choose a workspace before creating a template.");
      return;
    }
    setWorkflowTemplateBusy(true);
    setWorkflowTemplateMessage("");
    try {
      const data = templateWithoutRuntimeFields({
        ...workflowForTemplate,
        id: `local-${randomUuid()}`,
        workspace: activeWorkspace.id,
        sourceWorkflow: workflowForTemplate._id || null,
        tags: workflowForTemplate.tags || [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      const nextTemplates = [data, ...customTemplates.filter((item) => item.id !== data.id)];
      if (!writeLocalCustomTemplates(user?.id, nextTemplates)) {
        setWorkflowTemplateMessage("Could not save this template in this browser. Check available browser storage and try again.");
        return;
      }
      setCustomTemplates(nextTemplates);
      setTemplatesMessage(`Template â€œ${data.name}â€ saved in this browser.`);
      setWorkflowForTemplate(null);
      setActivePage("templates");
    } catch (requestError) {
      setWorkflowTemplateMessage(friendlyError(requestError));
    } finally {
      setWorkflowTemplateBusy(false);
    }
  }

  const activeCount = workflows.filter((item) => item.status === "Active").length;
  const latestWorkflow = workflows.reduce((latest, item) =>
    !latest || new Date(item.updatedAt) > new Date(latest.updatedAt) ? item : latest, null);
  const profileName = getProfileName(user?.name);
  const profileInitial = user?.name?.trim()?.charAt(0)?.toUpperCase() || "A";

  if (authChecking || (user && !appEntered)) return renderLandingPage();

  if (!user) {
    if (publicView === "landing") return renderLandingPage();

    return (
      <main className="auth-shell">
        <section className="auth-card">
          <AuthBackButton onBack={() => { setError(""); setPublicView("landing"); }} />
          <a className="auth-brand" href="#top" onClick={(event) => { event.preventDefault(); setError(""); setPublicView("landing"); }}><img src={logo} alt="" />AutoFlowAI</a>
          <div className="auth-heading">
            <span className="eyebrow"><span className="eyebrow-dot" />YOUR WORKSPACE</span>
            <h1>{authMode === "signup" ? "Create your account" : "Welcome back"}</h1>
            <p>{authMode === "signup" ? "Start building workflows that fit your routine." : "Sign in to open your workflows."}</p>
          </div>
          {error && <div className="auth-alert" role="alert">{error}</div>}
          <form className="auth-form" onSubmit={submitAuth}>
            {authMode === "signup" && <label className="form-label">Full name<input autoComplete="name" maxLength={80} required value={authForm.name} onChange={(event) => setAuthForm({ ...authForm, name: event.target.value })} placeholder="Your name" /></label>}
            <label className="form-label">Email address<input type="email" autoComplete="email" maxLength={254} required value={authForm.email} onChange={(event) => setAuthForm({ ...authForm, email: event.target.value })} placeholder="you@example.com" /></label>
            <label className="form-label">Password<input type="password" autoComplete={authMode === "signup" ? "new-password" : "current-password"} minLength={8} maxLength={128} required value={authForm.password} onChange={(event) => setAuthForm({ ...authForm, password: event.target.value })} placeholder="At least 8 characters" /></label>
            {authMode === "signup" && <label className="form-label">Confirm password<input type="password" autoComplete="new-password" minLength={8} maxLength={128} required value={authForm.confirmPassword} onChange={(event) => setAuthForm({ ...authForm, confirmPassword: event.target.value })} placeholder="Enter your password again" /></label>}
            <button className="primary-button auth-submit" type="submit" disabled={authSaving}>{authSaving ? "Please waitâ€¦" : authMode === "signup" ? "Create account" : "Sign in"}</button>
          </form>
          <p className="auth-switch">{authMode === "signup" ? "Already have an account?" : "New to AutoFlowAI?"} <button type="button" onClick={() => { setError(""); setAuthMode((mode) => mode === "signup" ? "login" : "signup"); }}>{authMode === "signup" ? "Sign in" : "Create an account"}</button></p>
          <p className="auth-footnote">Your account has its own private workflows.</p>
        </section>
      </main>
    );
  }

  if (activePage === "canvas") {
    return (
      <main className="canvas-fullscreen-page">
        <header className="canvas-fullscreen-header">
          <button type="button" className="secondary-button" onClick={() => setActivePage(readOnlyWorkflow ? "workflows" : templateMode ? "templates" : "create")}>{readOnlyWorkflow ? "â† Back to workflows" : templateMode ? "â† Back to templates" : "â† Back to workflow details"}</button>
          <div className="canvas-fullscreen-title"><span className="eyebrow"><span className="eyebrow-dot" />{readOnlyWorkflow ? "SHARED WORKFLOW" : templateMode ? "TEMPLATE BUILDER" : "VISUAL WORKFLOW BUILDER"}</span><h1>{readOnlyWorkflow ? "View workflow" : templateMode ? "Create template" : editing ? "Edit workflow" : "Create workflow"}</h1></div>
          {!readOnlyWorkflow && <div className="canvas-fullscreen-actions"><input aria-label={templateMode ? "Template name" : "Workflow name"} maxLength={100} value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} placeholder={templateMode ? "Template name" : "Workflow name"} /><button type="button" className="primary-button" onClick={() => saveWorkflow()} disabled={saving}>{saving ? "Savingâ€¦" : templateMode ? "Create template" : editing ? "Save changes" : "Create workflow"}</button></div>}
        </header>
        {error && <div className="alert canvas-fullscreen-alert" role="alert"><span>{error}</span><button type="button" onClick={() => setError("")} aria-label="Dismiss">Ã—</button></div>}
        <Suspense fallback={<div className="empty-state"><div className="loader" /><strong>Loading workflow canvas</strong></div>}>
          <WorkflowCanvas
            expanded
            nodes={canvasNodes}
            edges={canvasEdges}
            selectedNodeId={selectedNodeId}
            onSelectNode={setSelectedNodeId}
            onGraphChange={handleCanvasChange}
            form={form}
            onFormMetaChange={handleFormMetaChange}
            webhookUrl={editing?.webhookToken ? `${apiBaseUrl}/webhooks/${editing._id}/${editing.webhookToken}` : ""}
            onRegenerateWebhook={editing ? regenerateWebhook : null}
            onExpand={() => setActivePage(readOnlyWorkflow ? "workflows" : "create")}
            onTestNode={openNodeTest}
            personalVariables={variables}
            personalCredentials={credentialsData.credentials || []}
            personalTables={tables}
            knowledgeBases={knowledgeBases}
            readOnly={readOnlyWorkflow}
          />
        </Suspense>
        {nodeTestDialog && <NodeTestDialog state={nodeTestDialog} onChange={(changes) => setNodeTestDialog((current) => ({ ...current, ...changes }))} onClose={() => setNodeTestDialog(null)} onRun={executeNodeTest} />}
      </main>
    );
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#top" aria-label="AutoFlowAI home"><img src={logo} alt="" />AutoFlowAI</a>
        <div className="sidebar-scroll">
          <div className="workspace-picker">
            <button className="workspace-picker-trigger" aria-expanded={workspaceMenuOpen} onClick={() => setWorkspaceMenuOpen((open) => !open)}>
              <span className="workspace-picker-icon"><WorkflowIcon size={16} /></span>
              <span className="workspace-picker-copy"><strong>{activeWorkspace?.name || "Workspace"}</strong><small>{activeWorkspace?.isOwner ? "Your workspace" : activeWorkspace ? `Shared by ${activeWorkspace.ownerName}` : "Choose a workspace"}</small></span>
              <ChevronDown size={15} />
            </button>
            {workspaceMenuOpen && <div className="workspace-menu" role="menu" aria-label="Choose workspace">
              <div className="workspace-menu-label">YOUR WORKSPACES</div>
              {workspaces.filter((workspace) => workspace.isOwner).map((workspace) => <button key={workspace.id} className={`workspace-menu-item ${workspace.id === activeWorkspace?.id ? "selected" : ""}`} role="menuitem" onClick={() => selectWorkspace(workspace)}><span><strong>{workspace.name}</strong><small>Personal workspace</small></span>{workspace.id === activeWorkspace?.id && <span className="workspace-selected-mark">âœ“</span>}</button>)}
              {workspaces.some((workspace) => !workspace.isOwner) && <><div className="workspace-menu-label workspace-shared-label">SHARED WITH YOU</div>{workspaces.filter((workspace) => !workspace.isOwner).map((workspace) => <button key={workspace.id} className={`workspace-menu-item ${workspace.id === activeWorkspace?.id ? "selected" : ""}`} role="menuitem" onClick={() => selectWorkspace(workspace)}><span><strong>{workspace.name}</strong><small>{workspace.ownerName} Â· {workspace.accessRole}</small></span>{workspace.id === activeWorkspace?.id && <span className="workspace-selected-mark">âœ“</span>}</button>)}</>}
              <div className="workspace-menu-limit">{ownedWorkspaceCount} of {maxWorkspaces} workspaces used</div>
              <button className="workspace-create-link" disabled={ownedWorkspaceCount >= maxWorkspaces} onClick={() => { setWorkspaceName(""); setWorkspaceError(""); setWorkspaceMenuOpen(false); setWorkspaceDialogOpen(true); }}><Plus size={15} />{ownedWorkspaceCount >= maxWorkspaces ? "Workspace limit reached" : "Create workspace"}</button>
              <button className="workspace-create-link" onClick={openWorkspaceManager}><Settings size={14} />Manage workspaces</button>
            </div>}
          </div>
          <div className="nav-label">WORKSPACE</div>
          <nav className="main-nav" aria-label="Main navigation">
            <button className={`nav-item ${activePage === "workflows" ? "active" : ""}`} onClick={() => setActivePage("workflows")}><WorkflowIcon size={17} /> Workflows <span className="nav-count">{workflows.length}</span></button>
            <button className={`nav-item ${activePage === "templates" ? "active" : ""}`} onClick={() => setActivePage("templates")}><Layers size={17} /> Templates <span className="nav-count">{allTemplates.length}</span></button>
            <button className={`nav-item ${activePage === "assistant" ? "active" : ""}`} onClick={() => setActivePage("assistant")}><Bot size={17} /> Workflow Assistant</button>
            {(activeWorkspace?.isOwner || activeWorkspace?.accessRole === "admin") && <button className={`nav-item ${activePage === "personal" ? "active" : ""}`} onClick={() => openPersonalSection(personalTab)}><User size={17} /> Personal {autofixCandidates.length > 0 && <span className="nav-count nav-count-warn">{autofixCandidates.length}</span>}</button>}
          </nav>
        </div>
        <div className={`sidebar-bottom ${profileMenuOpen ? "sidebar-menu-open" : ""}`}>
          {profileMenuOpen && <div className="profile-menu-backdrop" onMouseDown={() => setProfileMenuOpen(false)} />}
          {profileMenuOpen && <section className="profile-menu" aria-label="Account menu">
              <div className="profile-menu-title">{profileName}</div>
              <button className="profile-menu-item" onClick={() => openAccountDialog("settings")}><Settings size={16} /><span>Settings</span><ChevronRight size={15} /></button>
              <button className="profile-menu-item" onClick={() => openAccountDialog("help")}><CircleHelp size={16} /><span>Help</span><ChevronRight size={15} /></button>
              <div className="profile-menu-divider" />
              <button className="profile-menu-item profile-menu-logout" onClick={() => openAccountDialog("logout")}><LogOut size={16} /><span>Log out</span><ChevronRight size={15} /></button>
          </section>}
          <button className="profile-trigger" aria-haspopup="menu" aria-expanded={profileMenuOpen} onClick={() => setProfileMenuOpen((open) => !open)}>
            <span className="profile-avatar">{profileInitial}</span><span className="profile-trigger-name">{profileName}</span><MoreHorizontal size={19} />
          </button>
        </div>
      </aside>

      <main className="main-area" id="top">
        <header className="topbar">
          <div className="breadcrumbs">
            <span>{activePage === "personal" ? "Personal" : "Workspace"}</span>
            <span className="crumb-slash">/</span>
            <strong>
              {activePage === "create"
                ? `${templateMode ? (form.name || "New Template") : editing ? editing.name : "New Workflow"} Â· ${builderTab === "evaluator" ? "Evaluator" : builderTab === "executioner" ? "Executioner" : builderTab === "simulate" ? "Simulate" : "Editor"}`
                : activePage === "canvas"
                  ? "Editor"
                  : activePage === "templates"
                    ? "Templates"
                    : activePage === "personal"
                      ? (personalTab === "tables" ? "Data Tables" : personalTab.charAt(0).toUpperCase() + personalTab.slice(1))
                      : activePage === "assistant"
                        ? "Workflow Assistant"
                        : "Workflows"}
            </strong>
          </div>
          <div className="topbar-right">
            <button className="notification-button" onClick={openNotifications} aria-label={`${incomingInvitations.length} pending invitations. Open notifications`} title="Notifications"><Bell size={17} />{incomingInvitations.length > 0 && <span>{incomingInvitations.length}</span>}</button>
          </div>
        </header>

        <div className="content-wrap">
          {error && <div className="alert" role="alert"><span>{error}</span><button onClick={() => setError("")} aria-label="Dismiss"><X size={16} /></button></div>}
          {activePage === "workflows" && <>
          <section className="page-heading" id="overview">
            <div>
              <div className="eyebrow"><span className="eyebrow-dot" />YOUR AUTOMATION SPACE</div>
              <h1>Workflows</h1>
              <p className="page-subtitle">Build and manage the routines that keep work moving.</p>
            </div>
            {activeWorkspace?.isOwner && <button className="primary-button" onClick={openCreate}><Plus size={17} />Create workflow</button>}
          </section>

          <section className="stats-grid" aria-label="Workflow summary">
            <article className="stat-card stat-total"><div className="stat-top"><span>Total workflows</span><span className="stat-icon violet"><WorkflowIcon size={17} /></span></div><strong>{workflows.length}</strong><small>In your workspace</small></article>
            <article className="stat-card stat-active"><div className="stat-top"><span>Active</span><span className="stat-icon green"><Activity size={17} /></span></div><strong>{activeCount}</strong><small>Ready to run</small></article>
            <article className="stat-card stat-updated"><div className="stat-top"><span>Last updated</span><span className="stat-icon amber"><Clock3 size={17} /></span></div><strong className="last-updated">{latestWorkflow ? formatDate(latestWorkflow.updatedAt) : "â€”"}</strong><small>Most recent change</small></article>
          </section>

          <section className="workflow-section" id="workflows">
            <div className="section-heading">
              <div><h2>My Workflows <span className="section-count">{workflows.length}</span></h2><p>Keep your everyday processes organized in one place.</p></div>
              <button className="secondary-button" onClick={() => loadWorkflows()}><ArrowDownUp size={15} />Refresh</button>
            </div>
            <div className="list-toolbar">
              <label className="search-box"><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search workflows..." /></label>
              <div className="toolbar-filters">
                <label className="filter-control category-filter"><span>Category</span><select aria-label="Filter workflows by category" value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)}><option value="all">All</option>{workflowCategories.map((category) => <option key={category} value={category}>{category}</option>)}</select><ChevronDown size={14} /></label>
                <label className="filter-control"><Command size={15} /><select aria-label="Filter workflows by status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="all">All statuses</option><option value="active">Active</option><option value="paused">Paused</option></select><ChevronDown size={14} /></label>
              </div>
            </div>
            <div className="workflow-table-wrap">
              <div className="table-head"><span>WORKFLOW</span><span>STATUS</span><span>LAST UPDATED</span><span aria-label="Actions" /></div>
              {loading ? (
                <div className="empty-state"><div className="loader" /><strong>Loading workflows</strong><p>Connecting to your workspace...</p></div>
              ) : visibleWorkflows.length ? (
                <div className="workflow-list">
                  {visibleWorkflows.map((workflow) => (
                    <article className="workflow-row" key={workflow._id}>
                      <div className="workflow-info">
                        <div className="workflow-text">
                          <strong>{workflow.name}</strong>
                          <span>{workflow.description || "No description added"}</span>
                          <span className="workflow-labels"><small className="category-badge">{workflow.category || "General"}</small>{(workflow.tags || []).map((tag) => <small className="workflow-tag" key={tag}>{tag}</small>)}</span>
                          {workflow.triggerMode === "chat"
                            ? <small className="reminder-note"><MessageSquare size={11} /> Chat trigger{workflow.lastRunAt ? ` Â· last ran ${formatDateTime(workflow.lastRunAt)}` : ""}</small>
                            : workflow.triggerMode === "webhook"
                            ? <small className="reminder-note"><Webhook size={11} /> Webhook trigger{workflow.lastRunAt ? ` Â· last ran ${formatDateTime(workflow.lastRunAt)}` : ""}</small>
                            : workflow.triggerAt
                              ? <small className="reminder-note">{workflow.recurrence && workflow.recurrence !== "once" ? `Repeats ${workflow.recurrence} Â· next run` : workflow.actions?.some((action) => action.type === "call") ? "Actions scheduled" : "Scheduled"} {formatDateTime(workflow.triggerAt)}</small>
                              : workflow.actions?.length > 0
                                ? <small className="reminder-note">Manual run workflow{workflow.lastRunAt ? ` Â· last ran ${formatDateTime(workflow.lastRunAt)}` : ""}</small>
                                : null}
                          {workflow.actions?.length > 0 && <span className="workflow-action-tags">{workflow.actions.map((action, index) => <span className="workflow-action-item" key={action._id || index}><small className={`action-tag action-tag-${action.type}`}><ActionIcon type={action.type} />{actionLabel(action.type)}{action.executionStatus && action.executionStatus !== "Pending" ? ` Â· ${action.executionStatus}` : ""}</small></span>)}</span>}
                        </div>
                      </div>
                      <div><span className={`status-pill ${workflow.status === "Active" ? "status-active" : "status-paused"}`}><i />{workflow.status}</span></div>
                      <div className="updated-cell">{formatDate(workflow.updatedAt)}</div>
                      <div className="row-actions">{workflow.accessRole === "member" && <button onClick={() => openWorkflowCanvas(workflow)} className="row-action">View canvas</button>}{workflow.accessRole !== "member" && workflow.triggerMode === "chat" && <button onClick={() => openWorkflowChat(workflow)} className="row-action"><MessageSquare size={11} />Chat</button>}{workflow.accessRole !== "member" && (workflow.actions?.length > 0 || workflow.notificationEmail) && <button onClick={() => runWorkflowNow(workflow)} disabled={runningWorkflowId === workflow._id} className="row-action run-now-action"><Play size={11} />{runningWorkflowId === workflow._id ? "Runningâ€¦" : "Run now"}</button>}{workflow.accessRole !== "member" && <button onClick={() => openEdit(workflow)} className="row-action">Edit</button>}{workflow.accessRole !== "member" && <button onClick={() => { setError(""); setWorkflowPendingDelete(workflow); }} className="row-action delete-action">Delete</button>}{workflow.accessRole !== "member" && <details className="row-more"><summary className="row-action more-actions-button" aria-label="More workflow actions" title="More actions"><MoreHorizontal size={16} /></summary><div className="row-more-menu"><button onClick={(event) => { event.currentTarget.closest("details").open = false; openWorkflowHistory(workflow); }}>Run history</button><button onClick={(event) => { event.currentTarget.closest("details").open = false; duplicateWorkflow(workflow); }}>Duplicate</button><button onClick={(event) => { event.currentTarget.closest("details").open = false; openWorkflowTemplateDialog(workflow); }}>Use as template</button>{workflow.accessRole === "owner" && ownedWorkspaceCount > 1 && <button onClick={(event) => { event.currentTarget.closest("details").open = false; openMoveWorkflow(workflow); }}>Move to workspace</button>}</div></details>}</div>
                    </article>
                  ))}
                </div>
              ) : (
                <div className="empty-state">
                  <div className="empty-icon"><Sparkles size={22} /></div>
                  <strong>{workflows.length ? "No matching workflows" : activeWorkspace?.isOwner ? "Your first workflow starts here" : "No workflows in this workspace"}</strong>
                  <p>{workflows.length ? "Try another search or filter." : activeWorkspace?.isOwner ? "Create a workflow to keep a routine or process organized." : "There are no shared workflows here yet."}</p>
                  {!workflows.length && activeWorkspace?.isOwner && <button className="primary-button small-button" onClick={openCreate}><Plus size={16} />Create first workflow</button>}
                </div>
              )}
            </div>
            <div className="list-footer"><span>Showing {visibleWorkflows.length} of {workflows.length} workflows</span><span>AutoFlowAI <b>Â·</b> Simple automation management</span></div>
          </section>
          <footer className="page-footer"><span>Made for smoother workdays.</span><span><Sparkles size={14} />A little more flow, every day.</span></footer>
          </>}

          {activePage === "templates" && <section className="templates-page">
            <section className="page-heading">
              <div>
                <div className="eyebrow"><span className="eyebrow-dot" />STARTER PATTERNS</div>
                <h1>Workflow Templates</h1>
                <p className="page-subtitle">Pick a ready-made template or create your own reusable template, then customize it in the Editor, Evaluator, and Executioner.</p>
              </div>
              {activeWorkspace?.isOwner && <div className="template-transfer-actions">
                <input ref={templateImportRef} type="file" accept="application/json,.json" className="template-import-input" onChange={importCustomTemplates} />
                <button type="button" className="secondary-button" onClick={() => templateImportRef.current?.click()}>Import JSON</button>
                <button type="button" className="secondary-button" onClick={exportCustomTemplates} disabled={!customTemplates.length}>Export JSON</button>
                <button className="primary-button" onClick={openCreateTemplate}><Plus size={15} />Create template</button>
              </div>}
            </section>
            {templatesMessage && <div className="workspace-success template-notice" role="status">{templatesMessage}</div>}
            <div className="templates-grid">
              {allTemplates.map((template) => {
                const sample = template.build(browserTimeZone);
                return (
                  <article className="workflow-section template-card" key={template.id}>
                    <div className="template-card-top">
                      <div className="template-card-badges">
                        <span className="category-badge">{sample.category}</span>
                        {template.custom && <span className="category-badge template-custom-badge">Custom</span>}
                      </div>
                      <span className="status-pill status-active"><i />{sample.triggerMode}</span>
                    </div>
                    <h3>{template.label}</h3>
                    <p>{template.description}</p>
                    <div className="workflow-action-tags">
                      {(sample.actions || []).map((action, index) => (
                        <small className={`action-tag action-tag-${action.type}`} key={index}>
                          <ActionIcon type={action.type} />{actionLabel(action.type)}
                        </small>
                      ))}
                    </div>
                    <div className="template-card-actions">
                      <button
                        type="button"
                        className={`primary-button ${activeWorkspace?.isOwner ? "" : "template-owner-disabled"}`}
                        disabled={!activeWorkspace?.isOwner}
                        onClick={() => applyTemplate(template)}
                      >
                        <Sparkles size={14} />{activeWorkspace?.isOwner ? "Use template" : "Owner workspace required"}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>}

          {activePage === "personal" && (
            <Suspense fallback={<div className="empty-state"><div className="loader" /><strong>Loading Personal Hub</strong></div>}>
            <PersonalPanel
              activeTab={personalTab}
              onSelectTab={(tab) => openPersonalSection(tab)}
              credentialsData={credentialsData}
              nodeExecutions={nodeExecutions}
              variables={variables}
              tables={tables}
              spreadsheets={spreadsheets}
              onDownloadSpreadsheet={downloadSpreadsheet}
              onDeleteSpreadsheet={deleteSpreadsheet}
              onReadSpreadsheet={readSpreadsheet}
              onSaveSpreadsheet={saveSpreadsheet}
              autofixCandidates={autofixCandidates}
              personalBusy={personalBusy}
              personalError={personalError}
              personalMessage={personalMessage}
              onClearNotice={() => { setPersonalMessage(""); setPersonalError(""); }}
              onRefreshTab={(tab) => loadPersonalTab(tab)}
              onCreateCredential={createPersonalCredential}
              onDeleteCredential={deletePersonalCredential}
              onClearNodeExecutions={clearPersonalNodeExecutions}
              onCreateVariable={createPersonalVariable}
              onDeleteVariable={deletePersonalVariable}
              onCreateTable={createPersonalTable}
              onAddTableRow={addPersonalTableRow}
              onDeleteTableRow={deletePersonalTableRow}
              onDeleteTable={deletePersonalTable}
              onUpdateTable={updatePersonalTable}
              onDiagnoseAutofix={diagnosePersonalAutofix}
              onApplyAutofix={applyPersonalAutofix}
              onOpenAssistant={() => setActivePage("assistant")}
              onOpenWorkflowById={async (id) => {
                const existing = workflows.find((w) => w._id === id);
                if (existing) {
                  openEdit(existing);
                  return;
                }
                try {
                  const { data } = await api.get(`/workflows/${id}`);
                  openEdit(data);
                } catch (requestError) {
                  setPersonalError(friendlyError(requestError));
                }
              }}
              formatDateTime={formatDateTime}
            />
            </Suspense>
          )}

          {activePage === "assistant" && <section className="assistant-page">
            <div className="page-heading assistant-page-heading"><div><div className="eyebrow"><span className="eyebrow-dot" />AI AUTOMATION COPILOT</div><h1>Workflow Assistant</h1><p className="page-subtitle">Ask anything or command the assistant to create, edit, run, test, or autofix workflows immediately.</p></div></div>
            <div className="assistant-panel">
              <div className="assistant-notice"><Bot size={16} /><span>Full-capability mode: can answer general questions and immediately execute workflow, variable, table, and autofix commands.</span></div>
              <div className="assistant-conversation" aria-live="polite">
                {assistantMessages.map((item, index) => <article className={`assistant-message assistant-message-${item.role}`} key={`${index}-${item.role}`}><div className="assistant-message-avatar">{item.role === "assistant" ? <Bot size={15} /> : profileInitial}</div><div className="assistant-message-body"><div className="assistant-message-label">{item.role === "assistant" ? "Workflow Assistant" : "You"}</div><AssistantMessageContent content={item.content} />{item.workflow && <button className="secondary-button assistant-review-button" onClick={() => openEdit(item.workflow)}>Open in Workflow Builder</button>}</div></article>)}
                {assistantBusy && <article className="assistant-message assistant-message-assistant"><div className="assistant-message-avatar"><Bot size={15} /></div><div className="assistant-message-body"><div className="assistant-message-label">Workflow Assistant</div><p>Thinkingâ€¦</p></div></article>}
              </div>
              <form className="assistant-composer" onSubmit={sendAssistantMessage}><textarea aria-label="Message Workflow Assistant" rows={2} maxLength={2000} placeholder="Ask any question or tell me to create, run, edit, or autofix a workflowâ€¦" value={assistantInput} onChange={(event) => setAssistantInput(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); sendAssistantMessage(); } }} /><button className="primary-button" disabled={assistantBusy || !assistantInput.trim()}>{assistantBusy ? "Sendingâ€¦" : "Send"}</button></form>
              <VoiceComposerControls api={api} onTranscript={(text) => setAssistantInput(current => (current ? current + " " : "") + text.slice(0, 2000 - current.length))} reply={[...assistantMessages].reverse().find(item => item.role === "assistant")?.content || ""} />
              <div className="assistant-examples"><span>Try:</span><button type="button" onClick={() => setAssistantInput("Show me all my workflows and check if any failed recently")}>Check workflows &amp; failures</button><button type="button" onClick={() => setAssistantInput("Create an active manual workflow that fetches https://jsonplaceholder.typicode.com/todos/1 and summarizes it with AI")}>Build HTTP + AI workflow</button><button type="button" onClick={() => setAssistantInput("Diagnose and autofix my failed workflows")}>Autofix failed workflows</button></div>
            </div>
          </section>}

          {activePage === "create" && <section className={`create-page ${builderTab === "editor" && builderMode === "visual" ? "create-page-visual" : ""}`}>
            <section className="page-heading create-page-heading">
              <div><div className="eyebrow"><span className="eyebrow-dot" />{templateMode ? "TEMPLATE BUILDER" : "WORKFLOW WORKBENCH"}</div><h1>{templateMode ? (form.name || "Create template") : editing ? (form.name || "Edit workflow") : (form.name || "Create workflow")}</h1><p className="page-subtitle">{templateMode ? "Build once and reuse this configuration as a template whenever you start a new workflow." : "Switch seamlessly between editing steps, testing individual nodes, and running the complete workflow."}</p></div>
              <div className="builder-toolbar-switches">
                <div className="builder-mode-switch builder-stage-tabs" role="tablist" aria-label="Workflow stages">
                  <button type="button" role="tab" aria-selected={builderTab === "editor"} className={builderTab === "editor" ? "selected" : ""} onClick={() => setBuilderTab("editor")}><WorkflowIcon size={13} /> Editor</button>
                  <button type="button" role="tab" aria-selected={builderTab === "evaluator"} className={builderTab === "evaluator" ? "selected" : ""} onClick={() => setBuilderTab("evaluator")}><FlaskConical size={13} /> Evaluator</button>
                  <button type="button" role="tab" aria-selected={builderTab === "executioner"} className={builderTab === "executioner" ? "selected" : ""} onClick={() => setBuilderTab("executioner")}><Play size={13} /> Executioner</button>
                  <button type="button" role="tab" aria-selected={builderTab === "simulate"} className={builderTab === "simulate" ? "selected" : ""} onClick={() => { setBuilderTab("simulate"); setSimulationResult(null); }}><FlaskConical size={13} /> Simulate</button>
                </div>
                {builderTab === "editor" && (
                  <div className="builder-mode-switch" role="group" aria-label="Builder mode">
                    <button type="button" className={builderMode === "visual" ? "selected" : ""} onClick={() => switchBuilderMode("visual")}>Visual Canvas</button>
                    <button type="button" className={builderMode === "form" ? "selected" : ""} onClick={() => switchBuilderMode("form")}>Form View</button>
                  </div>
                )}
              </div>
            </section>

            {builderTab === "editor" && (
            <form className="workflow-editor" onSubmit={saveWorkflow}>
              <div className="editor-fields">
                <label className="form-label">{templateMode ? "Template name" : "Workflow name"} <span>*</span><input autoFocus maxLength={100} required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder={templateMode ? "Enter Template Name" : "Enter Workflow Name"} /></label>
                <label className="form-label">Description <small>OPTIONAL</small><textarea maxLength={500} rows={2} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder={templateMode ? "About the template" : "About the workflow"} /></label>
                <label className="form-label">Category<input maxLength={50} list="workflow-category-options" value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })} placeholder="General" /><datalist id="workflow-category-options"><option value="General" /><option value="Personal" /><option value="Study" /><option value="Work" /><option value="Follow-up" /></datalist></label>
                <label className="form-label">Tags <small>OPTIONAL Â· COMMA SEPARATED</small><input maxLength={309} value={form.tagsText} onChange={(event) => setForm({ ...form, tagsText: event.target.value })} placeholder="study, report, follow-up" /><small className="field-hint">Use up to 10 tags. Separate each tag with a comma.</small></label>
                <label className="form-label">Status<select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })}><option>Active</option><option>Paused</option></select></label>
              </div>
              {builderMode === "visual" ? (
                <Suspense fallback={<div className="empty-state"><div className="loader" /><strong>Loading workflow canvas</strong></div>}>
                <WorkflowCanvas
                  nodes={canvasNodes}
                  edges={canvasEdges}
                  selectedNodeId={selectedNodeId}
                  onSelectNode={setSelectedNodeId}
                  onGraphChange={handleCanvasChange}
                  form={form}
                  onFormMetaChange={handleFormMetaChange}
                  webhookUrl={editing?.webhookToken ? `${apiBaseUrl}/webhooks/${editing._id}/${editing.webhookToken}` : ""}
                  onRegenerateWebhook={editing ? regenerateWebhook : null}
                  onExpand={() => setActivePage("canvas")}
                  onTestNode={openNodeTest}
                  personalVariables={variables}
                  personalCredentials={credentialsData.credentials || []}
                  personalTables={tables}
                  knowledgeBases={knowledgeBases}
                />
                </Suspense>
              ) : (
                <>
                  <div className="schedule-fields">
                    <span className="reminder-heading">Trigger & schedule</span>
                    <p>Choose whether this workflow runs manually, on a schedule, via an incoming webhook, or when a chat message arrives.</p>
                    <label className="form-label">Trigger type<select value={form.triggerMode || "manual"} onChange={(event) => { const nextMode = event.target.value; handleFormMetaChange({ triggerMode: nextMode, ...(nextMode !== "schedule" ? { triggerAt: "", recurrence: "once" } : {}) }); }}><option value="manual">Manual Run Now</option><option value="schedule">Scheduled time</option><option value="webhook">Incoming Webhook</option><option value="chat">On Chat Message Received</option></select></label>
                    {form.triggerMode === "schedule" && <>
                      <label className="form-label">Run at<input type="datetime-local" value={form.triggerAt} required onChange={(event) => handleFormMetaChange({ triggerAt: event.target.value })} /></label>
                      <label className="form-label">Repeat<select value={form.recurrence} onChange={(event) => handleFormMetaChange({ recurrence: event.target.value })}><option value="once">Does not repeat</option><option value="daily">Every day</option><option value="weekly">Every week</option><option value="monthly">Every month</option></select></label>
                      <p className="timezone-note">Schedule timezone: <strong>{form.timeZone}</strong> (your browserâ€™s timezone)</p>
                    </>}
                    {form.triggerMode === "webhook" && <p className="timezone-note">{editing?.webhookToken ? `Webhook URL: ${apiBaseUrl}/webhooks/${editing._id}/${editing.webhookToken}` : "Save this workflow to generate its secret webhook URL."}</p>}
                    {form.triggerMode === "chat" && <p className="timezone-note">Save and activate this workflow, then use Chat from the Workflows list. Steps can read <code>{"{{trigger.message}}"}</code> and <code>{"{{trigger.sessionId}}"}</code>.</p>}
                  </div>
                  <section className="actions-builder" aria-label="Workflow actions">
                    <div className="actions-builder-heading"><div><h3>Choose functionality</h3><p>Chain AI, AI Agent, HTTP Request, Condition, Delay, Data Table, Email, SMS, and Call steps in order.</p></div><span>{form.actions.length} added</span></div>
                    {form.actions.length > 0 && <div className="action-cards">
                      {form.actions.map((action) => (
                        <article className={`action-card action-card-${action.type}`} key={action.clientKey}>
                          <div className="action-card-heading">
                            <span className={`action-card-icon action-card-icon-${action.type}`}><ActionIcon type={action.type} size={16} /></span>
                            <div><strong>{actionLabel(action.type)}</strong><small>Workflow step</small></div>
                            <button type="button" className="remove-action" onClick={() => removeAction(action.clientKey)} aria-label={`Remove ${action.type} action`} title="Remove action"><Trash2 size={15} /></button>
                          </div>
                          {action.type === "email" ? <>
                            <label className="form-label">Recipient email<input type="email" required maxLength={254} disabled={Boolean(action.recipientFileName)} value={action.recipientEmail || ""} onChange={(event) => updateAction(action.clientKey, { recipientEmail: event.target.value })} placeholder={action.recipientFileName ? "Disabled while a recipient file is attached" : "ayush@example.com"} /></label>
                            <div className="email-recipient-upload">
                              <label className="form-label">Recipient file <small>OPTIONAL Â· CSV OR EXCEL</small><input type="file" accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel" onChange={async (event) => {
                                const file = event.target.files?.[0];
                                event.target.value = "";
                                if (!file) return;
                                try {
                                  setError("");
                                  const parsed = await readEmailRecipientFile(file);
                                  updateAction(action.clientKey, { recipientEmail: "", recipientFileName: file.name, recipientEmails: parsed.recipients, recipientRows: parsed.recipientRows, recipientImportIssues: parsed.issues, recipientFileWarning: parsed.warning });
                                } catch (error) {
                                  setError(error.message || "Could not read this recipient file.");
                                }
                              }} /></label>
                              {action.recipientFileName && <div className="email-recipient-file-summary"><span><strong>{action.recipientFileName}</strong><small>{action.recipientEmails?.length || 0} valid unique Â· {action.recipientImportIssues?.length || 0} invalid or duplicate</small>{action.recipientFileWarning && <small className="email-recipient-file-warning">{action.recipientFileWarning}</small>}</span><button type="button" className="row-action delete-action" onClick={() => updateAction(action.clientKey, { recipientFileName: "", recipientEmails: [], recipientRows: [], recipientImportIssues: [], recipientFileWarning: "" })}>Remove file</button></div>}
                            </div>
                            <label className="form-label">Subject<input required maxLength={160} value={action.subject} onChange={(event) => updateAction(action.clientKey, { subject: event.target.value })} placeholder="Workflow reminder" /></label>
                            <label className="form-label">Email message<textarea required maxLength={1000} rows={3} value={action.message} onChange={(event) => updateAction(action.clientKey, { message: event.target.value })} placeholder="Write the email message (supports {{ai_output}}, {{http.body}}, {{var.KEY}})" /></label>
                            {action.recipientFileName && <small className="field-hint">Personalize per row with <code>{"{{recipient.name}}"}</code>, <code>{"{{recipient.email}}"}</code>, or a column such as <code>{"{{recipient.companyName}}"}</code>.</small>}
                            <label className="setting-toggle force-send-toggle">
                              <span><strong>Force send</strong><small>Send even when a referenced variable is missing or empty.</small></span>
                              <input type="checkbox" checked={Boolean(action.forceSend)} onChange={(event) => updateAction(action.clientKey, { forceSend: event.target.checked })} />
                            </label>
                          </> : action.type === "sms" ? <>
                            <label className="form-label">Recipient phone<input type="tel" required maxLength={16} value={action.recipientPhone || ""} onChange={(event) => updateAction(action.clientKey, { recipientPhone: event.target.value })} placeholder="+919876543210" /></label>
                            <label className="form-label">MSG91 approved template ID<input required maxLength={100} value={action.smsTemplateId || ""} onChange={(event) => updateAction(action.clientKey, { smsTemplateId: event.target.value })} placeholder="Enter the DLT approved template ID" /></label>
                            <label className="form-label">Template variables JSON<textarea rows={3} maxLength={5000} value={action.smsVariablesJson || "{}"} onChange={(event) => updateAction(action.clientKey, { smsVariablesJson: event.target.value })} placeholder='{"VAR1":"{{ai_output}}","VAR2":"Ayush"}' /></label>
                            <small className="field-hint action-config-hint">Create and approve the message template in MSG91 first. Match its variables exactly (VAR1, VAR2â€¦). MSG91 credentials stay on the backend.</small>
                          </> : action.type === "call" ? <>
                            <label className="form-label">Phone number<input type="tel" required maxLength={16} value={action.recipientPhone} onChange={(event) => updateAction(action.clientKey, { recipientPhone: event.target.value })} placeholder="+14155552671" /></label>
                            <label className="form-label">Agent instructions<textarea rows={4} maxLength={4000} value={action.callInstructions || ""} onChange={(event) => updateAction(action.clientKey, { callInstructions: event.target.value })} placeholder="Describe what the LiveKit voice agent should say, ask, or accomplish (supports {{ai_output}}, {{trigger.payload}}, {{var.KEY}})." /></label>
                            <label className="form-label">Opening greeting <small>OPTIONAL</small><input maxLength={500} value={action.callGreeting || ""} onChange={(event) => updateAction(action.clientKey, { callGreeting: event.target.value })} placeholder="Hi! Calling from AutoFlowAI regarding..." /></label>
                            <label className="form-label">Voice ID <small>OPTIONAL</small><input maxLength={100} value={action.callVoice || ""} onChange={(event) => updateAction(action.clientKey, { callVoice: event.target.value })} placeholder="Leave blank to use default LiveKit TTS voice" /></label>
                            <label className="form-label">Knowledge base <small>OPTIONAL</small><select value={action.callKnowledgeBase || ""} onChange={(event) => updateAction(action.clientKey, { callKnowledgeBase: event.target.value })}><option value="">None — answer without knowledge grounding</option>{knowledgeBases.map((base) => <option key={base.id} value={base.name}>{base.name}</option>)}{action.callKnowledgeBase && !knowledgeBases.some((base) => base.name === action.callKnowledgeBase) && <option value={action.callKnowledgeBase}>{action.callKnowledgeBase}</option>}</select></label>
                            <small className="field-hint action-config-hint">When this workflow runs, AutoFlowAI dispatches your LiveKit voice agent to call this number. Grounded calls answer only from the selected knowledge base.</small>
                            <small className="field-hint">Use international format, including the country code, such as +1 or +91.</small>
                          </> : action.type === "ai" ? <>
                            <label className="form-label">Task mode<select value={action.aiMode || "summarize"} onChange={(event) => updateAction(action.clientKey, { aiMode: event.target.value })}><option value="summarize">Summarize text / document</option><option value="action_items">Extract action items</option><option value="classify">Classify / evaluate input</option><option value="custom">Custom AI prompt</option></select></label>
                            <label className="form-label">{action.aiMode === "custom" ? "Instruction prompt" : "Focus / criteria"}<input maxLength={1000} value={action.aiPrompt || ""} onChange={(event) => updateAction(action.clientKey, { aiPrompt: event.target.value })} placeholder="Optional instruction" /></label>
                            <label className="form-label">Output format<select value={action.aiOutputFormat || "text"} onChange={(event) => updateAction(action.clientKey, { aiOutputFormat: event.target.value })}><option value="text">Text</option><option value="rows">Structured rows (JSON)</option></select></label>
                            <label className="form-label">Load document or spreadsheet<input type="file" accept=".pdf,.docx,.csv,.xls,.xlsx,.txt,.md,.json,.log" onChange={(event) => uploadFormDocument(event, action.clientKey)} /></label>
                            {action.aiDocumentWarning && <small className="field-hint" role="status">{action.aiDocumentWarning}</small>}
                            <label className="form-label">Input text / document<textarea maxLength={15000} rows={4} value={action.aiInput || ""} onChange={(event) => updateAction(action.clientKey, { aiInput: event.target.value })} placeholder="Paste text, or leave blank to use previous step / webhook payload..." /></label>
                          </> : action.type === "agent" ? <>
                            <label className="form-label">Chat model <small>OPTIONAL</small><input maxLength={120} value={action.agentModel || ""} onChange={(event) => updateAction(action.clientKey, { agentModel: event.target.value })} placeholder="Leave blank to use the server AI config" /></label>
                            <label className="form-label">Instructions<textarea rows={4} maxLength={4000} value={action.agentInstructions || ""} onChange={(event) => updateAction(action.clientKey, { agentInstructions: event.target.value })} placeholder="Describe what this agent should do, its rules, and what it should return." /></label>
                            <label className="form-label">Input<textarea rows={4} maxLength={15000} value={action.agentInput || ""} onChange={(event) => updateAction(action.clientKey, { agentInput: event.target.value })} placeholder="Message or data for the agent. Leave blank to use the previous step or trigger input." /></label>
                            <div className="form-label">Tools<div className="agent-tool-grid">{AGENT_TOOL_OPTIONS.map((option) => { const currentTools = action.agentTools || []; const checked = currentTools.includes(option.value); return <label key={option.value} className={`agent-tool-option ${checked ? "selected" : ""}`}><input type="checkbox" checked={checked} onChange={(event) => updateAction(action.clientKey, { agentTools: event.target.checked ? [...new Set([...currentTools, option.value])] : currentTools.filter((name) => name !== option.value) })} /><span>{option.label}</span></label>; })}</div></div>
                            <label className="form-label">Memory<select value={action.agentMemoryMode || "none"} onChange={(event) => updateAction(action.clientKey, { agentMemoryMode: event.target.value })}><option value="none">None</option><option value="buffer">Buffer window</option></select></label>
                            {(action.agentMemoryMode || "none") === "buffer" && <div className="agent-config-row"><label className="form-label">Memory key<input maxLength={200} value={action.agentMemoryKey || ""} onChange={(event) => updateAction(action.clientKey, { agentMemoryKey: event.target.value })} placeholder="default (or {{trigger.sessionId}})" /></label><label className="form-label">Messages to remember<input type="number" min={2} max={50} value={action.agentMemoryWindow ?? 10} onChange={(event) => updateAction(action.clientKey, { agentMemoryWindow: Number(event.target.value) })} /></label></div>}
                            <div className="agent-config-row"><label className="form-label">Output format<select value={action.agentOutputFormat || "text"} onChange={(event) => updateAction(action.clientKey, { agentOutputFormat: event.target.value })}><option value="text">Text</option><option value="json">JSON (must be valid JSON)</option></select></label><label className="form-label">Max model turns<input type="number" min={1} max={10} value={action.agentMaxTurns ?? 5} onChange={(event) => updateAction(action.clientKey, { agentMaxTurns: Number(event.target.value) })} /></label></div>
                            <small className="field-hint">Agent tools are runtime automation tools only. Later steps can read the result with <code>{"{{agent_output}}"}</code>.</small>
                          </> : action.type === "http" ? <>
                            <label className="form-label">HTTP Method<select value={action.httpMethod || "GET"} onChange={(event) => updateAction(action.clientKey, { httpMethod: event.target.value })}><option value="GET">GET</option><option value="POST">POST</option><option value="PUT">PUT</option><option value="PATCH">PATCH</option><option value="DELETE">DELETE</option></select></label>
                            <label className="form-label">URL<input type="url" required maxLength={1000} value={action.httpUrl || ""} onChange={(event) => updateAction(action.clientKey, { httpUrl: event.target.value })} placeholder="https://api.example.com/hook" /></label>
                            <label className="form-label">Headers JSON<textarea rows={2} maxLength={2000} value={action.httpHeaders || ""} onChange={(event) => updateAction(action.clientKey, { httpHeaders: event.target.value })} placeholder='{"Authorization": "Bearer {{cred.my_api}}"}' /></label>
                            {action.httpMethod !== "GET" && <label className="form-label">Request body<textarea rows={3} maxLength={10000} value={action.httpBody || ""} onChange={(event) => updateAction(action.clientKey, { httpBody: event.target.value })} placeholder='{"text": "{{ai_output}}"}' /></label>}
                          </> : action.type === "condition" ? <>
                            <label className="form-label">Check value from<select value={action.conditionSource || "last_output"} onChange={(event) => updateAction(action.clientKey, { conditionSource: event.target.value })}><option value="last_output">Previous step output</option><option value="ai_output">AI output</option><option value="agent_output">AI Agent output</option><option value="http_body">HTTP response</option><option value="trigger_payload">Webhook / chat payload</option></select></label>
                            <label className="form-label">Operator<select value={action.conditionOperator || "contains"} onChange={(event) => updateAction(action.clientKey, { conditionOperator: event.target.value })}><option value="contains">Contains text</option><option value="not_contains">Does not contain</option><option value="equals">Equals (exact)</option><option value="not_equals">Does not equal</option><option value="not_empty">Is not empty</option></select></label>
                            {action.conditionOperator !== "not_empty" && <label className="form-label">Match value<input maxLength={500} value={action.conditionValue || ""} onChange={(event) => updateAction(action.clientKey, { conditionValue: event.target.value })} placeholder="e.g. URGENT" /></label>}
                          </> : action.type === "sheet" ? <>
                            <label className="form-label">Spreadsheet name<input maxLength={80} value={action.sheetName || ""} onChange={(event) => updateAction(action.clientKey, { sheetName: event.target.value })} /></label>
                            <label className="form-label">Row source<select value={["", "{{ai_output}}", "{{agent_output}}", "{{http.body}}", "{{last_output}}"].includes(action.tableRowData || "") ? action.tableRowData || "" : "custom"} onChange={event => updateAction(action.clientKey, { tableRowData: event.target.value })}>
                              {action.tableRowData && !["{{ai_output}}", "{{agent_output}}", "{{http.body}}", "{{last_output}}"].includes(action.tableRowData) && <option value="custom" disabled>Custom source</option>}
                              <option value="">Previous step</option><option value="{{ai_output}}">AI output</option><option value="{{agent_output}}">Agent output</option><option value="{{http.body}}">HTTP response</option><option value="{{last_output}}">Last output</option>
                            </select></label>
                          </> : action.type === "table" ? <>
                            <label className="form-label">Data Table<select value={action.tableSlug || ""} onChange={(event) => updateAction(action.clientKey, { tableSlug: event.target.value })}><option value="">Select a Data Tableâ€¦</option>{tables.map((t) => <option key={t.id} value={t.slug}>{t.name} ({t.slug})</option>)}</select></label>
                            <label className="form-label">Operation<select value={action.tableOperation || "read"} onChange={(event) => updateAction(action.clientKey, { tableOperation: event.target.value })}><option value="read">Read recent rows</option><option value="append">Append one row</option><option value="append_many">Append many rows (JSON array)</option></select></label>
                            {action.tableOperation !== "read" && <label className="form-label">{action.tableOperation === "append_many" ? "Rows JSON array" : "Row JSON / Value"}<textarea rows={3} maxLength={10000} value={action.tableRowData || ""} onChange={(event) => updateAction(action.clientKey, { tableRowData: event.target.value })} placeholder={action.tableOperation === "append_many" ? '[{"name":"Ada"},{"name":"Lin"}] or {{last_output}}' : '{"summary": "{{ai_output}}"}'} /></label>}
                          </> : action.type === "value" ? <>
                            <label className="form-label">Operation<select value={action.valueOperation || "set"} onChange={(event) => updateAction(action.clientKey, { valueOperation: event.target.value })}><option value="set">Store / update</option><option value="get">Get value</option><option value="delete">Delete value</option></select></label>
                            <label className="form-label">Key<input maxLength={60} value={action.valueKey || ""} onChange={(event) => updateAction(action.clientKey, { valueKey: event.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, "") })} placeholder="order_count" /></label>
                            {action.valueOperation !== "delete" && action.valueOperation !== "get" && <><label className="form-label">Value type<select value={action.valueType || "text"} onChange={(event) => updateAction(action.clientKey, { valueType: event.target.value })}><option value="text">Text</option><option value="number">Number</option><option value="boolean">True / false</option><option value="json">JSON</option></select></label><label className="form-label">Value<textarea rows={3} maxLength={10000} value={action.valueData || ""} onChange={(event) => updateAction(action.clientKey, { valueData: event.target.value })} placeholder="Enter a value or use {{last_output}}" /></label></>}
                          </> : <>
                            <label className="form-label">Wait duration (seconds)<input type="number" min={1} max={300} value={action.delaySeconds ?? 5} onChange={(event) => updateAction(action.clientKey, { delaySeconds: Number(event.target.value) })} /></label>
                          </>}
                        </article>
                      ))}
                    </div>}
                    {form.actions.length === 0 && <p className="no-actions-hint">Add steps to build your workflow.</p>}
                    <div className="add-action-buttons add-action-buttons-three">
                      <button type="button" className="add-action-button" onClick={() => addAction("ai")}><Sparkles size={15} />Add AI</button>
                      <button type="button" className="add-action-button" onClick={() => addAction("agent")}><Bot size={15} />Add Agent</button>
                      <button type="button" className="add-action-button" onClick={() => addAction("http")}><Globe size={15} />Add HTTP</button>
                      <button type="button" className="add-action-button" onClick={() => addAction("condition")}><GitBranch size={15} />Add Filter</button>
                      <button type="button" className="add-action-button" onClick={() => addAction("delay")}><Hourglass size={15} />Add Delay</button>
                      <button type="button" className="add-action-button" onClick={() => addAction("table")}><Table2 size={15} />Add Data Table</button>
                      <button type="button" className="add-action-button" onClick={() => addAction("sheet")}><Table2 size={15} />Add Spreadsheet</button>
                      <button type="button" className="add-action-button" onClick={() => addAction("value")}><Database size={15} />Add Store Value</button>
                      <button type="button" className="add-action-button" onClick={() => addAction("email")}><Mail size={15} />Add Email</button>
                      <button type="button" className="add-action-button" onClick={() => addAction("sms")}><MessageSquare size={15} />Add SMS</button>
                      <button type="button" className="add-action-button" onClick={() => addAction("call")}><Phone size={15} />Add Call</button>
                    </div>
                  </section>
                </>
              )}
              <div className="editor-actions"><button type="button" className="secondary-button" onClick={() => { setError(""); setActivePage(templateMode ? "templates" : "workflows"); }}>Cancel</button><button type="submit" className="primary-button" disabled={saving}>{saving ? "Saving..." : templateMode ? <><Plus size={16} />Create template</> : editing ? "Save changes" : <><Plus size={16} />Create workflow</>}</button></div>
            </form>
            )}

            {builderTab === "evaluator" && (
              <div className="evaluator-page">
                <section className="workflow-section evaluator-current-workflow">
                  <div className="section-heading">
                    <div>
                      <h2>Step Evaluator â€” {form.name || "Untitled workflow"}</h2>
                      <p>Test any single step below in isolation. Every test run is logged under Personal â†’ Executions.</p>
                    </div>
                    <button type="button" className="secondary-button" onClick={() => setBuilderTab("editor")}>Back to Editor</button>
                  </div>
                  {form.actions.length === 0 ? (
                    <p className="evaluator-empty">No steps added yet. Add steps in the Editor tab to test them here.</p>
                  ) : (
                    <div className="evaluator-action-list">
                      {form.actions.map((action, index) => (
                        <article className="evaluator-action-card" key={action.clientKey || index}>
                          <span className={`action-card-icon action-card-icon-${action.type}`}><ActionIcon type={action.type} size={16} /></span>
                          <div>
                            <strong>{index + 1}. {actionLabel(action.type)}</strong>
                            <small>
                              {action.type === "email"
                                ? (action.recipientEmail || "Recipient not set")
                                : action.type === "call"
                                  ? (action.recipientPhone || "Phone not set")
                                  : action.type === "http"
                                    ? `${action.httpMethod || "GET"} ${action.httpUrl || "URL not set"}`
                                    : action.type === "delay"
                                      ? `${action.delaySeconds || 5} second wait`
                                      : action.type === "table"
                                        ? `${action.tableOperation || "read"} ${action.tableSlug || "table not set"}`
                                        : action.type === "value"
                                          ? `${action.valueOperation || "set"} ${action.valueKey || "key not set"}`
                                        : action.type === "agent"
                                          ? `${action.agentModel || "default model"} Â· ${(action.agentTools || []).length} tool${(action.agentTools || []).length === 1 ? "" : "s"} Â· ${action.agentMemoryMode === "buffer" ? "buffer memory" : "no memory"}`
                                        : action.type === "condition"
                                          ? `${action.conditionSource || "last_output"} Â· ${action.conditionOperator || "contains"}`
                                          : (action.aiMode || "summarize")}
                            </small>
                          </div>
                          <button type="button" className="secondary-button" onClick={() => openNodeTest(action)}><Play size={13} />Test step</button>
                        </article>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            )}

            {builderTab === "simulate" && <section className="workflow-section personal-card">
              <h2>Workflow Simulation</h2>
              <p>Preview your current draft using sample data. AI, Agent and HTTP outputs come from your mocks. No external actions run or changes are saved.</p>
              <label className="form-label">Trigger input (JSON)
                <textarea rows={4} value={simulationInput} onChange={e => setSimulationInput(e.target.value)} />
              </label>
              <label className="form-label">Mock outputs (JSON)
                <textarea rows={4} value={simulationMocks} onChange={e => setSimulationMocks(e.target.value)} placeholder={'{"0":"URGENT","1":{"status":"ok"}}'} />
                <small>Use zero-based step indexes for AI, Agent and HTTP. HTTP can also use {"{ \"status\": 200, \"body\": \"sample\" }"}.</small>
              </label>
              <ol>{form.actions.map((action, index) => <li key={action.clientKey || index}>{index}: {actionLabel(action.type)}</li>)}</ol>
              <button type="button" className="primary-button" disabled={simulationBusy || !form.actions.length} onClick={runSimulation}>{simulationBusy ? "Simulatingâ€¦" : "Run simulation"}</button>
              {simulationError && <p role="alert">{simulationError}</p>}
              {simulationResult && <div><h3>{simulationResult.status}</h3>
                {simulationResult.steps.map(step => <article className="personal-subcard" key={step.index}>
                  <h4>{step.index + 1}. {actionLabel(step.type)} Â· {step.status}</h4>
                  {step.detail && <p>{step.detail}</p>}
                  <strong>Input</strong><pre style={{ whiteSpace: "pre-wrap" }}>{step.input || "â€”"}</pre>
                  <strong>Output</strong><pre style={{ whiteSpace: "pre-wrap" }}>{step.output || "â€”"}</pre>
                </article>)}
              </div>}
            </section>}
            {builderTab === "executioner" && (
              <div className="executioner-page">
                <section className="workflow-section personal-card">
                  <div className="personal-card-head">
                    <div>
                      <h2>Executioner â€” {form.name || (templateMode ? "Untitled template" : "Untitled workflow")}</h2>
                      <p>{templateMode ? "Templates are reusable blueprints. Use this template to create a workflow, then run it from the Executioner." : editing ? "Run this complete workflow now and review its step-by-step execution history." : "Save this workflow first to run it end-to-end and record workflow execution history."}</p>
                    </div>
                    <div className="executioner-actions">
                      {templateMode ? (
                        <button type="button" className="secondary-button" onClick={() => setBuilderTab("editor")}>Back to Editor</button>
                      ) : !editing ? (
                        <button type="button" className="primary-button" disabled={saving} onClick={() => saveWorkflow(null, "executioner")}>
                          <Plus size={14} />{saving ? "Savingâ€¦" : "Save workflow to run"}
                        </button>
                      ) : (
                        <>
                          <button type="button" className="secondary-button" onClick={() => saveWorkflow(null, "executioner")} disabled={saving}>
                            {saving ? "Savingâ€¦" : "Save latest edits"}
                          </button>
                          <button type="button" className="primary-button" onClick={() => runWorkflowNow(editing)} disabled={runningWorkflowId === editing._id}>
                            <Play size={14} />{runningWorkflowId === editing._id ? "Runningâ€¦" : "Run workflow now"}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                  {editing && !templateMode && (
                    <div className="history-list" style={{ padding: "8px 0 4px" }}>
                      {inlineExecHistory.length === 0 ? (
                        <div className="history-empty">No full workflow runs recorded yet. Click â€œRun workflow nowâ€ above.</div>
                      ) : (
                        inlineExecHistory.map((entry) => (
                          <article className="history-entry" key={entry._id}>
                            <span className={`history-status history-status-${entry.status.toLowerCase()}`}>{entry.status}</span>
                            <div className="history-entry-copy">
                              <strong>
                                {actionLabel(entry.actionType)} Â· {entry.recipient || "Step"}
                                {entry.triggerType ? ` Â· ${entry.triggerType}` : ""}
                                {Number.isFinite(entry.durationMs) && entry.durationMs > 0 ? ` Â· ${entry.durationMs}ms` : ""}
                              </strong>
                              <small>Attempted {formatDateTime(entry.attemptedAt)}</small>
                              {entry.error && <p>{entry.error}</p>}
                              {entry.output && <pre className="ai-output-preview">{entry.output}</pre>}
                              <AgentToolTrace trace={entry.toolTrace} />
                            </div>
                          </article>
                        ))
                      )}
                    </div>
                  )}
                </section>
              </div>
            )}
          </section>}
        </div>
      </main>

      {nodeTestDialog && <NodeTestDialog state={nodeTestDialog} onChange={(changes) => setNodeTestDialog((current) => ({ ...current, ...changes }))} onClose={() => setNodeTestDialog(null)} onRun={executeNodeTest} />}

      {chatWorkflow && <ChatDialog workflow={chatWorkflow} messages={chatMessages} input={chatInput} busy={chatBusy} error={chatError} onInput={setChatInput} onClose={() => { if (!chatBusy) { setChatWorkflow(null); setChatMessages([]); setChatError(""); } }} onSend={sendWorkflowChat} />}

      {workspaceDialogOpen && <div className="modal-backdrop account-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !workspaceSaving) setWorkspaceDialogOpen(false); }}><section className="modal workspace-create-modal" role="dialog" aria-modal="true" aria-labelledby="workspace-create-title"><div className="modal-heading"><div><span className="modal-kicker">WORKSPACE</span><h2 id="workspace-create-title">Create a workspace</h2><p className="modal-description">Workspaces keep different groups of workflows separate.</p></div><button className="icon-button" onClick={() => setWorkspaceDialogOpen(false)} aria-label="Close"><X size={18} /></button></div>{workspaceError && <div className="settings-error" role="alert">{workspaceError}</div>}<form onSubmit={createWorkspace}><label className="form-label">Workspace name<input autoFocus required maxLength={60} value={workspaceName} onChange={(event) => setWorkspaceName(event.target.value)} placeholder="For example, Personal" /></label><p className="workspace-limit-note">You can create up to {maxWorkspaces} workspaces on your account. {ownedWorkspaceCount} currently in use.</p><div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setWorkspaceDialogOpen(false)}>Cancel</button><button className="primary-button" disabled={workspaceSaving || ownedWorkspaceCount >= maxWorkspaces}>{workspaceSaving ? "Creatingâ€¦" : "Create workspace"}</button></div></form></section></div>}

      {workspaceManagerOpen && <div className="modal-backdrop account-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !workspaceActionSaving) setWorkspaceManagerOpen(false); }}><section className="modal workspace-manager-modal" role="dialog" aria-modal="true" aria-labelledby="workspace-manager-title"><div className="modal-heading"><div><span className="modal-kicker">WORKSPACE</span><h2 id="workspace-manager-title">Manage workspaces</h2><p className="modal-description">Rename a workspace or remove one you no longer need.</p></div><button className="icon-button" onClick={() => setWorkspaceManagerOpen(false)} aria-label="Close"><X size={18} /></button></div>{workspaceMessage && <div className="workspace-success" role="status">{workspaceMessage}</div>}{workspaceError && <div className="settings-error" role="alert">{workspaceError}</div>}<div className="workspace-manage-list">{workspaces.filter((workspace) => workspace.isOwner).map((workspace) => <div className="workspace-manage-row" key={workspace.id}><div className="workspace-manage-input"><label className="form-label">Workspace name<input maxLength={60} value={workspaceNames[workspace.id] ?? workspace.name} onChange={(event) => setWorkspaceNames((names) => ({ ...names, [workspace.id]: event.target.value }))} /></label><small>{workspace.workflowCount} workflow{workspace.workflowCount === 1 ? "" : "s"}{workspace.id === activeWorkspace?.id ? " Â· Current workspace" : ""}</small><div className="workspace-bulk-actions"><button className="secondary-button" disabled={workspaceActionSaving} onClick={() => setWorkspaceWorkflowStatus(workspace, "Paused")}>Pause all</button><button className="secondary-button" disabled={workspaceActionSaving} onClick={() => setWorkspaceWorkflowStatus(workspace, "Active")}>Resume all</button></div></div><button className="secondary-button workspace-save-button" disabled={workspaceActionSaving || !(workspaceNames[workspace.id] || "").trim() || (workspaceNames[workspace.id] || "").trim() === workspace.name} onClick={() => renameWorkspace(workspace)}>Save name</button><button className="row-action delete-action workspace-delete-button" disabled={workspaceActionSaving || ownedWorkspaceCount <= 1} onClick={() => requestWorkspaceDelete(workspace)}>Delete</button></div>)}</div><p className="workspace-limit-note">You can have up to {maxWorkspaces} workspaces. Deleting a workspace moves its workflows into another workspace first.</p><div className="modal-actions"><button className="secondary-button" onClick={() => setWorkspaceManagerOpen(false)}>Close</button></div></section></div>}

      {runResult && <div className="modal-backdrop account-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setRunResult(null); }}><section className="modal history-modal" role="dialog" aria-modal="true" aria-labelledby="run-result-title"><div className="modal-heading"><div><span className="modal-kicker">MANUAL RUN</span><h2 id="run-result-title">{runResult.workflowName}</h2><p className="modal-description">{runResult.message}</p></div><button className="icon-button" onClick={() => setRunResult(null)} aria-label="Close run result"><X size={18} /></button></div><div className="history-list">{runResult.results.map((item, index) => <article className="history-entry" key={`${item.actionId || item.type}-${index}`}><span className={`history-status history-status-${item.status.toLowerCase()}`}>{item.status === "Ready" ? "Call ready" : item.status}</span><div className="history-entry-copy"><strong>{actionLabel(item.type)} Â· {item.recipient || "Step"}{Number.isFinite(item.durationMs) ? ` Â· ${item.durationMs}ms` : ""}</strong>{item.error && <p>{item.error}</p>}{item.output && <pre className="ai-output-preview">{item.output}</pre>}<AgentToolTrace trace={item.toolTrace} /></div></article>)}</div>{runResult.summaryOutput && <div className="run-output-actions"><button type="button" className="secondary-button" onClick={() => { navigator.clipboard?.writeText(runResult.summaryOutput); setCopiedOutput(true); }}><Copy size={14} />{copiedOutput ? "Copied output" : "Copy output"}</button></div>}<div className="modal-actions"><button className="primary-button" onClick={() => setRunResult(null)}>Done</button></div></section></div>}

      {historyWorkflow && <div className="modal-backdrop account-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setHistoryWorkflow(null); }}><section className="modal history-modal" role="dialog" aria-modal="true" aria-labelledby="history-title"><div className="modal-heading"><div><span className="modal-kicker">ACTIVITY</span><h2 id="history-title">Run history</h2><p className="modal-description">Recent activity for â€œ{historyWorkflow.name}â€. A call marked opened was handed to your computerâ€™s phone app.</p></div><button className="icon-button" onClick={() => setHistoryWorkflow(null)} aria-label="Close history"><X size={18} /></button></div>{historyLoading ? <div className="history-empty">Loading activityâ€¦</div> : historyItems.length === 0 ? <div className="history-empty">No runs have been recorded for this workflow yet.</div> : <div className="history-list">{historyItems.map((entry) => <article className="history-entry" key={entry._id}><span className={`history-status history-status-${entry.status.toLowerCase()}`}>{entry.status === "Ready" ? "Call ready" : entry.status === "Opened" ? "Call opened" : entry.status}</span><div className="history-entry-copy"><strong>{actionLabel(entry.actionType)} Â· {entry.recipient || "No recipient"}{entry.triggerType === "manual" ? " Â· Manual" : entry.triggerType === "webhook" ? " Â· Webhook" : entry.triggerType === "chat" ? " Â· Chat" : ""}{Number.isFinite(entry.durationMs) && entry.durationMs > 0 ? ` Â· ${entry.durationMs}ms` : ""}</strong><small>{entry.triggerType === "manual" ? "Triggered" : entry.triggerType === "webhook" ? "Webhook" : entry.triggerType === "chat" ? "Chat" : "Scheduled"} {formatDateTime(entry.scheduledFor)} Â· Attempted {formatDateTime(entry.attemptedAt)}</small>{entry.error && <p>{entry.error}</p>}{entry.output && <pre className="ai-output-preview">{entry.output}</pre>}<AgentToolTrace trace={entry.toolTrace} /></div></article>)}</div>}<div className="modal-actions"><button className="secondary-button" onClick={() => setHistoryWorkflow(null)}>Close</button></div></section></div>}

      {workspacePendingDelete && <div className="modal-backdrop account-modal-backdrop workspace-confirm-backdrop"><section className="modal workspace-confirm-modal" role="dialog" aria-modal="true" aria-labelledby="workspace-delete-title"><div className="modal-heading"><div><span className="modal-kicker">DELETE WORKSPACE</span><h2 id="workspace-delete-title">Delete â€œ{workspacePendingDelete.name}â€?</h2><p className="modal-description">Workflows will be moved to the selected workspace. Templates and spreadsheets are moved to a remaining workspace where possible. Spreadsheets without a remaining workspace are deleted. Workspace stored values and invitations are removed.</p></div><button className="icon-button" onClick={() => setWorkspacePendingDelete(null)} aria-label="Close"><X size={18} /></button></div>{workspaceError && <div className="settings-error" role="alert">{workspaceError}</div>}{workspacePendingDelete.workflowCount > 0 && <label className="form-label">Move {workspacePendingDelete.workflowCount} workflow{workspacePendingDelete.workflowCount === 1 ? "" : "s"} to<select value={workspaceDeleteTarget} onChange={(event) => setWorkspaceDeleteTarget(event.target.value)}>{workspaces.filter((workspace) => workspace.isOwner && workspace.id !== workspacePendingDelete.id).map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.name}</option>)}</select></label>}<div className="modal-actions"><button className="secondary-button" disabled={workspaceActionSaving} onClick={() => { setWorkspacePendingDelete(null); setWorkspaceError(""); }}>Cancel</button><button className="primary-button danger-button" disabled={workspaceActionSaving || (workspacePendingDelete.workflowCount > 0 && !workspaceDeleteTarget)} onClick={confirmWorkspaceDelete}>{workspaceActionSaving ? "Deletingâ€¦" : "Delete workspace"}</button></div></section></div>}

      {workflowForTemplate && <div className="modal-backdrop account-modal-backdrop workspace-confirm-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !workflowTemplateBusy) { setWorkflowForTemplate(null); setWorkflowTemplateMessage(""); } }}><section className="modal workflow-confirm-modal" role="dialog" aria-modal="true" aria-labelledby="workflow-template-title"><div className="modal-heading"><div><span className="modal-kicker">USE AS TEMPLATE</span><h2 id="workflow-template-title">Use â€œ{workflowForTemplate.name}â€ as a template?</h2><p className="modal-description">Its current saved configuration will be saved as a reusable template in this workspace. You can create another template after you edit and save the workflow again.</p></div><button className="icon-button" disabled={workflowTemplateBusy} onClick={() => { setWorkflowForTemplate(null); setWorkflowTemplateMessage(""); }} aria-label="Close"><X size={18} /></button></div>{workflowTemplateMessage && <div className="settings-error" role="alert">{workflowTemplateMessage}</div>}<div className="modal-actions"><button className="secondary-button" disabled={workflowTemplateBusy} onClick={() => { setWorkflowForTemplate(null); setWorkflowTemplateMessage(""); }}>Cancel</button><button className="primary-button" disabled={workflowTemplateBusy} onClick={createTemplateFromWorkflow}>{workflowTemplateBusy ? "Creatingâ€¦" : "Create template"}</button></div></section></div>}

      {workflowToMove && <div className="modal-backdrop account-modal-backdrop workspace-confirm-backdrop"><section className="modal workflow-confirm-modal" role="dialog" aria-modal="true" aria-labelledby="workflow-move-title"><div className="modal-heading"><div><span className="modal-kicker">MOVE WORKFLOW</span><h2 id="workflow-move-title">Move â€œ{workflowToMove.name}â€?</h2><p className="modal-description">It will no longer appear in {activeWorkspace?.name}.</p></div><button className="icon-button" onClick={() => setWorkflowToMove(null)} aria-label="Close"><X size={18} /></button></div>{error && <div className="settings-error" role="alert">{error}</div>}<label className="form-label">Move to<select value={moveTargetId} onChange={(event) => setMoveTargetId(event.target.value)}>{workspaces.filter((workspace) => workspace.isOwner && workspace.id !== activeWorkspace?.id).map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.name}</option>)}</select></label><div className="modal-actions"><button className="secondary-button" disabled={workspaceActionSaving} onClick={() => setWorkflowToMove(null)}>Cancel</button><button className="primary-button" disabled={workspaceActionSaving || !moveTargetId} onClick={moveWorkflow}>{workspaceActionSaving ? "Movingâ€¦" : "Move workflow"}</button></div></section></div>}

      {workflowPendingDelete && <div className="modal-backdrop account-modal-backdrop workspace-confirm-backdrop"><section className="modal workflow-confirm-modal" role="dialog" aria-modal="true" aria-labelledby="workflow-delete-title"><div className="modal-heading"><div><span className="modal-kicker">DELETE WORKFLOW</span><h2 id="workflow-delete-title">Delete â€œ{workflowPendingDelete.name}â€?</h2><p className="modal-description">This workflow and its scheduled actions will be permanently removed.</p></div><button className="icon-button" onClick={() => setWorkflowPendingDelete(null)} aria-label="Close"><X size={18} /></button></div>{error && <div className="settings-error" role="alert">{error}</div>}<div className="modal-actions"><button className="secondary-button" onClick={() => setWorkflowPendingDelete(null)}>Cancel</button><button className="primary-button danger-button" onClick={deleteWorkflow}>Delete workflow</button></div></section></div>}

      {accountDialog === "settings" && <div className="modal-backdrop account-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setAccountDialog(""); }}>
        <section className="modal settings-modal" role="dialog" aria-modal="true" aria-labelledby="settings-title">
          <div className="modal-heading"><div><span className="modal-kicker">ACCOUNT</span><h2 id="settings-title">Settings</h2><p className="modal-description">Manage your profile and workspace access.</p></div><button className="icon-button" onClick={() => setAccountDialog("")} aria-label="Close settings"><X size={18} /></button></div>
          <div className="settings-layout">
            <nav className="settings-nav" aria-label="Settings sections">{["Profile", "Appearance", "Security and Data", "Users", "Voice & Knowledge", "Notifications"].map((section) => <button key={section} className={settingsSection === section ? "selected" : ""} onClick={() => { setSettingsSection(section); setSettingsError(""); setSettingsMessage(""); if (section === "Notifications") loadIncomingInvitations(); if (section === "Voice & Knowledge") refreshKnowledgeSection(); }}>{section === "Users" ? "Users (Allowed partners)" : section}</button>)}</nav>
            <div className="settings-content">
              {settingsMessage && <p className="settings-success" role="status">{settingsMessage}</p>}{settingsError && <p className="settings-error" role="alert">{settingsError}</p>}
              {settingsSection === "Profile" && <section><h3>Profile</h3><p className="settings-copy">Update the name shown to collaborators. Your email is used to sign in.</p><form onSubmit={saveProfile}><label className="form-label">Full name<input required maxLength={80} value={profileForm.name} onChange={(event) => setProfileForm({ name: event.target.value })} /></label><label className="form-label">Email address<input value={user.email} readOnly /></label><button className="primary-button" type="submit">Save profile</button></form></section>}
              {settingsSection === "Appearance" && <section className="appearance-settings"><h3>Appearance</h3><p className="settings-copy">Choose the theme used across AutoFlowAI.</p><div className="appearance-options" role="group" aria-label="Color theme">{THEME_OPTIONS.map((option) => <button key={option.id} type="button" className={`appearance-choice ${theme === option.id ? "selected" : ""}`} aria-pressed={theme === option.id} onClick={() => setTheme(option.id)}><span className="theme-swatches" aria-hidden="true">{option.colors.map((color) => <i key={color} style={{ backgroundColor: color }} />)}</span><span className="appearance-choice-copy"><strong>{option.name}</strong><small>{option.note}</small></span></button>)}</div></section>}
              {settingsSection === "Security and Data" && <section><h3>Security and Data</h3><p className="settings-copy">Change your password or download a copy of your account and workflows.</p><form onSubmit={changePassword}><label className="form-label">Current password<input type="password" autoComplete="current-password" required value={passwordForm.currentPassword} onChange={(event) => setPasswordForm({ ...passwordForm, currentPassword: event.target.value })} /></label><label className="form-label">New password<input type="password" minLength={8} maxLength={128} autoComplete="new-password" required value={passwordForm.newPassword} onChange={(event) => setPasswordForm({ ...passwordForm, newPassword: event.target.value })} /></label><label className="form-label">Confirm new password<input type="password" minLength={8} maxLength={128} autoComplete="new-password" required value={passwordForm.confirmPassword} onChange={(event) => setPasswordForm({ ...passwordForm, confirmPassword: event.target.value })} /></label><button className="primary-button" type="submit">Change password</button></form><div className="settings-data-export"><div><strong>Export your data</strong><p>Download your account details and workflows as a JSON file.</p></div><button className="secondary-button" onClick={exportData}>Download data</button></div></section>}
              {settingsSection === "Users" && <section><h3>Users (Allowed partners)</h3><p className="settings-copy">Access is granted to one workspace at a time. Members can view its canvas; admins can edit and manage access.</p>{accessAccounts.length > 1 && <label className="form-label">Manage access for<select value={accessOwnerId} onChange={(event) => { setAccessOwnerId(event.target.value); setAccessWorkspaceId(""); loadPartners(event.target.value, ""); }} >{accessAccounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label>}<label className="form-label">Workspace<select value={accessWorkspaceId || accessWorkspaces[0]?.id || ""} onChange={(event) => { setAccessWorkspaceId(event.target.value); loadPartners(accessOwnerId, event.target.value); }} disabled={!accessWorkspaces.length}>{accessWorkspaces.map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.name}</option>)}</select></label><form className="partner-invite-form" onSubmit={invitePartner}><label className="form-label">Email address<input type="email" required maxLength={254} value={partnerForm.email} onChange={(event) => setPartnerForm({ ...partnerForm, email: event.target.value })} placeholder="person@example.com" /></label><label className="form-label">Role<select value={partnerForm.role} onChange={(event) => setPartnerForm({ ...partnerForm, role: event.target.value })}><option value="member">Member â€” view workflow canvas</option><option value="admin">Admin â€” edit and manage access</option></select></label><button className="primary-button" disabled={partnerLoading || !accessWorkspaceId}>{partnerLoading ? "Sendingâ€¦" : "Send invitation"}</button></form><div className="partner-list"><h4>People with access</h4>{partners.length === 0 && <p className="settings-empty">No partners yet.</p>}{partners.map((partner) => <div className="partner-row" key={partner.id}><div><strong>{partner.name}</strong><small>{partner.email}</small></div><select aria-label={`Role for ${partner.name}`} value={partner.role} onChange={(event) => updatePartner(partner, event.target.value)}><option value="member">Member</option><option value="admin">Admin</option></select><button className="row-action delete-action" onClick={() => removePartner(partner)}>Remove</button></div>)}</div>{pendingInvites.length > 0 && <div className="partner-list"><h4>Pending invitations</h4>{pendingInvites.map((invite) => <div className="partner-row" key={invite._id}><div><strong>{invite.email}</strong><small>{invite.role} Â· expires {formatDate(invite.expiresAt)}</small></div><button className="row-action delete-action" onClick={() => cancelInvite(invite)}>Cancel</button></div>)}</div>}<p className="settings-footnote">Invitation email requires SMTP to be configured in the backend.</p></section>}
              {settingsSection === "Voice & Knowledge" && <section className="knowledge-settings">
                <h3>Voice &amp; Knowledge</h3>
                <p className="settings-copy">Give the AutoFlowAI voice assistant local documents to answer from. Answers stay limited to the selected knowledge base, and nothing leaves this machine.</p>
                {knowledgeMessage && <p className="settings-success" role="status">{knowledgeMessage}</p>}
                {knowledgeError && <p className="settings-error" role="alert">{knowledgeError}</p>}
                <form className="knowledge-create-form" onSubmit={createKnowledgeBase}>
                  <label className="form-label">New knowledge base<input required maxLength={80} value={knowledgeForm.name} onChange={(event) => setKnowledgeForm({ ...knowledgeForm, name: event.target.value })} placeholder="Product FAQ" /></label>
                  <label className="form-label">Description <small>OPTIONAL</small><input maxLength={300} value={knowledgeForm.description} onChange={(event) => setKnowledgeForm({ ...knowledgeForm, description: event.target.value })} placeholder="What this knowledge base covers" /></label>
                  <button className="primary-button" type="submit" disabled={knowledgeBusy || !knowledgeForm.name.trim()}>Create knowledge base</button>
                </form>
                {knowledgeBases.length === 0 ? <p className="settings-empty">No knowledge bases yet. Create one, then upload files or paste text.</p> : <>
                  <div className="knowledge-base-bar">
                    <label className="form-label">Knowledge base<select value={knowledgeBaseId} onChange={(event) => { const id = event.target.value; setKnowledgeBaseId(id); setKnowledgeQueryResult(null); setKnowledgeMessage(""); setKnowledgeError(""); loadKnowledgeDocuments(id); }}>{knowledgeBases.map((base) => <option key={base.id} value={base.id}>{base.name} Â· {base.document_count} document{base.document_count === 1 ? "" : "s"}</option>)}</select></label>
                    <button className="secondary-button knowledge-delete-button" type="button" disabled={knowledgeBusy || !knowledgeBases.some((base) => String(base.id) === String(knowledgeBaseId))} onClick={() => deleteKnowledgeBase(knowledgeBases.find((base) => String(base.id) === String(knowledgeBaseId)))}>Delete base</button>
                  </div>
                  <div className="knowledge-upload-row">
                    <label className={`secondary-button knowledge-upload-button ${knowledgeBusy ? "disabled" : ""}`}>Upload file<input type="file" accept=".txt,.md,.markdown,.pdf,.csv,.json,.faq" onChange={uploadKnowledgeFile} disabled={knowledgeBusy || !knowledgeBaseId} /></label>
                    <small className="field-hint">TXT, MD, PDF, CSV, JSON, or FAQ files up to 10 MB. PDFs need selectable text.</small>
                  </div>
                  <div className="partner-list knowledge-documents">
                    <h4>Documents</h4>
                    {knowledgeDocuments.length === 0 ? <p className="settings-empty">No documents in this knowledge base yet.</p> : knowledgeDocuments.map((document) => <div className="partner-row" key={document.id}><div><strong>{document.title || document.filename}</strong><small>{document.filename} Â· {document.chunk_count} chunk{document.chunk_count === 1 ? "" : "s"}</small></div><button className="row-action delete-action" type="button" disabled={knowledgeBusy} onClick={() => deleteKnowledgeDocument(document)}>Remove</button></div>)}
                  </div>
                  <form className="knowledge-text-form" onSubmit={addKnowledgeText}>
                    <h4>Add text directly</h4>
                    <label className="form-label">Title <small>OPTIONAL</small><input maxLength={200} value={knowledgeTextForm.title} onChange={(event) => setKnowledgeTextForm({ ...knowledgeTextForm, title: event.target.value })} placeholder="Refund policy" /></label>
                    <label className="form-label">Content<textarea rows={4} required maxLength={500000} value={knowledgeTextForm.content} onChange={(event) => setKnowledgeTextForm({ ...knowledgeTextForm, content: event.target.value })} placeholder="Paste FAQs, policies, or notes the assistant may answer from." /></label>
                    <button className="secondary-button" type="submit" disabled={knowledgeBusy || !knowledgeTextForm.content.trim()}>Add text</button>
                  </form>
                  <form className="knowledge-query-form" onSubmit={testKnowledgeQuery}>
                    <h4>Test retrieval</h4>
                    <div className="knowledge-query-row">
                      <label className="form-label">Question<input maxLength={500} value={knowledgeQuery} onChange={(event) => setKnowledgeQuery(event.target.value)} placeholder="What is the refund policy?" /></label>
                      <button className="secondary-button" type="submit" disabled={knowledgeQueryBusy || !knowledgeQuery.trim() || !knowledgeBaseId}>{knowledgeQueryBusy ? "Searchingâ€¦" : "Search"}</button>
                    </div>
                    {knowledgeQueryResult && <div className="knowledge-query-result"><strong>{knowledgeQueryResult.results?.length ? `${knowledgeQueryResult.results.length} matching chunk${knowledgeQueryResult.results.length === 1 ? "" : "s"}` : "No matching context"}</strong>{knowledgeQueryResult.context ? <pre>{knowledgeQueryResult.context}</pre> : <p>Nothing in this knowledge base matched. The voice assistant will say it does not know instead of guessing.</p>}</div>}
                  </form>
                </>}
                <p className="settings-footnote">In a workflow Phone Call step, choose a knowledge base under â€œKnowledge baseâ€ to ground that call. The voice agent only answers from retrieved excerpts.</p>
              </section>}
              {settingsSection === "Notifications" && <section>
                <h3>Notifications</h3>
                <p className="settings-copy">Review collaboration invitations sent to your account.</p>
                <div className="invitation-inbox">
                  <div className="invitation-inbox-heading"><h4>Invitations</h4><button className="inbox-refresh" onClick={loadIncomingInvitations}>Refresh</button></div>
                  {invitationLoading ? <p className="settings-empty">Checking for invitationsâ€¦</p> : incomingInvitations.length === 0 ? <p className="settings-empty">You have no pending invitations.</p> : incomingInvitations.map((invitation) => <article className="inbox-invitation" key={invitation.id}><div className="inbox-invitation-copy"><strong>{invitation.ownerName} invited you</strong><span>{invitation.ownerEmail}</span><p>Workspace: <b>{invitation.workspaceName}</b> Â· Role: <b>{invitation.role}</b> Â· Expires {formatDate(invitation.expiresAt)}</p><small>{invitation.role === "member" ? "You can view the workflow canvas in this workspace." : "You can edit workflows and manage access in this workspace."}</small></div><div className="inbox-invitation-actions"><button className="secondary-button invitation-reject" onClick={() => respondToInvitation(invitation, "reject")}>Reject</button><button className="primary-button" onClick={() => respondToInvitation(invitation, "accept")}>Accept</button></div></article>)}
                </div>
                <div className="blocked-invitations">
                  <div><h4>Rejected invitations</h4><p>Unblock a sender to let them invite you again before the seven-day cooldown ends.</p></div>
                  {blockedInvitations.length === 0 ? <p className="settings-empty">You have no active invitation cooldowns.</p> : blockedInvitations.map((invitation) => <article className="blocked-invitation" key={invitation.id}><div><strong>{invitation.ownerName}</strong><small>{invitation.ownerEmail}</small><small>Cooldown ends {formatDateTime(invitation.cooldownUntil)}</small></div><button className="secondary-button" onClick={() => unblockInvitation(invitation)}>Unblock sender</button></article>)}
                </div>
                <label className="setting-toggle"><span><strong>Invitation update emails</strong><small>Email me when a collaborator accepts my invitation.</small></span><input type="checkbox" checked={user.notificationPreferences?.inviteUpdates !== false} onChange={(event) => updateInviteNotifications(event.target.checked)} /></label>
                <p className="settings-footnote">Workflow email and call actions are controlled separately in each workflow.</p>
              </section>}
            </div>
          </div>
          <div className="modal-actions"><button className="secondary-button" onClick={() => setAccountDialog("")}>Close</button></div>
        </section>
      </div>}

      {accountDialog === "help" && <div className="modal-backdrop account-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setAccountDialog(""); }}><section className="modal help-modal" role="dialog" aria-modal="true" aria-labelledby="help-title"><div className="modal-heading"><div><span className="modal-kicker">SUPPORT</span><h2 id="help-title">Help</h2><p className="modal-description">Quick reference for using AutoFlowAI.</p></div><button className="icon-button" onClick={() => setAccountDialog("")} aria-label="Close help"><X size={18} /></button></div><div className="help-sections"><section><h3>Editor, Evaluator, Executioner</h3><p>Build and save a workflow in Editor. Test individual configured steps in Evaluator. Run a complete saved workflow and inspect its history in Executioner.</p></section><section><h3>Repeat schedules</h3><p>Choose daily, weekly, or monthly repeats. The schedule follows the timezone shown beside the run time.</p></section><section><h3>Run history and copies</h3><p>Open a workflowâ€™s More menu to view run history or duplicate it. Copies start paused without a run time so you can review them first.</p></section><section><h3>Email actions</h3><p>Emails are sent by the backend. SMTP credentials must be configured in the backend environment. A step test sends a real test email.</p></section><section><h3>Phone actions</h3><p>Phone actions use the Windows phone app handler. Testing prepares a link for you to open; the call itself still requires confirmation.</p></section><section><h3>HTTP and AI tests</h3><p>AI tests use your configured provider. HTTP tests send a real request; a non-GET request may change data at the target service.</p></section><section><h3>Shared access</h3><p>Invite collaborators from Settings â†’ Users. Members can view shared workflows, and admins can edit them.</p></section></div><div className="modal-actions"><button className="secondary-button" onClick={() => setAccountDialog("")}>Close</button></div></section></div>}

      {accountDialog === "logout" && <div className="modal-backdrop account-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setAccountDialog(""); }}><section className="modal logout-modal" role="dialog" aria-modal="true" aria-labelledby="logout-title"><div className="modal-heading"><div><span className="modal-kicker">ACCOUNT</span><h2 id="logout-title">Log out?</h2><p className="modal-description">Youâ€™ll need to sign in again to access your workflows.</p></div><button className="icon-button" onClick={() => setAccountDialog("")} aria-label="Close"><X size={18} /></button></div><div className="modal-actions"><button className="secondary-button" onClick={() => setAccountDialog("")}>Cancel</button><button className="primary-button logout-confirm" onClick={signOut}>Log out</button></div></section></div>}

    </div>
  );
}

function NodeTestDialog({ state, onChange, onClose, onRun }) {
  const action = state.action;
  const label = actionLabel(action.type);
  const runLabel = action.type === "email" && action.recipientFileName ? "Validate recipient list"
    : action.type === "email" ? "Send test email"
    : action.type === "sms" ? "Send test SMS"
    : action.type === "call" ? "Prepare call test"
      : action.type === "http" ? "Send test request"
        : action.type === "agent" ? "Test agent"
        : action.type === "delay" ? "Run delay test"
          : "Test this step";

  return (
    <div className="modal-backdrop account-modal-backdrop node-test-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !state.busy) onClose(); }}>
      <section className="modal node-test-modal" role="dialog" aria-modal="true" aria-labelledby="node-test-title">
        <div className="modal-heading"><div><span className="modal-kicker">EVALUATOR Â· STEP TEST</span><h2 id="node-test-title">Test {label}</h2><p className="modal-description">This runs only this step with its current settings. It does not run the rest of the workflow.</p></div><button type="button" className="icon-button" onClick={onClose} disabled={state.busy} aria-label="Close test dialog"><X size={18} /></button></div>
        {action.type === "email" && action.recipientFileName && <div className="node-test-notice">This checks the uploaded file and the email address format only. It will not send any messages. Address format checks cannot guarantee that a mailbox exists or accepts email.</div>}
        {action.type === "email" && !action.recipientFileName && <div className="node-test-notice">This sends a real email to <strong>{action.recipientEmail || "the configured recipient"}</strong>.{action.forceSend ? " Force send is on, so missing message or subject variables will be sent as blank text." : " Missing variables will stop the test email from sending."}</div>}
        {action.type === "sms" && <div className="node-test-notice">This sends a real SMS to <strong>{action.recipientPhone || "the configured recipient"}</strong> through MSG91. Provider credits will be used, and the provider template must already be approved.</div>}
        {action.type === "http" && <div className="node-test-notice">This sends a real {action.httpMethod || "GET"} request to the configured endpoint. Non-GET requests may change data there.</div>}
        {action.type === "ai" && <div className="node-test-notice">This sends the configured input to your selected AI provider. Provider usage may count toward its API limits or charges.</div>}
        {action.type === "agent" && <div className="node-test-notice">This runs the Agent with its configured tools. It may call the AI provider and external or workspace tools, which can change data. Buffer memory is not saved during a step test.</div>}
        {action.type === "call" && <div className="node-test-notice">This test validates the phone number without placing a call. Real calls require a configured LiveKit SIP trunk.</div>}
        {action.type === "delay" && <div className="node-test-notice">This test waits for the configured delay, up to five minutes.</div>}
        {action.type === "table" && action.tableOperation !== "read" && <div className="node-test-notice">This previews the row(s) that would be appended. Testing does not change your Data Table.</div>}
        {action.type === "value" && action.valueOperation !== "get" && <div className="node-test-notice">This previews the stored-value change. Testing does not change workspace data.</div>}
        <label className="form-label node-test-input-label">Sample previous-step output / trigger input<textarea rows={4} maxLength={15000} value={state.sampleInput} onChange={(event) => onChange({ sampleInput: event.target.value, result: null, error: "" })} placeholder="Enter sample data for this step" /></label>
        {state.error && <div className="settings-error" role="alert">{state.error}</div>}
        {state.result && <div className={`node-test-result ${state.result.status === "Warning" ? "node-test-result-warning" : ""}`} role="status"><div className="node-test-result-heading"><strong>{state.result.status}</strong><small>{Number.isFinite(state.result.durationMs) ? `${state.result.durationMs} ms Â· ` : ""}test only</small></div><AssistantMessageContent content={state.result.output} /><AgentToolTrace trace={state.result.toolTrace} />{state.result.launchUrl && <a className="primary-button node-test-launch" href={state.result.launchUrl}><Phone size={14} />Open phone app</a>}</div>}
        <div className="modal-actions"><button type="button" className="secondary-button" onClick={onClose} disabled={state.busy}>Close</button><button type="button" className="primary-button" onClick={onRun} disabled={state.busy}>{state.busy ? "Testingâ€¦" : runLabel}</button></div>
      </section>
    </div>
  );
}

function ChatDialog({ workflow, messages, input, busy, error, onInput, onClose, onSend }) {
  return (
    <div className="modal-backdrop account-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <section className="modal chat-modal" role="dialog" aria-modal="true" aria-labelledby="chat-title">
        <div className="modal-heading">
          <div>
            <span className="modal-kicker">WORKFLOW CHAT</span>
            <h2 id="chat-title">{workflow.name}</h2>
            <p className="modal-description">Send a message to this workflowâ€™s On Chat Message Received trigger.</p>
          </div>
          <button type="button" className="icon-button" onClick={onClose} disabled={busy} aria-label="Close chat"><X size={18} /></button>
        </div>
        {workflow.status !== "Active" && <div className="node-test-notice">This workflow is paused. Activate it to receive chat messages.</div>}
        <div className="chat-window" aria-live="polite">
          {messages.length === 0 ? (
            <div className="chat-empty">Send a message to start the conversation. Each message runs the workflow and returns its final output.</div>
          ) : messages.map((item, index) => (
            <article key={`${item.role}-${index}`} className={`chat-message chat-message-${item.role}`}>
              <span className="chat-message-role">{item.role === "user" ? "You" : "Workflow"}</span>
              {item.role === "assistant"
                ? <><AssistantMessageContent content={item.content} /><AgentToolTrace trace={item.results?.flatMap((result) => result.toolTrace || [])} /></>
                : <p>{item.content}</p>}
            </article>
          ))}
          {busy && <div className="chat-thinking">Workflow is runningâ€¦</div>}
        </div>
        {error && <div className="settings-error" role="alert">{error}</div>}
        <form className="chat-composer" onSubmit={onSend}>
          <textarea
            rows={2}
            maxLength={2000}
            value={input}
            onChange={(event) => onInput(event.target.value)}
            placeholder="Type a messageâ€¦"
            disabled={busy}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                onSend();
              }
            }}
          />
          <button type="submit" className="primary-button" disabled={busy || !input.trim()}>{busy ? "Sendingâ€¦" : "Send"}</button>
        </form>
      </section>
    </div>
  );
}

function AgentToolTrace({ trace }) {
  if (!Array.isArray(trace) || trace.length === 0) return null;
  const formatText = (value) => {
    const text = typeof value === "string" ? value : JSON.stringify(value);
    return text.length > 600 ? `${text.slice(0, 600)}â€¦` : text;
  };
  return (
    <details className="agent-trace">
      <summary>Tool calls ({trace.length})</summary>
      <ul>
        {trace.map((call, index) => (
          <li key={`${call.tool || "tool"}-${index}`}>
            <div className="agent-trace-head">
              <strong>{call.tool || "Tool"}</strong>
              <span className={call.ok ? "agent-trace-ok" : "agent-trace-fail"}>{call.ok ? "Completed" : "Failed"}</span>
              {Number.isFinite(call.durationMs) && <small>{call.durationMs}ms</small>}
            </div>
            {call.arguments && <code>{formatText(call.arguments)}</code>}
            {(call.error || call.result) && <p>{formatText(call.error || call.result)}</p>}
          </li>
        ))}
      </ul>
    </details>
  );
}

function parseDisplayDate(date) {
  if (!date) return null;
  const parsed = new Date(date);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

function formatDate(date) {
  const parsed = parseDisplayDate(date);
  if (!parsed) return date ? "â€”" : "Just now";
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(parsed);
}

function formatDateTime(date) {
  const parsed = parseDisplayDate(date);
  if (!parsed) return "â€”";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(parsed);
}

function toLocalDateTime(date) {
  const target = parseDisplayDate(date);
  if (!target) return "";
  const localDate = new Date(target.getTime() - target.getTimezoneOffset() * 60000);
  return localDate.toISOString().slice(0, 16);
}

export default App;
