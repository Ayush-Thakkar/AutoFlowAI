import { useMemo, useState } from "react";
import {
  Bot,
  CheckCircle2,
  Copy,
  Database,
  History,
  KeyRound,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Variable as VariableIcon,
  Wrench,
} from "lucide-react";

const ACTION_TYPE_OPTIONS = [
  { value: "all", label: "All step types" },
  { value: "ai", label: "AI" },
  { value: "agent", label: "AI Agent" },
  { value: "http", label: "HTTP Request" },
  { value: "email", label: "Email" },
  { value: "sms", label: "SMS" },
  { value: "call", label: "Phone Call" },
  { value: "condition", label: "Filter" },
  { value: "delay", label: "Delay" },
  { value: "table", label: "Data Table" },
  { value: "value", label: "Stored Value" },
  { value: "sheet", label: "Spreadsheet" },
];

function inferSheetCellTypes(rows) {
  const types = {};
  for (const row of rows || []) {
    for (const [key, value] of Object.entries(row || {})) {
      if (value === null || value === undefined || value === "") continue;
      if (!types[key]) {
        types[key] = typeof value === "number" && Number.isFinite(value)
          ? "number"
          : typeof value === "boolean" ? "boolean" : "text";
      } else if (types[key] === "number" && (typeof value !== "number" || !Number.isFinite(value))) {
        types[key] = "text";
      } else if (types[key] === "boolean" && typeof value !== "boolean") {
        types[key] = "text";
      }
    }
  }
  return types;
}

export default function PersonalPanel({
  activeTab,
  onSelectTab,
  credentialsData,
  nodeExecutions,
  variables,
  tables,
  spreadsheets = [],
  onDownloadSpreadsheet,
  onDeleteSpreadsheet,
  onReadSpreadsheet,
  onSaveSpreadsheet,
  autofixCandidates,
  personalBusy,
  personalError,
  personalMessage,
  onClearNotice,
  onRefreshTab,
  onCreateCredential,
  onDeleteCredential,
  onClearNodeExecutions,
  onCreateVariable,
  onDeleteVariable,
  onCreateTable,
  onAddTableRow,
  onDeleteTableRow,
  onDeleteTable,
  onUpdateTable,
  onDiagnoseAutofix,
  onApplyAutofix,
  onOpenAssistant,
  onOpenWorkflowById,
  formatDateTime,
}) {
  const [copiedKey, setCopiedKey] = useState("");
  const [sheetEditor, setSheetEditor] = useState(null);
  const [sheetCellTypes, setSheetCellTypes] = useState({});
  const [sheetError, setSheetError] = useState("");

  async function openSheet(id) {
    setSheetError("");
    try {
      const sheet = await onReadSpreadsheet(id);
      setSheetCellTypes(inferSheetCellTypes(sheet.rows || []));
      setSheetEditor(sheet);
    }
    catch (error) { setSheetError(error.message); }
  }
  async function saveSheet() {
    const hasInvalidNumber = (sheetEditor.rows || []).some(row => Object.entries(row || {}).some(([key, value]) => {
      if (sheetCellTypes[key] !== "number") return false;
      if (value === "" || value === null || value === undefined) return false;
      return typeof value !== "number" || !Number.isFinite(value);
    }));
    if (hasInvalidNumber) {
      setSheetError("Enter a valid number in each numeric cell before saving.");
      return;
    }
    try { await onSaveSpreadsheet(sheetEditor._id, sheetEditor.rows); setSheetEditor(null); setSheetError(""); }
    catch (error) { setSheetError(error.response?.data?.message || error.message); }
  }
  function editCell(index, key, value) {
    setSheetEditor(current => current ? { ...current, rows: current.rows.map((row, i) => i === index ? { ...row, [key]: value } : row) } : current);
  }
  function addSheetRow() {
    setSheetEditor(current => {
      const keys = new Set(Object.keys(sheetCellTypes));
      for (const row of current.rows || []) {
        for (const key of Object.keys(row || {})) keys.add(key);
      }
      return {
        ...current,
        rows: [...current.rows, Object.fromEntries([...keys].map(key => [key, ""]))],
      };
    });
  }
  const [credForm, setCredForm] = useState({
    name: "",
    platform: "",
    accountIdentifier: "",
    authType: "api_key",
    secret: "",
    notes: "",
  });
  const [execTypeFilter, setExecTypeFilter] = useState("all");
  const [execStatusFilter, setExecStatusFilter] = useState("all");
  const [varForm, setVarForm] = useState({ key: "", value: "", description: "", isSecret: false });
  const [tableForm, setTableForm] = useState({ name: "", description: "", columnsText: "" });
  const [columnTypes, setColumnTypes] = useState({});
  const [selectedTableId, setSelectedTableId] = useState("");
  const [tableEdit, setTableEdit] = useState(null);
  const [tableDelete, setTableDelete] = useState(null);
  const [rowDraft, setRowDraft] = useState({});
  const [diagnosesByWorkflow, setDiagnosesByWorkflow] = useState({});
  const [diagnosingId, setDiagnosingId] = useState("");
  const [applyingId, setApplyingId] = useState("");

  const activeDiagnoses = useMemo(() => {
    const candidatesById = new Map(autofixCandidates.map((candidate) => [candidate.id, candidate]));
    return Object.fromEntries(
      Object.entries(diagnosesByWorkflow).filter(([workflowId, diagnosis]) => {
        const candidate = candidatesById.get(workflowId);
        return candidate && diagnosis.candidateUpdatedAt === (candidate.updatedAt || "");
      })
    );
  }, [autofixCandidates, diagnosesByWorkflow]);

  function copyToken(token) {
    navigator.clipboard?.writeText(token);
    setCopiedKey(token);
    setTimeout(() => setCopiedKey(""), 1800);
  }

  const activeTable = tables.find((t) => t.id === selectedTableId) || tables[0] || null;

  async function saveTableEdit(event) {
    event.preventDefault();
    const { id, name, description, columns, rows } = tableEdit;
    if (new Set(columns.map(c => c.name.trim().toLowerCase())).size !== columns.length || columns.some(c => !c.name.trim())) return;
    if (await onUpdateTable(id, { name, description, columns, rows })) setTableEdit(null);
  }

  function renameEditColumn(index, name) {
    setTableEdit(current => {
      const old = current.columns[index].name;
      if (current.columns.some((c, i) => i !== index && c.name === name)) return current;
      return { ...current, columns: current.columns.map((c, i) => i === index ? { ...c, name } : c),
        rows: current.rows.map(row => {
          const next = { ...row };
          if (Object.prototype.hasOwnProperty.call(row, old)) { delete next[old]; next[name] = row[old]; }
          return next;
        }) };
    });
  }

  function removeEditColumn(index) {
    if (tableEdit.columns.length <= 1) return;
    const name = tableEdit.columns[index].name;
    if (!window.confirm("Remove column " + name + " and its values?")) return;
    setTableEdit(current => ({ ...current, columns: current.columns.filter((_, i) => i !== index),
      rows: current.rows.map(row => { const next = { ...row }; delete next[name]; return next; }) }));
  }

  const filteredExecutions = nodeExecutions.filter((item) => {
    const matchType = execTypeFilter === "all" || item.actionType === execTypeFilter;
    const matchStatus = execStatusFilter === "all" || item.status === execStatusFilter;
    return matchType && matchStatus;
  });

  async function handleCredSubmit(event) {
    event.preventDefault();
    const ok = await onCreateCredential(credForm);
    if (ok) {
      setCredForm({ name: "", platform: "", accountIdentifier: "", authType: "api_key", secret: "", notes: "" });
    }
  }

  async function handleVarSubmit(event) {
    event.preventDefault();
    const ok = await onCreateVariable(varForm);
    if (ok) {
      setVarForm({ key: "", value: "", description: "", isSecret: false });
    }
  }

  async function handleTableSubmit(event) {
    event.preventDefault();
    const columns = tableForm.columnsText
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean)
      .map((name) => ({ name, type: columnTypes[name] || "text" }));
    const created = await onCreateTable({
      name: tableForm.name,
      description: tableForm.description,
      columns: columns.length ? columns : [{ name: "Value", type: "text" }],
    });
    if (created) {
      setTableForm({ name: "", description: "", columnsText: "" });
      setColumnTypes({});
      setSelectedTableId(created.id);
      setRowDraft({});
    }
  }

  async function handleAddRow(event) {
    event.preventDefault();
    if (!activeTable) return;
    const ok = await onAddTableRow(activeTable.id, rowDraft);
    if (ok) setRowDraft({});
  }

  async function handleDiagnose(workflowId) {
    if (diagnosingId || applyingId) return;
    const candidate = autofixCandidates.find((item) => item.id === workflowId);
    setDiagnosingId(workflowId);
    try {
      const result = await onDiagnoseAutofix(workflowId);
      if (result) {
        const activeIds = new Set(autofixCandidates.map((item) => item.id));
        setDiagnosesByWorkflow((prev) => {
          const next = Object.fromEntries(
            Object.entries(prev).filter(([id]) => activeIds.has(id))
          );
          next[workflowId] = { ...result, candidateUpdatedAt: candidate?.updatedAt || "" };
          return next;
        });
      }
    } finally {
      setDiagnosingId("");
    }
  }

  async function handleApply(workflowId) {
    if (diagnosingId || applyingId) return;
    const diagnosis = activeDiagnoses[workflowId] || diagnosesByWorkflow[workflowId];
    if (!diagnosis?.proposedPatch) return;
    setApplyingId(workflowId);
    try {
      const ok = await onApplyAutofix(workflowId, diagnosis.proposedPatch);
      if (ok) {
        setDiagnosesByWorkflow((prev) => {
          const next = { ...prev };
          delete next[workflowId];
          return next;
        });
      }
    } finally {
      setApplyingId("");
    }
  }

  const tabs = [
    { id: "credentials", label: "Credentials", icon: KeyRound },
    { id: "executions", label: "Executions", icon: History },
    { id: "variables", label: "Variables", icon: VariableIcon },
    { id: "tables", label: "Data Tables", icon: Database },
    { id: "spreadsheets", label: "Spreadsheets", icon: Database },
    { id: "agents", label: "Agents", icon: Bot },
    { id: "autofix", label: "Autofix", icon: Wrench },
  ];

  return (
    <section className="personal-panel">
      <section className="page-heading">
        <div>
          <div className="eyebrow"><span className="eyebrow-dot" />PERSONAL HUB</div>
          <h1>Personal</h1>
          <p className="page-subtitle">Manage registered credentials, node test executions, variables, data tables, agents, and autofix.</p>
        </div>
        <button type="button" className="secondary-button" onClick={() => onRefreshTab(activeTab)} disabled={personalBusy}>
          <RefreshCw size={14} />Refresh
        </button>
      </section>

      <div className="personal-subnav" role="tablist" aria-label="Personal sections">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              className={`personal-tab-btn ${activeTab === tab.id ? "active" : ""}`}
              onClick={() => onSelectTab(tab.id)}
            >
              <Icon size={14} />
              <span>{tab.label}</span>
              {tab.id === "autofix" && autofixCandidates.length > 0 && (
                <span className="personal-badge-warn">{autofixCandidates.length}</span>
              )}
            </button>
          );
        })}
      </div>

      {personalMessage && (
        <div className="workspace-success" role="status">
          <span>{personalMessage}</span>
          <button type="button" className="row-action" onClick={onClearNotice}>Dismiss</button>
        </div>
      )}
      {personalError && (
        <div className="settings-error" role="alert">{personalError}</div>
      )}

      {activeTab === "credentials" && (
        <div className="personal-stack">
          <section className="workflow-section personal-card">
            <div className="personal-card-head">
              <div>
                <h2>Built-in Node Connections</h2>
                <p>Environment-level accounts and capabilities powering your Email, AI, and Call nodes.</p>
              </div>
            </div>
            <div className="personal-capabilities-grid">
              {(credentialsData.capabilities || []).map((cap) => (
                <article className="personal-subcard" key={cap.id}>
                  <div className="personal-subcard-top">
                    <strong>{cap.platform}</strong>
                    <span className={`status-pill ${cap.statusLabel ? "status-paused" : cap.configured ? "status-active" : "status-paused"}`}>
                      <i />{cap.statusLabel || (cap.configured ? "Connected" : "Not set")}
                    </span>
                  </div>
                  <small className="personal-meta">Account / Target: <b>{cap.account}</b></small>
                  <p className="personal-note">{cap.detail}</p>
                </article>
              ))}
            </div>
          </section>

          <section className="workflow-section personal-card">
            <div className="personal-card-head">
              <div>
                <h2>Registered Platform Credentials</h2>
                <p>Track accounts you registered on external services and encrypt API tokens for use via <code>{"{{cred.alias}}"}</code>.</p>
              </div>
            </div>
            <form className="personal-form-grid" onSubmit={handleCredSubmit}>
              <label className="form-label">
                Label <span>*</span>
                <input
                  required
                  maxLength={80}
                  value={credForm.name}
                  onChange={(e) => setCredForm({ ...credForm, name: e.target.value })}
                  placeholder="e.g. GitHub Release Token"
                />
              </label>
              <label className="form-label">
                Platform / Service <span>*</span>
                <input
                  required
                  maxLength={80}
                  value={credForm.platform}
                  onChange={(e) => setCredForm({ ...credForm, platform: e.target.value })}
                  placeholder="e.g. GitHub, Slack, Stripe, OpenWeather"
                />
              </label>
              <label className="form-label">
                Registered account / email
                <input
                  maxLength={160}
                  value={credForm.accountIdentifier}
                  onChange={(e) => setCredForm({ ...credForm, accountIdentifier: e.target.value })}
                  placeholder="you@company.com or @handle"
                />
              </label>
              <label className="form-label">
                Credential type
                <select
                  value={credForm.authType}
                  onChange={(e) => setCredForm({ ...credForm, authType: e.target.value })}
                >
                  <option value="api_key">API Key</option>
                  <option value="bearer">Bearer Token</option>
                  <option value="webhook_secret">Webhook Secret</option>
                  <option value="basic">Basic Auth</option>
                  <option value="oauth_note">Registered Account (No Token)</option>
                  <option value="custom">Custom</option>
                </select>
              </label>
              {credForm.authType !== "oauth_note" && (
                <label className="form-label">
                  Secret / Token <span>*</span>
                  <input
                    type="password"
                    required
                    value={credForm.secret}
                    onChange={(e) => setCredForm({ ...credForm, secret: e.target.value })}
                    placeholder="Stored encrypted with AES-256-GCM"
                  />
                </label>
              )}
              <label className="form-label">
                Notes
                <input
                  maxLength={400}
                  value={credForm.notes}
                  onChange={(e) => setCredForm({ ...credForm, notes: e.target.value })}
                  placeholder="Which workflow or node uses this"
                />
              </label>
              <div className="personal-form-actions">
                <button type="submit" className="primary-button" disabled={personalBusy}>
                  <Plus size={14} />Save credential
                </button>
              </div>
            </form>

            <div className="personal-list">
              {(credentialsData.credentials || []).length === 0 ? (
                <p className="evaluator-empty">No external credentials registered yet.</p>
              ) : (
                credentialsData.credentials.map((cred) => {
                  const token = `{{cred.${cred.alias}}}`;
                  return (
                    <article className="personal-list-row" key={cred.id}>
                      <div>
                        <strong>{cred.name} <small className="category-badge">{cred.platform}</small></strong>
                        <small>
                          {cred.accountIdentifier ? `Account: ${cred.accountIdentifier} · ` : ""}
                          Type: {cred.authType} · Secret: <code>{cred.maskedPreview}</code>
                          {cred.notes ? ` · ${cred.notes}` : ""}
                        </small>
                      </div>
                      <div className="personal-row-actions">
                        <button
                          type="button"
                          className="secondary-button"
                          onClick={() => copyToken(token)}
                          title="Copy variable placeholder"
                        >
                          <Copy size={12} />{copiedKey === token ? "Copied" : token}
                        </button>
                        <button
                          type="button"
                          className="row-action delete-action"
                          onClick={() => onDeleteCredential(cred.id)}
                        >
                          Remove
                        </button>
                      </div>
                    </article>
                  );
                })
              )}
            </div>
          </section>
        </div>
      )}

      {activeTab === "executions" && (
        <section className="workflow-section personal-card">
          <div className="personal-card-head">
            <div>
              <h2>Node Test Executions</h2>
              <p>Complete history of every individual node test run (from Evaluator or Canvas Step Test).</p>
            </div>
            {nodeExecutions.length > 0 && (
              <button type="button" className="row-action delete-action" onClick={onClearNodeExecutions}>
                <Trash2 size={13} /> Clear history
              </button>
            )}
          </div>

          <div className="list-toolbar">
            <div className="toolbar-filters">
              <label className="filter-control">
                <span>Node</span>
                <select value={execTypeFilter} onChange={(e) => setExecTypeFilter(e.target.value)}>
                  {ACTION_TYPE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
              </label>
              <label className="filter-control">
                <span>Status</span>
                <select value={execStatusFilter} onChange={(e) => setExecStatusFilter(e.target.value)}>
                  <option value="all">All statuses</option>
                  <option value="Completed">Completed</option>
                  <option value="Sent">Sent</option>
                  <option value="Ready">Ready</option>
                  <option value="Matched">Matched</option>
                  <option value="Not matched">Not matched</option>
                  <option value="Failed">Failed</option>
                </select>
              </label>
            </div>
            <small className="personal-meta">{filteredExecutions.length} test run{filteredExecutions.length === 1 ? "" : "s"}</small>
          </div>

          <div className="history-list" style={{ padding: "14px 20px" }}>
            {filteredExecutions.length === 0 ? (
              <div className="history-empty">No individual node tests recorded yet. Open any workflow’s Evaluator tab and test a step.</div>
            ) : (
              filteredExecutions.map((entry) => (
                <article className="history-entry" key={entry.id || entry._id}>
                  <span className={`history-status history-status-${String(entry.status || "completed").toLowerCase().replace(/\s+/g, "-")}`}>
                    {entry.status}
                  </span>
                  <div className="history-entry-copy">
                    <strong>
                      {entry.actionType.toUpperCase()} · {entry.stepSummary || "Step test"}
                      {entry.workflowName ? ` (${entry.workflowName})` : ""}
                      {Number.isFinite(entry.durationMs) ? ` · ${entry.durationMs}ms` : ""}
                    </strong>
                    <small>Tested {formatDateTime(entry.testedAt)}</small>
                    {entry.sampleInput && <small>Sample input: {entry.sampleInput.slice(0, 140)}{entry.sampleInput.length > 140 ? "…" : ""}</small>}
                    {entry.error && <p>{entry.error}</p>}
                    {entry.output && <pre className="ai-output-preview">{entry.output}</pre>}
                  </div>
                </article>
              ))
            )}
          </div>
        </section>
      )}

      {activeTab === "variables" && (
        <section className="workflow-section personal-card">
          <div className="personal-card-head">
            <div>
              <h2>Personal Variables</h2>
              <p>Define reusable constants or secrets and inject them into any workflow step using <code>{"{{var.KEY_NAME}}"}</code>.</p>
            </div>
          </div>

          <form className="personal-form-grid" onSubmit={handleVarSubmit}>
            <label className="form-label">
              Key <span>*</span>
              <input
                required
                maxLength={60}
                value={varForm.key}
                onChange={(e) => setVarForm({ ...varForm, key: e.target.value })}
                placeholder="e.g. ONCALL_EMAIL"
              />
            </label>
            <label className="form-label">
              Value <span>*</span>
              <input
                required
                type={varForm.isSecret ? "password" : "text"}
                maxLength={4000}
                value={varForm.value}
                onChange={(e) => setVarForm({ ...varForm, value: e.target.value })}
                placeholder="Value injected at runtime"
              />
            </label>
            <label className="form-label">
              Description
              <input
                maxLength={240}
                value={varForm.description}
                onChange={(e) => setVarForm({ ...varForm, description: e.target.value })}
                placeholder="Optional note"
              />
            </label>
            <label className="setting-toggle personal-inline-toggle">
              <span>
                <strong>Mask as secret</strong>
                <small>Hides value in UI and from the AI Assistant</small>
              </span>
              <input
                type="checkbox"
                checked={varForm.isSecret}
                onChange={(e) => setVarForm({ ...varForm, isSecret: e.target.checked })}
              />
            </label>
            <div className="personal-form-actions">
              <button type="submit" className="primary-button" disabled={personalBusy}>
                <Plus size={14} />Save variable
              </button>
            </div>
          </form>

          <div className="personal-list">
            {variables.length === 0 ? (
              <p className="evaluator-empty">No variables created yet.</p>
            ) : (
              variables.map((item) => {
                const token = `{{var.${item.key}}}`;
                return (
                  <article className="personal-list-row" key={item.id}>
                    <div>
                      <strong>{item.key} {item.isSecret && <span className="category-badge">Secret</span>}</strong>
                      <small>
                        Value: <code>{item.isSecret ? item.maskedPreview : item.value}</code>
                        {item.description ? ` · ${item.description}` : ""}
                      </small>
                    </div>
                    <div className="personal-row-actions">
                      <button type="button" className="secondary-button" onClick={() => copyToken(token)}>
                        <Copy size={12} />{copiedKey === token ? "Copied" : token}
                      </button>
                      <button type="button" className="row-action delete-action" onClick={() => onDeleteVariable(item.id)}>
                        Delete
                      </button>
                    </div>
                  </article>
                );
              })
            )}
          </div>
        </section>
      )}

      {activeTab === "spreadsheets" && (
        <section className="workflow-section personal-card">
          <h2>Spreadsheets</h2>
          <p>Files created by Spreadsheet steps can be downloaded as Excel or CSV.</p>
          {!spreadsheets.length && <p>No spreadsheets yet. Run a workflow with a Spreadsheet step.</p>}
          {spreadsheets.map(sheet => (
            <div className="personal-row-actions" key={sheet._id}>
              <strong>{sheet.name} ({sheet.rowCount} rows)</strong>
              <button type="button" className="secondary-button" onClick={() => openSheet(sheet._id)}>Edit cells</button>
              <button type="button" className="secondary-button" onClick={() => onDownloadSpreadsheet(sheet._id, "xlsx", sheet.name)}>Excel</button>
              <button type="button" className="secondary-button" onClick={() => onDownloadSpreadsheet(sheet._id, "csv", sheet.name)}>CSV</button>
              <button type="button" className="row-action delete-action" onClick={() => onDeleteSpreadsheet(sheet._id)}>Delete</button>
            </div>
          ))}
          {sheetError && <p role="alert">{sheetError}</p>}
          {sheetEditor && <div className="personal-table-body">
            <h3>{sheetEditor.name}</h3>
            <div style={{ overflowX: "auto" }}><table><thead><tr>
              {[...new Set(sheetEditor.rows.flatMap(row => Object.keys(row)))].map(key => <th key={key}>{key}</th>)}
            </tr></thead><tbody>{sheetEditor.rows.map((row, index) => <tr key={index}>
              {[...new Set(sheetEditor.rows.flatMap(item => Object.keys(item)))].map(key => <td key={key}>
                {sheetCellTypes[key] === "boolean" ? (
                  <select aria-label={key + " row " + (index + 1)} value={row[key] === true ? "true" : row[key] === false ? "false" : ""}
                    onChange={event => editCell(index, key, event.target.value === "" ? "" : event.target.value === "true")}>
                    <option value="">Blank</option><option value="true">True</option><option value="false">False</option>
                  </select>
                ) : (
                  <input aria-label={key + " row " + (index + 1)} type={sheetCellTypes[key] === "number" ? "number" : "text"}
                    value={String(row[key] ?? "")} onChange={event => {
                      const value = event.target.value;
                      const nextValue = sheetCellTypes[key] === "number"
                        ? (value === "" ? "" : Number.isFinite(Number(value)) ? Number(value) : value)
                        : value;
                      editCell(index, key, nextValue);
                    }} />
                )}
              </td>)}
            </tr>)}</tbody></table></div>
            <button type="button" className="secondary-button" disabled={sheetEditor.rows.length >= 100} onClick={addSheetRow}>Add row</button>
            <button type="button" className="primary-button" onClick={saveSheet}>Save cells</button>
            <button type="button" className="secondary-button" onClick={() => setSheetEditor(null)}>Cancel</button>
          </div>}
        </section>
      )}

      {activeTab === "tables" && (
        <div className="personal-stack">
          <section className="workflow-section personal-card">
            <div className="personal-card-head">
              <div>
                <h2>Data Tables</h2>
                <p>Store structured records in AutoFlowAI. Read or append rows inside workflows with the <strong>Data Table</strong> step or <code>{"{{table.slug}}"}</code>.</p>
              </div>
            </div>
            <form className="personal-form-grid data-table-create-form" onSubmit={handleTableSubmit}>
              <label className="form-label">
                Table name <span>*</span>
                <input
                  required
                  maxLength={60}
                  value={tableForm.name}
                  onChange={(e) => setTableForm({ ...tableForm, name: e.target.value })}
                  placeholder="e.g. Incident Log"
                />
              </label>
              <label className="form-label">
                Columns (comma separated) <span>*</span>
                <input
                  required
                  value={tableForm.columnsText}
                  onChange={(e) => setTableForm({ ...tableForm, columnsText: e.target.value })}
                  placeholder="Name, Status, Notes"
                />
              </label>
              <label className="form-label">
                Description
                <input
                  maxLength={240}
                  value={tableForm.description}
                  onChange={(e) => setTableForm({ ...tableForm, description: e.target.value })}
                  placeholder="What rows are stored here"
                />
              </label>
              <div className="data-table-column-types" style={{ gridColumn: "1 / -1", display: "flex", flexDirection: "column", alignItems: "flex-start" }}>
                {[...new Set(tableForm.columnsText.split(",").map(name => name.trim()).filter(Boolean))].slice(0, 20).map(name => (
                  <label className="form-label" key={name}>{name}
                    <select style={{ width: "auto", minWidth: "unset", alignSelf: "flex-start" }} value={columnTypes[name] || "text"} onChange={event => setColumnTypes(current => ({ ...current, [name]: event.target.value }))}>
                      {["text", "number", "boolean", "date"].map(type => <option key={type} value={type}>{type}</option>)}
                    </select>
                  </label>
                ))}
              </div>
              <div className="personal-form-actions">
                <button type="submit" className="primary-button" disabled={personalBusy}>
                  <Plus size={14} />Create table
                </button>
              </div>
            </form>
          </section>

          {tables.length > 0 && (
            <section className="workflow-section personal-card">
              <div className="personal-table-bar">
                <div className="personal-table-tabs">
                  {tables.map((table) => (
                    <button
                      key={table.id}
                      type="button"
                      className={`template-pill ${activeTable?.id === table.id ? "active-pill" : ""}`}
                      onClick={() => { setSelectedTableId(table.id); setRowDraft({}); }}
                    >
                      <Database size={12} />{table.name} ({table.rows.length})
                    </button>
                  ))}
                </div>
                {activeTable && (
                  <div className="personal-row-actions">
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => copyToken(`{{table.${activeTable.slug}}}`)}
                    >
                      <Copy size={12} />{copiedKey === `{{table.${activeTable.slug}}}` ? "Copied" : `{{table.${activeTable.slug}}}`}
                    </button>
                      <button type="button" className="secondary-button" onClick={() => setTableEdit({
                        ...activeTable, columns: activeTable.columns.map(column => ({ ...column })),
                        rows: activeTable.rows.map(row => ({ ...row })),
                      })}>Edit table</button>
                      <button
                      type="button"
                      className="row-action delete-action"
                      onClick={() => setTableDelete(activeTable)}
                    >
                      Delete table
                    </button>
                  </div>
                )}
              </div>

              {activeTable && (
                <div className="personal-table-body">
                  <form className="personal-add-row-form" onSubmit={handleAddRow}>
                    {(activeTable.columns || []).map((col) => (
                      col.type === "boolean" ? <select key={col.name} aria-label={col.name} value={rowDraft[col.name] ?? ""}
                        onChange={event => setRowDraft({ ...rowDraft, [col.name]: event.target.value })}>
                        <option value="">{col.name}</option><option value="true">True</option><option value="false">False</option>
                      </select> : <input
                        key={col.name}
                        aria-label={col.name}
                        type={col.type === "number" ? "number" : col.type === "date" ? "date" : "text"}
                        step={col.type === "number" ? "any" : undefined}
                        placeholder={col.name}
                        value={rowDraft[col.name] ?? ""}
                        onChange={(e) => setRowDraft({ ...rowDraft, [col.name]: e.target.value })}
                      />
                    ))}
                    <button type="submit" className="primary-button">
                      <Plus size={14} />Add row
                    </button>
                  </form>

                  {activeTable.rows.length === 0 ? (
                    <p className="evaluator-empty">No rows in “{activeTable.name}” yet. Add one above or append via a workflow.</p>
                  ) : (
                    <div className="data-table-scroll">
                      <table className="data-table-grid">
                        <thead>
                          <tr>
                            {(activeTable.columns || []).map((col) => (
                              <th key={col.name}>{col.name}</th>
                            ))}
                            <th>Extra / JSON</th>
                            <th />
                          </tr>
                        </thead>
                        <tbody>
                          {activeTable.rows.map((row, idx) => {
                            const colNames = new Set((activeTable.columns || []).map((c) => c.name));
                            const extraEntries = Object.entries(row).filter(([k]) => k !== "_rowId" && !colNames.has(k));
                            return (
                              <tr key={row._rowId || idx}>
                                {(activeTable.columns || []).map((col) => (
                                  <td key={col.name}>{String(row[col.name] ?? "")}</td>
                                ))}
                                <td>{extraEntries.length ? JSON.stringify(Object.fromEntries(extraEntries)) : "—"}</td>
                                <td className="data-table-row-actions">
                                  <button
                                    type="button"
                                    className="row-action delete-action"
                                    onClick={() => onDeleteTableRow(activeTable.id, row._rowId)}
                                  >
                                    Remove
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {tableEdit && <div className="modal-backdrop account-modal-backdrop workspace-confirm-backdrop">
        <section className="modal workspace-confirm-modal" role="dialog" aria-modal="true" aria-label="Edit data table">
          <h2>Edit data table</h2>
          <form onSubmit={saveTableEdit}>
            <label className="form-label">Table name<input required maxLength={60} value={tableEdit.name} onChange={e => setTableEdit({ ...tableEdit, name: e.target.value })} /></label>
            <label className="form-label">Description<input maxLength={240} value={tableEdit.description || ""} onChange={e => setTableEdit({ ...tableEdit, description: e.target.value })} /></label>
            {tableEdit.columns.map((column, index) => <div className="form-label" key={index}>
              <input aria-label="Column name" required maxLength={50} value={column.name} onChange={e => renameEditColumn(index, e.target.value)} />
              <select value={column.type} onChange={e => setTableEdit({ ...tableEdit, columns: tableEdit.columns.map((c, i) => i === index ? { ...c, type: e.target.value } : c) })}>
                {["text", "number", "boolean", "date"].map(type => <option key={type}>{type}</option>)}
              </select>
              <button type="button" className="row-action delete-action" disabled={tableEdit.columns.length <= 1} onClick={() => removeEditColumn(index)}>Remove column</button>
            </div>)}
            <button type="button" className="secondary-button" disabled={tableEdit.columns.length >= 20} onClick={() => {
              let n = 1; while (tableEdit.columns.some(c => c.name === "Column " + n)) n++;
              setTableEdit({ ...tableEdit, columns: [...tableEdit.columns, { name: "Column " + n, type: "text" }] });
            }}>Add column</button>
            {tableEdit.rows.map((row, index) => <fieldset key={row._rowId || index}><legend>Row {index + 1}</legend>
              {tableEdit.columns.map(column => <label className="form-label" key={column.name}>{column.name}
                {column.type === "boolean" ? <select value={String(row[column.name] ?? "")} onChange={e => setTableEdit({ ...tableEdit, rows: tableEdit.rows.map((r, i) => i === index ? { ...r, [column.name]: e.target.value } : r) })}>
                  <option value="">Empty</option><option value="true">True</option><option value="false">False</option>
                </select> : <input type={column.type === "number" ? "number" : column.type === "date" ? "date" : "text"} step={column.type === "number" ? "any" : undefined}
                  value={String(row[column.name] ?? "")} onChange={e => setTableEdit({ ...tableEdit, rows: tableEdit.rows.map((r, i) => i === index ? { ...r, [column.name]: e.target.value } : r) })} />}
              </label>)}
            </fieldset>)}
            {personalError && <p role="alert">{personalError}</p>}
            <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setTableEdit(null)}>Cancel</button><button className="primary-button" disabled={personalBusy}>Save changes</button></div>
          </form>
        </section>
      </div>}
      {tableDelete && <div className="modal-backdrop account-modal-backdrop workspace-confirm-backdrop">
        <section className="modal workspace-confirm-modal" role="dialog" aria-modal="true" aria-label="Delete data table">
          <h2>Delete “{tableDelete.name}”?</h2>
          <p className="modal-description">All rows will be permanently deleted. Workflows using this table may fail.</p>
          <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setTableDelete(null)}>Cancel</button>
            <button type="button" className="primary-button danger-button" disabled={personalBusy} onClick={async () => { if (await onDeleteTable(tableDelete.id)) setTableDelete(null); }}>Delete table</button></div>
        </section>
      </div>}

      {activeTab === "agents" && (
        <section className="workflow-section personal-card">
          <div className="personal-card-head">
            <div>
              <h2>Personal Agents</h2>
              <p>Dedicated space for your autonomous agent profiles. Custom agent modules will plug in here when prepared.</p>
            </div>
          </div>
          <div className="personal-capabilities-grid">
            <article className="personal-subcard">
              <div className="personal-subcard-top">
                <strong>Workflow Assistant (Built-in)</strong>
                <span className="status-pill status-active"><i />Active</span>
              </div>
              <p className="personal-note">
                Full-capability assistant with access to workflow creation, edits, runs, step tests, variables, data tables, and autofix.
              </p>
              <button type="button" className="secondary-button" onClick={onOpenAssistant}>
                <Bot size={14} />Open Workflow Assistant
              </button>
            </article>
            <article className="personal-subcard personal-subcard-dashed">
              <div className="personal-subcard-top">
                <strong>Custom Agent Modules</strong>
                <span className="status-pill status-paused"><i />Coming soon</span>
              </div>
              <p className="personal-note">
                Reserved slot for your custom persona agents, autonomous monitors, and multi-agent pipelines when prepared.
              </p>
            </article>
          </div>
        </section>
      )}

      {activeTab === "autofix" && (
        <section className="workflow-section personal-card">
          <div className="personal-card-head">
            <div>
              <h2>Autofix</h2>
              <p>Detects workflows with failed runs, diagnoses the root cause using AI, and applies fixes only with your permission.</p>
            </div>
          </div>

          <div className="personal-list">
            {autofixCandidates.length === 0 ? (
              <div className="empty-state" style={{ minHeight: 190 }}>
                <div className="empty-icon"><CheckCircle2 size={22} /></div>
                <strong>No failing workflows detected</strong>
                <p>All accessible workflows look healthy with no recent failed executions.</p>
              </div>
            ) : (
              autofixCandidates.map((item) => {
                const diagnosis = activeDiagnoses[item.id];
                const latestFailure = item.recentFailures?.[0];
                return (
                  <article className="autofix-card" key={item.id}>
                    <div className="autofix-card-head">
                      <div>
                        <strong>
                          <ShieldAlert size={14} className="autofix-warn-icon" /> {item.name}
                          <span className={`status-pill ${item.status === "Active" ? "status-active" : "status-paused"}`} style={{ marginLeft: 8 }}>
                            <i />{item.status}
                          </span>
                        </strong>
                        <small>
                          Trigger: {item.triggerMode}
                          {latestFailure ? ` · Last failed ${formatDateTime(latestFailure.attemptedAt)}` : ""}
                        </small>
                      </div>
                      <div className="personal-row-actions">
                        <button
                          type="button"
                          className="secondary-button"
                          onClick={() => onOpenWorkflowById(item.id)}
                        >
                          Open in Editor
                        </button>
                        <button
                          type="button"
                          className="primary-button"
                          disabled={Boolean(diagnosingId || applyingId)}
                          onClick={() => handleDiagnose(item.id)}
                        >
                          <Sparkles size={14} />{diagnosingId === item.id ? "Diagnosing…" : "Diagnose & Propose Fix"}
                        </button>
                      </div>
                    </div>

                    {latestFailure && (
                      <div className="autofix-error-box">
                        <strong>Latest Failure ({latestFailure.actionType}):</strong> {latestFailure.error || "Unknown error"}
                      </div>
                    )}

                    {diagnosis && (
                      <div className="autofix-diagnosis-box">
                        <h4>AI Diagnosis</h4>
                        <p>{diagnosis.diagnosis}</p>
                        {diagnosis.requiredActionHint && (
                          <div className="node-test-notice" style={{ marginTop: 8 }}>
                            <strong>Action note:</strong> {diagnosis.requiredActionHint}
                          </div>
                        )}
                        {diagnosis.summaryOfChanges?.length > 0 && (
                          <ul className="autofix-changes">
                            {diagnosis.summaryOfChanges.map((change, idx) => (
                              <li key={idx}>{change}</li>
                            ))}
                          </ul>
                        )}
                        {diagnosis.canAutoFix && (
                          <div className="autofix-approve-row">
                            <button
                              type="button"
                              className="primary-button"
                              disabled={Boolean(diagnosingId || applyingId)}
                              onClick={() => handleApply(item.id)}
                            >
                              <Wrench size={14} />{applyingId === item.id ? "Applying fix…" : "Approve & Apply Fix"}
                            </button>
                            <span className="field-hint" style={{ margin: 0 }}>
                              No changes are saved until you click Approve.
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                  </article>
                );
              })
            )}
          </div>
        </section>
      )}
    </section>
  );
}
