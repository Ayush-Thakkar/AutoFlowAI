const test = require("node:test");
const assert = require("node:assert/strict");
const { evaluateCondition } = require("../services/workflowExecutionService");
const { renderVariables } = require("../services/aiService");

test("condition operators handle case, whitespace and empty values", () => {
  const context = { lastOutput: "  Urgent  ", aiOutput: "NORMAL", httpBody: '{"ok":true}', triggerPayloadText: "hello" };
  for (const [operator, value, expected] of [
    ["equals", "urgent", true], ["not_equals", "urgent", false],
    ["contains", "GENT", true], ["not_contains", "normal", true], ["not_empty", "", true]
  ]) {
    assert.equal(evaluateCondition({ conditionOperator: operator, conditionValue: value }, context), expected);
  }
  assert.equal(evaluateCondition({ conditionSource: "ai_output", conditionOperator: "equals", conditionValue: "normal" }, context), true);
  assert.equal(evaluateCondition({ conditionSource: "agent_output", conditionOperator: "not_empty" }, context), false);
});

test("variable substitution is single pass and retains unknown tokens", () => {
  const context = { aiOutput: "{{var.team}}", variables: { team: "Support" }, workflowName: "Daily" };
  assert.equal(renderVariables("{{ai_output}} / {{var.team}} / {{unknown}}", context), "{{var.team}} / Support / {{unknown}}");
  assert.equal(renderVariables("{{workflow.name}}", context), "Daily");
});
