import { useCallback, useMemo, useRef } from "react";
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
import { Clock3, Mail, Phone, Plus, Sparkles, Trash2, Upload } from "lucide-react";
import { defaultActionData } from "../utils/workflowGraph.js";

const NODE_META = {
  ai: { label: "AI Summarize", subtitle: "Summarize or extract tasks", icon: Sparkles },
  email: { label: "Send Email", subtitle: "Deliver via SMTP", icon: Mail },
  call: { label: "Phone Call", subtitle: "Windows Call Companion", icon: Phone },
};

function TriggerNode({ data, selected }) {
  return (
    <div className={`rf-node rf-node-trigger ${selected ? "rf-node-selected" : ""}`}>
      <div className="rf-node-head">
        <span className="rf-node-icon rf-icon-trigger"><Clock3 size={14} /></span>
        <div className="rf-node-titles">
          <strong>Trigger</strong>
          <small>{data.triggerAt ? `${data.recurrence || "once"} schedule` : "Manual Run Now"}</small>
        </div>
      </div>
      <div className="rf-node-preview">
        {data.triggerAt ? data.triggerAt.replace("T", " ") : "Run anytime from dashboard"}
      </div>
      <Handle type="source" position={Position.Right} className="rf-handle" />
    </div>
  );
}

function ActionNode({ id, data, selected }) {
  const meta = NODE_META[data.actionType] || NODE_META.email;
  const Icon = meta.icon;

  let preview = "Click to configure";
  if (data.actionType === "email") {
    preview = data.recipientEmail || data.subject || "Set recipient & message";
  } else if (data.actionType === "call") {
    preview = data.recipientPhone || "Set international phone (+...)";
  } else if (data.actionType === "ai") {
    const modeLabel = data.aiMode === "action_items" ? "Action items" : data.aiMode === "custom" ? "Custom prompt" : "Summarize";
    const snippet = (data.aiInput || data.aiPrompt || "").trim();
    preview = snippet ? `${modeLabel}: ${snippet.slice(0, 42)}${snippet.length > 42 ? "…" : ""}` : `${modeLabel} · Add input text`;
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
}) {
  const wrapperRef = useRef(null);
  const { screenToFlowPosition } = useReactFlow();

  const deleteNodeById = useCallback((targetId) => {
    if (targetId === "trigger") return;
    const nextNodes = nodes.filter((node) => node.id !== targetId);
    const nextEdges = edges.filter((edge) => edge.source !== targetId && edge.target !== targetId);
    if (selectedNodeId === targetId) onSelectNode("trigger");
    onGraphChange(nextNodes, nextEdges);
  }, [nodes, edges, selectedNodeId, onSelectNode, onGraphChange]);

  const decoratedNodes = useMemo(
    () => nodes.map((node) => (
      node.type === "actionNode"
        ? { ...node, data: { ...node.data, onDeleteNode: deleteNodeById } }
        : {
          ...node,
          data: {
            triggerAt: form.triggerAt || "",
            recurrence: form.recurrence || "once",
            timeZone: form.timeZone || "UTC",
          },
        }
    )),
    [nodes, deleteNodeById, form.triggerAt, form.recurrence, form.timeZone]
  );

  const onNodesChange = useCallback((changes) => {
    const filtered = changes.toArray().filter((change) => !(change.type === "remove" && change.id === "trigger"));
    const nextNodes = new NodeChangeset(filtered).applyTo(nodes);
    onGraphChange(nextNodes, edges);
  }, [nodes, edges, onGraphChange]);

  const onEdgesChange = useCallback((changes) => {
    const nextEdges = changes.applyTo(edges);
    onGraphChange(nodes, nextEdges);
  }, [nodes, edges, onGraphChange]);

  const onConnect = useCallback((connection) => {
    const nextEdges = addEdge(
      { ...connection, markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 } },
      edges
    );
    onGraphChange(nodes, nextEdges);
  }, [nodes, edges, onGraphChange]);

  const appendNode = useCallback((type, positionOverride = null) => {
    const id = `step-${crypto.randomUUID().slice(0, 8)}`;
    const lastNode = nodes[nodes.length - 1];
    const position = positionOverride || {
      x: (lastNode?.position?.x ?? 40) + 270,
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
  }, [nodes, edges, form.name, onGraphChange, onSelectNode]);

  const onDragOver = useCallback((event) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
  }, []);

  const onDrop = useCallback((event) => {
    event.preventDefault();
    const type = event.dataTransfer.getData("application/autoflow-node");
    if (!NODE_META[type]) return;
    const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
    appendNode(type, position);
  }, [screenToFlowPosition, appendNode]);

  const selectedNode = nodes.find((node) => node.id === selectedNodeId) || nodes[0] || null;
  const hasAiNode = nodes.some((node) => node.type === "actionNode" && node.data?.actionType === "ai");

  function updateSelectedAction(changes) {
    if (!selectedNode || selectedNode.type !== "actionNode") return;
    const nextNodes = nodes.map((node) =>
      node.id === selectedNode.id ? { ...node, data: { ...node.data, ...changes } } : node
    );
    onGraphChange(nextNodes, edges);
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

  return (
    <div className="visual-builder-shell">
      <aside className="visual-palette" aria-label="Workflow steps palette">
        <div className="visual-palette-title">DRAG OR CLICK TO ADD</div>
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
            >
              <span className={`palette-icon rf-icon-${type}`}><Icon size={15} /></span>
              <span>
                <strong>{meta.label}</strong>
                <small>{meta.subtitle}</small>
              </span>
              <Plus size={14} className="palette-plus" />
            </button>
          );
        })}
        <p className="visual-palette-hint">
          Drag steps onto the canvas and connect handles left-to-right to set execution order.
        </p>
      </aside>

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
          onNodeClick={(_, node) => onSelectNode(node.id)}
          fitView
          fitViewOptions={{ padding: 0.25 }}
          deleteKeyCode={["Backspace", "Delete"]}
        >
          <Background gap={18} size={1} />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>

      <aside className="visual-inspector" aria-label="Selected step settings">
        {!selectedNode || selectedNode.id === "trigger" ? (
          <div className="inspector-body">
            <div className="inspector-header">
              <strong>Trigger settings</strong>
              <small>Leave Run at blank for manual Run Now workflows.</small>
            </div>
            <label className="form-label">
              Run at <small>OPTIONAL</small>
              <input
                type="datetime-local"
                value={form.triggerAt}
                required={form.recurrence !== "once"}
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
          </div>
        ) : (
          <div className="inspector-body">
            <div className="inspector-header">
              <strong>{NODE_META[selectedNode.data.actionType]?.label || "Step"}</strong>
              <button
                type="button"
                className="row-action delete-action"
                onClick={() => deleteNodeById(selectedNode.id)}
              >
                Remove step
              </button>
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
                    placeholder="Write your email message or insert {{ai_output}}"
                  />
                </label>
                {hasAiNode && (
                  <button
                    type="button"
                    className="secondary-button inspector-chip-button"
                    onClick={() => updateSelectedAction({
                      message: selectedNode.data.message
                        ? `${selectedNode.data.message}\n\n{{ai_output}}`
                        : "{{ai_output}}",
                    })}
                  >
                    + Insert {"{{ai_output}}"}
                  </button>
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
                    <option value="custom">Custom AI prompt</option>
                  </select>
                </label>
                <label className="form-label">
                  {selectedNode.data.aiMode === "custom" ? "Instruction prompt" : "Focus / extra instruction"}
                  <input
                    maxLength={1000}
                    value={selectedNode.data.aiPrompt}
                    onChange={(event) => updateSelectedAction({ aiPrompt: event.target.value })}
                    placeholder={selectedNode.data.aiMode === "custom" ? "e.g. Rewrite these notes as a crisp status update" : "Optional: e.g. Keep under 3 bullet points"}
                  />
                </label>
                <label className="form-label">
                  Input text / document
                  <textarea
                    maxLength={15000}
                    rows={5}
                    value={selectedNode.data.aiInput}
                    onChange={(event) => updateSelectedAction({ aiInput: event.target.value })}
                    placeholder="Paste meeting notes, an article, or a document to summarize..."
                  />
                </label>
                <label className="secondary-button inspector-upload-button">
                  <Upload size={14} />
                  Load .txt / .md file
                  <input
                    type="file"
                    accept=".txt,.md,.csv,.json,.log"
                    hidden
                    onChange={handleTextFileUpload}
                  />
                </label>
                <small className="field-hint">
                  Connect this step before an Email step and use <code>{"{{ai_output}}"}</code> in the email body.
                </small>
              </>
            )}
          </div>
        )}
      </aside>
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
