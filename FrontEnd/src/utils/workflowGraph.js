import { MarkerType } from "@xyflow/react";

export function defaultActionData(type, workflowName) {
  return {
    actionType: type,
    recipientEmail: "",
    recipientPhone: "",
    subject: type === "email" && workflowName ? workflowName : "",
    message: type === "call" ? `This is a reminder about ${workflowName || "your workflow"}.` : "",
    aiMode: "summarize",
    aiPrompt: "",
    aiInput: "",
  };
}

export function buildGraphFromForm(form) {
  const savedNodes = form.visualGraph?.nodes;
  const savedEdges = form.visualGraph?.edges;

  if (Array.isArray(savedNodes) && savedNodes.length > 0) {
    const nodes = savedNodes.map((node) => {
      if (node.id === "trigger" || node.type === "triggerNode") {
        return {
          ...node,
          id: "trigger",
          type: "triggerNode",
          deletable: false,
          data: {
            triggerAt: form.triggerAt || "",
            recurrence: form.recurrence || "once",
            timeZone: form.timeZone || "UTC",
          },
        };
      }
      return {
        ...node,
        type: "actionNode",
        data: {
          ...defaultActionData(node.data?.actionType || "email", form.name),
          ...node.data,
        },
      };
    });
    const edges = (savedEdges || []).map((edge) => ({
      ...edge,
      markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 },
    }));
    return { nodes, edges };
  }

  const nodes = [
    {
      id: "trigger",
      type: "triggerNode",
      deletable: false,
      position: { x: 40, y: 120 },
      data: {
        triggerAt: form.triggerAt || "",
        recurrence: form.recurrence || "once",
        timeZone: form.timeZone || "UTC",
      },
    },
  ];
  const edges = [];
  let previousId = "trigger";

  (form.actions || []).forEach((action, index) => {
    const id = action.clientKey || `step-${index + 1}`;
    nodes.push({
      id,
      type: "actionNode",
      position: { x: 310 + index * 270, y: 120 },
      data: {
        actionType: action.type,
        recipientEmail: action.recipientEmail || "",
        recipientPhone: action.recipientPhone || "",
        subject: action.subject || "",
        message: action.message || "",
        aiMode: action.aiMode || "summarize",
        aiPrompt: action.aiPrompt || "",
        aiInput: action.aiInput || "",
      },
    });
    edges.push({
      id: `edge-${previousId}-${id}`,
      source: previousId,
      target: id,
      markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 },
    });
    previousId = id;
  });

  return { nodes, edges };
}

export function extractOrderedActions(nodes, edges) {
  const nodeMap = new Map(nodes.map((node) => [node.id, node]));
  const outgoing = new Map();
  for (const edge of edges) {
    if (!outgoing.has(edge.source)) outgoing.set(edge.source, []);
    outgoing.get(edge.source).push(edge.target);
  }

  const visited = new Set(["trigger"]);
  const orderedIds = [];
  const queue = ["trigger"];

  while (queue.length > 0) {
    const current = queue.shift();
    const targets = (outgoing.get(current) || []).slice().sort((a, b) => {
      const nodeA = nodeMap.get(a);
      const nodeB = nodeMap.get(b);
      return (nodeA?.position?.y || 0) - (nodeB?.position?.y || 0) || (nodeA?.position?.x || 0) - (nodeB?.position?.x || 0);
    });
    for (const target of targets) {
      if (!visited.has(target) && nodeMap.has(target)) {
        visited.add(target);
        orderedIds.push(target);
        queue.push(target);
      }
    }
  }

  const remaining = nodes
    .filter((node) => node.id !== "trigger" && !visited.has(node.id))
    .sort((a, b) => (a.position?.x || 0) - (b.position?.x || 0) || (a.position?.y || 0) - (b.position?.y || 0))
    .map((node) => node.id);

  return [...orderedIds, ...remaining]
    .map((id) => nodeMap.get(id))
    .filter((node) => node && node.type === "actionNode")
    .map((node) => ({
      clientKey: node.id,
      type: node.data.actionType,
      recipientEmail: node.data.recipientEmail || "",
      recipientPhone: node.data.recipientPhone || "",
      subject: node.data.subject || "",
      message: node.data.message || "",
      aiMode: node.data.aiMode || "summarize",
      aiPrompt: node.data.aiPrompt || "",
      aiInput: node.data.aiInput || "",
    }));
}
