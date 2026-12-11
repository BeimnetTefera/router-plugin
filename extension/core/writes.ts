// Which files will a tool call change? Deterministic, no LLM.
// Used by the policy gate: the floor is checked against the files an action writes, at the moment the
// action is about to run, not only against paths the router happened to see in the conversation.
import { realpathSync, existsSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

/** Normalise a path for floor matching: forward slashes, lower case. */
export const normPath = (p: string) => p.replace(/\\/g, "/").toLowerCase();

/** Split a shell command into simple commands on && || ; | and newlines (quotes respected). */
function simpleCommands(cmd: string): string[][] {
  const out: string[][] = [];
  let cur: string[] = [], tok = "", q: string | null = null, has = false;
  const endTok = () => { if (has) cur.push(tok); tok = ""; has = false; };
  const endCmd = () => { endTok(); if (cur.length) out.push(cur); cur = []; };
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    if (q) { if (c === q) q = null; else tok += c; continue; }
    if (c === "'" || c === '"') { q = c; has = true; continue; }
    if (c === "\\" && i + 1 < cmd.length) { tok += cmd[++i]; has = true; continue; }
    if (c === "&" && cmd[i + 1] === "&") { endCmd(); i++; continue; }
    if (c === "|" ) { endCmd(); if (cmd[i + 1] === "|") i++; continue; }
    if (c === ";" || c === "\n") { endCmd(); continue; }
    if (c === ">" ) { endTok(); const append = cmd[i + 1] === ">"; if (append) i++; cur.push(append ? ">>" : ">"); continue; }
    if (/\s/.test(c)) { endTok(); continue; }
    tok += c; has = true;
  }
  endCmd();
  return out;
}

const WRITERS_LAST_ARG = new Set(["mv", "cp", "install", "ln"]);
const WRITERS_ALL_ARGS = new Set(["rm", "touch", "truncate", "tee", "chmod", "unlink", "mkdir", "rmdir"]);

/** Files a bash command writes, relative to the directory it starts in (best effort, errs toward more). */
export function bashWrites(command: string): { file: string; cwd: string }[] {
  const out: { file: string; cwd: string }[] = [];
  let cwd = ".";
  for (const words of simpleCommands(command)) {
    // Redirections write wherever they point.
    for (let i = 0; i < words.length; i++) if ((words[i] === ">" || words[i] === ">>") && words[i + 1]) out.push({ file: words[i + 1], cwd });
    const args = words.filter((w, i) => w !== ">" && w !== ">>" && words[i - 1] !== ">" && words[i - 1] !== ">>");
    const [cmd, ...rest] = args;
    if (!cmd) continue;
    const name = cmd.split("/").pop()!;
    if (name === "cd") { cwd = rest[0] ? join(cwd, rest[0]) : "."; continue; }
    const files = rest.filter(a => !a.startsWith("-"));
    if ((name === "sed" || name === "perl") && rest.some(a => /^-[a-zA-Z]*i/.test(a))) {
      // sed -i [-e] SCRIPT FILE...: with -e the script is an option value, otherwise the first operand.
      const hasE = rest.some(a => a === "-e" || a === "--expression");
      const operands = hasE ? files.filter(f => !rest.includes("-e") || rest[rest.indexOf("-e") + 1] !== f) : files.slice(1);
      for (const f of operands) out.push({ file: f, cwd });
    } else if (WRITERS_LAST_ARG.has(name) && files.length >= 2) out.push({ file: files[files.length - 1], cwd });
    else if (WRITERS_ALL_ARGS.has(name)) for (const f of files) out.push({ file: f, cwd });
  }
  return out;
}

/** Resolve symlinks for the part of the path that exists, then express it relative to root. */
function realRelative(root: string, p: string): string {
  let abs = isAbsolute(p) ? p : resolve(root, p);
  let tail = "";
  while (!existsSync(abs) && dirname(abs) !== abs) { tail = join(abs.slice(dirname(abs).length + 1), tail); abs = dirname(abs); }
  let real = abs;
  try { real = realpathSync(abs); } catch { /* keep as is */ }
  let rootReal = root;
  try { rootReal = realpathSync(root); } catch { /* keep */ }
  const full = tail ? join(real, tail) : real;
  const rel = relative(rootReal, full);
  return (rel && !rel.startsWith("..") ? rel : full).split(sep).join("/");
}

/** Every file this tool call will change, as paths to match against the policy's sensitive paths. */
export function writeTargets(toolName: string, input: Record<string, unknown>, root: string): string[] {
  const out = new Set<string>();
  const add = (p: string, cwd = ".") => {
    const raw = cwd === "." ? p : join(cwd, p);
    out.add(normPath(raw));
    out.add(normPath(realRelative(root, raw)));
  };
  const path = typeof input.path === "string" ? input.path : typeof input.file_path === "string" ? input.file_path : null;
  if ((toolName === "edit" || toolName === "write") && path) add(path);
  if (toolName === "bash" && typeof input.command === "string") for (const w of bashWrites(input.command)) add(w.file, w.cwd);
  return [...out];
}
