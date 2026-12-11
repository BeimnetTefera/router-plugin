// The policy gate's two pieces: which files an action writes, and the floor those files need.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bashWrites, writeTargets } from "../extension/core/writes.ts";
import { floorForPaths } from "../extension/core/policy.ts";
import { policy } from "./fixtures.ts";

const files = (cmd: string) => bashWrites(cmd).map(w => (w.cwd === "." ? w.file : `${w.cwd}/${w.file}`).replace(/\\/g, "/"));
const floorOf = (tool: string, input: Record<string, unknown>, root = process.cwd()) => floorForPaths(policy, writeTargets(tool, input, root));

test("bash: sed -i after cd writes the file in that directory (the live D5 bypass)", () => {
  assert.deepEqual(files("cd auth && sed -i 's/now > expires_at/now >= expires_at/' session.py"), ["auth/session.py"]);
});

test("bash: redirects, tee, mv, rm are writes; cat and grep are not", () => {
  assert.deepEqual(files("echo x > auth/a.py"), ["auth/a.py"]);
  assert.deepEqual(files("echo x >> auth/a.py"), ["auth/a.py"]);
  assert.deepEqual(files("cat x | tee auth/b.py"), ["auth/b.py"]);
  assert.deepEqual(files("mv tmp.py auth/c.py"), ["auth/c.py"]);
  assert.deepEqual(files("rm -f auth/d.py"), ["auth/d.py"]);
  assert.deepEqual(files("cat auth/session.py; grep -n now auth/session.py"), []);
});

test("bash: sed with -e keeps the script out of the file list", () => {
  assert.deepEqual(files("sed -i -e 's/a/b/' auth/x.py"), ["auth/x.py"]);
});

test("bash: quoted script containing ; and > is not split", () => {
  assert.deepEqual(files(`sed -i 's/a;b/c > d/' auth/x.py`), ["auth/x.py"]);
});

test("floor: case and slash direction do not hide a sensitive path", () => {
  for (const p of ["Auth/session.py", "AUTH\\session.py", "src\\auth\\session.py"]) {
    const fl = floorOf("edit", { path: p });
    assert.equal(fl.tier, "frontier", p);
    assert.equal(fl.effort, "high", p);
  }
});

test("floor: an ordinary file has no floor; a lookalike name errs toward the floor (safe side)", () => {
  assert.equal(floorOf("edit", { path: "src/utils.py" }).because.length, 0);
  assert.equal(floorOf("write", { path: "oauth/token.py" }).tier, "frontier"); // substring match, as before the gate
});

test("floor: read-only tools are never gated", () => {
  assert.equal(writeTargets("read", { path: "auth/session.py" }, process.cwd()).length, 0);
  assert.equal(writeTargets("bash", { command: "cat auth/session.py" }, process.cwd()).length, 0);
});

test("floor: a symlink into auth/ is resolved to the real file", (t) => {
  const root = mkdtempSync(join(tmpdir(), "gate-"));
  mkdirSync(join(root, "auth"));
  writeFileSync(join(root, "auth", "session.py"), "x");
  try { symlinkSync(join(root, "auth"), join(root, "shortcut"), "junction"); }
  catch { t.skip("cannot create links here"); return; }
  const fl = floorOf("edit", { path: "shortcut/session.py" }, root);
  assert.equal(fl.tier, "frontier");
});
