import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  Controls,
  Handle,
  MarkerType,
  NodeChangeset,
  Position,
  addEdge,
  useReactFlow,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  Clock3,
  Copy,
  GitBranch,
  Globe,
  Hourglass,
  Mail,
  Maximize2,
  Minimize2,
  Phone,
  Play,
  Plus,
  Sparkles,
  Table2,
  Trash2,
  Upload,
  Webhook,
  X,
} from "lucide-react";
import { defaultActionData } from "../utils/workflowGraph.js";

const NODE_META = {
  ai: { label: "AI Summarize", subtitle: "Summarize, extract, classify", icon: Sparkles },
  http: { label: "HTTP Request", subtitle: "Call external REST API", icon: Globe },
  condition: { label: "Condition (Filter)", subtitle: "Continue only if matched", icon: GitBranch },
  delay: { label: "Delay / Wait", subtitle: "Pause before next step", icon: Hourglass },
  table: { label: "Data Table", subtitle: "Read or append table row", icon: Table2 },
  email: { label: "Send Email", subtitle: "Deliver via SMTP", icon: Mail },
  call: { label: "Phone Call", subtitle: "Windows Call Companion", icon: Phone },
};

function TriggerNode({ data, selected }) {
  const mode = data.triggerMode || (data.triggerAt ? "schedule" : "manual");
  const isWebhook = mode === "webhook";
  const isSchedule = mode === "schedule";

  return (
    <div className={`rf-node rf-node-trigger ${selected ? "rf-node-selected" : ""}`}>
      <div className="rf-node-head">
        <span className="rf-node-icon rf-icon-trigger">
          {isWebhook ? <Webhook size={14} /> : <Clock3 size={14} />}
        </span>
        <div className="rf-node-titles">
          <strong>Trigger</strong>
          <small>
            {data.readOnly ? "Workflow trigger" : isWebhook ? "Incoming Webhook" : isSchedule ? `${data.recurrence || "once"} schedule` : "Manual Run Now"}
          </small>
        </div>
      </div>
      <div className="rf-node-preview">
        {data.readOnly ? "Trigger details hidden"
          : isWebhook
          ? "POST JSON payload to webhook URL"
          : isSchedule
            ? (data.triggerAt ? data.triggerAt.replace("T", " ") : "Pick run date & time")
            : "Run anytime from dashboard"}
      </div>
      <Handle type="source" position={Position.Right} className="rf-handle" />
    </div>
  );
}

function ActionNode({ id, data, selected }) {
  const meta = NODE_META[data.actionType] || NODE_META.email;
  const Icon = meta.icon;

  let preview = data.readOnly ? "Step details hidden" : "Click to configure";
  if (!data.readOnly && data.actionType === "email") {
    preview = data.recipientEmail || data.subject || "Set recipient & message";
  } else if (!data.readOnly && data.actionType === "call") {
    preview = data.recipientPhone || "Set international phone (+...)";
  } else if (!data.readOnly && data.actionType === "ai") {
    const modeLabel = data.aiMode === "action_items"
      ? "Action items"
      : data.aiMode === "classify"
        ? "Classify"
        : data.aiMode === "custom"
          ? "Custom prompt"
          : "Summarize";
    const snippet = (data.aiInput || data.aiPrompt || "").trim();
    preview = snippet ? `${modeLabel}: ${snippet.slice(0, 38)}${snippet.length > 38 ? "…" : ""}` : `${modeLabel} · Upstream or text`;
  } else if (!data.readOnly && data.actionType === "http") {
    preview = data.httpUrl ? `${data.httpMethod || "GET"} ${data.httpUrl}` : "Set HTTP method & URL";
  } else if (!data.readOnly && data.actionType === "condition") {
    preview = data.conditionOperator === "not_empty"
      ? `If ${data.conditionSource || "last_output"} is not empty`
      : `If ${data.conditionSource || "last_output"} ${data.conditionOperator || "contains"} "${data.conditionValue || "..."}"`;
  } else if (!data.readOnly && data.actionType === "delay") {
    preview = `Wait ${data.delaySeconds || 5} second${Number(data.delaySeconds || 5) === 1 ? "" : "s"}`;
  } else if (!data.readOnly && data.actionType === "table") {
    preview = data.tableSlug
      ? `${data.tableOperation === "append" ? "Append to" : "Read"} ${data.tableSlug}`
      : "Choose a Data Table";
  }

  return (
    <div className={`rf-node rf-node-${data.actionType} ${selected ? "rf-node-selected" : ""}`}>
      <Handle type="target" position={Position.Left} className="rf-handle" />
      <div className="rf-node-head">
        <span className={`rf-node-icon rf-icon-${data.actionType}`}><Icon size={14} /></span>
        <div className="rf-node-titles">
          <strong>{meta.label}</strong>
          <small>{meta.subtitle}</small>
        </div>
        {data.onDeleteNode && (
          <button
            type="button"
            className="rf-node-delete nodrag"
            onClick={(event) => {
              event.stopPropagation();
              data.onDeleteNode(id);
            }}
            title="Remove step"
            aria-label={`Remove ${meta.label} step`}
          >
            <Trash2 size={12} />
          </button>
        )}
      </div>
      <div className="rf-node-preview">{preview}</div>
      <Handle type="source" position={Position.Right} className="rf-handle" />
    </div>
  );
}

const nodeTypes = {
  triggerNode: TriggerNode,
  actionNode: ActionNode,
};

function CanvasInner({
  nodes,
  edges,
  selectedNodeId,
  onSelectNode,
  onGraphChange,
  form,
  onFormMetaChange,
  webhookUrl,
  onRegenerateWebhook,
  expanded = false,
  onExpand,
  onTestNode,
  personalVariables = [],
  personalCredentials = [],
  personalTables = [],
  readOnly = false,
}) {
  const wrapperRef = useRef(null);
  const previousTouchDistance = useRef(null);
  const { screenToFlowPosition, getViewport, setViewport } = useReactFlow();
  const [copiedWebhook, setCopiedWebhook] = useState(false);

  const deleteNodeById = useCallback((targetId) => {
    if (readOnly || targetId === "trigger") return;
    const nextNodes = nodes.filter((node) => node.id !== targetId);
    const nextEdges = edges.filter((edge) => edge.source !== targetId && edge.target !== targetId);
    if (selectedNodeId === targetId) onSelectNode("trigger");
    onGraphChange(nextNodes, nextEdges);
  }, [nodes, edges, selectedNodeId, onSelectNode, onGraphChange, readOnly]);

  const decoratedNodes = useMemo(
    () => nodes.map((node) => (
      node.type === "actionNode"
        ? { ...node, data: { ...node.data, readOnly, onDeleteNode: readOnly ? undefined : deleteNodeById } }
        : {
          ...node,
          data: {
            triggerMode: form.triggerMode || (form.triggerAt ? "schedule" : "manual"),
            triggerAt: form.triggerAt || "",
            recurrence: form.recurrence || "once",
            timeZone: form.timeZone || "UTC",
            readOnly,
          },
        }
    )),
    [nodes, deleteNodeById, form.triggerMode, form.triggerAt, form.recurrence, form.timeZone, readOnly]
  );

  const onNodesChange = useCallback((changes) => {
    if (readOnly) return;
    const filtered = changes.toArray().filter((change) => !(change.type === "remove" && change.id === "trigger"));
    const nextNodes = new NodeChangeset(filtered).applyTo(nodes);
    onGraphChange(nextNodes, edges);
  }, [nodes, edges, onGraphChange, readOnly]);

  const onEdgesChange = useCallback((changes) => {
    if (readOnly) return;
    const nextEdges = changes.applyTo(edges);
    onGraphChange(nodes, nextEdges);
  }, [nodes, edges, onGraphChange, readOnly]);

  const onConnect = useCallback((connection) => {
    if (readOnly) return;
    const nextEdges = addEdge(
      { ...connection, markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 } },
      edges
    );
    onGraphChange(nodes, nextEdges);
  }, [nodes, edges, onGraphChange, readOnly]);

  const appendNode = useCallback((type, positionOverride = null) => {
    if (readOnly) return;
    const id = `step-${crypto.randomUUID().slice(0, 8)}`;
    const lastNode = nodes[nodes.length - 1];
    const position = positionOverride || {
      x: (lastNode?.position?.x ?? 40) + 255,
      y: lastNode?.position?.y ?? 120,
    };
    const newNode = {
      id,
      type: "actionNode",
      position,
      data: defaultActionData(type, form.name),
    };
    const nextNodes = [...nodes, newNode];
    let nextEdges = edges;
    if (!positionOverride && lastNode) {
      nextEdges = addEdge(
        {
          id: `edge-${lastNode.id}-${id}`,
          source: lastNode.id,
          target: id,
          markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 },
        },
        edges
      );
    }
    onGraphChange(nextNodes, nextEdges);
    onSelectNode(id);
  }, [nodes, edges, form.name, onGraphChange, onSelectNode, readOnly]);

  const onDragOver = useCallback((event) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
  }, []);

  const onDrop = useCallback((event) => {
    event.preventDefault();
    if (readOnly) return;
    const type = event.dataTransfer.getData("application/autoflow-node");
    if (!NODE_META[type]) return;
    const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
    appendNode(type, position);
  }, [screenToFlowPosition, appendNode, readOnly]);

  const applyPinchZoom = useCallback((clientX, clientY, factor) => {
    const viewport = getViewport();
    const zoom = Math.max(0.5, Math.min(2, viewport.zoom * factor));
    const point = screenToFlowPosition({ x: clientX, y: clientY });
    const bounds = wrapperRef.current?.getBoundingClientRect();
    if (!bounds) return;
    setViewport({
      x: clientX - bounds.left - point.x * zoom,
      y: clientY - bounds.top - point.y * zoom,
      zoom,
    });
  }, [getViewport, screenToFlowPosition, setViewport]);

  useEffect(() => {
    const page = wrapperRef.current?.closest(".canvas-fullscreen-page")
      || wrapperRef.current?.closest(".visual-builder-shell");
    const canvas = wrapperRef.current;
    if (!page || !canvas) return undefined;
    let previousGestureScale = 1;
    const belongsToPage = (event) => page.contains(event.target);
    const stopBrowserZoom = (event) => {
      if (!belongsToPage(event)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const onWheel = (event) => {
      if (!event.ctrlKey || !belongsToPage(event)) return;
      stopBrowserZoom(event);
      if (canvas.contains(event.target)) {
        const isAppleTrackpad = /Mac|iPhone|iPad/.test(navigator.platform || "");
        applyPinchZoom(event.clientX, event.clientY, Math.pow(2, -event.deltaY * (isAppleTrackpad ? 0.04 : 0.004)));
      }
    };
    const onTouchStart = (event) => {
      if (!belongsToPage(event) || event.touches.length !== 2) {
        previousTouchDistance.current = null;
        return;
      }
      const [first, second] = event.touches;
      previousTouchDistance.current = Math.hypot(second.clientX - first.clientX, second.clientY - first.clientY);
    };
    const onTouchMove = (event) => {
      if (!belongsToPage(event) || event.touches.length !== 2) return;
      stopBrowserZoom(event);
      if (!canvas.contains(event.target) || !previousTouchDistance.current) return;
      const [first, second] = event.touches;
      const distance = Math.hypot(second.clientX - first.clientX, second.clientY - first.clientY);
      const centerX = (first.clientX + second.clientX) / 2;
      const centerY = (first.clientY + second.clientY) / 2;
      applyPinchZoom(centerX, centerY, Math.pow(distance / previousTouchDistance.current, 2));
      previousTouchDistance.current = distance;
    };
    const onTouchEnd = (event) => {
      if (belongsToPage(event) && event.touches.length < 2) previousTouchDistance.current = null;
    };
    const onGestureStart = (event) => {
      if (!belongsToPage(event)) return;
      previousGestureScale = 1;
      stopBrowserZoom(event);
    };
    const onGestureChange = (event) => {
      if (!belongsToPage(event)) return;
      stopBrowserZoom(event);
      if (canvas.contains(event.target)) {
        const bounds = canvas.getBoundingClientRect();
        applyPinchZoom(event.clientX || bounds.left + bounds.width / 2, event.clientY || bounds.top + bounds.height / 2, Math.pow(event.scale / previousGestureScale, 2));
      }
      previousGestureScale = event.scale;
    };
    const onGestureEnd = (event) => {
      if (belongsToPage(event)) stopBrowserZoom(event);
      previousGestureScale = 1;
    };
    const captureNonPassive = { capture: true, passive: false };
    document.addEventListener("wheel", onWheel, captureNonPassive);
    document.addEventListener("touchstart", onTouchStart, captureNonPassive);
    document.addEventListener("touchmove", onTouchMove, captureNonPassive);
    document.addEventListener("touchend", onTouchEnd, captureNonPassive);
    document.addEventListener("gesturestart", onGestureStart, captureNonPassive);
    document.addEventListener("gesturechange", onGestureChange, captureNonPassive);
    document.addEventListener("gestureend", onGestureEnd, captureNonPassive);
    return () => {
      document.removeEventListener("wheel", onWheel, true);
      document.removeEventListener("touchstart", onTouchStart, true);
      document.removeEventListener("touchmove", onTouchMove, true);
      document.removeEventListener("touchend", onTouchEnd, true);
      document.removeEventListener("gesturestart", onGestureStart, true);
      document.removeEventListener("gesturechange", onGestureChange, true);
      document.removeEventListener("gestureend", onGestureEnd, true);
    };
  }, [applyPinchZoom]);

  const selectedNode = !readOnly && selectedNodeId ? (nodes.find((node) => node.id === selectedNodeId) || null) : null;
  const hasAiNode = nodes.some((node) => node.type === "actionNode" && node.data?.actionType === "ai");
  const hasHttpNode = nodes.some((node) => node.type === "actionNode" && node.data?.actionType === "http");
  const isWebhookTrigger = form.triggerMode === "webhook";

  function updateSelectedAction(changes) {
    if (!selectedNode || selectedNode.type !== "actionNode") return;
    const nextNodes = nodes.map((node) =>
      node.id === selectedNode.id ? { ...node, data: { ...node.data, ...changes } } : node
    );
    onGraphChange(nextNodes, edges);
  }

  function appendToken(field, token) {
    if (!selectedNode || selectedNode.type !== "actionNode") return;
    const currentVal = selectedNode.data[field] || "";
    updateSelectedAction({
      [field]: currentVal ? `${currentVal}\n${token}` : token,
    });
  }

  function handleTextFileUpload(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === "string" ? reader.result.slice(0, 15000) : "";
      updateSelectedAction({ aiInput: text });
    };
    reader.readAsText(file);
    event.target.value = "";
  }

  const variableChips = [
    ...(hasAiNode ? ["{{ai_output}}"] : []),
    ...(hasHttpNode ? ["{{http.body}}"] : []),
    ...(isWebhookTrigger ? ["{{trigger.payload}}"] : []),
    ...personalVariables.slice(0, 4).map((v) => `{{var.${v.key}}}`),
    ...personalTables.slice(0, 2).map((t) => `{{table.${t.slug}}}`),
  ];
  const credChips = personalCredentials.slice(0, 4).map((c) => `{{cred.${c.alias}}}`);

  return (
    <div className={`visual-builder-shell ${expanded ? "visual-builder-expanded" : ""}`}>
      {readOnly ? <div className="visual-palette-bar visual-readonly-sidebar"><strong>Workflow map</strong><span>{nodes.length} steps · Configuration is private</span>{onExpand && <button type="button" className="secondary-button canvas-expand-button" onClick={onExpand}>{expanded ? "Exit expanded view" : "Expand canvas"}</button>}</div> : <div className="visual-palette-bar" aria-label="Workflow steps palette">
        <div className="visual-palette-header">
          <div><span className="visual-palette-title">BUILD YOUR WORKFLOW</span><span className="visual-palette-subhint">Drag a step onto the canvas or click to add it.</span></div>
          {onExpand && <button type="button" className="secondary-button canvas-expand-button" onClick={onExpand} title={expanded ? "Exit full screen builder" : "Expand builder"}>{expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}{expanded ? "Exit expanded view" : "Expand canvas"}</button>}
        </div>
        <div className="visual-palette-items">
          {Object.entries(NODE_META).map(([type, meta]) => {
            const Icon = meta.icon;
            return (
              <button
                key={type}
                type="button"
                className={`palette-item palette-item-${type}`}
                draggable
                onDragStart={(event) => {
                  event.dataTransfer.setData("application/autoflow-node", type);
                  event.dataTransfer.effectAllowed = "move";
                }}
                onClick={() => appendNode(type)}
                title={meta.subtitle}
              >
                <span className={`palette-icon rf-icon-${type}`}><Icon size={14} /></span>
                <strong>{meta.label}</strong>
                <Plus size={13} className="palette-plus" />
              </button>
            );
          })}
          {!selectedNode && (
            <button
              type="button"
              className="secondary-button palette-inspector-toggle"
              onClick={() => onSelectNode("trigger")}
            >
              Trigger settings
            </button>
          )}
        </div>
      </div>}

      <div className={`visual-workspace ${selectedNode ? "has-inspector" : ""}`}>
        <div className="visual-canvas-wrap" ref={wrapperRef}>
          <ReactFlow
            nodes={decoratedNodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onDrop={onDrop}
            onDragOver={onDragOver}
            onNodeClick={readOnly ? undefined : (_, node) => onSelectNode(node.id)}
            onPaneClick={readOnly ? undefined : () => onSelectNode(null)}
            nodesDraggable={!readOnly}
            nodesConnectable={!readOnly}
            elementsSelectable={!readOnly}
            zoomOnScroll={false}
            zoomOnPinch
            panOnScroll
            panOnDrag
            fitView
            fitViewOptions={{ padding: 0.25 }}
            deleteKeyCode={readOnly ? null : ["Backspace", "Delete"]}
          >
            <Background gap={18} size={1} />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>

        {selectedNode && (
          <aside className="visual-inspector" aria-label="Selected step settings">
            {selectedNode.id === "trigger" ? (
              <div className="inspector-body">
                <div className="inspector-header">
                  <div>
                    <strong>Trigger settings</strong>
                    <small>Choose how this workflow starts.</small>
                  </div>
                  <button type="button" className="icon-button" onClick={() => onSelectNode(null)} aria-label="Hide details" title="Hide details"><X size={15} /></button>
                </div>
            <label className="form-label">
              Trigger type
              <select
                value={form.triggerMode || "manual"}
                onChange={(event) => {
                  const nextMode = event.target.value;
                  onFormMetaChange({
                    triggerMode: nextMode,
                    ...(nextMode !== "schedule" ? { triggerAt: "", recurrence: "once" } : {}),
                  });
                }}
              >
                <option value="manual">Manual Run Now</option>
                <option value="schedule">Scheduled time</option>
                <option value="webhook">Incoming Webhook</option>
              </select>
            </label>

            {form.triggerMode === "schedule" && (
              <>
                <label className="form-label">
                  Run at
                  <input
                    type="datetime-local"
                    value={form.triggerAt}
                    required
                    onChange={(event) => onFormMetaChange({ triggerAt: event.target.value })}
                  />
                </label>
                <label className="form-label">
                  Repeat
                  <select
                    value={form.recurrence}
                    onChange={(event) => onFormMetaChange({ recurrence: event.target.value })}
                  >
                    <option value="once">Does not repeat</option>
                    <option value="daily">Every day</option>
                    <option value="weekly">Every week</option>
                    <option value="monthly">Every month</option>
                  </select>
                </label>
                <p className="timezone-note">Timezone: <strong>{form.timeZone}</strong></p>
              </>
            )}

            {form.triggerMode === "webhook" && (
              <div className="webhook-box">
                <strong>Webhook URL (POST JSON)</strong>
                {webhookUrl ? (
                  <>
                    <code className="webhook-url-text">{webhookUrl}</code>
                    <div className="webhook-actions">
                      <button
                        type="button"
                        className="secondary-button inspector-chip-button"
                        onClick={() => {
                          navigator.clipboard?.writeText(webhookUrl);
                          setCopiedWebhook(true);
                          setTimeout(() => setCopiedWebhook(false), 2000);
                        }}
                      >
                        <Copy size={12} />{copiedWebhook ? "Copied URL" : "Copy URL"}
                      </button>
                      {onRegenerateWebhook && (
                        <button
                          type="button"
                          className="secondary-button inspector-chip-button"
                          onClick={onRegenerateWebhook}
                        >
                          Rotate token
                        </button>
                      )}
                    </div>
                  </>
                ) : (
                  <small className="field-hint">Save this workflow to generate its secret webhook URL.</small>
                )}
                <small className="field-hint">
                  Workflow must be <b>Active</b>. Downstream steps can read <code>{"{{trigger.payload}}"}</code>.
                </small>
              </div>
            )}

            {form.triggerMode === "manual" && (
              <small className="field-hint">
                Run anytime from the dashboard using the <b>Run now</b> button.
              </small>
            )}
          </div>
            ) : (
              <div className="inspector-body">
                <div className="inspector-header">
                  <strong>{NODE_META[selectedNode.data.actionType]?.label || "Step"}</strong>
                  <div className="inspector-header-actions">
                    {onTestNode && <button type="button" className="secondary-button inspector-test-button" onClick={() => onTestNode({ ...selectedNode.data, type: selectedNode.data.actionType })}><Play size={12} />Test step</button>}
                    <button
                      type="button"
                      className="row-action delete-action"
                      onClick={() => deleteNodeById(selectedNode.id)}
                    >
                      Remove
                    </button>
                    <button type="button" className="icon-button" onClick={() => onSelectNode(null)} aria-label="Hide details" title="Hide details"><X size={15} /></button>
                  </div>
                </div>

            {selectedNode.data.actionType === "email" && (
              <>
                <label className="form-label">
                  Recipient email
                  <input
                    type="email"
                    required
                    maxLength={254}
                    value={selectedNode.data.recipientEmail}
                    onChange={(event) => updateSelectedAction({ recipientEmail: event.target.value })}
                    placeholder="you@example.com"
                  />
                </label>
                <label className="form-label">
                  Subject
                  <input
                    required
                    maxLength={160}
                    value={selectedNode.data.subject}
                    onChange={(event) => updateSelectedAction({ subject: event.target.value })}
                    placeholder="Workflow summary"
                  />
                </label>
                <label className="form-label">
                  Email message
                  <textarea
                    required
                    maxLength={1000}
                    rows={4}
                    value={selectedNode.data.message}
                    onChange={(event) => updateSelectedAction({ message: event.target.value })}
                    placeholder="Write your email message"
                  />
                </label>
                {variableChips.length > 0 && (
                  <div className="variable-chips">
                    {variableChips.map((token) => (
                      <button
                        key={token}
                        type="button"
                        className="secondary-button inspector-chip-button"
                        onClick={() => appendToken("message", token)}
                      >
                        + {token}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}

            {selectedNode.data.actionType === "call" && (
              <>
                <label className="form-label">
                  Phone number
                  <input
                    type="tel"
                    required
                    maxLength={16}
                    value={selectedNode.data.recipientPhone}
                    onChange={(event) => updateSelectedAction({ recipientPhone: event.target.value })}
                    placeholder="+14155552671"
                  />
                </label>
                <small className="field-hint">
                  Use international format (+country code). Opens via your Windows Call Companion.
                </small>
              </>
            )}

            {selectedNode.data.actionType === "ai" && (
              <>
                <label className="form-label">
                  Task mode
                  <select
                    value={selectedNode.data.aiMode || "summarize"}
                    onChange={(event) => updateSelectedAction({ aiMode: event.target.value })}
                  >
                    <option value="summarize">Summarize text / document</option>
                    <option value="action_items">Extract action items</option>
                    <option value="classify">Classify / evaluate input</option>
                    <option value="custom">Custom AI prompt</option>
                  </select>
                </label>
                <label className="form-label">
                  {selectedNode.data.aiMode === "custom" ? "Instruction prompt" : "Focus / criteria"}
                  <input
                    maxLength={1000}
                    value={selectedNode.data.aiPrompt}
                    onChange={(event) => updateSelectedAction({ aiPrompt: event.target.value })}
                    placeholder={selectedNode.data.aiMode === "classify" ? "e.g. Reply URGENT or NORMAL" : "Optional instruction"}
                  />
                </label>
                <label className="form-label">
                  Input text / document
                  <textarea
                    maxLength={15000}
                    rows={4}
                    value={selectedNode.data.aiInput}
                    onChange={(event) => updateSelectedAction({ aiInput: event.target.value })}
                    placeholder="Paste text, load a file, or leave blank to use previous step / webhook payload..."
                  />
                </label>
                <div className="variable-chips">
                  <label className="secondary-button inspector-upload-button">
                    <Upload size={14} />
                    Load .txt / .md
                    <input
                      type="file"
                      accept=".txt,.md,.csv,.json,.log"
                      hidden
                      onChange={handleTextFileUpload}
                    />
                  </label>
                  {hasHttpNode && (
                    <button type="button" className="secondary-button inspector-chip-button" onClick={() => appendToken("aiInput", "{{http.body}}")}>
                      + {"{{http.body}}"}
                    </button>
                  )}
                  {isWebhookTrigger && (
                    <button type="button" className="secondary-button inspector-chip-button" onClick={() => appendToken("aiInput", "{{trigger.payload}}")}>
                      + {"{{trigger.payload}}"}
                    </button>
                  )}
                </div>
              </>
            )}

            {selectedNode.data.actionType === "http" && (
              <>
                <label className="form-label">
                  HTTP Method
                  <select
                    value={selectedNode.data.httpMethod || "GET"}
                    onChange={(event) => updateSelectedAction({ httpMethod: event.target.value })}
                  >
                    <option value="GET">GET</option>
                    <option value="POST">POST</option>
                    <option value="PUT">PUT</option>
                    <option value="PATCH">PATCH</option>
                    <option value="DELETE">DELETE</option>
                  </select>
                </label>
                <label className="form-label">
                  URL
                  <input
                    type="url"
                    required
                    maxLength={1000}
                    value={selectedNode.data.httpUrl || ""}
                    onChange={(event) => updateSelectedAction({ httpUrl: event.target.value })}
                    placeholder="https://api.example.com/hook"
                  />
                </label>
                <label className="form-label">
                  Headers JSON <small>OPTIONAL</small>
                  <textarea
                    rows={2}
                    maxLength={2000}
                    value={selectedNode.data.httpHeaders || ""}
                    onChange={(event) => updateSelectedAction({ httpHeaders: event.target.value })}
                    placeholder='{"Authorization": "Bearer {{cred.my_api}}"}'
                  />
                </label>
                {credChips.length > 0 && (
                  <div className="variable-chips">
                    {credChips.map((token) => (
                      <button
                        key={token}
                        type="button"
                        className="secondary-button inspector-chip-button"
                        onClick={() => appendToken("httpHeaders", token)}
                      >
                        + {token}
                      </button>
                    ))}
                  </div>
                )}
                {selectedNode.data.httpMethod !== "GET" && (
                  <>
                    <label className="form-label">
                      Request Body <small>OPTIONAL</small>
                      <textarea
                        rows={3}
                        maxLength={10000}
                        value={selectedNode.data.httpBody || ""}
                        onChange={(event) => updateSelectedAction({ httpBody: event.target.value })}
                        placeholder='{"text": "{{ai_output}}"}'
                      />
                    </label>
                    {variableChips.length > 0 && (
                      <div className="variable-chips">
                        {variableChips.map((token) => (
                          <button
                            key={token}
                            type="button"
                            className="secondary-button inspector-chip-button"
                            onClick={() => appendToken("httpBody", token)}
                          >
                            + {token}
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </>
            )}

            {selectedNode.data.actionType === "condition" && (
              <>
                <label className="form-label">
                  Check value from
                  <select
                    value={selectedNode.data.conditionSource || "last_output"}
                    onChange={(event) => updateSelectedAction({ conditionSource: event.target.value })}
                  >
                    <option value="last_output">Previous step output</option>
                    <option value="ai_output">AI output ({"{{ai_output}}"})</option>
                    <option value="http_body">HTTP response ({"{{http.body}}"})</option>
                    <option value="trigger_payload">Webhook payload</option>
                  </select>
                </label>
                <label className="form-label">
                  Operator
                  <select
                    value={selectedNode.data.conditionOperator || "contains"}
                    onChange={(event) => updateSelectedAction({ conditionOperator: event.target.value })}
                  >
                    <option value="contains">Contains text</option>
                    <option value="not_contains">Does not contain</option>
                    <option value="equals">Equals (exact)</option>
                    <option value="not_equals">Does not equal</option>
                    <option value="not_empty">Is not empty</option>
                  </select>
                </label>
                {selectedNode.data.conditionOperator !== "not_empty" && (
                  <label className="form-label">
                    Match value
                    <input
                      maxLength={500}
                      value={selectedNode.data.conditionValue || ""}
                      onChange={(event) => updateSelectedAction({ conditionValue: event.target.value })}
                      placeholder="e.g. URGENT"
                    />
                  </label>
                )}
                <small className="field-hint">
                  If the condition matches, remaining steps run. Otherwise, the workflow stops cleanly as Skipped.
                </small>
              </>
            )}

            {selectedNode.data.actionType === "delay" && (
              <>
                <label className="form-label">
                  Wait duration (seconds)
                  <input
                    type="number"
                    min={1}
                    max={300}
                    value={selectedNode.data.delaySeconds ?? 5}
                    onChange={(event) => updateSelectedAction({ delaySeconds: Number(event.target.value) })}
                  />
                </label>
                <small className="field-hint">
                  Pauses execution for 1–300 seconds before running the next step.
                </small>
              </>
            )}

            {selectedNode.data.actionType === "table" && (
              <>
                <label className="form-label">
                  Data Table
                  {personalTables.length > 0 ? (
                    <select
                      value={selectedNode.data.tableSlug || ""}
                      onChange={(event) => updateSelectedAction({ tableSlug: event.target.value })}
                    >
                      <option value="">Select a Personal Data Table…</option>
                      {personalTables.map((table) => (
                        <option key={table.id} value={table.slug}>{table.name} ({table.slug})</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      maxLength={60}
                      value={selectedNode.data.tableSlug || ""}
                      onChange={(event) => updateSelectedAction({ tableSlug: event.target.value })}
                      placeholder="Create a table in Personal → Data Tables"
                    />
                  )}
                </label>
                <label className="form-label">
                  Operation
                  <select
                    value={selectedNode.data.tableOperation || "read"}
                    onChange={(event) => updateSelectedAction({ tableOperation: event.target.value })}
                  >
                    <option value="read">Read recent rows (outputs JSON)</option>
                    <option value="append">Append new row</option>
                  </select>
                </label>
                {selectedNode.data.tableOperation === "append" && (
                  <>
                    <label className="form-label">
                      Row JSON / Value <small>OPTIONAL</small>
                      <textarea
                        rows={3}
                        maxLength={10000}
                        value={selectedNode.data.tableRowData || ""}
                        onChange={(event) => updateSelectedAction({ tableRowData: event.target.value })}
                        placeholder='{"summary": "{{ai_output}}"} or leave blank to log last output'
                      />
                    </label>
                    {variableChips.length > 0 && (
                      <div className="variable-chips">
                        {variableChips.map((token) => (
                          <button
                            key={token}
                            type="button"
                            className="secondary-button inspector-chip-button"
                            onClick={() => appendToken("tableRowData", token)}
                          >
                            + {token}
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </>
            )}
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}

export default function WorkflowCanvas(props) {
  return (
    <ReactFlowProvider>
      <CanvasInner {...props} />
    </ReactFlowProvider>
  );
}
