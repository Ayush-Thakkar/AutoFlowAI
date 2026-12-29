const test = require("node:test");
const assert = require("node:assert/strict");
const { simulateWorkflow } = require("../services/workflowSimulationService");
const { buildTableAppendRows, normalizeTableRow } = require("../services/tableRowService");
const { parseStoredValue } = require("../services/personalContextService");
const { getSpreadsheetRows } = require("../services/spreadsheetService");
const { parseSmsVariables } = require("../services/smsService");

test("AI output drives matching and stopped conditions", async () => {
  const actions = [
    { type: "ai" },
    { type: "condition", conditionSource: "ai_output", conditionOperator: "equals", conditionValue: "URGENT" },
    { type: "email", recipientEmail: "test@example.com", message: "{{ai_output}}" }
  ];
  const match = await simulateWorkflow(actions, { mocks: { 0: "URGENT" } });
  assert.equal(match.status, "Completed");
  assert.equal(match.steps[2].status, "Preview");
  const miss = await simulateWorkflow(actions, { mocks: { 0: "NORMAL" } });
  assert.equal(miss.status, "Stopped");
  assert.equal(miss.steps[2].status, "Skipped");
});

test("missing AI, agent and HTTP mocks stop the sequence", async () => {
  for (const type of ["ai", "agent", "http"]) {
    const result = await simulateWorkflow([{ type }, { type: "delay" }]);
    assert.equal(result.steps[0].status, "Needs mock");
    assert.equal(result.steps[1].status, "Skipped");
  }
});

test("delay does not wait and preserves the previous output", async () => {
  const result = await simulateWorkflow([
    { type: "agent" }, { type: "delay", delaySeconds: 300 },
    { type: "condition", conditionSource: "last_output", conditionOperator: "equals", conditionValue: "ready" }
  ], { mocks: { 0: "ready" } });
  assert.equal(result.status, "Completed");
  assert.match(result.steps[1].detail, /immediately/);
});

test("stored values support set, get and delete within a preview", async () => {
  const result = await simulateWorkflow([
    { type: "value", valueKey: "count", valueType: "number", valueData: "42" },
    { type: "value", valueKey: "count", valueOperation: "get" },
    { type: "value", valueKey: "count", valueOperation: "delete" },
    { type: "value", valueKey: "count", valueOperation: "get" }
  ]);
  assert.equal(result.steps[1].output, "42");
  assert.equal(result.steps[3].status, "Failed");
});

test("stored value types are parsed consistently", () => {
  assert.equal(parseStoredValue("42", "number", {}), 42);
  assert.equal(parseStoredValue("false", "boolean", {}), false);
  assert.deepEqual(parseStoredValue('{"a":1}', "json", {}), { a: 1 });
  for (const [value, type] of [["abc", "number"], ["yes", "boolean"], ["{", "json"]]) {
    assert.throws(() => parseStoredValue(value, type, {}));
  }
});

test("table bulk append checks column types and required JSON shape", () => {
  const columns = [{ name: "name", type: "text" }, { name: "age", type: "number" }];
  const options = { operation: "append_many", columns };
  assert.deepEqual(buildTableAppendRows({ ...options, renderedRaw: '[{"name":"Aarav","age":"21"}]' }), [{ name: "Aarav", age: 21 }]);
  assert.throws(() => buildTableAppendRows({ ...options, renderedRaw: "bad" }));
  assert.throws(() => buildTableAppendRows({ ...options, renderedRaw: '[{"name":"Aarav","age":"abc"}]' }));
  assert.throws(() => normalizeTableRow({ date: "2026-02-30" }, [{ name: "date", type: "date" }]));
});

test("spreadsheet rows use explicit input or previous output", () => {
  const rows = [{ name: "Moksha", count: 2 }];
  assert.deepEqual(getSpreadsheetRows({}, { lastOutput: JSON.stringify(rows) }), rows);
  assert.throws(() => getSpreadsheetRows({ tableRowData: "not json" }, {}));
});

test("SMS variables require supported names and scalar values", () => {
  assert.deepEqual(parseSmsVariables('{"VAR1":"hello"}'), { VAR1: "hello" });
  assert.throws(() => parseSmsVariables('{"name":"hello"}'));
  assert.throws(() => parseSmsVariables('{"VAR1":{}}'));
});

test("phone and SMS previews validate fields without sending", async () => {
  const valid = await simulateWorkflow([
    { type: "call", recipientPhone: "+919876543210" },
    { type: "sms", recipientPhone: "+919876543210", smsTemplateId: "abc123", smsVariablesJson: "{}" }
  ]);
  assert.deepEqual(valid.steps.map(s => s.status), ["Preview", "Preview"]);
  const invalid = await simulateWorkflow([{ type: "sms", recipientPhone: "+919876543210", smsTemplateId: "" }]);
  assert.equal(invalid.steps[0].status, "Failed");
});

test("invalid drafts and mock containers are rejected", async () => {
  await assert.rejects(simulateWorkflow([]));
  await assert.rejects(simulateWorkflow([{ type: "delay" }], { mocks: [] }));
  const unsupported = await simulateWorkflow([{ type: "unknown" }]);
  assert.equal(unsupported.steps[0].status, "Failed");
});
