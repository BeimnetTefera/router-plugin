// A stand-in for a child Pi in --mode json: it reports one assistant call every 20 ms and never stops on its
// own, like a sub-task that keeps calling the model. Used by guard.test.ts to check the per-sub-task call limit.
let n = 0;
setInterval(() => {
  n++;
  const message = { role: "assistant", provider: "openrouter", model: "fake", stopReason: "toolUse", content: [{ type: "text", text: `step ${n}` }], usage: { input: 10, output: 5, cost: { total: 0 } } };
  process.stdout.write(JSON.stringify({ type: "message_end", message }) + "\n");
}, 20);
