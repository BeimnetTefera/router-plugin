// TEST ONLY. Registers pi-ai's scripted faux provider as `faux`, with the policy's model ids, so the real Pi
// agent loop runs through route/auto with no network and no key. Use with ROUTE_POLICY pointing at a copy
// of the policy whose models are faux/... (scripts/e2e-faux.sh builds it).
// Caveat: faux simulates one prompt cache per session shared across its models; real providers do not.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createFauxCore, fauxAssistantMessage, fauxToolCall, fauxText } from "@earendil-works/pi-ai";

const MODELS = [
  { id: "anthropic/claude-sonnet-5.5", name: "faux sonnet", reasoning: true, input: ["text"] as ("text" | "image")[], cost: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 }, contextWindow: 1_000_000, maxTokens: 32_000 },
  { id: "openai/gpt-6.1-terra", name: "faux terra", reasoning: true, input: ["text"] as ("text" | "image")[], cost: { input: 1, output: 5, cacheRead: 0.05, cacheWrite: 1.25 }, contextWindow: 1_000_000, maxTokens: 32_000 },
  { id: "openai/gpt-6-luna", name: "faux luna", reasoning: true, input: ["text"] as ("text" | "image")[], cost: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 }, contextWindow: 1_000_000, maxTokens: 32_000 },
  // The free pool: $0, like OpenRouter's :free models, so the shadow pricing path is exercised.
  ...["nvidia/nemotron-3.5-lightning:free", "nvidia/nemotron-3.5-super-vl:free", "nvidia/nemotron-3-ultra-550b-a55b:free"].map(id => (
    { id, name: `faux ${id}`, reasoning: true, input: ["text"] as ("text" | "image")[], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 1_000_000, maxTokens: 32_000 })),
  // Policy 1.5.0: the paid listings the :free models are priced as, and Gemini (priced as itself), Pi catalogue prices.
  { id: "nvidia/nemotron-3.5-lightning", name: "faux lightning", reasoning: true, input: ["text"] as ("text" | "image")[], cost: { input: 0.05, output: 0.16, cacheRead: 0.01, cacheWrite: 0 }, contextWindow: 1_000_000, maxTokens: 32_000 },
  { id: "nvidia/nemotron-3.5-super-vl", name: "faux super-vl", reasoning: true, input: ["text"] as ("text" | "image")[], cost: { input: 0.15, output: 0.47, cacheRead: 0.02, cacheWrite: 0 }, contextWindow: 1_000_000, maxTokens: 32_000 },
  { id: "gemini-3.8-flash", name: "faux gemini flash", reasoning: true, input: ["text"] as ("text" | "image")[], cost: { input: 0.75, output: 3.75, cacheRead: 0.075, cacheWrite: 0 }, contextWindow: 1_000_000, maxTokens: 32_000 },
  // Policy 1.6.0: three Gemini models on a billed key, Pi catalogue prices.
  { id: "gemini-2.5-flash-lite", name: "faux gemini 2.5 flash-lite", reasoning: true, input: ["text"] as ("text" | "image")[], cost: { input: 0.1, output: 0.4, cacheRead: 0.01, cacheWrite: 0 }, contextWindow: 1_000_000, maxTokens: 32_000 },
  { id: "gemini-3.1-flash-lite", name: "faux gemini 3.1 flash-lite", reasoning: true, input: ["text"] as ("text" | "image")[], cost: { input: 0.25, output: 1.5, cacheRead: 0.025, cacheWrite: 0 }, contextWindow: 1_000_000, maxTokens: 32_000 },
  { id: "gemini-3.5-flash-lite", name: "faux gemini 3.5 flash-lite", reasoning: true, input: ["text"] as ("text" | "image")[], cost: { input: 0.3, output: 2.5, cacheRead: 0.03, cacheWrite: 0 }, contextWindow: 1_000_000, maxTokens: 32_000 },
];

export default function (pi: ExtensionAPI) {
  const core = createFauxCore({ provider: "faux", models: MODELS });
  // Script: two failing test runs (-> mandatory step-up), an edit under payments/ (-> floor), a pass, then done.
  core.setResponses([
    fauxAssistantMessage([fauxText("Running the tests first."), fauxToolCall("bash", { command: "echo 'pytest: 1 failed'; exit 1  # pytest" })], { stopReason: "toolUse" }),
    fauxAssistantMessage([fauxToolCall("bash", { command: "echo 'pytest: 1 failed'; exit 1  # pytest -x" })], { stopReason: "toolUse" }),
    fauxAssistantMessage([fauxToolCall("write", { path: "src/payments/fees.py", content: "FEE = 0.029\n" })], { stopReason: "toolUse" }),
    fauxAssistantMessage([fauxToolCall("bash", { command: "echo '1 passed'  # pytest" })], { stopReason: "toolUse" }),
    fauxAssistantMessage("Fixed the fee constant; tests pass."),
  ]);
  pi.registerProvider("faux", {
    name: "Faux (tests)",
    baseUrl: "http://faux.invalid",
    apiKey: "faux-not-a-key",
    api: core.api,
    streamSimple: core.streamSimple,
    models: MODELS,
  } as any);
}
