import { MarkerType } from "@xyflow/react";

export function defaultActionData(type, workflowName) {
  return {
    type,
    actionType: type,
    recipientEmail: "",
    recipientPhone: "",
    subject: type === "email" && workflowName ? workflowName : "",
    message: type === "call" ? `This is a reminder about ${workflowName || "your workflow"}.` : "",
    aiMode: "summarize",
    aiPrompt: "",
    aiInput: "",
    httpMethod: "GET",
    httpUrl: "",
    httpHeaders: "",
    httpBody: "",
    conditionSource: "last_output",
    conditionOperator: "contains",
    conditionValue: "",
    delaySeconds: 5,
    tableSlug: "",
    tableOperation: "read",
    tableRowData: "",
  };
}

export function serializeAction(action) {
  return {
    type: action.type || action.actionType,
    recipientEmail: action.recipientEmail || "",
    recipientPhone: action.recipientPhone || "",
    subject: action.subject || "",
    message: action.message || "",
    aiMode: action.aiMode || "summarize",
    aiPrompt: action.aiPrompt || "",
    aiInput: action.aiInput || "",
    httpMethod: action.httpMethod || "POST",
    httpUrl: action.httpUrl || "",
    httpHeaders: action.httpHeaders || "",
    httpBody: action.httpBody || "",
    conditionSource: action.conditionSource || "last_output",
    conditionOperator: action.conditionOperator || "contains",
    conditionValue: action.conditionValue || "",
    delaySeconds: Number(action.delaySeconds || 5),
    tableSlug: action.tableSlug || "",
    tableOperation: action.tableOperation || "read",
    tableRowData: action.tableRowData || "",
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
            triggerMode: form.triggerMode || (form.triggerAt ? "schedule" : "manual"),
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
        triggerMode: form.triggerMode || (form.triggerAt ? "schedule" : "manual"),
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
      position: { x: 300 + index * 255, y: 120 },
      data: {
        ...defaultActionData(action.type, form.name),
        ...serializeAction(action),
        actionType: action.type,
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
      ...serializeAction({ ...node.data, type: node.data.actionType }),
    }));
}

export const WORKFLOW_TEMPLATES = [
  {
    id: "ai-digest",
    label: "AI Notes → Email",
    description: "Summarize notes and email the digest",
    build: (timeZone) => ({
      name: "AI Notes Digest",
      description: "Summarize meeting notes and deliver a clean email digest.",
      category: "Work",
      tagsText: "ai, summary, email",
      status: "Active",
      triggerMode: "manual",
      triggerAt: "",
      recurrence: "once",
      timeZone,
      actions: [
        {
          clientKey: crypto.randomUUID(),
          ...defaultActionData("ai", "AI Notes Digest"),
          aiMode: "summarize",
          aiPrompt: "Summarize in 3 short bullet points.",
          aiInput: "Paste your notes or upload a .txt / .md file here.",
        },
        {
          clientKey: crypto.randomUUID(),
          ...defaultActionData("email", "AI Notes Digest"),
          subject: "AI Notes Summary",
          message: "Here is the summary:\n\n{{ai_output}}",
        },
      ],
      visualGraph: { nodes: [], edges: [] },
    }),
  },
  {
    id: "webhook-triage",
    label: "Webhook → AI → Alert",
    description: "Classify incoming webhook JSON & alert if urgent",
    build: (timeZone) => ({
      name: "Webhook AI Triage",
      description: "Receive webhook payload, classify urgency with AI, and email if urgent.",
      category: "Work",
      tagsText: "webhook, ai, alert",
      status: "Active",
      triggerMode: "webhook",
      triggerAt: "",
      recurrence: "once",
      timeZone,
      actions: [
        {
          clientKey: crypto.randomUUID(),
          ...defaultActionData("ai", "Webhook AI Triage"),
          aiMode: "classify",
          aiPrompt: "Reply 'URGENT' if this needs immediate attention, otherwise 'NORMAL', followed by a 1-sentence summary.",
          aiInput: "{{trigger.payload}}",
        },
        {
          clientKey: crypto.randomUUID(),
          ...defaultActionData("condition", "Webhook AI Triage"),
          conditionSource: "ai_output",
          conditionOperator: "contains",
          conditionValue: "URGENT",
        },
        {
          clientKey: crypto.randomUUID(),
          ...defaultActionData("email", "Webhook AI Triage"),
          subject: "Urgent Webhook Alert",
          message: "AI triage flagged an urgent event:\n\n{{ai_output}}",
        },
      ],
      visualGraph: { nodes: [], edges: [] },
    }),
  },
  {
    id: "api-monitor",
    label: "HTTP Check → Filter → Email",
    description: "Fetch an API endpoint, check response, and send result",
    build: (timeZone) => ({
      name: "API Data Digest",
      description: "Fetch JSON from an API, filter on content, and email the result.",
      category: "Work",
      tagsText: "http, api, automation",
      status: "Active",
      triggerMode: "manual",
      triggerAt: "",
      recurrence: "once",
      timeZone,
      actions: [
        {
          clientKey: crypto.randomUUID(),
          ...defaultActionData("http", "API Data Digest"),
          httpMethod: "GET",
          httpUrl: "https://jsonplaceholder.typicode.com/todos/1",
          httpHeaders: "",
          httpBody: "",
        },
        {
          clientKey: crypto.randomUUID(),
          ...defaultActionData("condition", "API Data Digest"),
          conditionSource: "http_body",
          conditionOperator: "not_empty",
          conditionValue: "",
        },
        {
          clientKey: crypto.randomUUID(),
          ...defaultActionData("email", "API Data Digest"),
          subject: "API Check Output",
          message: "API responded with:\n\n{{http.body}}",
        },
      ],
      visualGraph: { nodes: [], edges: [] },
    }),
  },
  {
    id: "escalation-call",
    label: "Email → Delay → Call",
    description: "Send an email alert, pause 30 seconds, then queue a Windows desktop call",
    build: (timeZone) => ({
      name: "Escalation Alert Chain",
      description: "Send an initial email notification, wait cleanly, and escalate via phone call.",
      category: "Follow-up",
      tagsText: "escalation, email, delay, call",
      status: "Active",
      triggerMode: "manual",
      triggerAt: "",
      recurrence: "once",
      timeZone,
      actions: [
        {
          clientKey: crypto.randomUUID(),
          ...defaultActionData("email", "Escalation Alert Chain"),
          subject: "Urgent follow-up required",
          message: "Please review this alert. If unresolved, a call reminder will trigger shortly.",
        },
        {
          clientKey: crypto.randomUUID(),
          ...defaultActionData("delay", "Escalation Alert Chain"),
          delaySeconds: 30,
        },
        {
          clientKey: crypto.randomUUID(),
          ...defaultActionData("call", "Escalation Alert Chain"),
        },
      ],
      visualGraph: { nodes: [], edges: [] },
    }),
  },
];
