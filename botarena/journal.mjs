// The research journal. Every experiment is added here and nothing is ever overwritten: a second run becomes a new entry.
//   import { record } from "./journal.mjs"      node journal.mjs = list it
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const file = new URL("journal.json", import.meta.url), NEED = ["id", "name", "question", "answer", "verdict", "tries", "data", "period", "costs", "run"];
export const read = () => existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
// verdict: "yes", "no" or "unclear". tries = how many rules were tested, so luck can be judged later. at = when it ran.
export function record(x, list = read(), save = true) {
  for (const k of NEED) if (x[k] === undefined || x[k] === "") throw new Error(`Experiment without ${k}`); if (!["yes", "no", "unclear"].includes(x.verdict)) throw new Error("verdict must be yes, no or unclear");
  let code = ""; try { code = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: new URL(".", import.meta.url), encoding: "utf8" }).trim(); } catch {}
  const run = list.filter(q => q.id === x.id).length + 1, out = [...list, { at: Date.now(), code, ...x, nr: list.length + 1, again: run }];
  if (save) writeFileSync(file, JSON.stringify(out, null, 1)); return out;
}
if (process.argv[1]?.endsWith("journal.mjs")) for (const q of read()) console.log(`${q.nr}. ${new Date(q.at).toISOString().slice(0, 10)} ${q.name}: ${q.verdict}. ${q.answer}`);
