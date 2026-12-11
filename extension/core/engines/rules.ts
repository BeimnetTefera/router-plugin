// Engine 1: rules over session features. No LLM.
import type { Engine, EngineInput, Recommendation } from "../types.ts";

const HARD_WORDS = /\b(race|concurren|deadlock|thread|async|memory leak|segfault|regression|refactor|migration|performance|security|flaky)\w*/i;

export const rulesEngine: Engine = {
  name: "rules",
  async recommend(i: EngineInput): Promise<Recommendation> {
    const s = i.signals;
    const t = i.tiers;
    const cur = i.currentTier ? t.indexOf(i.currentTier) : -1;
    const at = (k: number) => t[Math.max(0, Math.min(t.length - 1, k))];

    // Sub-task: sized by its written spec.
    if (i.reason === "subtask") {
      const spec = i.subtaskSpec ?? "";
      if (spec.length < 1500 && !HARD_WORDS.test(spec)) return { tier: t[0], confidence: 0.7, reason: "short, self-contained sub-task spec" };
      return { tier: at(1), confidence: 0.6, reason: "longer or harder sub-task spec" };
    }

    // First call: start in the middle. Words are cheap to add, so a task that reads as hard gets more effort,
    // not a bigger model; trouble later (failing tests, errors, repeated edits) climbs.
    if (cur < 0) {
      if (HARD_WORDS.test(i.taskText) || i.taskText.length > 6000) return { tier: at(1), effort: "high", confidence: 0.6, reason: "task text reads as hard: more effort, same model" };
      return { tier: at(1), confidence: 0.6, reason: "ordinary task; start in the middle" };
    }

    // Trouble: one step up (the policy has its own, stricter mandatory triggers).
    if ((s.failingTestStreak ?? 0) >= 1 && s.recentToolErrors >= 1) return { tier: at(cur + 1), confidence: 0.65, reason: "test failing and recent tool error" };
    if (s.maxEditsToOneFile >= 3) return { tier: at(cur + 1), confidence: 0.6, reason: `${s.mostEditedFile} edited ${s.maxEditsToOneFile} times` };

    // Going well: one step down.
    if (s.testRuns.at(-1) === true && s.recentToolErrors === 0) return { tier: at(cur - 1), confidence: 0.7, reason: "last test run passed, no recent errors" };
    // Only reading: looking around does not need the bigger model.
    if (s.readOnlyStreak >= 3 && s.recentToolErrors === 0) return { tier: at(cur - 1), confidence: 0.65, reason: `last ${s.readOnlyStreak} calls only read` };

    return { tier: t[cur], confidence: 0.8, reason: "no signal to change" };
  },
};
