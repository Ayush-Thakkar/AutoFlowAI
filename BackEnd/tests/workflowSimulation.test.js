const test = require("node:test");
const assert = require("node:assert/strict");
const { simulateWorkflow } = require("../services/workflowSimulationService");

test("email preview rejects empty messages and unresolved references", async () => {
  for (const message of ["", "{{var.missing}}"]) {
    const result = await simulateWorkflow([{ type: "email", recipientEmail: "test@example.com", message }]);
    assert.equal(result.steps[0].status, "Failed");
  }
});

test("force send permits unresolved message fields but never an invalid recipient", async () => {
  const result = await simulateWorkflow([{ type: "email", recipientEmail: "test@example.com", message: "{{var.missing}}", forceSend: true }]);
  assert.equal(result.steps[0].status, "Preview");
  const invalid = await simulateWorkflow([{ type: "email", recipientEmail: "{{var.missing}}", message: "Hello", forceSend: true }]);
  assert.equal(invalid.steps[0].status, "Failed");
});

test("HTTP mock status must be a valid integer", async () => {
  for (const status of ["oops", 0, 600, 200.5, 500]) {
    const result = await simulateWorkflow([{ type: "http" }], { mocks: { 0: { status, body: "response" } } });
    assert.equal(result.steps[0].status, "Failed");
  }
  const result = await simulateWorkflow([{ type: "http" }], { mocks: { 0: { status: 200, body: "ok" } } });
  assert.equal(result.status, "Completed");
});

test("failed steps skip later actions", async () => {
  const result = await simulateWorkflow([{ type: "call", recipientPhone: "123" }, { type: "delay" }]);
  assert.equal(result.steps[0].status, "Failed");
  assert.equal(result.steps[1].status, "Skipped");
});
