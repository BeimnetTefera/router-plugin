// Engine 2: a hosted decision model (TypeSafe Jev, via Pi's classify()). It sees only session
// features and a truncated task text; it returns probabilities over the policy's tiers.
// The task text is untrusted: a sentence in it can move Jev (Jev injection report 2026), which is why
// the policy applies floors after this answer.
import type { Engine, EngineInput, Recommendation } from "../types.ts";

/** The slice of Pi's classify() this engine needs; injected so tests need no network. */
export type Classify = (
  request: { state: Record<string, unknown>; questions: Record<string, unknown> },
  signal?: AbortSignal,
) => Promise<{ stopReason: string; answers: Record<string, { type: string; probabilities?: Record<string, number> }> ; errorMessage?: string }>;

export function jevEngine(classify: Classify): Engine {
  return {
    name: "jev",
    async recommend(i: EngineInput, signal?: AbortSignal): Promise<Recommendation> {
      const s = i.signals;
      const criteria: Record<string, string> = {};
      const describe: Record<string, string> = {
        economy: "Routine step: reading files, small edits, running known commands; the work is going well",
        standard: "Ordinary coding: a normal fix or feature with some investigation",
        frontier: "Hard: subtle bug, repeated failures, cross-cutting change, or no progress",
      };
      for (const t of i.tiers) criteria[t] = describe[t] ?? t;

      const result = await classify({
        state: {
          kind: i.reason === "subtask" ? "fresh sub-task" : "next step of a coding-agent session",
          task: (i.subtaskSpec ?? i.taskText).slice(0, 8000),
          current_model_tier: i.currentTier ?? "none yet",
          calls_so_far: s.callsSoFar,
          failing_test_runs_in_a_row: s.failingTestStreak ?? "no tests run yet",
          last_test_run: s.testRuns.length ? (s.testRuns.at(-1) ? "passed" : "failed") : "none",
          tool_errors_in_last_3: s.recentToolErrors,
          most_edits_to_one_file: s.maxEditsToOneFile,
          calls_without_progress: s.callsWithoutProgress ?? "unknown",
        },
        questions: {
          tier: { type: "choice", instructions: "Which model tier should handle the next step of this work?", criteria },
        },
      }, signal);

      const a = result.stopReason === "stop" ? result.answers.tier : undefined;
      if (!a || a.type !== "choice" || !a.probabilities) throw new Error(`jev gave no answer (${result.stopReason}${result.errorMessage ? `: ${result.errorMessage}` : ""})`);
      const [tier, p] = Object.entries(a.probabilities).sort((x, y) => y[1] - x[1])[0];
      return { tier, confidence: p, reason: `Jev: P(${tier}) = ${p.toFixed(2)}` };
    },
  };
}
