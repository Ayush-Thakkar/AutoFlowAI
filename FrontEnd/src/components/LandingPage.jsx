import { useState } from "react";
import logo from "../../Logo.png";
import "../landing.css";
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Bot,
  CheckCircle2,
  Clock3,
  Cpu,
  GitBranch,
  Globe,
  Hourglass,
  KeyRound,
  Layers,
  Mail,
  Moon,
  Phone,
  Play,
  Repeat,
  ShieldCheck,
  Sparkles,
  Sun,
  Users,
  Webhook,
  Workflow,
  Zap,
} from "lucide-react";

const HERO_SCENARIOS = [
  {
    id: "webhook-triage",
    label: "Webhook → AI → Alert",
    badge: "Event-driven",
    nodes: [
      {
        id: "trigger",
        kind: "trigger",
        title: "Incoming Webhook",
        subtitle: "POST /api/webhooks/:id/:token",
        preview: '{"service":"billing","err":502}',
        icon: Webhook,
        colorClass: "rf-icon-trigger",
        inputTitle: "Trigger Payload",
        inputCode: 'POST /api/webhooks/675a.../tok_9f2a\n{\n  "service": "billing-api",\n  "status": 502,\n  "message": "Gateway timeout on checkout"\n}',
        outputTitle: "Context Exported",
        outputCode: '{{trigger.payload}} = {"service":"billing-api","status":502,...}\n{{trigger.type}}    = "webhook"',
        duration: "4ms",
      },
      {
        id: "ai",
        kind: "ai",
        title: "AI Action (Classify)",
        subtitle: "Analyze & label urgency",
        preview: "Classify URGENT vs NORMAL",
        icon: Sparkles,
        colorClass: "rf-icon-ai",
        inputTitle: "Prompt + Input",
        inputCode: 'Mode: classify\nCriteria: Reply URGENT if outage or payment failure.\nInput: {{trigger.payload}}',
        outputTitle: "AI Output ({{ai_output}})",
        outputCode: 'URGENT — Billing checkout API is returning HTTP 502 gateway timeouts.',
        duration: "620ms",
      },
      {
        id: "condition",
        kind: "condition",
        title: "Condition / Filter",
        subtitle: "ai_output contains URGENT",
        preview: "Gate downstream alerts",
        icon: GitBranch,
        colorClass: "rf-icon-condition",
        inputTitle: "Rule Evaluated",
        inputCode: 'Source: ai_output\nOperator: contains\nMatch value: "URGENT"',
        outputTitle: "Gate Decision",
        outputCode: 'Matched -> Continuing workflow.\n(If false, stops cleanly as Skipped)',
        duration: "1ms",
      },
      {
        id: "email",
        kind: "email",
        title: "Send Email",
        subtitle: "Notify on-call inbox",
        preview: "On-call alert: {{ai_output}}",
        icon: Mail,
        colorClass: "rf-icon-email",
        inputTitle: "Templated Email",
        inputCode: 'To: oncall@company.com\nSubject: Urgent Incident — {{workflow.name}}\nBody: {{ai_output}}',
        outputTitle: "Delivery Status",
        outputCode: 'Status: Sent via SMTP\nLogged to ExecutionHistory (625ms total)',
        duration: "290ms",
      },
    ],
  },
  {
    id: "http-digest",
    label: "HTTP Check → AI → Email",
    badge: "API pipeline",
    nodes: [
      {
        id: "trigger",
        kind: "trigger",
        title: "Daily Schedule",
        subtitle: "Every day at 09:00",
        preview: "Timezone-aware cron",
        icon: Clock3,
        colorClass: "rf-icon-trigger",
        inputTitle: "Schedule Trigger",
        inputCode: 'triggerMode: "schedule"\nrecurrence: "daily"\ntimeZone: "Asia/Kolkata"',
        outputTitle: "Execution Context",
        outputCode: '{{trigger.type}}    = "scheduled"\n{{workflow.name}}   = "Release Watch"',
        duration: "2ms",
      },
      {
        id: "http",
        kind: "http",
        title: "HTTP Request (GET)",
        subtitle: "Fetch external JSON API",
        preview: "GET https://api.github.com/...",
        icon: Globe,
        colorClass: "rf-icon-http",
        inputTitle: "Outbound Request",
        inputCode: 'GET https://api.github.com/repos/org/app/releases/latest\nTimeout: 15,000ms',
        outputTitle: "HTTP Response",
        outputCode: '{{http.status}} = "200"\n{{http.body}}   = {"tag_name":"v2.8.0","body":"Added webhook retries..."}',
        duration: "184ms",
      },
      {
        id: "ai",
        kind: "ai",
        title: "AI Action (Summarize)",
        subtitle: "Turn raw JSON into digest",
        preview: "3 key bullet points",
        icon: Sparkles,
        colorClass: "rf-icon-ai",
        inputTitle: "Auto-chained Input",
        inputCode: 'Mode: summarize\nPrompt: Summarize release highlights in 3 bullets.\nInput: {{http.body}}',
        outputTitle: "AI Summary",
        outputCode: '• v2.8.0 shipped webhook retry support\n• Latency reduced by 18% on API gateway\n• Security patch included for token rotation',
        duration: "540ms",
      },
      {
        id: "email",
        kind: "email",
        title: "Send Email",
        subtitle: "Deliver morning digest",
        preview: "Summary: {{ai_output}}",
        icon: Mail,
        colorClass: "rf-icon-email",
        inputTitle: "Templated Email",
        inputCode: 'To: team@company.com\nSubject: Morning Release Digest\nBody: {{ai_output}}',
        outputTitle: "Delivery Status",
        outputCode: 'Status: Sent\nSaved in Run History with per-step timings',
        duration: "240ms",
      },
    ],
  },
  {
    id: "escalation-call",
    label: "Email → Delay → Call",
    badge: "Escalation",
    nodes: [
      {
        id: "trigger",
        kind: "trigger",
        title: "Manual or Webhook",
        subtitle: "Run now or POST alert",
        preview: "Trigger escalation chain",
        icon: Zap,
        colorClass: "rf-icon-trigger",
        inputTitle: "Trigger Event",
        inputCode: 'triggerMode: "manual" | "webhook"\nPayload: {"incident":"SLA breach risk"}',
        outputTitle: "Context Ready",
        outputCode: '{{trigger.payload}} = {"incident":"SLA breach risk"}',
        duration: "3ms",
      },
      {
        id: "email",
        kind: "email",
        title: "Send Email",
        subtitle: "First-line notification",
        preview: "Immediate inbox ping",
        icon: Mail,
        colorClass: "rf-icon-email",
        inputTitle: "Email Step",
        inputCode: 'To: lead@company.com\nSubject: Action Required\nBody: {{trigger.payload}}',
        outputTitle: "Email Sent",
        outputCode: 'Status: Sent (185ms)',
        duration: "185ms",
      },
      {
        id: "delay",
        kind: "delay",
        title: "Delay / Wait",
        subtitle: "Pause 60s before call",
        preview: "Wait 60 seconds",
        icon: Hourglass,
        colorClass: "rf-icon-delay",
        inputTitle: "Deterministic Pause",
        inputCode: 'delaySeconds: 60 (supports 1–300s)',
        outputTitle: "Wait Completed",
        outputCode: 'Waited 60 seconds. Preserved all context variables.',
        duration: "60,000ms",
      },
      {
        id: "call",
        kind: "call",
        title: "Phone Call",
        subtitle: "Windows Call Companion",
        preview: "tel:+14155552671",
        icon: Phone,
        colorClass: "rf-icon-call",
        inputTitle: "Desktop Call Handoff",
        inputCode: 'recipientPhone: "+14155552671"\nHanded off to CallCompanion daemon',
        outputTitle: "Call Companion Status",
        outputCode: 'Status: Ready -> Opened on Windows Phone Link',
        duration: "12ms",
      },
    ],
  },
];

const USE_CASES = [
  {
    id: "triage",
    title: "AI Incident Triage & Smart Alerting",
    category: "Webhook + AI + Filter",
    summary: "Filter out noisy webhook events with AI classification so only real incidents reach your inbox or phone.",
    steps: [
      { badge: "Trigger", name: "Incoming Webhook", detail: "Receives JSON from GitHub, Stripe, or monitoring tools." },
      { badge: "AI", name: "Classify Mode", detail: "Evaluates {{trigger.payload}} and outputs URGENT or NORMAL." },
      { badge: "Logic", name: "Condition Gate", detail: "Checks if {{ai_output}} contains URGENT; otherwise skips." },
      { badge: "Action", name: "Send Email", detail: "Emails the AI summary only when action is required." },
    ],
    logs: [
      { step: "AI · classify", status: "Completed", time: "580ms" },
      { step: "Filter · ai_output contains URGENT", status: "Completed", time: "2ms" },
      { step: "Email · oncall@company.com", status: "Sent", time: "245ms" },
    ],
  },
  {
    id: "monitor",
    title: "Zero-Noise API & Website Monitoring",
    category: "Schedule + HTTP + Filter",
    summary: "Poll any health endpoint on a recurring schedule and stay silent unless the payload signals trouble.",
    steps: [
      { badge: "Trigger", name: "Daily / Recurring", detail: "Runs automatically in your browser's configured timezone." },
      { badge: "HTTP", name: "GET Health Check", detail: "Calls your endpoint with optional Bearer headers." },
      { badge: "Logic", name: "Does Not Contain 'ok'", detail: "Stops cleanly as Skipped when everything is healthy." },
      { badge: "Action", name: "Alert Email / Call", detail: "Delivers {{http.status}} and {{http.body}} on failure." },
    ],
    logs: [
      { step: "HTTP · GET https://api.app/health", status: "Completed", time: "142ms" },
      { step: "Filter · http_body not_contains ok", status: "Skipped", time: "1ms" },
    ],
  },
  {
    id: "polling",
    title: "Async Job Polling & Rate-Safe APIs",
    category: "HTTP + Delay + HTTP",
    summary: "Trigger a slow report generation job, wait cleanly with Delay, then fetch and email the completed output.",
    steps: [
      { badge: "HTTP 1", name: "POST Start Job", detail: "Kicks off background export or report generation." },
      { badge: "Delay", name: "Wait 20 Seconds", detail: "Pauses execution (1–300s) without external queues." },
      { badge: "HTTP 2", name: "GET Result", detail: "Fetches finished data into {{http.body}}." },
      { badge: "AI + Mail", name: "Summarize & Send", detail: "Turns raw JSON into executive bullet points." },
    ],
    logs: [
      { step: "HTTP · POST /reports/generate", status: "Completed", time: "210ms" },
      { step: "Delay · 20s wait", status: "Completed", time: "20,003ms" },
      { step: "HTTP · GET /reports/latest", status: "Completed", time: "168ms" },
    ],
  },
  {
    id: "notes",
    title: "Document & Meeting Notes Digest",
    category: "AI + File Upload + Email",
    summary: "Upload .txt, .md, .csv, or .json notes into an AI node to extract action items and email stakeholders.",
    steps: [
      { badge: "Trigger", name: "Manual Run Now", detail: "Launch on-demand right from the dashboard." },
      { badge: "AI", name: "Extract Action Items", detail: "Reads uploaded text or {{last_output}} automatically." },
      { badge: "Action", name: "Send Email", detail: "Inserts {{ai_output}} into a formatted team recap." },
      { badge: "History", name: "Execution Log", detail: "Copy output straight from the Run Result modal." },
    ],
    logs: [
      { step: "AI · action_items", status: "Completed", time: "690ms" },
      { step: "Email · team@company.com", status: "Sent", time: "230ms" },
    ],
  },
];

const ROADMAP_ITEMS = [
  {
    id: "branching",
    category: "Engine & Logic",
    title: "True / False Dual Branching & Parallel Paths",
    inspiration: "Inspired by n8n",
    description: "Route Condition nodes into separate True and False canvas handles so failed checks can trigger fallback alerts, retries, or logging instead of halting.",
  },
  {
    id: "connectors",
    category: "Integrations",
    title: "Native App & OpenClaw-Style Tool Connectors",
    inspiration: "Inspired by Zapier & OpenClaw",
    description: "First-class nodes for Slack, Discord, GitHub, Google Sheets, Notion, and Gmail—plus extensible MCP/skill tool packs for the AI agent.",
  },
  {
    id: "jsonpath",
    category: "Engine & Logic",
    title: "Visual JSON Field Picker & Expressions",
    inspiration: "Inspired by n8n & Zapier",
    description: "Click nested properties like {{http.body.data.customer.email}} or {{trigger.payload.id}} directly in the inspector instead of passing raw text.",
  },
  {
    id: "retries",
    category: "Security & Ops",
    title: "Auto-Retries, Error Branches & Webhook Replay",
    inspiration: "Inspired by n8n",
    description: "Configure exponential backoff for flaky 5xx APIs, route failures to an error workflow, and replay historical payloads in one click.",
  },
  {
    id: "subflows",
    category: "AI & Agents",
    title: "Autonomous Multi-Step Agent & Sub-Workflows",
    inspiration: "Inspired by OpenClaw",
    description: "Let the Workflow Assistant execute read-only diagnostics, loop over array batches, and invoke reusable sub-workflows with approval gates.",
  },
  {
    id: "vault",
    category: "Security & Ops",
    title: "Encrypted Credentials & Secrets Vault",
    inspiration: "Inspired by n8n & Zapier",
    description: "Store API keys, OAuth tokens, and Bearer headers once per workspace and inject them safely without exposing secrets on the canvas.",
  },
];

export default function LandingPage({ theme, onToggleTheme, onOpenAuth, onOpenWorkspace, signedIn = false }) {
  const [scenarioId, setScenarioId] = useState(HERO_SCENARIOS[0].id);
  const [selectedNodeId, setSelectedNodeId] = useState(HERO_SCENARIOS[0].nodes[1].id);
  const [activeUseCaseId, setActiveUseCaseId] = useState(USE_CASES[0].id);
  const [roadmapFilter, setRoadmapFilter] = useState("All");

  const activeScenario = HERO_SCENARIOS.find((item) => item.id === scenarioId) || HERO_SCENARIOS[0];
  const activeHeroNode = activeScenario.nodes.find((node) => node.id === selectedNodeId) || activeScenario.nodes[0];
  const activeUseCase = USE_CASES.find((item) => item.id === activeUseCaseId) || USE_CASES[0];

  const filteredRoadmap = roadmapFilter === "All"
    ? ROADMAP_ITEMS
    : ROADMAP_ITEMS.filter((item) => item.category === roadmapFilter);

  function continueToWorkspace(mode = "signup") {
    if (signedIn) onOpenWorkspace?.();
    else onOpenAuth(mode);
  }

  function selectScenario(nextId) {
    setScenarioId(nextId);
    const nextScenario = HERO_SCENARIOS.find((item) => item.id === nextId);
    if (nextScenario) {
      setSelectedNodeId(nextScenario.nodes[1]?.id || nextScenario.nodes[0].id);
    }
  }

  return (
    <div className="lp-shell" id="top">
      <div className="lp-nav-wrap">
        <header className="lp-container lp-nav">
          <a className="lp-brand" href="#top">
            <img src={logo} alt="AutoFlowAI logo" />
            <span>AutoFlowAI</span>
          </a>

          <nav className="lp-nav-links" aria-label="Landing navigation">
            <a href="#capabilities">Capabilities</a>
            <a href="#interactive-demo">Interactive Demo</a>
            <a href="#assistant-workspaces">AI &amp; Workspaces</a>
            <a href="#architecture">Architecture</a>
            <a href="#roadmap">What&apos;s Next</a>
          </nav>

          <div className="lp-nav-actions">
            <button
              type="button"
              className="theme-toggle"
              onClick={onToggleTheme}
              aria-label={`Switch to ${theme === "light" ? "dark" : "light"} theme`}
              title={`Switch to ${theme === "light" ? "dark" : "light"} theme`}
            >
              {theme === "light" ? <Moon size={15} /> : <Sun size={15} />}
              <span>{theme === "light" ? "Dark" : "Light"}</span>
            </button>
            <button type="button" className="lp-btn-ghost" onClick={() => signedIn ? onOpenWorkspace?.() : onOpenAuth("login")}>
              {signedIn ? "Open workspace" : "Sign in"}
            </button>
            <button type="button" className="lp-btn-primary" onClick={() => continueToWorkspace("signup")}>
              {signedIn ? "Open workspace" : "Get started"} <ArrowRight size={15} />
            </button>
          </div>
        </header>
      </div>

      <main>
        {/* Hero + Interactive Canvas */}
        <section className="lp-hero">
          <div className="lp-container">
            <div className="lp-hero-copy">
              <span className="lp-eyebrow">
                <Sparkles size={13} />
                Visual Automation · AI Agents · Webhooks &amp; Calls
              </span>
              <h1>
                Automate the work between{" "}
                <span className="lp-gradient-text">APIs, AI, and real-world alerts.</span>
              </h1>
              <p className="lp-hero-sub">
                Build visual drag-and-drop workflows combining webhooks, schedules, AI reasoning,
                HTTP requests, conditional filters, delays, emails, and desktop phone calls—with a
                built-in AI Assistant that drafts safely for your review.
              </p>

              <div className="lp-hero-ctas">
                <button
                  type="button"
                  className="lp-btn-primary lp-btn-lg"
                  onClick={() => continueToWorkspace("signup")}
                >
                  Start building free <ArrowRight size={16} />
                </button>
                <a className="lp-btn-secondary lp-btn-lg" href="#interactive-demo">
                  <Play size={15} /> Explore live pipelines
                </a>
              </div>

              <div className="lp-hero-pillars">
                <span><CheckCircle2 size={14} /> React Flow Visual Canvas</span>
                <span><CheckCircle2 size={14} /> Manual · Cron · Webhook Triggers</span>
                <span><CheckCircle2 size={14} /> OpenAI-Compatible AI Nodes</span>
                <span><CheckCircle2 size={14} /> Windows Call Companion</span>
                <span><CheckCircle2 size={14} /> Team Workspaces</span>
              </div>
            </div>

            {/* Interactive Canvas Showcase */}
            <div className="lp-canvas-showcase" aria-label="Interactive workflow canvas preview">
              <div className="lp-showcase-topbar">
                <div className="lp-window-dots" aria-hidden="true">
                  <i /><i /><i />
                </div>
                <div className="lp-scenario-tabs" role="tablist" aria-label="Pipeline scenarios">
                  {HERO_SCENARIOS.map((scenario) => (
                    <button
                      key={scenario.id}
                      type="button"
                      role="tab"
                      aria-selected={scenario.id === activeScenario.id}
                      className={`lp-scenario-tab ${scenario.id === activeScenario.id ? "active" : ""}`}
                      onClick={() => selectScenario(scenario.id)}
                    >
                      <span>{scenario.label}</span>
                    </button>
                  ))}
                </div>
                <span className="lp-showcase-status">
                  <Activity size={12} /> Click any node to inspect
                </span>
              </div>

              <div className="lp-canvas-board">
                <div className="lp-flow-track">
                  {activeScenario.nodes.map((node, index) => {
                    const Icon = node.icon;
                    const isSelected = node.id === activeHeroNode.id;
                    return (
                      <div className="lp-flow-step-group" key={`${activeScenario.id}-${node.id}`}>
                        <button
                          type="button"
                          className={`lp-node-card lp-node-accent-${node.kind} ${isSelected ? "selected" : ""}`}
                          onClick={() => setSelectedNodeId(node.id)}
                        >
                          <div className="lp-node-head">
                            <span className={`lp-node-icon ${node.colorClass}`}>
                              <Icon size={15} />
                            </span>
                            <div className="lp-node-titles">
                              <strong>{node.title}</strong>
                              <small>{node.subtitle}</small>
                            </div>
                          </div>
                          <div className="lp-node-preview">{node.preview}</div>
                        </button>
                        {index < activeScenario.nodes.length - 1 && (
                          <div className="lp-node-connector" aria-hidden="true">
                            <div className="lp-node-connector-line" />
                            <ArrowRight size={14} />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="lp-inspector-drawer">
                <div className="lp-drawer-panel">
                  <div className="lp-drawer-kicker">
                    <span>Selected Step · {activeHeroNode.title}</span>
                    <span className="lp-duration-pill">{activeHeroNode.duration}</span>
                  </div>
                  <h3>{activeHeroNode.inputTitle}</h3>
                  <pre className="lp-code-block">{activeHeroNode.inputCode}</pre>
                </div>
                <div className="lp-drawer-panel">
                  <div className="lp-drawer-kicker">
                    <span>Downstream Data &amp; Context</span>
                    <span>Live Variable Flow</span>
                  </div>
                  <h3>{activeHeroNode.outputTitle}</h3>
                  <pre className="lp-code-block">{activeHeroNode.outputCode}</pre>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Capabilities Bento Grid */}
        <section className="lp-section" id="capabilities">
          <div className="lp-container">
            <div className="lp-section-head">
              <span className="lp-eyebrow">Built into AutoFlowAI</span>
              <h2>Six modular building blocks, three ways to trigger them</h2>
              <p>
                Every node passes structured output downstream via dynamic variables like{" "}
                <code>{"{{ai_output}}"}</code>, <code>{"{{http.body}}"}</code>, and{" "}
                <code>{"{{trigger.payload}}"}</code>—and logs exact timings in Execution History.
              </p>
            </div>

            <div className="lp-bento-grid">
              <article className="lp-bento-card lp-bento-wide">
                <div className="lp-bento-head">
                  <span className="lp-bento-icon rf-icon-ai"><Sparkles size={18} /></span>
                  <span className="lp-live-tag">AI Execution Nodes</span>
                </div>
                <h3>AI Processing Inside Every Run</h3>
                <p>
                  Run LLMs right inside your execution pipeline—not just in chat. Summarize documents,
                  extract bulleted action items, classify urgency, or run custom prompts. Upload{" "}
                  <code>.txt</code>, <code>.md</code>, <code>.csv</code>, or <code>.json</code> files, or
                  auto-read upstream HTTP and webhook payloads.
                </p>
                <div className="lp-chip-row">
                  <span className="lp-chip">Summarize</span>
                  <span className="lp-chip">Action Items</span>
                  <span className="lp-chip">Classify / Evaluate</span>
                  <span className="lp-chip">Custom Prompt</span>
                  <span className="lp-chip">{"{{ai_output}}"}</span>
                </div>
              </article>

              <article className="lp-bento-card">
                <div className="lp-bento-head">
                  <span className="lp-bento-icon rf-icon-trigger"><Webhook size={18} /></span>
                  <span className="lp-live-tag">3 Trigger Modes</span>
                </div>
                <h3>Manual, Cron &amp; Webhooks</h3>
                <p>
                  Start workflows on-demand with Run Now, schedule timezone-aware recurring runs
                  (daily, weekly, monthly), or trigger via secret webhook URLs with one-click token rotation.
                </p>
                <div className="lp-chip-row">
                  <span className="lp-chip">POST /api/webhooks/:id/:token</span>
                  <span className="lp-chip">Rotate Token</span>
                </div>
              </article>

              <article className="lp-bento-card">
                <div className="lp-bento-head">
                  <span className="lp-bento-icon rf-icon-http"><Globe size={18} /></span>
                  <span className="lp-live-tag">REST APIs</span>
                </div>
                <h3>HTTP Request Node</h3>
                <p>
                  Send GET, POST, PUT, PATCH, or DELETE calls with custom JSON headers and templated
                  request bodies. Exposes <code>{"{{http.body}}"}</code> and <code>{"{{http.status}}"}</code> downstream.
                </p>
                <div className="lp-chip-row">
                  <span className="lp-chip">Custom Headers JSON</span>
                  <span className="lp-chip">15s Timeout Guard</span>
                </div>
              </article>

              <article className="lp-bento-card">
                <div className="lp-bento-head">
                  <span className="lp-bento-icon rf-icon-condition"><GitBranch size={18} /></span>
                  <span className="lp-live-tag">Smart Gate</span>
                </div>
                <h3>Condition / Filter</h3>
                <p>
                  Inspect <code>last_output</code>, <code>ai_output</code>, <code>http_body</code>, or{" "}
                  <code>trigger_payload</code>. When rules fail, remaining steps halt cleanly as Skipped.
                </p>
                <div className="lp-chip-row">
                  <span className="lp-chip">contains</span>
                  <span className="lp-chip">equals</span>
                  <span className="lp-chip">not_empty</span>
                </div>
              </article>

              <article className="lp-bento-card">
                <div className="lp-bento-head">
                  <span className="lp-bento-icon rf-icon-delay"><Hourglass size={18} /></span>
                  <span className="lp-live-tag">Timing</span>
                </div>
                <h3>Delay / Wait + Email &amp; Calls</h3>
                <p>
                  Pause 1–300 seconds between async API calls or escalations. Send templated SMTP
                  emails or hand off international phone calls to the Windows Call Companion daemon.
                </p>
                <div className="lp-chip-row">
                  <span className="lp-chip">1–300s Wait</span>
                  <span className="lp-chip">SMTP Email</span>
                  <span className="lp-chip">tel: CallCompanion</span>
                </div>
              </article>
            </div>
          </div>
        </section>

        {/* Interactive Use-Case & Template Explorer */}
        <section className="lp-section" id="interactive-demo">
          <div className="lp-container">
            <div className="lp-section-head">
              <span className="lp-eyebrow">One-Click Starter Patterns</span>
              <h2>See how teams combine triggers, AI, logic, and alerts</h2>
              <p>
                Pick a scenario below to preview the exact pipeline steps and execution trace—then
                launch it from AutoFlowAI&apos;s starter templates in seconds.
              </p>
            </div>

            <div className="lp-usecase-shell">
              <div className="lp-usecase-list" role="tablist" aria-label="Use case templates">
                {USE_CASES.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={item.id === activeUseCase.id}
                    className={`lp-usecase-btn ${item.id === activeUseCase.id ? "active" : ""}`}
                    onClick={() => setActiveUseCaseId(item.id)}
                  >
                    <strong>{item.title}</strong>
                    <small>{item.category}</small>
                  </button>
                ))}
              </div>

              <div className="lp-usecase-detail">
                <div className="lp-usecase-header">
                  <div>
                    <h3>{activeUseCase.title}</h3>
                    <p>{activeUseCase.summary}</p>
                  </div>
                  <button
                    type="button"
                    className="lp-btn-primary"
                    onClick={() => continueToWorkspace("signup")}
                  >
                    Use this template <ArrowRight size={14} />
                  </button>
                </div>

                <div className="lp-steps-pipeline">
                  {activeUseCase.steps.map((step, index) => (
                    <div className="lp-step-box" key={step.name}>
                      <div className="lp-step-box-top">
                        <span>STEP {index + 1}</span>
                        <span>{step.badge}</span>
                      </div>
                      <strong>{step.name}</strong>
                      <span>{step.detail}</span>
                    </div>
                  ))}
                </div>

                <div className="lp-run-log-preview">
                  <div className="lp-drawer-kicker">
                    <span>Simulated Execution History</span>
                    <span>Per-Step Status &amp; Duration</span>
                  </div>
                  <div className="lp-log-rows">
                    {activeUseCase.logs.map((log) => (
                      <div className="lp-log-row" key={log.step}>
                        <strong>{log.step}</strong>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                          <span className={`history-status history-status-${log.status.toLowerCase()}`}>
                            {log.status}
                          </span>
                          <small>{log.time}</small>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* OpenClaw-Inspired AI Assistant & Multi-Workspace Control */}
        <section className="lp-section" id="assistant-workspaces">
          <div className="lp-container">
            <div className="lp-section-head">
              <span className="lp-eyebrow">Human-in-the-Loop Control</span>
              <h2>Agentic drafting meets team-ready workspaces</h2>
              <p>
                Describe what you need in plain English to the Workflow Assistant, collaborate
                across shared workspaces, and audit every run with full traceability.
              </p>
            </div>

            <div className="lp-agent-grid">
              <div className="lp-panel-card">
                <div className="lp-bento-head">
                  <span className="lp-bento-icon rf-icon-trigger"><Bot size={18} /></span>
                  <span className="lp-live-tag">Workflow Assistant</span>
                </div>
                <h3>Describe a routine. Review a safe paused draft.</h3>
                <div className="lp-safety-banner">
                  <ShieldCheck size={16} />
                  <span>Drafts created by the AI Assistant always start Paused until you activate them.</span>
                </div>
                <div className="lp-chat-mock">
                  <div className="lp-chat-bubble lp-chat-bubble-user">
                    <strong>You</strong>
                    Create a weekly Monday 9 AM digest workflow that summarizes my sprint notes and
                    emails the team lead.
                  </div>
                  <div className="lp-chat-bubble">
                    <strong>Workflow Assistant</strong>
                    I&apos;ve inspected your workspace and saved a paused draft:{" "}
                    <b>&ldquo;Weekly Sprint Digest&rdquo;</b> (Schedule: Weekly · AI Summarize → Email).
                    Click &ldquo;Review paused draft&rdquo; to inspect and set it Active.
                  </div>
                </div>
              </div>

              <div className="lp-panel-card">
                <div className="lp-bento-head">
                  <span className="lp-bento-icon rf-icon-call"><Users size={18} /></span>
                  <span className="lp-live-tag">Workspaces &amp; Ops</span>
                </div>
                <h3>Built for personal routines and shared teams</h3>
                <div className="lp-feature-list">
                  <div className="lp-feature-item">
                    <span className="lp-node-icon rf-icon-trigger"><Layers size={15} /></span>
                    <div>
                      <h4>Multi-Workspace Isolation &amp; Bulk Controls</h4>
                      <p>Separate personal and work routines, duplicate or move workflows, and pause/resume entire workspaces in one click.</p>
                    </div>
                  </div>
                  <div className="lp-feature-item">
                    <span className="lp-node-icon rf-icon-email"><Users size={15} /></span>
                    <div>
                      <h4>Partner Invitations, Roles &amp; Inbox Controls</h4>
                      <p>Invite collaborators with owner/member access, manage pending invites in the bell inbox, and block/unblock senders.</p>
                    </div>
                  </div>
                  <div className="lp-feature-item">
                    <span className="lp-node-icon rf-icon-ai"><Activity size={15} /></span>
                    <div>
                      <h4>Search, Categories, Tags &amp; Execution History</h4>
                      <p>Organize workflows by category and tags, inspect step outputs, and copy AI outputs directly from run logs.</p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Architecture & Developer Transparency */}
        <section className="lp-section" id="architecture">
          <div className="lp-container">
            <div className="lp-section-head">
              <span className="lp-eyebrow">Developer-First Architecture</span>
              <h2>Visual simplicity without losing technical control</h2>
            </div>

            <div className="lp-arch-grid">
              <article className="lp-arch-card">
                <span className="lp-bento-icon rf-icon-ai"><Cpu size={18} /></span>
                <h3>Bring Your Own OpenAI-Compatible AI</h3>
                <p>
                  Configure OpenAI, OpenRouter, or any custom Chat Completions gateway via{" "}
                  <code>AGENT_PROVIDER</code>, <code>AGENT_BASE_URL</code>, and{" "}
                  <code>AGENT_MODEL</code>—no vendor lock-in.
                </p>
              </article>

              <article className="lp-arch-card">
                <span className="lp-bento-icon rf-icon-trigger"><Workflow size={18} /></span>
                <h3>Visual Canvas ↔ Form View Parity</h3>
                <p>
                  Design pipelines on the full-width React Flow canvas or switch instantly to the
                  structured Form View—your steps and graph stay synchronized.
                </p>
              </article>

              <article className="lp-arch-card">
                <span className="lp-bento-icon rf-icon-call"><Phone size={18} /></span>
                <h3>Cloud Engine + Local Call Companion</h3>
                <p>
                  Express + MongoDB executes triggers, AI, HTTP, and emails in the backend while the
                  optional Windows Call Companion hands due calls directly to your desktop phone app.
                </p>
              </article>
            </div>
          </div>
        </section>

        {/* What's Next / Roadmap */}
        <section className="lp-section" id="roadmap">
          <div className="lp-container">
            <div className="lp-section-head">
              <span className="lp-eyebrow">What&apos;s Coming Next</span>
              <h2>Expanding toward full n8n, Zapier &amp; OpenClaw scale</h2>
              <p>
                Here are the next capabilities designed to plug right into AutoFlowAI&apos;s existing
                visual canvas, webhook engine, and AI assistant.
              </p>
            </div>

            <div className="lp-roadmap-filters" role="group" aria-label="Filter roadmap items">
              {["All", "Engine & Logic", "AI & Agents", "Integrations", "Security & Ops"].map((cat) => (
                <button
                  key={cat}
                  type="button"
                  className={`lp-filter-pill ${roadmapFilter === cat ? "active" : ""}`}
                  onClick={() => setRoadmapFilter(cat)}
                >
                  {cat}
                </button>
              ))}
            </div>

            <div className="lp-roadmap-grid">
              {filteredRoadmap.map((item) => (
                <article className="lp-roadmap-card" key={item.id}>
                  <div className="lp-roadmap-top">
                    <span className="lp-roadmap-badge">Planned · {item.category}</span>
                    <span className="lp-roadmap-ref">{item.inspiration}</span>
                  </div>
                  <h3>{item.title}</h3>
                  <p>{item.description}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* Final CTA Banner */}
        <section className="lp-section">
          <div className="lp-container">
            <div className="lp-cta-banner">
              <h2>Ready to put your workflows on autopilot?</h2>
              <p>
                Create your private workspace in seconds, connect a webhook or schedule, and build
                your first AI-powered pipeline visually.
              </p>
              <div className="lp-cta-actions">
                <button
                  type="button"
                  className="lp-cta-white"
                  onClick={() => continueToWorkspace("signup")}
                >
                  Create free account <ArrowRight size={15} />
                </button>
                <button
                  type="button"
                  className="lp-cta-outline"
                  onClick={() => continueToWorkspace("login")}
                >
                  Sign in to workspace
                </button>
              </div>
            </div>

            <footer className="lp-footer">
              <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                <Workflow size={15} />
                <strong>AutoFlowAI</strong> · Visual Workflow &amp; AI Automation Platform
              </span>
              <div className="lp-footer-links">
                <a href="#capabilities">Capabilities</a>
                <a href="#interactive-demo">Templates</a>
                <a href="#assistant-workspaces">AI Assistant</a>
                <a href="#roadmap">Roadmap</a>
              </div>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <Repeat size={13} /> Light &amp; Dark Theme Ready · <KeyRound size={13} /> Private Workspaces
              </span>
            </footer>
          </div>
        </section>
      </main>
    </div>
  );
}

export function AuthBackButton({ onBack }) {
  return (
    <button type="button" className="auth-back-link" onClick={onBack}>
      <ArrowLeft size={14} /> Back to home
    </button>
  );
}
