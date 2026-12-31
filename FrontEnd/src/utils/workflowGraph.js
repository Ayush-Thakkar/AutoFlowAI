import { MarkerType } from "@xyflow/react";
import { randomUuid } from "./randomId.js";

export const AGENT_TOOL_OPTIONS = [
  { value: "http_request", label: "HTTP Request" },
  { value: "table_read", label: "Data Table Read" },
  { value: "table_append", label: "Data Table Append" },
  { value: "value_get", label: "Stored Value Get" },
  { value: "value_set", label: "Stored Value Set" },
  { value: "value_delete", label: "Stored Value Delete" },
];

export function defaultActionData(type, workflowName) {
  return {
    type,
    actionType: type,
    recipientEmail: "",
    recipientEmails: [],
    recipientRows: [],
    recipientFileName: "",
    recipientFileWarning: "",
    recipientImportIssues: [],
    recipientPhone: "",
    callInstructions: "",
    callGreeting: "",
    callVoice: "",
    callKnowledgeBase: "",
    smsTemplateId: "",
    smsVariablesJson: "{}",
    subject: type === "email" && workflowName ? workflowName : "",
    message: type === "call" ? `This is a reminder about ${workflowName || "your workflow"}.` : "",
    forceSend: false,
    aiMode: "summarize",
    aiPrompt: "",
    aiInput: "",
    aiDocumentWarning: "",
    aiOutputFormat: "text",
    sheetName: "",
    agentModel: "",
    agentInstructions: "",
    agentInput: "",
    agentTools: [],
    agentMemoryMode: "none",
    agentMemoryKey: "",
    agentMemoryWindow: 10,
    agentOutputFormat: "text",
    agentMaxTurns: 5,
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
    valueOperation: "set",
    valueKey: "",
    valueType: "text",
    valueData: "",
  };
}

export function serializeAction(action) {
  return {
    type: action.type || action.actionType,
    recipientEmail: action.recipientEmail || "",
    recipientEmails: Array.isArray(action.recipientEmails) ? action.recipientEmails : [],
    recipientRows: Array.isArray(action.recipientRows) ? action.recipientRows : [],
    recipientFileName: action.recipientFileName || "",
    recipientFileWarning: action.recipientFileWarning || "",
    recipientImportIssues: Array.isArray(action.recipientImportIssues) ? action.recipientImportIssues : [],
    recipientPhone: action.recipientPhone || "",
    callInstructions: action.callInstructions || "",
    callGreeting: action.callGreeting || "",
    callVoice: action.callVoice || "",
    callKnowledgeBase: action.callKnowledgeBase || "",
    smsTemplateId: action.smsTemplateId || "",
    smsVariablesJson: action.smsVariablesJson || "{}",
    subject: action.subject || "",
    message: action.message || "",
    forceSend: Boolean(action.forceSend),
    aiMode: action.aiMode || "summarize",
    aiPrompt: action.aiPrompt || "",
    aiInput: action.aiInput || "",
    aiDocumentWarning: action.aiDocumentWarning || "",
    aiOutputFormat: action.aiOutputFormat === "rows" ? "rows" : "text",
    sheetName: action.sheetName || "",
    agentModel: action.agentModel || "",
    agentInstructions: action.agentInstructions || "",
    agentInput: action.agentInput || "",
    agentTools: Array.isArray(action.agentTools) ? action.agentTools : [],
    agentMemoryMode: action.agentMemoryMode === "buffer" ? "buffer" : "none",
    agentMemoryKey: action.agentMemoryKey || "",
    agentMemoryWindow: Number(action.agentMemoryWindow || 10),
    agentOutputFormat: action.agentOutputFormat === "json" ? "json" : "text",
    agentMaxTurns: Number(action.agentMaxTurns || 5),
    httpMethod: action.httpMethod || "GET",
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
    valueOperation: action.valueOperation || "set",
    valueKey: action.valueKey || "",
    valueType: action.valueType || "text",
    valueData: action.valueData || "",
  };
}

function isTriggerNode(node) {
  return node.type === "triggerNode" || node.type === "chatTriggerNode" || node.id === "trigger" || node.id === "chat-trigger";
}

function triggerNodeFor(form, mode) {
  const triggerMode = mode || form.triggerMode || (form.triggerAt ? "schedule" : "manual");
  if (triggerMode === "chat") {
    return {
      id: "chat-trigger",
      type: "chatTriggerNode",
      deletable: true,
      position: { x: 40, y: 120 },
      data: { triggerMode: "chat", triggerAt: "", recurrence: "once", timeZone: form.timeZone || "UTC" },
    };
  }
  return {
    id: "trigger",
    type: "triggerNode",
    deletable: true,
    position: { x: 40, y: 120 },
    data: {
      triggerMode,
      triggerAt: form.triggerAt || "",
      recurrence: form.recurrence || "once",
      timeZone: form.timeZone || "UTC",
    },
  };
}

export function buildGraphFromForm(form, options = {}) {
  const savedNodes = form.visualGraph?.nodes;
  const savedEdges = form.visualGraph?.edges;

  if (Array.isArray(savedNodes) && savedNodes.length > 0) {
    const idMap = new Map();
    const nodes = savedNodes.map((node) => {
      if (isTriggerNode(node)) {
        const mode = form.triggerMode || node.data?.triggerMode || (form.triggerAt ? "schedule" : "manual");
        const isChat = node.type === "chatTriggerNode" || node.id === "chat-trigger" || mode === "chat";
        const trigger = triggerNodeFor(form, isChat ? "chat" : mode);
        if (node.id !== trigger.id) idMap.set(node.id, trigger.id);
        return {
          ...node,
          id: trigger.id,
          type: trigger.type,
          deletable: true,
          data: trigger.data,
        };
      }
      const actionType = node.data?.actionType || node.data?.type || "email";
      return {
        ...node,
        type: "actionNode",
        data: {
          ...defaultActionData(actionType, form.name),
          ...node.data,
          actionType,
        },
      };
    });
    const nodeIds = new Set(nodes.map((node) => node.id));
    const edges = (savedEdges || []).map((edge) => ({
      ...edge,
      source: idMap.get(edge.source) || edge.source,
      target: idMap.get(edge.target) || edge.target,
      markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 },
    })).filter((edge) => nodeIds.has(edge.source) && nodeIds.has(edge.target));
    return { nodes, edges };
  }

  const triggerMode = form.triggerMode || (form.triggerAt ? "schedule" : "manual");
  const includeTrigger = options.includeTrigger !== undefined
    ? options.includeTrigger
    : Boolean((form.actions || []).length || triggerMode !== "manual");
  const nodes = includeTrigger ? [triggerNodeFor(form, triggerMode)] : [];
  const edges = [];
  let previousId = includeTrigger ? nodes[0].id : null;

  (form.actions || []).forEach((action, index) => {
    const id = action.clientKey || `step-${index + 1}`;
    nodes.push({
      id,
      type: "actionNode",
      position: { x: (previousId ? 300 : 60) + index * 255, y: 120 },
      data: {
        ...defaultActionData(action.type, form.name),
        ...serializeAction(action),
        actionType: action.type,
      },
    });
    if (previousId) {
      edges.push({
        id: `edge-${previousId}-${id}`,
        source: previousId,
        target: id,
        markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 },
      });
    }
    previousId = id;
  });

  return { nodes, edges };
}

export function extractOrderedActions(nodes, edges) {
  const nodeMap = new Map(nodes.map((node) => [node.id, node]));
  const outgoing = new Map();
  const incoming = new Set();
  for (const edge of edges) {
    if (!nodeMap.has(edge.source) || !nodeMap.has(edge.target)) continue;
    if (!outgoing.has(edge.source)) outgoing.set(edge.source, []);
    outgoing.get(edge.source).push(edge.target);
    incoming.add(edge.target);
  }

  const byPosition = (a, b) => (a?.position?.y || 0) - (b?.position?.y || 0) || (a?.position?.x || 0) - (b?.position?.x || 0);
  const triggerNodes = nodes.filter(isTriggerNode);
  const startNodes = (triggerNodes.length
    ? triggerNodes
    : nodes.filter((node) => node.type === "actionNode" && !incoming.has(node.id))
  ).slice().sort((a, b) => (a.position?.x || 0) - (b.position?.x || 0) || (a.position?.y || 0) - (b.position?.y || 0));

  const visited = new Set(startNodes.map((node) => node.id));
  const orderedIds = triggerNodes.length === 0
    ? startNodes.filter((node) => node.type === "actionNode").map((node) => node.id)
    : [];
  const queue = startNodes.map((node) => node.id);

  while (queue.length > 0) {
    const current = queue.shift();
    const targets = (outgoing.get(current) || []).slice().sort((a, b) => byPosition(nodeMap.get(a), nodeMap.get(b)));
    for (const target of targets) {
      if (!visited.has(target) && nodeMap.has(target)) {
        visited.add(target);
        const targetNode = nodeMap.get(target);
        if (targetNode.type === "actionNode") orderedIds.push(target);
        queue.push(target);
      }
    }
  }

  const remaining = nodes
    .filter((node) => node.type === "actionNode" && !visited.has(node.id))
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
          clientKey: randomUuid(),
          ...defaultActionData("ai", "AI Notes Digest"),
          aiMode: "summarize",
          aiPrompt: "Summarize in 3 short bullet points.",
          aiInput: "Paste your notes or upload a .txt / .md file here.",
        },
        {
          clientKey: randomUuid(),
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
          clientKey: randomUuid(),
          ...defaultActionData("ai", "Webhook AI Triage"),
          aiMode: "classify",
          aiPrompt: "Reply 'URGENT' if this needs immediate attention, otherwise 'NORMAL', followed by a 1-sentence summary.",
          aiInput: "{{trigger.payload}}",
        },
        {
          clientKey: randomUuid(),
          ...defaultActionData("condition", "Webhook AI Triage"),
          conditionSource: "ai_output",
          conditionOperator: "contains",
          conditionValue: "URGENT",
        },
        {
          clientKey: randomUuid(),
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
          clientKey: randomUuid(),
          ...defaultActionData("http", "API Data Digest"),
          httpMethod: "GET",
          httpUrl: "https://example.com/api/placeholder",
          httpHeaders: "",
          httpBody: "",
        },
        {
          clientKey: randomUuid(),
          ...defaultActionData("condition", "API Data Digest"),
          conditionSource: "http_body",
          conditionOperator: "not_empty",
          conditionValue: "",
        },
        {
          clientKey: randomUuid(),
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
          clientKey: randomUuid(),
          ...defaultActionData("email", "Escalation Alert Chain"),
          subject: "Urgent follow-up required",
          message: "Please review this alert. If unresolved, a call reminder will trigger shortly.",
        },
        {
          clientKey: randomUuid(),
          ...defaultActionData("delay", "Escalation Alert Chain"),
          delaySeconds: 30,
        },
        {
          clientKey: randomUuid(),
          ...defaultActionData("call", "Escalation Alert Chain"),
        },
      ],
      visualGraph: { nodes: [], edges: [] },
    }),
  },
];
