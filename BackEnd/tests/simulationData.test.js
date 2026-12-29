const test = require("node:test");
const assert = require("node:assert/strict");
const DataTable = require("../models/DataTable");
const Variable = require("../models/Variable");
const StoredValue = require("../models/StoredValue");
const { simulateWorkflow } = require("../services/workflowSimulationService");

test("table previews scope reads to the owner and keep appends in memory", async (t) => {
  const original = { name: "Orders", columns: [{ name: "age", type: "number" }], rows: [] };
  const calls = [];
  t.mock.method(DataTable, "findOne", (filter) => {
    calls.push(filter);
    return { lean: async () => structuredClone(original) };
  });
  t.mock.method(Variable, "find", () => ({ select() { return this; }, lean: async () => [] }));
  const result = await simulateWorkflow([
    { type: "table", tableSlug: "orders", tableOperation: "append_many", tableRowData: '[{"age":21}]' },
    { type: "table", tableSlug: "orders", tableOperation: "read" }
  ], { ownerId: "owner-1" });
  assert.equal(result.status, "Completed");
  assert.deepEqual(calls, [{ owner: "owner-1", slug: "orders" }]);
  assert.deepEqual(JSON.parse(result.steps[1].output), [{ age: 21 }]);
  assert.deepEqual(original.rows, []);
});

test("existing values are scoped to the selected workspace", async (t) => {
  t.mock.method(Variable, "find", () => ({ select() { return this; }, lean: async () => [{ key: "team", value: "Support" }] }));
  let scope;
  t.mock.method(StoredValue, "find", (filter) => {
    scope = filter;
    return { lean: async () => [{ key: "count", value: 42 }] };
  });
  const result = await simulateWorkflow([
    { type: "value", valueKey: "count", valueOperation: "get" },
    { type: "email", recipientEmail: "test@example.com", message: "{{var.team}}: {{value.count}}" }
  ], { ownerId: "owner-1", workspaceId: "workspace-1" });
  assert.deepEqual(scope, { owner: "owner-1", workspace: "workspace-1" });
  assert.equal(result.steps[0].output, "42");
  assert.equal(result.steps[1].status, "Preview");
});
