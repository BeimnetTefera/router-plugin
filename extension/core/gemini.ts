// Gemini thought signatures across a model switch.
//
// Gemini 3 models attach a `thoughtSignature` to the first function call of each model step and require it
// back on later requests. Pi keeps a signature only when the message came from the same model it is now
// calling (a signature is tied to its model), so after a switch the earlier tool calls go out unsigned and
// Gemini answers 400 "Function call is missing a thought_signature" (runs/heldout/2026-12-12__14-29-47).
// Google's documented escape for calls the current model did not make is a placeholder signature:
// https://ai.google.dev/gemini-api/docs/thought-signatures

export const PLACEHOLDER_SIGNATURE = "skip_thought_signature_validator";

interface Part { functionCall?: unknown; thoughtSignature?: string; [k: string]: unknown }
interface Content { role?: string; parts?: Part[] }

/**
 * For each model step (one `model` content) whose function calls carry no signature, put the placeholder on
 * its first function call. Steps that kept their own signature (same model) are left exactly as they are.
 * Returns the payload unchanged (same object) when it is not a Gemini payload or nothing needed fixing.
 */
export function signForeignToolCalls<T>(payload: T): { payload: T; fixed: number } {
  const contents = (payload as { contents?: Content[] } | null)?.contents;
  if (!Array.isArray(contents)) return { payload, fixed: 0 };
  let fixed = 0;
  const out = contents.map(c => {
    if (c?.role !== "model" || !Array.isArray(c.parts)) return c;
    const calls = c.parts.filter(p => p && p.functionCall);
    if (!calls.length || c.parts.some(p => p && p.thoughtSignature)) return c;
    const first = c.parts.indexOf(calls[0]);
    fixed++;
    return { ...c, parts: c.parts.map((p, i) => (i === first ? { ...p, thoughtSignature: PLACEHOLDER_SIGNATURE } : p)) };
  });
  return fixed ? { payload: { ...(payload as object), contents: out } as T, fixed } : { payload, fixed: 0 };
}
