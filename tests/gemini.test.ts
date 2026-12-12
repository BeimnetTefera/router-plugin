// Gemini thought signatures after a model switch (runs/heldout/2026-12-12__14-29-47: 400 on the switch).
import { test } from "node:test";
import assert from "node:assert/strict";
import { PLACEHOLDER_SIGNATURE, signForeignToolCalls } from "../extension/core/gemini.ts";

const call = (name: string, sig?: string) => ({ functionCall: { name, args: {} }, ...(sig ? { thoughtSignature: sig } : {}) });

test("after a switch: an unsigned step gets the placeholder on its first function call only", () => {
  const payload = { model: "x", contents: [
    { role: "user", parts: [{ text: "fix it" }] },
    { role: "model", parts: [{ text: "looking" }, call("bash"), call("read")] },
    { role: "user", parts: [{ functionResponse: {} }] },
  ] };
  const { payload: out, fixed } = signForeignToolCalls(payload);
  assert.equal(fixed, 1);
  const parts = out.contents[1].parts as any[];
  assert.equal(parts[0].thoughtSignature, undefined, "text part untouched");
  assert.equal(parts[1].thoughtSignature, PLACEHOLDER_SIGNATURE, "first call signed");
  assert.equal(parts[2].thoughtSignature, undefined, "later parallel call untouched");
  assert.equal((payload.contents[1].parts[1] as any).thoughtSignature, undefined, "input not mutated");
});

test("same model: a step that kept its own signature is left exactly as it is", () => {
  const payload = { contents: [{ role: "model", parts: [call("bash", "c2lnbmF0dXJl")] }] };
  const r = signForeignToolCalls(payload);
  assert.equal(r.fixed, 0);
  assert.equal(r.payload, payload, "same object back");
});

test("not a Gemini payload, or no tool calls: unchanged", () => {
  const openai = { messages: [{ role: "assistant", tool_calls: [] }] };
  assert.equal(signForeignToolCalls(openai).payload, openai);
  assert.equal(signForeignToolCalls(null).fixed, 0);
  assert.equal(signForeignToolCalls({ contents: [{ role: "model", parts: [{ text: "done" }] }] }).fixed, 0);
});

test("the placeholder passes Pi's own signature check (base64 alphabet, length a multiple of 4)", () => {
  assert.match(PLACEHOLDER_SIGNATURE, /^[A-Za-z0-9+/_-]+={0,2}$/);
  assert.equal(PLACEHOLDER_SIGNATURE.length % 4, 0);
});
