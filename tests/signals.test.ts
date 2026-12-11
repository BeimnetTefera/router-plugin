import { test } from "node:test";
import assert from "node:assert/strict";
import { computeSignals, type Msg } from "../extension/core/signals.ts";

const usage = (input: number, cacheRead: number, output: number) => ({ input, output, cacheRead, cacheWrite: 0 });
const call = (id: string, name: string, args: Record<string, unknown>, u = usage(1000, 0, 100), ts = 1_000): Msg =>
  ({ role: "assistant", content: [{ type: "toolCall", id, name, arguments: args }], usage: u, timestamp: ts });
const result = (id: string, toolName: string, isError = false, text = "ok"): Msg =>
  ({ role: "toolResult", toolCallId: id, toolName, isError, content: [{ type: "text", text }] });

test("unknown is not zero: no tool calls -> no test streak, no progress count", () => {
  const s = computeSignals([{ role: "user", content: "fix the bug in src/payments/fees.py" }], { now: 0, compactedSinceLastCall: false });
  assert.equal(s.failingTestStreak, null);
  assert.equal(s.callsWithoutProgress, null);
  assert.equal(s.idleSeconds, null);
  assert.deepEqual(s.pathsInTask, ["src/payments/fees.py"]);
});

test("failing tests, tool errors, repeated edits and touched paths", () => {
  const msgs: Msg[] = [
    { role: "user", content: "make the tests pass" },
    call("1", "bash", { command: "python -m pytest tests/test_api.py" }), result("1", "bash", true, "1 failed\nCommand exited with code 1"),
    call("2", "edit", { path: "src/api.py" }), result("2", "edit"),
    call("3", "edit", { path: "src/api.py" }), result("3", "edit"),
    call("4", "bash", { command: "pytest -x" }), result("4", "bash", true),
    call("5", "bash", { command: "pytest -x" }, usage(5000, 40_000, 300), 10_000), result("5", "bash", true),
  ];
  const s = computeSignals(msgs, { now: 70_000, compactedSinceLastCall: false });
  assert.deepEqual(s.testRuns, [false, false, false]);
  assert.equal(s.failingTestStreak, 3);
  assert.equal(s.recentToolErrors, 2);
  assert.equal(s.maxEditsToOneFile, 2);
  assert.equal(s.mostEditedFile, "src/api.py");
  assert.equal(s.callsWithoutProgress, 2); // last progress was the edit made after call 3
  assert.ok(s.pathsTouched.includes("tests/test_api.py") && s.pathsTouched.includes("src/api.py"));
  assert.equal(s.lastPromptTokens, 45_000);
  assert.ok(s.prefixTokens > 45_300);
  assert.equal(s.idleSeconds, 60);
});

test("a passing test run resets the streak and counts as progress", () => {
  const msgs: Msg[] = [
    { role: "user", content: "x" },
    call("1", "bash", { command: "npm test" }), result("1", "bash", true),
    call("2", "bash", { command: "npm test" }), result("2", "bash", false),
  ];
  const s = computeSignals(msgs, { now: 0, compactedSinceLastCall: false });
  assert.equal(s.failingTestStreak, 0);
  assert.equal(s.callsWithoutProgress, 0);
});

test("pathsWritten: edits and shell writes count, reads do not; readOnlyStreak counts trailing reads", () => {
  const msgs: any[] = [
    { role: "user", content: "fix it" },
    { role: "assistant", content: [{ type: "toolCall", id: "a", name: "read", arguments: { path: "auth/session.py" } }] },
    { role: "toolResult", toolCallId: "a", toolName: "read", content: [] },
    { role: "assistant", content: [{ type: "toolCall", id: "b", name: "bash", arguments: { command: "cd auth && sed -i 's/a/b/' session.py" } }] },
    { role: "toolResult", toolCallId: "b", toolName: "bash", content: [] },
    { role: "assistant", content: [{ type: "toolCall", id: "c", name: "grep", arguments: { pattern: "x" } }] },
    { role: "toolResult", toolCallId: "c", toolName: "grep", content: [] },
    { role: "assistant", content: [{ type: "toolCall", id: "d", name: "bash", arguments: { command: "ls -la" } }] },
    { role: "toolResult", toolCallId: "d", toolName: "bash", content: [] },
  ];
  const s = computeSignals(msgs, { now: 0, compactedSinceLastCall: false });
  assert.deepEqual(s.pathsWritten, ["auth/session.py"]);
  assert.equal(s.readOnlyStreak, 2);
});
