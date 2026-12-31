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
import { randomUuid } from "../utils/randomId.js";
import {
  Bot,
  Clock3,
  Copy,
  Database,
  GitBranch,
  Globe,
  Hourglass,
  Mail,
  Maximize2,
  MessageSquare,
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
import { AGENT_TOOL_OPTIONS, defaultActionData } from "../utils/workflowGraph.js";
import { readEmailRecipientFile } from "../utils/emailRecipientFile.js";
import { extractAiDocument } from "../utils/documentUpload.js";

const NODE_META = {
  ai: { label: "AI Summarize", subtitle: "Summarize, extract, classify", icon: Sparkles },
  agent: { label: "AI Agent", subtitle: "Tools, memory, model", icon: Bot },
  http: { label: "HTTP Request", subtitle: "Call external REST API", icon: Globe },
  condition: { label: "Condition (Filter)", subtitle: "Continue only if matched", icon: GitBranch },
  delay: { label: "Delay / Wait", subtitle: "Pause before next step", icon: Hourglass },
  table: { label: "Data Table", subtitle: "Read or append table row", icon: Table2 },
  sheet: { label: "Spreadsheet", subtitle: "Create an Excel or CSV file", icon: Table2 },
  value: { label: "Store Value", subtitle: "Save and reuse one value", icon: Database },
  email: { label: "Send Email", subtitle: "Deliver via SMTP", icon: Mail },
  call: { label: "Phone Call", subtitle: "LiveKit Voice Agent", icon: Phone },
  sms: { label: "Send SMS", subtitle: "Deliver through MSG91", icon: MessageSquare },
};

function isTriggerNodeLike(node) {
  return node?.type === "triggerNode" || node?.type === "chatTriggerNode" || node?.id === "trigger" || node?.id === "chat-trigger";
}

const PALETTE_TRIGGERS = [
  { kind: "trigger", label: "Trigger", subtitle: "Start manually, on a schedule, or by webhook", icon: Clock3, iconClass: "trigger" },
  { kind: "chat-trigger", label: "On Chat Message Received", subtitle: "Start when a chat message arrives", icon: MessageSquare, iconClass: "chat-trigger" },
];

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

function ChatTriggerNode({ data, selected }) {
  return (
    <div className={`rf-node rf-node-trigger rf-node-chat-trigger ${selected ? "rf-node-selected" : ""}`}>
      <div className="rf-node-head">
        <span className="rf-node-icon rf-icon-chat-trigger"><MessageSquare size={14} /></span>
        <div className="rf-node-titles">
          <strong>On Chat Message Received</strong>
          <small>{data.readOnly ? "Workflow trigger" : "Chat message trigger"}</small>
        </div>
      </div>
      <div className="rf-node-preview">{data.readOnly ? "Trigger details hidden" : "Receives messages sent to this workflow"}</div>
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
  } else if (!data.readOnly && data.actionType === "sms") {
    preview = data.recipientPhone || "Set recipient & MSG91 template";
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
  } else if (!data.readOnly && data.actionType === "agent") {
    const toolsCount = Array.isArray(data.agentTools) ? data.agentTools.length : 0;
    const memoryLabel = data.agentMemoryMode === "buffer" ? "buffer memory" : "no memory";
    preview = `${data.agentModel || "Default model"} · ${toolsCount} tool${toolsCount === 1 ? "" : "s"} · ${memoryLabel}`;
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
      ? `${data.tableOperation === "read" ? "Read" : "Append to"} ${data.tableSlug}`
      : "Choose a Data Table";
  } else if (!data.readOnly && data.actionType === "value") {
    preview = `${data.valueOperation || "set"} ${data.valueKey || "value key"}`;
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
  chatTriggerNode: ChatTriggerNode,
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
  knowledgeBases = [],
  readOnly = false,
}) {
  const wrapperRef = useRef(null);
  const previousTouchDistance = useRef(null);
  const latestGraphRef = useRef({ nodes, edges });
  useEffect(() => {
    latestGraphRef.current = { nodes, edges };
  }, [nodes, edges]);
  const { screenToFlowPosition, getViewport, setViewport } = useReactFlow();
  const [copiedWebhook, setCopiedWebhook] = useState(false);
  const [emailUploadError, setEmailUploadError] = useState("");

  const deleteNodeById = useCallback((targetId) => {
    if (readOnly) return;
    const targetNode = nodes.find((node) => node.id === targetId);
    if (!targetNode) return;
    const nextNodes = nodes.filter((node) => node.id !== targetId);
    const nextEdges = edges.filter((edge) => edge.source !== targetId && edge.target !== targetId);
    if (isTriggerNodeLike(targetNode) && !nextNodes.some(isTriggerNodeLike)) {
      onFormMetaChange({ triggerMode: "manual", triggerAt: "", recurrence: "once" });
    }
    if (selectedNodeId === targetId) onSelectNode(null);
    onGraphChange(nextNodes, nextEdges);
  }, [nodes, edges, selectedNodeId, onSelectNode, onGraphChange, onFormMetaChange, readOnly]);

  const decoratedNodes = useMemo(
    () => nodes.map((node) => {
      if (isTriggerNodeLike(node)) {
        const isChat = node.type === "chatTriggerNode" || node.id === "chat-trigger";
        return {
          ...node,
          data: isChat
            ? { triggerMode: "chat", triggerAt: "", recurrence: "once", timeZone: form.timeZone || "UTC", readOnly }
            : {
              triggerMode: form.triggerMode === "chat" ? "manual" : (form.triggerMode || (form.triggerAt ? "schedule" : "manual")),
              triggerAt: form.triggerAt || "",
              recurrence: form.recurrence || "once",
              timeZone: form.timeZone || "UTC",
              readOnly,
            },
        };
      }
      return { ...node, data: { ...node.data, readOnly, onDeleteNode: readOnly ? undefined : deleteNodeById } };
    }),
    [nodes, deleteNodeById, form.triggerMode, form.triggerAt, form.recurrence, form.timeZone, readOnly]
  );

  const onNodesChange = useCallback((changes) => {
    if (readOnly) return;
    const nextNodes = new NodeChangeset(changes.toArray()).applyTo(nodes);
    const remainingIds = new Set(nextNodes.map((node) => node.id));
    const nextEdges = edges.filter((edge) => remainingIds.has(edge.source) && remainingIds.has(edge.target));
    if (nodes.some(isTriggerNodeLike) && !nextNodes.some(isTriggerNodeLike)) {
      onFormMetaChange({ triggerMode: "manual", triggerAt: "", recurrence: "once" });
    }
    onGraphChange(nextNodes, nextEdges);
  }, [nodes, edges, onGraphChange, onFormMetaChange, readOnly]);

  const onEdgesChange = useCallback((changes) => {
    if (readOnly) return;
    const nextEdges = changes.applyTo(edges);
    onGraphChange(nodes, nextEdges);
  }, [nodes, edges, onGraphChange, readOnly]);

  const isValidConnection = useCallback((connection) => {
    const { source, target } = connection;
    if (!source || !target || source === target) return false;
    if (edges.some((edge) => edge.source === source || edge.target === target)) return false;
    const nextByNode = new Map(edges.map((edge) => [edge.source, edge.target]));
    let current = target;
    while (current) {
      if (current === source) return false;
      current = nextByNode.get(current);
    }
    return true;
  }, [edges]);

  const onConnect = useCallback((connection) => {
    if (readOnly) return;
    if (!isValidConnection(connection)) return;
    const nextEdges = addEdge(
      { ...connection, markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 } },
      edges
    );
    onGraphChange(nodes, nextEdges);
  }, [nodes, edges, onGraphChange, readOnly, isValidConnection]);

  const appendNode = useCallback((kind, positionOverride = null) => {
    if (readOnly) return;

    const isChatTrigger = kind === "chat-trigger";
    const isRegularTrigger = kind === "trigger";
    if (isChatTrigger || isRegularTrigger) {
      const existingTrigger = nodes.find(isTriggerNodeLike);
      if (existingTrigger) {
        onSelectNode(existingTrigger.id);
        return;
      }
      const id = isChatTrigger ? "chat-trigger" : "trigger";
      const minX = nodes.length ? Math.min(...nodes.map((node) => node.position?.x ?? 40)) : 40;
      const position = positionOverride || {
        x: nodes.length ? Math.max(20, minX - 220) : 40,
        y: nodes[0]?.position?.y ?? 120,
      };
      const triggerMode = isChatTrigger ? "chat" : (form.triggerMode === "chat" ? "manual" : (form.triggerMode || "manual"));
      const triggerData = isChatTrigger
        ? { triggerMode: "chat", triggerAt: "", recurrence: "once", timeZone: form.timeZone || "UTC" }
        : {
          triggerMode,
          triggerAt: triggerMode === "schedule" ? (form.triggerAt || "") : "",
          recurrence: triggerMode === "schedule" ? (form.recurrence || "once") : "once",
          timeZone: form.timeZone || "UTC",
        };
      const newNode = {
        id,
        type: isChatTrigger ? "chatTriggerNode" : "triggerNode",
        deletable: true,
        position,
        data: triggerData,
      };
      let nextEdges = edges;
      const incoming = new Set(edges.map((edge) => edge.target));
      const firstRoot = nodes
        .filter((node) => node.type === "actionNode" && !incoming.has(node.id))
        .sort((a, b) => (a.position?.x ?? 0) - (b.position?.x ?? 0))[0];
      if (firstRoot) {
        nextEdges = addEdge(
          {
            id: `edge-${id}-${firstRoot.id}`,
            source: id,
            target: firstRoot.id,
            markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 },
          },
          nextEdges
        );
      }
      onFormMetaChange(
        isChatTrigger
          ? { triggerMode: "chat", triggerAt: "", recurrence: "once" }
          : { triggerMode, ...(triggerMode !== "schedule" ? { triggerAt: "", recurrence: "once" } : {}) }
      );
      onGraphChange([newNode, ...nodes], nextEdges);
      onSelectNode(id);
      return;
    }

    if (!NODE_META[kind]) return;
    const id = `step-${randomUuid().slice(0, 8)}`;
    const lastNode = [...nodes].reverse().find((node) => !edges.some((edge) => edge.source === node.id));
    const position = positionOverride || {
      x: lastNode ? (lastNode.position?.x ?? 40) + 255 : 60,
      y: lastNode?.position?.y ?? 120,
    };
    const newNode = {
      id,
      type: "actionNode",
      position,
      data: defaultActionData(kind, form.name),
    };
    const nextNodes = [...nodes, newNode];
    let nextEdges = edges;
    if (lastNode) {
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
  }, [nodes, edges, form.name, form.triggerMode, form.triggerAt, form.recurrence, form.timeZone, onFormMetaChange, onGraphChange, onSelectNode, readOnly]);

  const onDragOver = useCallback((event) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
  }, []);

  const onDrop = useCallback((event) => {
    event.preventDefault();
    if (readOnly) return;
    const kind = event.dataTransfer.getData("application/autoflow-node");
    if (!NODE_META[kind] && !["trigger", "chat-trigger"].includes(kind)) return;
    const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
    appendNode(kind, position);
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
  const existingTriggerNode = nodes.find(isTriggerNodeLike) || null;
  const selectedIsTrigger = isTriggerNodeLike(selectedNode);
  const selectedIsChatTrigger = Boolean(selectedNode && (selectedNode.type === "chatTriggerNode" || selectedNode.id === "chat-trigger"));
  const activeTriggerMode = existingTriggerNode
    ? (existingTriggerNode.type === "chatTriggerNode" || existingTriggerNode.id === "chat-trigger"
      ? "chat"
      : (form.triggerMode === "chat" ? "manual" : (form.triggerMode || (form.triggerAt ? "schedule" : "manual"))))
    : "manual";
  const hasAiNode = nodes.some((node) => node.type === "actionNode" && node.data?.actionType === "ai");
  const hasAgentNode = nodes.some((node) => node.type === "actionNode" && node.data?.actionType === "agent");
  const hasHttpNode = nodes.some((node) => node.type === "actionNode" && node.data?.actionType === "http");
  const isWebhookTrigger = activeTriggerMode === "webhook";
  const isChatTrigger = activeTriggerMode === "chat";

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

  async function handleTextFileUpload(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    const targetNodeId = selectedNode?.id;
    if (!targetNodeId) return;
    event.target.value = "";
    try {
      const { text, truncated } = await extractAiDocument(file);
      setEmailUploadError(truncated ? "Document input was limited to 15,000 characters." : "");
      const { nodes: currentNodes, edges: currentEdges } = latestGraphRef.current;
      const targetNode = currentNodes.find((node) => node.id === targetNodeId);
      if (!targetNode || targetNode.type !== "actionNode") return;
      const nextNodes = currentNodes.map((node) =>
        node.id === targetNodeId ? { ...node, data: { ...node.data, aiInput: text, aiDocumentWarning: truncated ? "Document exceeded 15,000 characters. Only the first 15,000 characters were imported." : "" } } : node
      );
      onGraphChange(nextNodes, currentEdges);
    } catch (error) { setEmailUploadError(error.message); }
  }

  const variableChips = [
    ...(hasAiNode ? ["{{ai_output}}"] : []),
    ...(hasAgentNode ? ["{{agent_output}}"] : []),
    ...(hasHttpNode ? ["{{http.body}}"] : []),
    ...(isWebhookTrigger ? ["{{trigger.payload}}"] : []),
    ...(isChatTrigger ? ["{{trigger.message}}", "{{trigger.sessionId}}"] : []),
    ...personalVariables.slice(0, 4).map((v) => `{{var.${v.key}}}`),
    ...personalTables.slice(0, 2).map((t) => `{{table.${t.slug}}}`),
  ];
  const triggerInputChips = [
    ...(isWebhookTrigger ? ["{{trigger.payload}}"] : []),
    ...(isChatTrigger ? ["{{trigger.message}}", "{{trigger.sessionId}}"] : []),
    "{{last_output}}",
  ];
  const toggleAgentTool = (toolName) => {
    const currentTools = Array.isArray(selectedNode?.data?.agentTools) ? selectedNode.data.agentTools : [];
    updateSelectedAction({
      agentTools: currentTools.includes(toolName)
        ? currentTools.filter((name) => name !== toolName)
        : [...currentTools, toolName],
    });
  };
  const credChips = personalCredentials.slice(0, 4).map((c) => `{{cred.${c.alias}}}`);

  return (
    <div className={`visual-builder-shell ${expanded ? "visual-builder-expanded" : ""}`}>
      {readOnly ? <div className="visual-palette-bar visual-readonly-sidebar"><strong>Workflow map</strong><span>{nodes.length} steps · Configuration is private</span>{onExpand && <button type="button" className="secondary-button canvas-expand-button" onClick={onExpand}>{expanded ? "Exit expanded view" : "Expand canvas"}</button>}</div> : <div className="visual-palette-bar" aria-label="Workflow steps palette">
        <div className="visual-palette-header">
          <div><span className="visual-palette-title">BUILD YOUR WORKFLOW</span><span className="visual-palette-subhint">Drag a step onto the canvas or click to add it.</span></div>
          {onExpand && <button type="button" className="secondary-button canvas-expand-button" onClick={onExpand} title={expanded ? "Exit full screen builder" : "Expand builder"}>{expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}{expanded ? "Exit expanded view" : "Expand canvas"}</button>}
        </div>
        <div className="visual-palette-items">
          <small className="palette-trigger-hint">Steps run in sequence. Each step can connect to one next step; branches and loops are not supported.</small>
          <span className="palette-section-label">INPUT NODES</span>
          {PALETTE_TRIGGERS.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.kind}
                type="button"
                className={`palette-item palette-item-${item.iconClass}`}
                draggable
                onDragStart={(event) => {
                  event.dataTransfer.setData("application/autoflow-node", item.kind);
                  event.dataTransfer.effectAllowed = "move";
                }}
                onClick={() => appendNode(item.kind)}
                title={item.subtitle}
              >
                <span className={`palette-icon rf-icon-${item.iconClass}`}><Icon size={14} /></span>
                <strong>{item.label}</strong>
                <Plus size={13} className="palette-plus" />
              </button>
            );
          })}
          <span className="palette-section-label">ACTIONS</span>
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
          {!selectedNode && (existingTriggerNode ? (
            <button
              type="button"
              className="secondary-button palette-inspector-toggle"
              onClick={() => onSelectNode(existingTriggerNode.id)}
            >
              Trigger settings
            </button>
          ) : (
            <>
              <button
                type="button"
                className="secondary-button palette-inspector-toggle"
                onClick={() => appendNode("trigger")}
              >
                Add trigger
              </button>
              <small className="palette-trigger-hint">Triggers are optional. Workflows without one run from Run now.</small>
            </>
          ))}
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
            isValidConnection={isValidConnection}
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
            {selectedIsTrigger ? (
              <div className="inspector-body">
                {selectedIsChatTrigger ? (
                  <>
                    <div className="inspector-header">
                      <div>
                        <strong>On Chat Message Received</strong>
                        <small>Starts when a chat message is sent to this workflow.</small>
                      </div>
                      <div className="inspector-header-actions">
                        <button type="button" className="row-action delete-action" onClick={() => deleteNodeById(selectedNode.id)}>Remove</button>
                        <button type="button" className="icon-button" onClick={() => onSelectNode(null)} aria-label="Hide details" title="Hide details"><X size={15} /></button>
                      </div>
                    </div>
                    <div className="webhook-box">
                      <strong>Chat trigger active</strong>
                      <small className="field-hint">Save this workflow and set it to <b>Active</b>, then open <b>Chat</b> from the Workflows list to send messages into it.</small>
                      <small className="field-hint">Downstream steps can read <code>{"{{trigger.message}}"}</code>, <code>{"{{trigger.sessionId}}"}</code>, and <code>{"{{trigger.payload}}"}</code>.</small>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="inspector-header">
                      <div>
                        <strong>Trigger settings</strong>
                        <small>Choose how this workflow starts.</small>
                      </div>
                      <div className="inspector-header-actions">
                        <button type="button" className="row-action delete-action" onClick={() => deleteNodeById(selectedNode.id)}>Remove</button>
                        <button type="button" className="icon-button" onClick={() => onSelectNode(null)} aria-label="Hide details" title="Hide details"><X size={15} /></button>
                      </div>
                    </div>
                <label className="form-label">
                  Trigger type
                  <select
                    value={form.triggerMode === "chat" ? "manual" : (form.triggerMode || "manual")}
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

                {(form.triggerMode || "manual") === "schedule" && (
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

                {(form.triggerMode || "manual") === "webhook" && (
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

                {(form.triggerMode || "manual") === "manual" && (
                  <small className="field-hint">
                    Run anytime from the dashboard using the <b>Run now</b> button.
                  </small>
                )}
                <small className="field-hint">For chat messages, remove this trigger and add <b>On Chat Message Received</b> from the palette.</small>
                  </>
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
                  value={selectedNode.data.recipientEmail || ""}
                  disabled={Boolean(selectedNode.data.recipientFileName)}
                    onChange={(event) => updateSelectedAction({ recipientEmail: event.target.value })}
                    placeholder={selectedNode.data.recipientFileName ? "Disabled while a recipient file is attached" : "you@example.com"}
                  />
                </label>
                <label className="form-label">Recipient file <small>OPTIONAL · CSV OR EXCEL</small>
                  <input type="file" accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel" onChange={async (event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (!file) return;
                    try {
                      const parsed = await readEmailRecipientFile(file);
                      updateSelectedAction({ recipientEmail: "", recipientFileName: file.name, recipientEmails: parsed.recipients, recipientRows: parsed.recipientRows, recipientImportIssues: parsed.issues, recipientFileWarning: parsed.warning });
                      setEmailUploadError("");
                    } catch (error) {
                      setEmailUploadError(error.message || "Could not read this recipient file.");
                    }
                  }} />
                </label>
                {emailUploadError && <div className="settings-error" role="alert">{emailUploadError}</div>}
                {selectedNode.data.recipientFileName && <div className="email-recipient-file-summary"><span><strong>{selectedNode.data.recipientFileName}</strong><small>{selectedNode.data.recipientEmails?.length || 0} valid unique · {selectedNode.data.recipientImportIssues?.length || 0} invalid or duplicate</small>{selectedNode.data.recipientFileWarning && <small className="email-recipient-file-warning">{selectedNode.data.recipientFileWarning}</small>}</span><button type="button" className="row-action delete-action" onClick={() => { updateSelectedAction({ recipientFileName: "", recipientEmails: [], recipientRows: [], recipientImportIssues: [], recipientFileWarning: "" }); setEmailUploadError(""); }}>Remove file</button></div>}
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
                {selectedNode.data.recipientFileName && <small className="field-hint">Personalize per row with <code>{"{{recipient.name}}"}</code>, <code>{"{{recipient.email}}"}</code>, or a column such as <code>{"{{recipient.companyName}}"}</code>.</small>}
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
                <label className="setting-toggle force-send-toggle">
                  <span>
                    <strong>Force send</strong>
                    <small>Send even when a referenced variable is missing or empty.</small>
                  </span>
                  <input
                    type="checkbox"
                    checked={Boolean(selectedNode.data.forceSend)}
                    onChange={(event) => updateSelectedAction({ forceSend: event.target.checked })}
                  />
                </label>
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
                <label className="form-label">
                  Agent instructions
                  <textarea
                    rows={4}
                    maxLength={4000}
                    value={selectedNode.data.callInstructions || ""}
                    onChange={(event) => updateSelectedAction({ callInstructions: event.target.value })}
                    placeholder="Describe what the LiveKit voice agent should say, ask, or accomplish (supports {{ai_output}}, {{trigger.payload}}, {{var.KEY}})."
                  />
                </label>
                <label className="form-label">
                  Opening greeting <small>OPTIONAL</small>
                  <input
                    maxLength={500}
                    value={selectedNode.data.callGreeting || ""}
                    onChange={(event) => updateSelectedAction({ callGreeting: event.target.value })}
                    placeholder="Hi! Calling from AutoFlowAI regarding..."
                  />
                </label>
                <label className="form-label">
                  Voice ID <small>OPTIONAL</small>
                  <input
                    maxLength={100}
                    value={selectedNode.data.callVoice || ""}
                    onChange={(event) => updateSelectedAction({ callVoice: event.target.value })}
                    placeholder="Leave blank to use default LiveKit TTS voice"
                  />
                </label>
                <label className="form-label">
                  Knowledge base <small>OPTIONAL</small>
                  <select
                    value={selectedNode.data.callKnowledgeBase || ""}
                    onChange={(event) => updateSelectedAction({ callKnowledgeBase: event.target.value })}
                  >
                    <option value="">None — answer without knowledge grounding</option>
                    {knowledgeBases.map((base) => (
                      <option key={base.id} value={base.name}>{base.name}</option>
                    ))}
                    {selectedNode.data.callKnowledgeBase && !knowledgeBases.some((base) => base.name === selectedNode.data.callKnowledgeBase) && (
                      <option value={selectedNode.data.callKnowledgeBase}>{selectedNode.data.callKnowledgeBase}</option>
                    )}
                  </select>
                </label>
                <small className="field-hint">
                  Use international format (+country code). Dispatched to your LiveKit voice agent. Grounded calls answer only from the selected knowledge base.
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
                  Output format
                  <select value={selectedNode.data.aiOutputFormat || "text"} onChange={(event) => updateSelectedAction({ aiOutputFormat: event.target.value })}>
                    <option value="text">Text</option><option value="rows">Structured rows (JSON)</option>
                  </select>
                  <small className="field-hint">Use structured rows before Data Table bulk append or Spreadsheet.</small>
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
                    Load document or spreadsheet
                    <input
                      type="file"
                      accept=".pdf,.docx,.csv,.xls,.xlsx,.txt,.md,.json,.log"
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
                {emailUploadError && <small className="field-hint">{emailUploadError}</small>}
                {selectedNode.data.aiDocumentWarning && <small className="field-hint" role="status">{selectedNode.data.aiDocumentWarning}</small>}
              </>
            )}

            {selectedNode.data.actionType === "sheet" && <>
              <label className="form-label">Spreadsheet name<input maxLength={80} value={selectedNode.data.sheetName || ""} onChange={(event) => updateSelectedAction({ sheetName: event.target.value })} placeholder="e.g. Monthly sales" /></label>
              <label className="form-label">Row source
                <select value={["", "{{ai_output}}", "{{agent_output}}", "{{http.body}}", "{{last_output}}"].includes(selectedNode.data.tableRowData || "") ? selectedNode.data.tableRowData || "" : "custom"}
                  onChange={event => updateSelectedAction({ tableRowData: event.target.value })}>
                  {selectedNode.data.tableRowData && !["{{ai_output}}", "{{agent_output}}", "{{http.body}}", "{{last_output}}"].includes(selectedNode.data.tableRowData) && <option value="custom" disabled>Custom source</option>}
                  <option value="">Previous step</option><option value="{{ai_output}}">AI output</option><option value="{{agent_output}}">Agent output</option><option value="{{http.body}}">HTTP response</option><option value="{{last_output}}">Last output</option>
                </select>
              </label>
              <small className="field-hint">Choose a source containing structured rows.</small>
            </>}

            {selectedNode.data.actionType === "agent" && (
              <>
                <div className="inspector-section-heading"><strong>Model</strong><small>Optional per-step override</small></div>
                <label className="form-label">
                  Chat model <small>OPTIONAL</small>
                  <input
                    maxLength={120}
                    value={selectedNode.data.agentModel || ""}
                    onChange={(event) => updateSelectedAction({ agentModel: event.target.value })}
                    placeholder="Leave blank to use the server AI config"
                  />
                </label>
                <label className="form-label">
                  Instructions
                  <textarea
                    rows={4}
                    maxLength={4000}
                    value={selectedNode.data.agentInstructions || ""}
                    onChange={(event) => updateSelectedAction({ agentInstructions: event.target.value })}
                    placeholder="Describe what this agent should do, its rules, and what it should return."
                  />
                </label>
                <label className="form-label">
                  Input
                  <textarea
                    rows={4}
                    maxLength={15000}
                    value={selectedNode.data.agentInput || ""}
                    onChange={(event) => updateSelectedAction({ agentInput: event.target.value })}
                    placeholder="Message or data for the agent. Leave blank to use the previous step or trigger input."
                  />
                </label>
                <div className="variable-chips">
                  {triggerInputChips.map((token) => (
                    <button
                      key={token}
                      type="button"
                      className="secondary-button inspector-chip-button"
                      onClick={() => appendToken("agentInput", token)}
                    >
                      + {token}
                    </button>
                  ))}
                </div>

                <div className="inspector-section-heading"><strong>Tools</strong><small>Runtime automation tools</small></div>
                <div className="agent-tool-grid">
                  {AGENT_TOOL_OPTIONS.map((option) => {
                    const checked = (selectedNode.data.agentTools || []).includes(option.value);
                    return (
                      <label key={option.value} className={`agent-tool-option ${checked ? "selected" : ""}`}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleAgentTool(option.value)}
                        />
                        <span>{option.label}</span>
                      </label>
                    );
                  })}
                </div>
                <small className="field-hint">Tools run only when the model requests them. An Agent step cannot manage AutoFlowAI workflows, workspaces, or settings.</small>

                <div className="inspector-section-heading"><strong>Memory</strong><small>Recent conversation history</small></div>
                <label className="form-label">
                  Memory
                  <select
                    value={selectedNode.data.agentMemoryMode || "none"}
                    onChange={(event) => updateSelectedAction({ agentMemoryMode: event.target.value })}
                  >
                    <option value="none">None</option>
                    <option value="buffer">Buffer window</option>
                  </select>
                </label>
                {(selectedNode.data.agentMemoryMode || "none") === "buffer" && (
                  <>
                    <label className="form-label">
                      Memory key
                      <input
                        maxLength={200}
                        value={selectedNode.data.agentMemoryKey || ""}
                        onChange={(event) => updateSelectedAction({ agentMemoryKey: event.target.value })}
                        placeholder="default (or {{trigger.sessionId}})"
                      />
                    </label>
                    <label className="form-label">
                      Messages to remember
                      <input
                        type="number"
                        min={2}
                        max={50}
                        value={selectedNode.data.agentMemoryWindow ?? 10}
                        onChange={(event) => updateSelectedAction({ agentMemoryWindow: Number(event.target.value) })}
                      />
                    </label>
                  </>
                )}
                <small className="field-hint">Buffer memory is stored per workflow and memory key, and expires after 30 days without use.</small>

                <div className="inspector-section-heading"><strong>Output</strong><small>Result for the next step</small></div>
                <label className="form-label">
                  Output format
                  <select
                    value={selectedNode.data.agentOutputFormat || "text"}
                    onChange={(event) => updateSelectedAction({ agentOutputFormat: event.target.value })}
                  >
                    <option value="text">Text</option>
                    <option value="json">JSON (must be valid JSON)</option>
                  </select>
                </label>
                <label className="form-label">
                  Max model turns
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={selectedNode.data.agentMaxTurns ?? 5}
                    onChange={(event) => updateSelectedAction({ agentMaxTurns: Number(event.target.value) })}
                  />
                </label>
                <small className="field-hint">Later steps can read this result with <code>{"{{agent_output}}"}</code>.</small>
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
                    <option value="agent_output">AI Agent output ({"{{agent_output}}"})</option>
                    <option value="http_body">HTTP response ({"{{http.body}}"})</option>
                    <option value="trigger_payload">Webhook / chat payload</option>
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
                    <option value="append">Append one row</option>
                    <option value="append_many">Append many rows (JSON array)</option>
                  </select>
                </label>
                {selectedNode.data.tableOperation !== "read" && (
                  <>
                    <label className="form-label">
                      {selectedNode.data.tableOperation === "append_many" ? "Rows JSON array" : "Row JSON / Value"} <small>OPTIONAL</small>
                      <textarea
                        rows={3}
                        maxLength={10000}
                        value={selectedNode.data.tableRowData || ""}
                        onChange={(event) => updateSelectedAction({ tableRowData: event.target.value })}
                        placeholder={selectedNode.data.tableOperation === "append_many" ? '[{"name":"Ada"},{"name":"Lin"}] or {{last_output}}' : '{"summary": "{{ai_output}}"} or leave blank to log last output'}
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

            {selectedNode.data.actionType === "value" && (
              <>
                <label className="form-label">Operation<select value={selectedNode.data.valueOperation || "set"} onChange={(event) => updateSelectedAction({ valueOperation: event.target.value })}><option value="set">Store / update</option><option value="get">Get value</option><option value="delete">Delete value</option></select></label>
                <label className="form-label">Key<input maxLength={60} value={selectedNode.data.valueKey || ""} onChange={(event) => updateSelectedAction({ valueKey: event.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, "") })} placeholder="order_count" /><small className="field-hint">Starts with a letter; use letters, numbers, _ or -.</small></label>
                {selectedNode.data.valueOperation !== "delete" && selectedNode.data.valueOperation !== "get" && <>
                  <label className="form-label">Value type<select value={selectedNode.data.valueType || "text"} onChange={(event) => updateSelectedAction({ valueType: event.target.value })}><option value="text">Text</option><option value="number">Number</option><option value="boolean">True / false</option><option value="json">JSON</option></select></label>
                  <label className="form-label">Value<textarea rows={3} maxLength={10000} value={selectedNode.data.valueData || ""} onChange={(event) => updateSelectedAction({ valueData: event.target.value })} placeholder={selectedNode.data.valueType === "json" ? '{"status":"{{last_output}}"}' : "Enter a value or insert a variable"} /></label>
                  {variableChips.length > 0 && <div className="variable-chips">{variableChips.map((token) => <button key={token} type="button" className="secondary-button inspector-chip-button" onClick={() => appendToken("valueData", token)}>+ {token}</button>)}</div>}
                </>}
                <small className="field-hint">Reuse it later with <code>{`{{value.${selectedNode.data.valueKey || "key"}}}`}</code>. Stored values are scoped to this workspace.</small>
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
