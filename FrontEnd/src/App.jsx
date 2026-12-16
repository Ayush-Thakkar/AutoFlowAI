import { useEffect, useMemo, useState } from "react";
import axios from "axios";
import logo from "../Logo.png";
import WorkflowCanvas from "./components/WorkflowCanvas.jsx";
import AssistantMessageContent from "./components/AssistantMessageContent.jsx";
import LandingPage, { AuthBackButton } from "./components/LandingPage.jsx";
import { WORKFLOW_TEMPLATES, buildGraphFromForm, defaultActionData, extractOrderedActions, serializeAction } from "./utils/workflowGraph.js";
import {
  Activity,
  ArrowDownUp,
  Bell,
  Bot,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Clock3,
  Command,
  Copy,
  GitBranch,
  Globe,
  Hourglass,
  LogOut,
  Mail,
  MoreHorizontal,
  Play,
  Plus,
  Phone,
  Search,
  Settings,
  Sparkles,
  Trash2,
  Webhook,
  Workflow as WorkflowIcon,
  X,
} from "lucide-react";

const apiBaseUrl = (import.meta.env.VITE_API_URL || "http://localhost:5000/api").replace(/\/$/, "");
const api = axios.create({
  baseURL: apiBaseUrl,
  withCredentials: true,
});

const browserTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
const emptyForm = { name: "", description: "", category: "General", tagsText: "", status: "Active", triggerMode: "manual", triggerAt: "", recurrence: "once", timeZone: browserTimeZone, actions: [], visualGraph: { nodes: [], edges: [] } };
const THEME_OPTIONS = [
  { id: "light", name: "Light", note: "Clean and bright", colors: ["#ffffff", "#f0efff", "#6558d0"] },
  { id: "dark", name: "Dark", note: "Cool charcoal", colors: ["#11151d", "#252c38", "#8c80f0"] },
  { id: "coffee", name: "Coffee", note: "Roast, cream, copper", colors: ["#241a15", "#f0dfc8", "#c38450"] },
  { id: "olive", name: "Olive", note: "Olive, soft white, yellow", colors: ["#263128", "#edf0e6", "#d8c85a"] },
  { id: "orange", name: "Orange", note: "White, orange, ink", colors: ["#ffffff", "#f07832", "#29211b"] },
];

function actionLabel(type) {
  if (type === "email") return "Email";
  if (type === "call") return "Call";
  if (type === "ai") return "AI";
  if (type === "http") return "HTTP";
  if (type === "condition") return "Filter";
  if (type === "delay") return "Delay";
  return type;
}

function ActionIcon({ type, size = 11 }) {
  if (type === "email") return <Mail size={size} />;
  if (type === "call") return <Phone size={size} />;
  if (type === "ai") return <Sparkles size={size} />;
  if (type === "http") return <Globe size={size} />;
  if (type === "condition") return <GitBranch size={size} />;
  if (type === "delay") return <Hourglass size={size} />;
  return <WorkflowIcon size={size} />;
}

function friendlyError(error) {
  return error.response?.data?.message || "Could not reach the backend. Check that the API and MongoDB are running.";
}

function getProfileName(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length > 1) return `${parts[0]} ${parts[parts.length - 1]}`;
  return parts[0] || "Account";
}

function App() {
  const [user, setUser] = useState(null);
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
  const [assistantMessages, setAssistantMessages] = useState([{ role: "assistant", content: "Hi! I can help you check your workflows or prepare a paused draft. What would you like to do?" }]);
  const [assistantInput, setAssistantInput] = useState("");
  const [assistantBusy, setAssistantBusy] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [accountDialog, setAccountDialog] = useState("");
  const [settingsSection, setSettingsSection] = useState("Profile");
  const [settingsMessage, setSettingsMessage] = useState("");
  const [settingsError, setSettingsError] = useState("");
  const [profileForm, setProfileForm] = useState({ name: "" });
  const [passwordForm, setPasswordForm] = useState({ currentPassword: "", newPassword: "", confirmPassword: "" });
  const [partners, setPartners] = useState([]);
  const [pendingInvites, setPendingInvites] = useState([]);
  const [accessAccounts, setAccessAccounts] = useState([]);
  const [accessOwnerId, setAccessOwnerId] = useState("");
  const [partnerForm, setPartnerForm] = useState({ email: "", role: "member" });
  const [partnerLoading, setPartnerLoading] = useState(false);
  const [incomingInvitations, setIncomingInvitations] = useState([]);
  const [blockedInvitations, setBlockedInvitations] = useState([]);
  const [invitationLoading, setInvitationLoading] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [builderMode, setBuilderMode] = useState("visual");
  const [canvasNodes, setCanvasNodes] = useState([]);
  const [canvasEdges, setCanvasEdges] = useState([]);
  const [selectedNodeId, setSelectedNodeId] = useState("trigger");
  const [runningWorkflowId, setRunningWorkflowId] = useState(null);
  const [runResult, setRunResult] = useState(null);
  const [copiedOutput, setCopiedOutput] = useState(false);
  const [saving, setSaving] = useState(false);
  const [theme, setTheme] = useState(() => localStorage.getItem("autoflow-theme") || "light");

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
    if (!workspaceId) {
      setWorkflows([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const { data } = await api.get("/workflows", { params: { workspaceId } });
      setWorkflows(data);
    } catch (requestError) {
      if (requestError.response?.status === 401) {
        setUser(null);
        setAuthMode("login");
        setWorkflows([]);
      }
      setError(friendlyError(requestError));
      if (!requestError.response || requestError.response.status >= 500) {
      }
    } finally {
      setLoading(false);
    }
  }

  async function loadWorkspaces(preferredId = localStorage.getItem("autoflow-workspace")) {
    setError("");
    try {
      const { data } = await api.get("/workspaces");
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
        await loadWorkflows(selected.id);
      } else {
        localStorage.removeItem("autoflow-workspace");
        setWorkflows([]);
      }
      return selected;
    } catch (requestError) {
      setError(friendlyError(requestError));
      return null;
    }
  }

  async function selectWorkspace(workspace) {
    setWorkspaceMenuOpen(false);
    setActiveWorkspace(workspace);
    localStorage.setItem("autoflow-workspace", workspace.id);
    setActivePage("workflows");
    setAssistantMessages([{ role: "assistant", content: "Hi! I can help you check your workflows or prepare a paused draft. What would you like to do?" }]);
    setEditing(null);
    setSearch("");
    setStatusFilter("all");
    setCategoryFilter("all");
    await loadWorkflows(workspace.id);
  }

  async function createWorkspace(event) {
    event.preventDefault();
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
    } finally { setWorkspaceSaving(false); }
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
    if (!name || name === workspace.name) return;
    setWorkspaceActionSaving(true);
    setWorkspaceError("");
    setWorkspaceMessage("");
    try {
      await api.patch(`/workspaces/${workspace.id}`, { name });
      setWorkspaceNames((current) => ({ ...current, [workspace.id]: name }));
      setWorkspaceMessage(`Renamed workspace to “${name}”.`);
      await loadWorkspaces(activeWorkspace?.id);
    } catch (requestError) { setWorkspaceError(friendlyError(requestError)); }
    finally { setWorkspaceActionSaving(false); }
  }

  function requestWorkspaceDelete(workspace) {
    const target = workspaces.find((item) => item.isOwner && item.id !== workspace.id);
    setWorkspaceDeleteTarget(target?.id || "");
    setWorkspacePendingDelete(workspace);
    setWorkspaceError("");
  }

  async function confirmWorkspaceDelete() {
    if (!workspacePendingDelete) return;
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
    finally { setWorkspaceActionSaving(false); }
  }

  function openMoveWorkflow(workflow) {
    const destinations = workspaces.filter((workspace) => workspace.isOwner && workspace.id !== activeWorkspace?.id);
    if (!destinations.length) return;
    setError("");
    setWorkflowToMove(workflow);
    setMoveTargetId(destinations[0].id);
  }

  async function moveWorkflow() {
    if (!workflowToMove || !moveTargetId) return;
    setWorkspaceActionSaving(true);
    setError("");
    try {
      await api.patch(`/workflows/${workflowToMove._id}/workspace`, { workspaceId: moveTargetId });
      setWorkflows((items) => items.filter((item) => item._id !== workflowToMove._id));
      setWorkflowToMove(null);
    } catch (requestError) { setError(friendlyError(requestError)); }
    finally { setWorkspaceActionSaving(false); }
  }

  useEffect(() => {
    let cancelled = false;
    api.get("/auth/me")
      .then(async ({ data: session }) => {
        if (!cancelled) {
          setUser(session.user);
          setAuthMode("login");
          await loadWorkspaces();
          if (!cancelled) await loadIncomingInvitations();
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

  async function submitAuth(event) {
    event.preventDefault();
    setError("");
    if (authMode === "signup" && authForm.password !== authForm.confirmPassword) {
      setError("The passwords do not match.");
      return;
    }

    setAuthSaving(true);
    try {
      const endpoint = authMode === "signup" ? "/auth/signup" : "/auth/login";
      const { data } = await api.post(endpoint, {
        ...(authMode === "signup" ? { name: authForm.name } : {}),
        email: authForm.email,
        password: authForm.password,
      });
      setUser(data.user);
      setAssistantMessages([{ role: "assistant", content: "Hi! I can help you check your workflows or prepare a paused draft. What would you like to do?" }]);
      setAuthForm({ name: "", email: "", password: "", confirmPassword: "" });
      setAuthMode("login");
      await loadWorkspaces();
      await loadIncomingInvitations();
    } catch (requestError) {
      if (requestError.response?.status === 401) {
        setUser(null);
        setAuthMode("login");
        setWorkflows([]);
      }
      setError(friendlyError(requestError));
    } finally {
      setAuthSaving(false);
    }
  }

  async function signOut() {
    try {
      await api.post("/auth/logout");
    } catch {
    } finally {
      setUser(null);
      setAssistantMessages([{ role: "assistant", content: "Hi! I can help you check your workflows or prepare a paused draft. What would you like to do?" }]);
      setWorkflows([]);
      setWorkspaces([]);
      setActiveWorkspace(null);
      localStorage.removeItem("autoflow-workspace");
      setIncomingInvitations([]);
      setForm(emptyForm);
      setEditing(null);
      setActivePage("workflows");
      setAuthMode("login");
      setPublicView("landing");
      setAuthForm({ name: "", email: "", password: "", confirmPassword: "" });
      setProfileMenuOpen(false);
      setAccountDialog("");
      setError("");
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
      loadPartners(user?.id || "");
      loadIncomingInvitations();
    }
  }

  function openNotifications() {
    openAccountDialog("settings");
    setSettingsSection("Notifications");
  }

  async function loadPartners(ownerId = accessOwnerId || user?.id) {
    try {
      const { data } = await api.get("/auth/partners", { params: ownerId ? { ownerId } : {} });
      setPartners(data.partners || []);
      setPendingInvites(data.pending || []);
      setAccessAccounts(data.accessAccounts || []);
    } catch (requestError) { setSettingsError(friendlyError(requestError)); }
  }

  async function loadIncomingInvitations() {
    setInvitationLoading(true);
    setSettingsError("");
    try {
      const [incoming, blocked] = await Promise.all([
        api.get("/auth/invitations"),
        api.get("/auth/invitations/blocked"),
      ]);
      setIncomingInvitations(incoming.data);
      setBlockedInvitations(blocked.data);
      return incoming.data;
    } catch (requestError) {
      setSettingsError(friendlyError(requestError));
      return [];
    } finally { setInvitationLoading(false); }
  }

  async function respondToInvitation(invitation, response) {
    setSettingsError("");
    setSettingsMessage("");
    try {
      const { data } = await api.post(`/auth/invitations/${invitation.id}/${response}`);
      setSettingsMessage(data.message);
      await loadIncomingInvitations();
      if (response === "accept") await loadWorkspaces(data.ownerId);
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
    try {
      const { data } = await api.patch("/auth/profile", profileForm);
      setUser((current) => ({ ...current, ...data.user }));
      setSettingsMessage("Profile updated.");
      setSettingsError("");
    } catch (requestError) { setSettingsError(friendlyError(requestError)); }
  }

  async function changePassword(event) {
    event.preventDefault();
    if (passwordForm.newPassword !== passwordForm.confirmPassword) return setSettingsError("The new passwords do not match.");
    try {
      const { data } = await api.patch("/auth/password", passwordForm);
      setPasswordForm({ currentPassword: "", newPassword: "", confirmPassword: "" });
      setSettingsMessage(data.message);
      setSettingsError("");
    } catch (requestError) { setSettingsError(friendlyError(requestError)); }
  }

  async function invitePartner(event) {
    event.preventDefault();
    setPartnerLoading(true);
    setSettingsError("");
    try {
      const { data } = await api.post("/auth/partners/invites", { ...partnerForm, ownerId: accessOwnerId });
      setSettingsMessage(data.message);
      setPartnerForm({ email: "", role: "member" });
      await loadPartners();
    } catch (requestError) { setSettingsError(friendlyError(requestError)); }
    finally { setPartnerLoading(false); }
  }

  async function updatePartner(partner, role) {
    try { await api.patch(`/auth/partners/${partner.id}`, { role }, { params: { ownerId: accessOwnerId } }); await loadPartners(); setSettingsMessage("Partner access updated."); }
    catch (requestError) { setSettingsError(friendlyError(requestError)); }
  }

  async function removePartner(partner) {
    try { await api.delete(`/auth/partners/${partner.id}`, { params: { ownerId: accessOwnerId } }); await loadPartners(); setSettingsMessage("Partner access removed."); }
    catch (requestError) { setSettingsError(friendlyError(requestError)); }
  }

  async function cancelInvite(invite) {
    try { await api.delete(`/auth/partners/invites/${invite._id}`, { params: { ownerId: accessOwnerId } }); await loadPartners(); setSettingsMessage("Invitation cancelled."); }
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

  const workflowCategories = [...new Set(workflows.map((workflow) => workflow.category || "General"))].sort((a, b) => a.localeCompare(b));

  function openCreate() {
    if (!activeWorkspace?.isOwner) {
      setError("You can create workflows in your own workspaces. Shared workspaces are read-only here.");
      return;
    }
    setEditing(null);
    setForm(emptyForm);
    const initialGraph = buildGraphFromForm(emptyForm);
    setCanvasNodes(initialGraph.nodes);
    setCanvasEdges(initialGraph.edges);
    setSelectedNodeId(null);
    setBuilderMode("visual");
    setError("");
    setActivePage("create");
  }

  function openEdit(workflow) {
    setError("");
    setEditing(workflow);
    const existingActions = workflow.actions?.length
      ? workflow.actions.map((action) => ({
        clientKey: crypto.randomUUID(),
        ...serializeAction(action),
      }))
      : workflow.notificationEmail ? [{
        clientKey: crypto.randomUUID(),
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
      actions: existingActions,
      visualGraph: workflow.visualGraph || { nodes: [], edges: [] },
    };
    setForm(nextForm);
    const initialGraph = buildGraphFromForm(nextForm);
    setCanvasNodes(initialGraph.nodes);
    setCanvasEdges(initialGraph.edges);
    setSelectedNodeId(null);
    setBuilderMode("visual");
    setActivePage("create");
  }

  function applyTemplate(template) {
    const nextForm = template.build(browserTimeZone);
    setForm(nextForm);
    const rebuilt = buildGraphFromForm(nextForm);
    setCanvasNodes(rebuilt.nodes);
    setCanvasEdges(rebuilt.edges);
    setSelectedNodeId(null);
    setBuilderMode("visual");
    setError("");
  }

  async function regenerateWebhook() {
    if (!editing) return;
    setError("");
    try {
      const { data } = await api.post(`/workflows/${editing._id}/webhook/regenerate`);
      setEditing(data);
      setWorkflows((items) => items.map((item) => item._id === data._id ? data : item));
    } catch (requestError) {
      setError(friendlyError(requestError));
    }
  }

  async function duplicateWorkflow(workflow) {
    setError("");
    try {
      const destination = activeWorkspace.isOwner ? activeWorkspace.id : workspaces.find((workspace) => workspace.isOwner)?.id;
      if (!destination) throw new Error("Create a personal workspace before copying this workflow.");
      const { data } = await api.post(`/workflows/${workflow._id}/duplicate`, { workspaceId: destination });
      if (destination === activeWorkspace.id) {
        setWorkflows((items) => [data, ...items]);
      } else {
        await loadWorkspaces(destination);
      }
      openEdit(data);
    } catch (requestError) { setError(friendlyError(requestError)); }
  }

  async function runWorkflowNow(workflow) {
    if (runningWorkflowId) return;
    setError("");
    setRunningWorkflowId(workflow._id);
    try {
      const { data } = await api.post(`/workflows/${workflow._id}/run`);
      if (data.workflow) {
        setWorkflows((items) => items.map((item) => item._id === data.workflow._id ? data.workflow : item));
      }
      setCopiedOutput(false);
      setRunResult({
        workflowName: workflow.name,
        message: data.message,
        results: data.results || [],
        summaryOutput: data.summaryOutput || "",
      });
    } catch (requestError) {
      setError(friendlyError(requestError));
    } finally {
      setRunningWorkflowId(null);
    }
  }

  async function openWorkflowHistory(workflow) {
    setHistoryWorkflow(workflow);
    setHistoryItems([]);
    setHistoryLoading(true);
    try {
      const { data } = await api.get(`/workflows/${workflow._id}/history`);
      setHistoryItems(data);
    } catch (requestError) { setError(friendlyError(requestError)); }
    finally { setHistoryLoading(false); }
  }

  async function setWorkspaceWorkflowStatus(workspace, status) {
    setWorkspaceActionSaving(true);
    setWorkspaceError("");
    setWorkspaceMessage("");
    try {
      const { data } = await api.patch(`/workspaces/${workspace.id}/workflows/status`, { status });
      setWorkspaceMessage(data.message);
      await loadWorkspaces(activeWorkspace?.id);
    } catch (requestError) { setWorkspaceError(friendlyError(requestError)); }
    finally { setWorkspaceActionSaving(false); }
  }

  function handleCanvasChange(nextNodes, nextEdges) {
    setCanvasNodes(nextNodes);
    setCanvasEdges(nextEdges);
    const orderedActions = extractOrderedActions(nextNodes, nextEdges);
    const serializedGraph = {
      nodes: nextNodes.map(({ id, type, position, data }) => ({
        id,
        type,
        position,
        data: id === "trigger"
          ? { triggerMode: form.triggerMode, triggerAt: form.triggerAt, recurrence: form.recurrence, timeZone: form.timeZone }
          : {
            ...serializeAction({ ...data, type: data.actionType }),
            actionType: data.actionType,
          },
      })),
      edges: nextEdges.map(({ id, source, target }) => ({ id, source, target })),
    };
    setForm((current) => ({ ...current, actions: orderedActions, visualGraph: serializedGraph }));
  }

  function switchBuilderMode(nextMode) {
    if (nextMode === builderMode) return;
    if (nextMode === "visual") {
      const rebuilt = buildGraphFromForm(form);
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
        clientKey: crypto.randomUUID(),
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

  async function saveWorkflow(event) {
    event?.preventDefault();
    setError("");
    if (!form.name.trim()) {
      setError("Enter a workflow name before saving.");
      return;
    }
    if (form.triggerMode === "schedule" && form.recurrence !== "once" && !form.triggerAt) {
      setError("Set a start run time when using a repeat schedule.");
      return;
    }
    for (let index = 0; index < form.actions.length; index += 1) {
      const action = form.actions[index];
      if (action.type === "email") {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((action.recipientEmail || "").trim())) {
          setError("Enter a valid recipient email for every Email step.");
          return;
        }
        if (!(action.message || "").trim()) {
          setError("Add a message for every Email step.");
          return;
        }
      }
      if (action.type === "call" && !/^\+[1-9]\d{7,14}$/.test((action.recipientPhone || "").trim())) {
        setError("Enter an international phone number (e.g. +14155552671) for every Call step.");
        return;
      }
      const hasUpstreamData = form.triggerMode === "webhook" || form.actions.slice(0, index).some((prev) => prev.type === "http" || prev.type === "ai");
      if (action.type === "ai" && !(action.aiInput || "").trim() && !(action.aiPrompt || "").trim() && !hasUpstreamData) {
        setError("Add text to summarize or a prompt for every AI Summarize step.");
        return;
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
          return;
        }
      }
    }
    setSaving(true);
    try {
      const workflowInput = {
        ...form,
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
      delete workflowInput.tagsText;
      if (editing) {
        const { data } = await api.put(`/workflows/${editing._id}`, workflowInput);
        setWorkflows((items) => items.map((item) => item._id === data._id ? data : item));
      } else {
        const { data } = await api.post("/workflows", workflowInput);
        setWorkflows((items) => [data, ...items]);
      }
      setActivePage("workflows");
    } catch (requestError) {
      if (requestError.response?.status === 401) {
        setUser(null);
        setAuthMode("login");
        setWorkflows([]);
      }
      setError(friendlyError(requestError));
    } finally {
      setSaving(false);
    }
  }

  async function sendAssistantMessage(event) {
    event?.preventDefault();
    const content = assistantInput.trim();
    if (!content || assistantBusy) return;
    const previousMessages = assistantMessages;
    setAssistantInput("");
    setAssistantMessages((items) => [...items, { role: "user", content }]);
    setAssistantBusy(true);
    try {
      const { data } = await api.post("/agent/chat", {
        message: content,
        history: previousMessages.filter((item) => item.role === "user" || item.role === "assistant").slice(-12).map(({ role, content: text }) => ({ role, content: text })),
        workspaceId: activeWorkspace?.id,
      });
      if (data.createdWorkflow && String(data.createdWorkflow.workspace) === String(activeWorkspace?.id)) {
        setWorkflows((items) => [data.createdWorkflow, ...items.filter((item) => item._id !== data.createdWorkflow._id)]);
      }
      setAssistantMessages((items) => [...items, { role: "assistant", content: data.reply, workflow: data.createdWorkflow || null }]);
    } catch (requestError) {
      setAssistantMessages((items) => [...items, { role: "assistant", content: friendlyError(requestError) }]);
    } finally { setAssistantBusy(false); }
  }

  async function deleteWorkflow() {
    if (!workflowPendingDelete) return;
    setError("");
    try {
      await api.delete(`/workflows/${workflowPendingDelete._id}`);
      setWorkflows((items) => items.filter((item) => item._id !== workflowPendingDelete._id));
      setWorkflowPendingDelete(null);
    } catch (requestError) {
      if (requestError.response?.status === 401) {
        setUser(null);
        setAuthMode("login");
        setWorkflows([]);
      }
      setError(friendlyError(requestError));
    }
  }

  const activeCount = workflows.filter((item) => item.status === "Active").length;
  const latestWorkflow = workflows.reduce((latest, item) =>
    !latest || new Date(item.updatedAt) > new Date(latest.updatedAt) ? item : latest, null);
  const profileName = getProfileName(user?.name);
  const profileInitial = user?.name?.trim()?.charAt(0)?.toUpperCase() || "A";

  if (authChecking) {
    return <div className="auth-loading"><div className="loader" /><span>Checking your account…</span></div>;
  }

  if (!user) {
    if (publicView === "landing") {
      return (
        <LandingPage
          theme={theme}
          onToggleTheme={() => setTheme((current) => current === "light" ? "dark" : "light")}
          onOpenAuth={openPublicAuth}
        />
      );
    }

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
            <button className="primary-button auth-submit" type="submit" disabled={authSaving}>{authSaving ? "Please wait…" : authMode === "signup" ? "Create account" : "Sign in"}</button>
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
          <button type="button" className="secondary-button" onClick={() => setActivePage("create")}>← Back to workflow details</button>
          <div className="canvas-fullscreen-title"><span className="eyebrow"><span className="eyebrow-dot" />VISUAL WORKFLOW BUILDER</span><h1>{editing ? "Edit workflow" : "Create workflow"}</h1></div>
          <div className="canvas-fullscreen-actions"><input aria-label="Workflow name" maxLength={100} value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} placeholder="Workflow name" /><button type="button" className="primary-button" onClick={() => saveWorkflow()} disabled={saving}>{saving ? "Saving…" : editing ? "Save changes" : "Create workflow"}</button></div>
        </header>
        {error && <div className="alert canvas-fullscreen-alert" role="alert"><span>{error}</span><button type="button" onClick={() => setError("")} aria-label="Dismiss">×</button></div>}
        <WorkflowCanvas
          expanded
          nodes={canvasNodes}
          edges={canvasEdges}
          selectedNodeId={selectedNodeId}
          onSelectNode={setSelectedNodeId}
          onGraphChange={handleCanvasChange}
          form={form}
          onFormMetaChange={(changes) => setForm((current) => ({ ...current, ...changes }))}
          webhookUrl={editing?.webhookToken ? `${apiBaseUrl}/webhooks/${editing._id}/${editing.webhookToken}` : ""}
          onRegenerateWebhook={editing ? regenerateWebhook : null}
          onExpand={() => setActivePage("create")}
        />
      </main>
    );
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#top" aria-label="AutoFlowAI home"><img src={logo} alt="" />AutoFlowAI</a>
        <div className="workspace-picker">
          <button className="workspace-picker-trigger" aria-expanded={workspaceMenuOpen} onClick={() => setWorkspaceMenuOpen((open) => !open)}>
            <span className="workspace-picker-icon"><WorkflowIcon size={16} /></span>
            <span className="workspace-picker-copy"><strong>{activeWorkspace?.name || "Workspace"}</strong><small>{activeWorkspace?.isOwner ? "Your workspace" : activeWorkspace ? `Shared by ${activeWorkspace.ownerName}` : "Choose a workspace"}</small></span>
            <ChevronDown size={15} />
          </button>
          {workspaceMenuOpen && <div className="workspace-menu" role="menu" aria-label="Choose workspace">
            <div className="workspace-menu-label">YOUR WORKSPACES</div>
            {workspaces.map((workspace) => <button key={workspace.id} className={`workspace-menu-item ${workspace.id === activeWorkspace?.id ? "selected" : ""}`} role="menuitem" onClick={() => selectWorkspace(workspace)}><span><strong>{workspace.name}</strong><small>{workspace.isOwner ? "Personal workspace" : `${workspace.ownerName} · ${workspace.accessRole}`}</small></span>{workspace.id === activeWorkspace?.id && <span className="workspace-selected-mark">✓</span>}</button>)}
            <div className="workspace-menu-limit">{ownedWorkspaceCount} of {maxWorkspaces} workspaces used</div>
            <button className="workspace-create-link" disabled={ownedWorkspaceCount >= maxWorkspaces} onClick={() => { setWorkspaceName(""); setWorkspaceError(""); setWorkspaceMenuOpen(false); setWorkspaceDialogOpen(true); }}><Plus size={15} />{ownedWorkspaceCount >= maxWorkspaces ? "Workspace limit reached" : "Create workspace"}</button>
            <button className="workspace-create-link" onClick={openWorkspaceManager}><Settings size={14} />Manage workspaces</button>
          </div>}
        </div>
        <div className="nav-label">WORKSPACE</div>
        <nav className="main-nav" aria-label="Main navigation">
          <button className={`nav-item ${activePage === "workflows" ? "active" : ""}`} onClick={() => setActivePage("workflows")}><WorkflowIcon size={17} /> Workflows <span className="nav-count">{workflows.length}</span></button>
          <button className={`nav-item ${activePage === "assistant" ? "active" : ""}`} onClick={() => setActivePage("assistant")}><Bot size={17} /> Workflow Assistant</button>
          {activeWorkspace?.isOwner && <button className={`nav-item ${activePage === "create" ? "active" : ""}`} onClick={openCreate}><Plus size={17} /> Create Workflow</button>}
        </nav>
        <div className="sidebar-bottom">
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
          <div className="breadcrumbs"><span>Workspace</span><span className="crumb-slash">/</span><strong>{activePage === "create" ? (editing ? "Edit Workflow" : "Create Workflow") : activePage === "assistant" ? "Workflow Assistant" : "Workflows"}</strong></div>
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
            <article className="stat-card stat-updated"><div className="stat-top"><span>Last updated</span><span className="stat-icon amber"><Clock3 size={17} /></span></div><strong className="last-updated">{latestWorkflow ? formatDate(latestWorkflow.updatedAt) : "—"}</strong><small>Most recent change</small></article>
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
                          {workflow.triggerMode === "webhook"
                            ? <small className="reminder-note"><Webhook size={11} /> Webhook trigger{workflow.lastRunAt ? ` · last ran ${formatDateTime(workflow.lastRunAt)}` : ""}</small>
                            : workflow.triggerAt
                              ? <small className="reminder-note">{workflow.recurrence && workflow.recurrence !== "once" ? `Repeats ${workflow.recurrence} · next run` : workflow.actions?.some((action) => action.type === "call") ? "Actions scheduled" : "Scheduled"} {formatDateTime(workflow.triggerAt)}</small>
                              : workflow.actions?.length > 0
                                ? <small className="reminder-note">Manual run workflow{workflow.lastRunAt ? ` · last ran ${formatDateTime(workflow.lastRunAt)}` : ""}</small>
                                : null}
                          {workflow.actions?.length > 0 && <span className="workflow-action-tags">{workflow.actions.map((action, index) => <span className="workflow-action-item" key={action._id || index}><small className={`action-tag action-tag-${action.type}`}><ActionIcon type={action.type} />{actionLabel(action.type)}{action.executionStatus && action.executionStatus !== "Pending" ? ` · ${action.executionStatus}` : ""}</small></span>)}</span>}
                        </div>
                      </div>
                      <div><span className={`status-pill ${workflow.status === "Active" ? "status-active" : "status-paused"}`}><i />{workflow.status}</span></div>
                      <div className="updated-cell">{formatDate(workflow.updatedAt)}</div>
                      <div className="row-actions">{workflow.accessRole !== "member" && (workflow.actions?.length > 0 || workflow.notificationEmail) && <button onClick={() => runWorkflowNow(workflow)} disabled={runningWorkflowId === workflow._id} className="row-action run-now-action"><Play size={11} />{runningWorkflowId === workflow._id ? "Running…" : "Run now"}</button>}{workflow.accessRole !== "member" && <button onClick={() => openEdit(workflow)} className="row-action">Edit</button>}{workflow.accessRole !== "member" && <button onClick={() => { setError(""); setWorkflowPendingDelete(workflow); }} className="row-action delete-action">Delete</button>}<details className="row-more"><summary className="row-action more-actions-button" aria-label="More workflow actions" title="More actions"><MoreHorizontal size={16} /></summary><div className="row-more-menu"><button onClick={(event) => { event.currentTarget.closest("details").open = false; openWorkflowHistory(workflow); }}>Run history</button>{workflow.accessRole !== "member" && <button onClick={(event) => { event.currentTarget.closest("details").open = false; duplicateWorkflow(workflow); }}>Duplicate</button>}{workflow.accessRole === "owner" && ownedWorkspaceCount > 1 && <button onClick={(event) => { event.currentTarget.closest("details").open = false; openMoveWorkflow(workflow); }}>Move to workspace</button>}</div></details></div>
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
            <div className="list-footer"><span>Showing {visibleWorkflows.length} of {workflows.length} workflows</span><span>AutoFlowAI <b>·</b> Simple automation management</span></div>
          </section>
          <footer className="page-footer"><span>Made for smoother workdays.</span><span><Sparkles size={14} />A little more flow, every day.</span></footer>
          </>}

          {activePage === "assistant" && <section className="assistant-page">
            <div className="page-heading assistant-page-heading"><div><div className="eyebrow"><span className="eyebrow-dot" />WORKSPACE HELPER</div><h1>Workflow Assistant</h1><p className="page-subtitle">Ask about workflows or describe a draft to prepare for review.</p></div></div>
            <div className="assistant-panel">
              <div className="assistant-notice"><Bot size={16} /><span>Drafts are saved paused. Review and activate them yourself in the workflow editor.</span></div>
              <div className="assistant-conversation" aria-live="polite">
                {assistantMessages.map((item, index) => <article className={`assistant-message assistant-message-${item.role}`} key={`${index}-${item.role}`}><div className="assistant-message-avatar">{item.role === "assistant" ? <Bot size={15} /> : profileInitial}</div><div className="assistant-message-body"><div className="assistant-message-label">{item.role === "assistant" ? "Workflow Assistant" : "You"}</div><AssistantMessageContent content={item.content} />{item.workflow && <button className="secondary-button assistant-review-button" onClick={() => openEdit(item.workflow)}>Review paused draft</button>}</div></article>)}
                {assistantBusy && <article className="assistant-message assistant-message-assistant"><div className="assistant-message-avatar"><Bot size={15} /></div><div className="assistant-message-body"><div className="assistant-message-label">Workflow Assistant</div><p>Thinking…</p></div></article>}
              </div>
              <form className="assistant-composer" onSubmit={sendAssistantMessage}><textarea aria-label="Message Workflow Assistant" rows={2} maxLength={2000} placeholder="Ask about your workflows or describe a draft…" value={assistantInput} onChange={(event) => setAssistantInput(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); sendAssistantMessage(); } }} /><button className="primary-button" disabled={assistantBusy || !assistantInput.trim()}>{assistantBusy ? "Sending…" : "Send"}</button></form>
              <div className="assistant-examples"><span>Try:</span><button type="button" onClick={() => setAssistantInput("Show me my workflows and their status")}>Show my workflow status</button><button type="button" onClick={() => setAssistantInput("Prepare a paused weekly email reminder draft")}>Prepare a weekly reminder draft</button></div>
            </div>
          </section>}

          {activePage === "create" && <section className={`create-page ${builderMode === "visual" ? "create-page-visual" : ""}`}>
            <section className="page-heading create-page-heading">
              <div><div className="eyebrow"><span className="eyebrow-dot" />WORKFLOW BUILDER</div><h1>{editing ? "Edit workflow" : "Create workflow"}</h1><p className="page-subtitle">Build visually by dragging steps onto the canvas, or switch to Form View.</p></div>
              <div className="builder-mode-switch" role="group" aria-label="Builder mode">
                <button type="button" className={builderMode === "visual" ? "selected" : ""} onClick={() => switchBuilderMode("visual")}>Visual Canvas</button>
                <button type="button" className={builderMode === "form" ? "selected" : ""} onClick={() => switchBuilderMode("form")}>Form View</button>
              </div>
            </section>
            {!editing && (
              <div className="template-strip" aria-label="Starter templates">
                <span>Templates:</span>
                {WORKFLOW_TEMPLATES.map((template) => (
                  <button
                    key={template.id}
                    type="button"
                    className="template-pill"
                    title={template.description}
                    onClick={() => applyTemplate(template)}
                  >
                    <Sparkles size={12} />{template.label}
                  </button>
                ))}
              </div>
            )}
            <form className="workflow-editor" onSubmit={saveWorkflow}>
              <div className="editor-fields">
                <label className="form-label">Workflow name <span>*</span><input autoFocus maxLength={100} required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Enter Workflow Name" /></label>
                <label className="form-label">Description <small>OPTIONAL</small><textarea maxLength={500} rows={2} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder="About the workflow" /></label>
                <label className="form-label">Category<input maxLength={50} list="workflow-category-options" value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })} placeholder="General" /><datalist id="workflow-category-options"><option value="General" /><option value="Personal" /><option value="Study" /><option value="Work" /><option value="Follow-up" /></datalist></label>
                <label className="form-label">Tags <small>OPTIONAL · COMMA SEPARATED</small><input maxLength={309} value={form.tagsText} onChange={(event) => setForm({ ...form, tagsText: event.target.value })} placeholder="study, report, follow-up" /><small className="field-hint">Use up to 10 tags. Separate each tag with a comma.</small></label>
                <label className="form-label">Status<select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })}><option>Active</option><option>Paused</option></select></label>
              </div>
              {builderMode === "visual" ? (
                <WorkflowCanvas
                  nodes={canvasNodes}
                  edges={canvasEdges}
                  selectedNodeId={selectedNodeId}
                  onSelectNode={setSelectedNodeId}
                  onGraphChange={handleCanvasChange}
                  form={form}
                  onFormMetaChange={(changes) => setForm((current) => ({ ...current, ...changes }))}
                  webhookUrl={editing?.webhookToken ? `${apiBaseUrl}/webhooks/${editing._id}/${editing.webhookToken}` : ""}
                  onRegenerateWebhook={editing ? regenerateWebhook : null}
                  onExpand={() => setActivePage("canvas")}
                />
              ) : (
                <>
                  <div className="schedule-fields">
                    <span className="reminder-heading">Trigger & schedule</span>
                    <p>Choose whether this workflow runs manually, on a schedule, or via an incoming webhook.</p>
                    <label className="form-label">Trigger type<select value={form.triggerMode || "manual"} onChange={(event) => { const nextMode = event.target.value; setForm((current) => ({ ...current, triggerMode: nextMode, ...(nextMode !== "schedule" ? { triggerAt: "", recurrence: "once" } : {}) })); }}><option value="manual">Manual Run Now</option><option value="schedule">Scheduled time</option><option value="webhook">Incoming Webhook</option></select></label>
                    {form.triggerMode === "schedule" && <>
                      <label className="form-label">Run at<input type="datetime-local" value={form.triggerAt} required={form.recurrence !== "once"} onChange={(event) => setForm({ ...form, triggerAt: event.target.value })} /></label>
                      <label className="form-label">Repeat<select value={form.recurrence} onChange={(event) => setForm({ ...form, recurrence: event.target.value })}><option value="once">Does not repeat</option><option value="daily">Every day</option><option value="weekly">Every week</option><option value="monthly">Every month</option></select></label>
                      <p className="timezone-note">Schedule timezone: <strong>{form.timeZone}</strong> (your browser’s timezone)</p>
                    </>}
                    {form.triggerMode === "webhook" && <p className="timezone-note">{editing?.webhookToken ? `Webhook URL: ${apiBaseUrl}/webhooks/${editing._id}/${editing.webhookToken}` : "Save this workflow to generate its secret webhook URL."}</p>}
                  </div>
                  <section className="actions-builder" aria-label="Workflow actions">
                    <div className="actions-builder-heading"><div><h3>Choose functionality</h3><p>Chain AI, HTTP Request, Condition, Delay, Email, and Call steps in order.</p></div><span>{form.actions.length} added</span></div>
                    {form.actions.length > 0 && <div className="action-cards">
                      {form.actions.map((action) => (
                        <article className={`action-card action-card-${action.type}`} key={action.clientKey}>
                          <div className="action-card-heading">
                            <span className={`action-card-icon action-card-icon-${action.type}`}><ActionIcon type={action.type} size={16} /></span>
                            <div><strong>{actionLabel(action.type)}</strong><small>Workflow step</small></div>
                            <button type="button" className="remove-action" onClick={() => removeAction(action.clientKey)} aria-label={`Remove ${action.type} action`} title="Remove action"><Trash2 size={15} /></button>
                          </div>
                          {action.type === "email" ? <>
                            <label className="form-label">Recipient email<input type="email" required maxLength={254} value={action.recipientEmail} onChange={(event) => updateAction(action.clientKey, { recipientEmail: event.target.value })} placeholder="ayush@example.com" /></label>
                            <label className="form-label">Subject<input required maxLength={160} value={action.subject} onChange={(event) => updateAction(action.clientKey, { subject: event.target.value })} placeholder="Workflow reminder" /></label>
                            <label className="form-label">Email message<textarea required maxLength={1000} rows={3} value={action.message} onChange={(event) => updateAction(action.clientKey, { message: event.target.value })} placeholder="Write the email message (supports {{ai_output}}, {{http.body}}, {{trigger.payload}})" /></label>
                          </> : action.type === "call" ? <>
                            <label className="form-label">Phone number<input type="tel" required maxLength={16} value={action.recipientPhone} onChange={(event) => updateAction(action.clientKey, { recipientPhone: event.target.value })} placeholder="+14155552671" /></label>
                            <small className="field-hint action-config-hint">When this workflow is due, the Windows companion opens the number in the phone app. The call uses your carrier plan.</small>
                            <small className="field-hint">Use international format, including the country code, such as +1 or +91.</small>
                          </> : action.type === "ai" ? <>
                            <label className="form-label">Task mode<select value={action.aiMode || "summarize"} onChange={(event) => updateAction(action.clientKey, { aiMode: event.target.value })}><option value="summarize">Summarize text / document</option><option value="action_items">Extract action items</option><option value="classify">Classify / evaluate input</option><option value="custom">Custom AI prompt</option></select></label>
                            <label className="form-label">{action.aiMode === "custom" ? "Instruction prompt" : "Focus / criteria"}<input maxLength={1000} value={action.aiPrompt || ""} onChange={(event) => updateAction(action.clientKey, { aiPrompt: event.target.value })} placeholder="Optional instruction" /></label>
                            <label className="form-label">Input text / document<textarea maxLength={15000} rows={4} value={action.aiInput || ""} onChange={(event) => updateAction(action.clientKey, { aiInput: event.target.value })} placeholder="Paste text, or leave blank to use previous step / webhook payload..." /></label>
                          </> : action.type === "http" ? <>
                            <label className="form-label">HTTP Method<select value={action.httpMethod || "GET"} onChange={(event) => updateAction(action.clientKey, { httpMethod: event.target.value })}><option value="GET">GET</option><option value="POST">POST</option><option value="PUT">PUT</option><option value="PATCH">PATCH</option><option value="DELETE">DELETE</option></select></label>
                            <label className="form-label">URL<input type="url" required maxLength={1000} value={action.httpUrl || ""} onChange={(event) => updateAction(action.clientKey, { httpUrl: event.target.value })} placeholder="https://api.example.com/hook" /></label>
                            <label className="form-label">Headers JSON<textarea rows={2} maxLength={2000} value={action.httpHeaders || ""} onChange={(event) => updateAction(action.clientKey, { httpHeaders: event.target.value })} placeholder='{"Authorization": "Bearer ..."}' /></label>
                            {action.httpMethod !== "GET" && <label className="form-label">Request body<textarea rows={3} maxLength={10000} value={action.httpBody || ""} onChange={(event) => updateAction(action.clientKey, { httpBody: event.target.value })} placeholder='{"text": "{{ai_output}}"}' /></label>}
                          </> : action.type === "condition" ? <>
                            <label className="form-label">Check value from<select value={action.conditionSource || "last_output"} onChange={(event) => updateAction(action.clientKey, { conditionSource: event.target.value })}><option value="last_output">Previous step output</option><option value="ai_output">AI output</option><option value="http_body">HTTP response</option><option value="trigger_payload">Webhook payload</option></select></label>
                            <label className="form-label">Operator<select value={action.conditionOperator || "contains"} onChange={(event) => updateAction(action.clientKey, { conditionOperator: event.target.value })}><option value="contains">Contains text</option><option value="not_contains">Does not contain</option><option value="equals">Equals (exact)</option><option value="not_equals">Does not equal</option><option value="not_empty">Is not empty</option></select></label>
                            {action.conditionOperator !== "not_empty" && <label className="form-label">Match value<input maxLength={500} value={action.conditionValue || ""} onChange={(event) => updateAction(action.clientKey, { conditionValue: event.target.value })} placeholder="e.g. URGENT" /></label>}
                          </> : <>
                            <label className="form-label">Wait duration (seconds)<input type="number" min={1} max={300} value={action.delaySeconds ?? 5} onChange={(event) => updateAction(action.clientKey, { delaySeconds: Number(event.target.value) })} /></label>
                          </>}
                        </article>
                      ))}
                    </div>}
                    {form.actions.length === 0 && <p className="no-actions-hint">Add steps to build your workflow.</p>}
                    <div className="add-action-buttons add-action-buttons-three">
                      <button type="button" className="add-action-button" onClick={() => addAction("ai")}><Sparkles size={15} />Add AI</button>
                      <button type="button" className="add-action-button" onClick={() => addAction("http")}><Globe size={15} />Add HTTP</button>
                      <button type="button" className="add-action-button" onClick={() => addAction("condition")}><GitBranch size={15} />Add Filter</button>
                      <button type="button" className="add-action-button" onClick={() => addAction("delay")}><Hourglass size={15} />Add Delay</button>
                      <button type="button" className="add-action-button" onClick={() => addAction("email")}><Mail size={15} />Add Email</button>
                      <button type="button" className="add-action-button" onClick={() => addAction("call")}><Phone size={15} />Add Call</button>
                    </div>
                  </section>
                </>
              )}
              <div className="editor-actions"><button type="button" className="secondary-button" onClick={() => { setError(""); setActivePage("workflows"); }}>Cancel</button><button type="submit" className="primary-button" disabled={saving}>{saving ? "Saving..." : editing ? "Save changes" : <><Plus size={16} />Create workflow</>}</button></div>
            </form>
          </section>}
        </div>
      </main>

      {workspaceDialogOpen && <div className="modal-backdrop account-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !workspaceSaving) setWorkspaceDialogOpen(false); }}><section className="modal workspace-create-modal" role="dialog" aria-modal="true" aria-labelledby="workspace-create-title"><div className="modal-heading"><div><span className="modal-kicker">WORKSPACE</span><h2 id="workspace-create-title">Create a workspace</h2><p className="modal-description">Workspaces keep different groups of workflows separate.</p></div><button className="icon-button" onClick={() => setWorkspaceDialogOpen(false)} aria-label="Close"><X size={18} /></button></div>{workspaceError && <div className="settings-error" role="alert">{workspaceError}</div>}<form onSubmit={createWorkspace}><label className="form-label">Workspace name<input autoFocus required maxLength={60} value={workspaceName} onChange={(event) => setWorkspaceName(event.target.value)} placeholder="For example, Personal" /></label><p className="workspace-limit-note">You can create up to {maxWorkspaces} workspaces on your account. {ownedWorkspaceCount} currently in use.</p><div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setWorkspaceDialogOpen(false)}>Cancel</button><button className="primary-button" disabled={workspaceSaving || ownedWorkspaceCount >= maxWorkspaces}>{workspaceSaving ? "Creating…" : "Create workspace"}</button></div></form></section></div>}

      {workspaceManagerOpen && <div className="modal-backdrop account-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !workspaceActionSaving) setWorkspaceManagerOpen(false); }}><section className="modal workspace-manager-modal" role="dialog" aria-modal="true" aria-labelledby="workspace-manager-title"><div className="modal-heading"><div><span className="modal-kicker">WORKSPACE</span><h2 id="workspace-manager-title">Manage workspaces</h2><p className="modal-description">Rename a workspace or remove one you no longer need.</p></div><button className="icon-button" onClick={() => setWorkspaceManagerOpen(false)} aria-label="Close"><X size={18} /></button></div>{workspaceMessage && <div className="workspace-success" role="status">{workspaceMessage}</div>}{workspaceError && <div className="settings-error" role="alert">{workspaceError}</div>}<div className="workspace-manage-list">{workspaces.filter((workspace) => workspace.isOwner).map((workspace) => <div className="workspace-manage-row" key={workspace.id}><div className="workspace-manage-input"><label className="form-label">Workspace name<input maxLength={60} value={workspaceNames[workspace.id] ?? workspace.name} onChange={(event) => setWorkspaceNames((names) => ({ ...names, [workspace.id]: event.target.value }))} /></label><small>{workspace.workflowCount} workflow{workspace.workflowCount === 1 ? "" : "s"}{workspace.id === activeWorkspace?.id ? " · Current workspace" : ""}</small><div className="workspace-bulk-actions"><button className="secondary-button" disabled={workspaceActionSaving} onClick={() => setWorkspaceWorkflowStatus(workspace, "Paused")}>Pause all</button><button className="secondary-button" disabled={workspaceActionSaving} onClick={() => setWorkspaceWorkflowStatus(workspace, "Active")}>Resume all</button></div></div><button className="secondary-button" disabled={workspaceActionSaving || !(workspaceNames[workspace.id] || "").trim() || (workspaceNames[workspace.id] || "").trim() === workspace.name} onClick={() => renameWorkspace(workspace)}>Save name</button><button className="row-action delete-action" disabled={workspaceActionSaving || ownedWorkspaceCount <= 1} onClick={() => requestWorkspaceDelete(workspace)}>Delete</button></div>)}</div><p className="workspace-limit-note">You can have up to {maxWorkspaces} workspaces. Deleting a workspace moves its workflows into another workspace first.</p><div className="modal-actions"><button className="secondary-button" onClick={() => setWorkspaceManagerOpen(false)}>Close</button><button className="primary-button" onClick={() => { setWorkspaceManagerOpen(false); setWorkspaceName(""); setWorkspaceError(""); setWorkspaceDialogOpen(true); }} disabled={ownedWorkspaceCount >= maxWorkspaces}><Plus size={15} />Create workspace</button></div></section></div>}

      {runResult && <div className="modal-backdrop account-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setRunResult(null); }}><section className="modal history-modal" role="dialog" aria-modal="true" aria-labelledby="run-result-title"><div className="modal-heading"><div><span className="modal-kicker">MANUAL RUN</span><h2 id="run-result-title">{runResult.workflowName}</h2><p className="modal-description">{runResult.message}</p></div><button className="icon-button" onClick={() => setRunResult(null)} aria-label="Close run result"><X size={18} /></button></div><div className="history-list">{runResult.results.map((item, index) => <article className="history-entry" key={`${item.actionId || item.type}-${index}`}><span className={`history-status history-status-${item.status.toLowerCase()}`}>{item.status === "Ready" ? "Call ready" : item.status}</span><div className="history-entry-copy"><strong>{actionLabel(item.type)} · {item.recipient || "Step"}{Number.isFinite(item.durationMs) ? ` · ${item.durationMs}ms` : ""}</strong>{item.error && <p>{item.error}</p>}{item.output && <pre className="ai-output-preview">{item.output}</pre>}</div></article>)}</div>{runResult.summaryOutput && <div className="run-output-actions"><button type="button" className="secondary-button" onClick={() => { navigator.clipboard?.writeText(runResult.summaryOutput); setCopiedOutput(true); }}><Copy size={14} />{copiedOutput ? "Copied output" : "Copy output"}</button></div>}<div className="modal-actions"><button className="primary-button" onClick={() => setRunResult(null)}>Done</button></div></section></div>}

      {historyWorkflow && <div className="modal-backdrop account-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setHistoryWorkflow(null); }}><section className="modal history-modal" role="dialog" aria-modal="true" aria-labelledby="history-title"><div className="modal-heading"><div><span className="modal-kicker">ACTIVITY</span><h2 id="history-title">Run history</h2><p className="modal-description">Recent activity for “{historyWorkflow.name}”. A call marked opened was handed to your computer’s phone app.</p></div><button className="icon-button" onClick={() => setHistoryWorkflow(null)} aria-label="Close history"><X size={18} /></button></div>{historyLoading ? <div className="history-empty">Loading activity…</div> : historyItems.length === 0 ? <div className="history-empty">No runs have been recorded for this workflow yet.</div> : <div className="history-list">{historyItems.map((entry) => <article className="history-entry" key={entry._id}><span className={`history-status history-status-${entry.status.toLowerCase()}`}>{entry.status === "Ready" ? "Call ready" : entry.status === "Opened" ? "Call opened" : entry.status}</span><div className="history-entry-copy"><strong>{actionLabel(entry.actionType)} · {entry.recipient || "No recipient"}{entry.triggerType === "manual" ? " · Manual" : entry.triggerType === "webhook" ? " · Webhook" : ""}{Number.isFinite(entry.durationMs) && entry.durationMs > 0 ? ` · ${entry.durationMs}ms` : ""}</strong><small>{entry.triggerType === "manual" ? "Triggered" : entry.triggerType === "webhook" ? "Webhook" : "Scheduled"} {formatDateTime(entry.scheduledFor)} · Attempted {formatDateTime(entry.attemptedAt)}</small>{entry.error && <p>{entry.error}</p>}{entry.output && <pre className="ai-output-preview">{entry.output}</pre>}</div></article>)}</div>}<div className="modal-actions"><button className="secondary-button" onClick={() => setHistoryWorkflow(null)}>Close</button></div></section></div>}

      {workspacePendingDelete && <div className="modal-backdrop account-modal-backdrop workspace-confirm-backdrop"><section className="modal workspace-confirm-modal" role="dialog" aria-modal="true" aria-labelledby="workspace-delete-title"><div className="modal-heading"><div><span className="modal-kicker">DELETE WORKSPACE</span><h2 id="workspace-delete-title">Delete “{workspacePendingDelete.name}”?</h2><p className="modal-description">The workspace will be removed. Its workflows will stay in your account.</p></div><button className="icon-button" onClick={() => setWorkspacePendingDelete(null)} aria-label="Close"><X size={18} /></button></div>{workspaceError && <div className="settings-error" role="alert">{workspaceError}</div>}{workspacePendingDelete.workflowCount > 0 && <label className="form-label">Move {workspacePendingDelete.workflowCount} workflow{workspacePendingDelete.workflowCount === 1 ? "" : "s"} to<select value={workspaceDeleteTarget} onChange={(event) => setWorkspaceDeleteTarget(event.target.value)}>{workspaces.filter((workspace) => workspace.isOwner && workspace.id !== workspacePendingDelete.id).map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.name}</option>)}</select></label>}<div className="modal-actions"><button className="secondary-button" disabled={workspaceActionSaving} onClick={() => { setWorkspacePendingDelete(null); setWorkspaceError(""); }}>Cancel</button><button className="primary-button danger-button" disabled={workspaceActionSaving || (workspacePendingDelete.workflowCount > 0 && !workspaceDeleteTarget)} onClick={confirmWorkspaceDelete}>{workspaceActionSaving ? "Deleting…" : "Delete workspace"}</button></div></section></div>}

      {workflowToMove && <div className="modal-backdrop account-modal-backdrop workspace-confirm-backdrop"><section className="modal workflow-confirm-modal" role="dialog" aria-modal="true" aria-labelledby="workflow-move-title"><div className="modal-heading"><div><span className="modal-kicker">MOVE WORKFLOW</span><h2 id="workflow-move-title">Move “{workflowToMove.name}”?</h2><p className="modal-description">It will no longer appear in {activeWorkspace?.name}.</p></div><button className="icon-button" onClick={() => setWorkflowToMove(null)} aria-label="Close"><X size={18} /></button></div>{error && <div className="settings-error" role="alert">{error}</div>}<label className="form-label">Move to<select value={moveTargetId} onChange={(event) => setMoveTargetId(event.target.value)}>{workspaces.filter((workspace) => workspace.isOwner && workspace.id !== activeWorkspace?.id).map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.name}</option>)}</select></label><div className="modal-actions"><button className="secondary-button" disabled={workspaceActionSaving} onClick={() => setWorkflowToMove(null)}>Cancel</button><button className="primary-button" disabled={workspaceActionSaving || !moveTargetId} onClick={moveWorkflow}>{workspaceActionSaving ? "Moving…" : "Move workflow"}</button></div></section></div>}

      {workflowPendingDelete && <div className="modal-backdrop account-modal-backdrop workspace-confirm-backdrop"><section className="modal workflow-confirm-modal" role="dialog" aria-modal="true" aria-labelledby="workflow-delete-title"><div className="modal-heading"><div><span className="modal-kicker">DELETE WORKFLOW</span><h2 id="workflow-delete-title">Delete “{workflowPendingDelete.name}”?</h2><p className="modal-description">This workflow and its scheduled actions will be permanently removed.</p></div><button className="icon-button" onClick={() => setWorkflowPendingDelete(null)} aria-label="Close"><X size={18} /></button></div>{error && <div className="settings-error" role="alert">{error}</div>}<div className="modal-actions"><button className="secondary-button" onClick={() => setWorkflowPendingDelete(null)}>Cancel</button><button className="primary-button danger-button" onClick={deleteWorkflow}>Delete workflow</button></div></section></div>}

      {accountDialog === "settings" && <div className="modal-backdrop account-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setAccountDialog(""); }}>
        <section className="modal settings-modal" role="dialog" aria-modal="true" aria-labelledby="settings-title">
          <div className="modal-heading"><div><span className="modal-kicker">ACCOUNT</span><h2 id="settings-title">Settings</h2><p className="modal-description">Manage your profile and workspace access.</p></div><button className="icon-button" onClick={() => setAccountDialog("")} aria-label="Close settings"><X size={18} /></button></div>
          <div className="settings-layout">
            <nav className="settings-nav" aria-label="Settings sections">{["Profile", "Appearance", "Security and Data", "Users", "Notifications"].map((section) => <button key={section} className={settingsSection === section ? "selected" : ""} onClick={() => { setSettingsSection(section); setSettingsError(""); setSettingsMessage(""); if (section === "Notifications") loadIncomingInvitations(); }}>{section === "Users" ? "Users (Allowed partners)" : section}</button>)}</nav>
            <div className="settings-content">
              {settingsMessage && <p className="settings-success" role="status">{settingsMessage}</p>}{settingsError && <p className="settings-error" role="alert">{settingsError}</p>}
              {settingsSection === "Profile" && <section><h3>Profile</h3><p className="settings-copy">Update the name shown to collaborators. Your email is used to sign in.</p><form onSubmit={saveProfile}><label className="form-label">Full name<input required maxLength={80} value={profileForm.name} onChange={(event) => setProfileForm({ name: event.target.value })} /></label><label className="form-label">Email address<input value={user.email} readOnly /></label><button className="primary-button" type="submit">Save profile</button></form></section>}
              {settingsSection === "Appearance" && <section className="appearance-settings"><h3>Appearance</h3><p className="settings-copy">Choose the theme used across AutoFlowAI.</p><div className="appearance-options" role="group" aria-label="Color theme">{THEME_OPTIONS.map((option) => <button key={option.id} type="button" className={`appearance-choice ${theme === option.id ? "selected" : ""}`} aria-pressed={theme === option.id} onClick={() => setTheme(option.id)}><span className="theme-swatches" aria-hidden="true">{option.colors.map((color) => <i key={color} style={{ backgroundColor: color }} />)}</span><span className="appearance-choice-copy"><strong>{option.name}</strong><small>{option.note}</small></span></button>)}</div></section>}
              {settingsSection === "Security and Data" && <section><h3>Security and Data</h3><p className="settings-copy">Change your password or download a copy of your account and workflows.</p><form onSubmit={changePassword}><label className="form-label">Current password<input type="password" autoComplete="current-password" required value={passwordForm.currentPassword} onChange={(event) => setPasswordForm({ ...passwordForm, currentPassword: event.target.value })} /></label><label className="form-label">New password<input type="password" minLength={8} maxLength={128} autoComplete="new-password" required value={passwordForm.newPassword} onChange={(event) => setPasswordForm({ ...passwordForm, newPassword: event.target.value })} /></label><label className="form-label">Confirm new password<input type="password" minLength={8} maxLength={128} autoComplete="new-password" required value={passwordForm.confirmPassword} onChange={(event) => setPasswordForm({ ...passwordForm, confirmPassword: event.target.value })} /></label><button className="primary-button" type="submit">Change password</button></form><div className="settings-data-export"><div><strong>Export your data</strong><p>Download your account details and workflows as a JSON file.</p></div><button className="secondary-button" onClick={exportData}>Download data</button></div></section>}
              {settingsSection === "Users" && <section><h3>Users (Allowed partners)</h3><p className="settings-copy">Invite people by email. Members can view workflows; admins can edit workflows and manage access.</p>{accessAccounts.length > 1 && <label className="form-label">Manage access for<select value={accessOwnerId} onChange={(event) => { setAccessOwnerId(event.target.value); loadPartners(event.target.value); }} >{accessAccounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label>}<form className="partner-invite-form" onSubmit={invitePartner}><label className="form-label">Email address<input type="email" required maxLength={254} value={partnerForm.email} onChange={(event) => setPartnerForm({ ...partnerForm, email: event.target.value })} placeholder="person@example.com" /></label><label className="form-label">Role<select value={partnerForm.role} onChange={(event) => setPartnerForm({ ...partnerForm, role: event.target.value })}><option value="member">Member — view workflows</option><option value="admin">Admin — edit and manage access</option></select></label><button className="primary-button" disabled={partnerLoading}>{partnerLoading ? "Sending…" : "Send invitation"}</button></form><div className="partner-list"><h4>People with access</h4>{partners.length === 0 && <p className="settings-empty">No partners yet.</p>}{partners.map((partner) => <div className="partner-row" key={partner.id}><div><strong>{partner.name}</strong><small>{partner.email}</small></div><select aria-label={`Role for ${partner.name}`} value={partner.role} onChange={(event) => updatePartner(partner, event.target.value)}><option value="member">Member</option><option value="admin">Admin</option></select><button className="row-action delete-action" onClick={() => removePartner(partner)}>Remove</button></div>)}</div>{pendingInvites.length > 0 && <div className="partner-list"><h4>Pending invitations</h4>{pendingInvites.map((invite) => <div className="partner-row" key={invite._id}><div><strong>{invite.email}</strong><small>{invite.role} · expires {formatDate(invite.expiresAt)}</small></div><button className="row-action delete-action" onClick={() => cancelInvite(invite)}>Cancel</button></div>)}</div>}<p className="settings-footnote">Invitation email requires SMTP to be configured in the backend.</p></section>}
              {settingsSection === "Notifications" && <section>
                <h3>Notifications</h3>
                <p className="settings-copy">Review collaboration invitations sent to your account.</p>
                <div className="invitation-inbox">
                  <div className="invitation-inbox-heading"><h4>Invitations</h4><button className="inbox-refresh" onClick={loadIncomingInvitations}>Refresh</button></div>
                  {invitationLoading ? <p className="settings-empty">Checking for invitations…</p> : incomingInvitations.length === 0 ? <p className="settings-empty">You have no pending invitations.</p> : incomingInvitations.map((invitation) => <article className="inbox-invitation" key={invitation.id}><div className="inbox-invitation-copy"><strong>{invitation.ownerName} invited you</strong><span>{invitation.ownerEmail}</span><p>Role: <b>{invitation.role}</b> · Expires {formatDate(invitation.expiresAt)}</p><small>{invitation.role === "member" ? "You can view their workflows." : "You can edit workflows and manage partner access."}</small></div><div className="inbox-invitation-actions"><button className="secondary-button invitation-reject" onClick={() => respondToInvitation(invitation, "reject")}>Reject</button><button className="primary-button" onClick={() => respondToInvitation(invitation, "accept")}>Accept</button></div></article>)}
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

      {accountDialog === "help" && <div className="modal-backdrop account-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setAccountDialog(""); }}><section className="modal help-modal" role="dialog" aria-modal="true" aria-labelledby="help-title"><div className="modal-heading"><div><span className="modal-kicker">SUPPORT</span><h2 id="help-title">Help</h2><p className="modal-description">Quick reference for using AutoFlowAI.</p></div><button className="icon-button" onClick={() => setAccountDialog("")} aria-label="Close help"><X size={18} /></button></div><div className="help-sections"><section><h3>Create a workflow</h3><p>Open Create Workflow, add a name, choose a run time, then add email or call actions. Save to schedule it.</p></section><section><h3>Repeat schedules</h3><p>Choose daily, weekly, or monthly repeats. The schedule follows the timezone shown beside the run time.</p></section><section><h3>Run history and copies</h3><p>Open a workflow’s More menu to view run history or duplicate it. Copies start paused without a run time so you can review them first.</p></section><section><h3>Email actions</h3><p>Emails are sent by the backend. SMTP credentials must be configured in the backend environment.</p></section><section><h3>Phone actions</h3><p>Phone actions are handled by the AutoFlowAI Windows companion. It opens your phone link when the workflow is due; the call itself uses your phone and carrier.</p></section><section><h3>Shared access</h3><p>Invite collaborators from Settings → Users. Members can view shared workflows, and admins can edit them.</p></section></div><div className="modal-actions"><button className="secondary-button" onClick={() => setAccountDialog("")}>Close</button></div></section></div>}

      {accountDialog === "logout" && <div className="modal-backdrop account-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setAccountDialog(""); }}><section className="modal logout-modal" role="dialog" aria-modal="true" aria-labelledby="logout-title"><div className="modal-heading"><div><span className="modal-kicker">ACCOUNT</span><h2 id="logout-title">Log out?</h2><p className="modal-description">You’ll need to sign in again to access your workflows.</p></div><button className="icon-button" onClick={() => setAccountDialog("")} aria-label="Close"><X size={18} /></button></div><div className="modal-actions"><button className="secondary-button" onClick={() => setAccountDialog("")}>Cancel</button><button className="primary-button logout-confirm" onClick={signOut}>Log out</button></div></section></div>}

    </div>
  );
}

function formatDate(date) {
  if (!date) return "Just now";
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(new Date(date));
}

function formatDateTime(date) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(date));
}

function toLocalDateTime(date) {
  if (!date) return "";
  const target = new Date(date);
  const localDate = new Date(target.getTime() - target.getTimezoneOffset() * 60000);
  return localDate.toISOString().slice(0, 16);
}

export default App;
