import { useEffect, useMemo, useState } from "react";
import axios from "axios";
import logo from "../Logo.png";
import {
  Activity,
  ArrowDownUp,
  ChevronDown,
  Clock3,
  Command,
  LayoutDashboard,
  Mail,
  MoreHorizontal,
  Moon,
  Plus,
  Phone,
  Search,
  Sparkles,
  Sun,
  Trash2,
  Workflow as WorkflowIcon,
  X,
} from "lucide-react";

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || "http://localhost:5000/api",
});

const emptyForm = { name: "", description: "", status: "Active", triggerAt: "", actions: [] };

function friendlyError(error) {
  return error.response?.data?.message || "Could not reach the backend. Check that the API and MongoDB are running.";
}

function App() {
  const [workflows, setWorkflows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [apiStatus, setApiStatus] = useState("checking");
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [theme, setTheme] = useState(() => localStorage.getItem("autoflow-theme") || "light");

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("autoflow-theme", theme);
  }, [theme]);

  async function loadWorkflows() {
    setLoading(true);
    setError("");
    try {
      const { data } = await api.get("/workflows");
      setWorkflows(data);
      setApiStatus("ready");
    } catch (requestError) {
      setError(friendlyError(requestError));
      setApiStatus("offline");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    api.get("/workflows")
      .then(({ data }) => {
        if (!cancelled) {
          setWorkflows(data);
          setApiStatus("ready");
        }
      })
      .catch((requestError) => {
        if (!cancelled) {
          setError(friendlyError(requestError));
          setApiStatus("offline");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, []);

  const visibleWorkflows = useMemo(() => {
    const query = search.trim().toLowerCase();
    return workflows.filter((workflow) => {
      const matchesSearch = `${workflow.name} ${workflow.description}`.toLowerCase().includes(query);
      const matchesStatus = statusFilter === "all" || workflow.status.toLowerCase() === statusFilter;
      return matchesSearch && matchesStatus;
    });
  }, [workflows, search, statusFilter]);

  function openCreate() {
    setEditing(null);
    setForm(emptyForm);
    setModalOpen(true);
  }

  function openEdit(workflow) {
    setEditing(workflow);
    const existingActions = workflow.actions?.length
      ? workflow.actions.map(({ type, recipientEmail, recipientPhone, subject, message }) => ({
        clientKey: crypto.randomUUID(), type, recipientEmail: recipientEmail || "",
        recipientPhone: recipientPhone || "", subject: subject || "", message: message || "",
      }))
      : workflow.notificationEmail ? [{
        clientKey: crypto.randomUUID(), type: "email", recipientEmail: workflow.notificationEmail,
        recipientPhone: "", subject: `AutoFlowAI reminder: ${workflow.name}`,
        message: workflow.description || `Your workflow ${workflow.name} is due.`,
      }] : [];
    setForm({
      name: workflow.name,
      description: workflow.description || "",
      status: workflow.status || "Active",
      triggerAt: toLocalDateTime(workflow.triggerAt),
      actions: existingActions,
    });
    setModalOpen(true);
  }

  function addAction(type) {
    setForm((current) => ({
      ...current,
      actions: [...current.actions, {
        clientKey: crypto.randomUUID(), type,
        recipientEmail: "", recipientPhone: "", subject: "",
        message: type === "call" ? `This is a reminder about ${current.name || "your workflow"}.` : "",
      }],
    }));
  }

  function updateAction(clientKey, changes) {
    setForm((current) => ({
      ...current,
      actions: current.actions.map((action) => action.clientKey === clientKey ? { ...action, ...changes } : action),
    }));
  }

  function removeAction(clientKey) {
    setForm((current) => ({ ...current, actions: current.actions.filter((action) => action.clientKey !== clientKey) }));
  }

  async function saveWorkflow(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const workflowInput = {
        ...form,
        triggerAt: form.triggerAt ? new Date(form.triggerAt).toISOString() : null,
        notificationEmail: "",
        actions: form.actions.map((action) => {
          const actionInput = { ...action };
          delete actionInput.clientKey;
          return actionInput;
        }),
      };
      if (editing) {
        const { data } = await api.put(`/workflows/${editing._id}`, workflowInput);
        setWorkflows((items) => items.map((item) => item._id === data._id ? data : item));
      } else {
        const { data } = await api.post("/workflows", workflowInput);
        setWorkflows((items) => [data, ...items]);
      }
      setModalOpen(false);
    } catch (requestError) {
      setError(friendlyError(requestError));
    } finally {
      setSaving(false);
    }
  }

  async function deleteWorkflow(workflow) {
    if (!window.confirm(`Delete “${workflow.name}”? This cannot be undone.`)) return;
    setError("");
    try {
      await api.delete(`/workflows/${workflow._id}`);
      setWorkflows((items) => items.filter((item) => item._id !== workflow._id));
    } catch (requestError) {
      setError(friendlyError(requestError));
    }
  }

  const activeCount = workflows.filter((item) => item.status === "Active").length;
  const latestWorkflow = workflows.reduce((latest, item) =>
    !latest || new Date(item.updatedAt) > new Date(latest.updatedAt) ? item : latest, null);

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#top" aria-label="AutoFlowAI home"><img src={logo} alt="" />AutoFlowAI</a>
        <div className="workspace-switch">
          <span className="workspace-avatar">A</span>
          <span className="workspace-copy"><strong>My workspace</strong><small>Free plan</small></span>
          <ChevronDown size={15} />
        </div>
        <div className="nav-label">WORKSPACE</div>
        <nav className="main-nav" aria-label="Main navigation">
          <a className="nav-item" href="#overview"><LayoutDashboard size={17} /> Overview</a>
          <a className="nav-item active" href="#workflows"><WorkflowIcon size={17} /> Workflows <span className="nav-count">{workflows.length}</span></a>
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-user">
            <span className="user-avatar">A</span>
            <span className="workspace-copy"><strong>Ayush Thakkar</strong><small>Personal workspace</small></span>
            <MoreHorizontal size={18} />
          </div>
        </div>
      </aside>

      <main className="main-area" id="top">
        <header className="topbar">
          <div className="breadcrumbs"><span>Workspace</span><span className="crumb-slash">/</span><strong>Workflows</strong></div>
          <div className="topbar-right">
            <span className={`connection-indicator connection-${apiStatus}`}><span />{apiStatus === "checking" ? "Connecting..." : apiStatus === "offline" ? "API unavailable" : "API connected"}</span>
            <button className="theme-toggle" onClick={() => setTheme((current) => current === "light" ? "dark" : "light")} aria-label={`Switch to ${theme === "light" ? "dark" : "light"} theme`} title={`Switch to ${theme === "light" ? "dark" : "light"} theme`}>
              {theme === "light" ? <Moon size={16} /> : <Sun size={16} />}
              <span>{theme === "light" ? "Dark" : "Light"}</span>
            </button>
            <span className="top-avatar">A</span>
          </div>
        </header>

        <div className="content-wrap">
          <section className="page-heading" id="overview">
            <div>
              <div className="eyebrow"><span className="eyebrow-dot" />YOUR AUTOMATION SPACE</div>
              <h1>Workflows</h1>
              <p className="page-subtitle">Build and manage the routines that keep work moving.</p>
            </div>
            <button className="primary-button" onClick={openCreate}><Plus size={17} />Create workflow</button>
          </section>

          {error && <div className="alert" role="alert"><span>{error}</span><button onClick={() => setError("")} aria-label="Dismiss"><X size={16} /></button></div>}

          <section className="stats-grid" aria-label="Workflow summary">
            <article className="stat-card"><div className="stat-top"><span>Total workflows</span><span className="stat-icon violet"><WorkflowIcon size={17} /></span></div><strong>{workflows.length}</strong><small>In your workspace</small></article>
            <article className="stat-card"><div className="stat-top"><span>Active</span><span className="stat-icon green"><Activity size={17} /></span></div><strong>{activeCount}</strong><small>Ready to run</small></article>
            <article className="stat-card"><div className="stat-top"><span>Last updated</span><span className="stat-icon amber"><Clock3 size={17} /></span></div><strong className="last-updated">{latestWorkflow ? formatDate(latestWorkflow.updatedAt) : "—"}</strong><small>Most recent change</small></article>
          </section>

          <section className="workflow-section" id="workflows">
            <div className="section-heading">
              <div><h2>My Workflows <span className="section-count">{workflows.length}</span></h2><p>Keep your everyday processes organized in one place.</p></div>
              <button className="secondary-button" onClick={loadWorkflows}><ArrowDownUp size={15} />Refresh</button>
            </div>
            <div className="list-toolbar">
              <label className="search-box"><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search workflows..." /></label>
              <label className="filter-control"><Command size={15} /><select aria-label="Filter workflows by status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="all">All workflows</option><option value="active">Active</option><option value="paused">Paused</option></select><ChevronDown size={14} /></label>
            </div>
            <div className="workflow-table-wrap">
              <div className="table-head"><span>WORKFLOW</span><span>STATUS</span><span>LAST UPDATED</span><span aria-label="Actions" /></div>
              {loading ? (
                <div className="empty-state"><div className="loader" /><strong>Loading workflows</strong><p>Connecting to your workspace...</p></div>
              ) : visibleWorkflows.length ? (
                <div className="workflow-list">
                  {visibleWorkflows.map((workflow, index) => (
                    <article className="workflow-row" key={workflow._id}>
                      <div className="workflow-info">
                        <div className="workflow-text">
                          <strong>{workflow.name}</strong>
                          <span>{workflow.description || "No description added"}</span>
                          {workflow.triggerAt && <small className="reminder-note">{workflow.actions?.some((action) => action.type === "call") ? "Actions scheduled" : "Email reminder"} for {formatDateTime(workflow.triggerAt)}</small>}
                          {workflow.actions?.length > 0 && <span className="workflow-action-tags">{workflow.actions.map((action) => <span className="workflow-action-item" key={action._id}><small className={`action-tag action-tag-${action.type}`}>{action.type === "email" ? <Mail size={11} /> : <Phone size={11} />}{action.type === "email" ? "Email" : "Call"}{action.executionStatus && action.executionStatus !== "Pending" ? ` · ${action.type === "call" && action.executionStatus === "Ready" ? "Ready" : action.executionStatus}` : ""}</small></span>)}</span>}
                        </div>
                      </div>
                      <div><span className={`status-pill ${workflow.status === "Active" ? "status-active" : "status-paused"}`}><i />{workflow.status}</span></div>
                      <div className="updated-cell">{formatDate(workflow.updatedAt)}</div>
                      <div className="row-actions"><button onClick={() => openEdit(workflow)} className="row-action">Edit</button><button onClick={() => deleteWorkflow(workflow)} className="row-action delete-action">Delete</button></div>
                    </article>
                  ))}
                </div>
              ) : (
                <div className="empty-state">
                  <div className="empty-icon"><Sparkles size={22} /></div>
                  <strong>{workflows.length ? "No matching workflows" : "Your first workflow starts here"}</strong>
                  <p>{workflows.length ? "Try another search or status filter." : "Create a workflow to keep a routine or process organized."}</p>
                  {!workflows.length && <button className="primary-button small-button" onClick={openCreate}><Plus size={16} />Create first workflow</button>}
                </div>
              )}
            </div>
            <div className="list-footer"><span>Showing {visibleWorkflows.length} of {workflows.length} workflows</span><span>AutoFlowAI <b>·</b> Simple automation management</span></div>
          </section>
          <footer className="page-footer"><span>Made for smoother workdays.</span><span><Sparkles size={14} />A little more flow, every day.</span></footer>
        </div>
      </main>

      {modalOpen && (
        <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setModalOpen(false); }}>
          <section className="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
            <div className="modal-heading"><div><span className="modal-kicker">WORKFLOW DETAILS</span><h2 id="modal-title">{editing ? "Edit workflow" : "Create a workflow"}</h2></div><button className="icon-button" onClick={() => setModalOpen(false)} aria-label="Close"><X size={19} /></button></div>
            <p className="modal-description">Give this workflow a clear name so it’s easy to find later.</p>
            <form onSubmit={saveWorkflow}>
              <label className="form-label">Workflow name <span>*</span><input autoFocus maxLength={100} required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Enter Workflow Name" /></label>
              <label className="form-label">Description <small>OPTIONAL</small><textarea maxLength={500} rows={3} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder="About the workflow" /></label>
              <label className="form-label">Status<select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })}><option>Active</option><option>Paused</option></select></label>
              <div className="schedule-fields">
                <span className="reminder-heading">Run schedule</span>
                <p>Choose when this workflow should run. Any actions below will run at this time.</p>
                <label className="form-label">Run at<input type="datetime-local" value={form.triggerAt} required={form.actions.length > 0} onChange={(event) => setForm({ ...form, triggerAt: event.target.value })} /></label>
              </div>
              <section className="actions-builder" aria-label="Workflow actions">
                <div className="actions-builder-heading"><div><h3>Actions</h3><p>Add the steps this workflow should perform.</p></div><span>{form.actions.length} added</span></div>
                {form.actions.length > 0 && <div className="action-cards">
                  {form.actions.map((action) => (
                    <article className={`action-card action-card-${action.type}`} key={action.clientKey}>
                      <div className="action-card-heading">
                        <span className={`action-card-icon action-card-icon-${action.type}`}>{action.type === "email" ? <Mail size={16} /> : <Phone size={16} />}</span>
                        <div><strong>{action.type === "email" ? "Send an email" : "Make a phone call"}</strong><small>{action.type === "email" ? "Email action" : "Call action"}</small></div>
                        <button type="button" className="remove-action" onClick={() => removeAction(action.clientKey)} aria-label={`Remove ${action.type} action`} title="Remove action"><Trash2 size={15} /></button>
                      </div>
                      {action.type === "email" ? (
                        <>
                          <label className="form-label">Recipient email<input type="email" required maxLength={254} value={action.recipientEmail} onChange={(event) => updateAction(action.clientKey, { recipientEmail: event.target.value })} placeholder="ayush@example.com" /></label>
                          <label className="form-label">Subject<input required maxLength={160} value={action.subject} onChange={(event) => updateAction(action.clientKey, { subject: event.target.value })} placeholder="Workflow reminder" /></label>
                          <label className="form-label">Email message<textarea required maxLength={1000} rows={3} value={action.message} onChange={(event) => updateAction(action.clientKey, { message: event.target.value })} placeholder="Write the email message" /></label>
                        </>
                      ) : (
                        <>
                          <label className="form-label">Phone number<input type="tel" required maxLength={16} value={action.recipientPhone} onChange={(event) => updateAction(action.clientKey, { recipientPhone: event.target.value })} placeholder="+14155552671" /></label>
                          <small className="field-hint action-config-hint">When this workflow is due, the Windows companion opens the number in the phone app. The call uses your carrier plan.</small>
                          <small className="field-hint">Use international format, including the country code, such as +1 or +91.</small>
                        </>
                      )}
                    </article>
                  ))}
                </div>}
                {form.actions.length === 0 && <p className="no-actions-hint">No actions yet. Add an email, a phone call, or both.</p>}
                <div className="add-action-buttons">
                  <button type="button" className="add-action-button" onClick={() => addAction("email")}><Mail size={15} />Add email</button>
                  <button type="button" className="add-action-button" onClick={() => addAction("call")}><Phone size={15} />Add call</button>
                </div>
              </section>
              <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setModalOpen(false)}>Cancel</button><button type="submit" className="primary-button" disabled={saving}>{saving ? "Saving..." : editing ? "Save changes" : <><Plus size={16} />Create workflow</>}</button></div>
            </form>
          </section>
        </div>
      )}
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
  const localDate = new Date(new Date(date).getTime() - new Date(date).getTimezoneOffset() * 60000);
  return localDate.toISOString().slice(0, 16);
}

export default App;
