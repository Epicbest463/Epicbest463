// Records what every scheduled job really did, in jobs/<name>.json. One file per job, so two jobs never overwrite each other. A job that saw an error can never end as SUCCESS.
//   SUCCESS          every request worked and something was saved
//   PARTIAL_SUCCESS  something was saved, but at least one request failed for good or a record was unusable
//   FAILED           nothing was saved, or the job stopped before it finished
//   SKIPPED          there was nothing to do, or another run was still busy
// "missing" counts things we asked for that the service answered without. That is not an error by itself: dead coins disappear.
import { readFileSync, writeFileSync, renameSync } from "node:fs";
export const outcome = r => r.crash ? r.saved ? "PARTIAL_SUCCESS" : "FAILED" : r.skip ? "SKIPPED" : !r.saved ? "FAILED" : r.errors.length ? "PARTIAL_SUCCESS" : "SUCCESS";
const DIR = new URL("jobs/", import.meta.url), BUSY = 15 * 6e4;
const load = f => { let s; try { s = readFileSync(f, "utf8"); } catch (x) { if (x.code !== "ENOENT") throw x; return null; } return JSON.parse(s); };
const store = (f, j) => { const t = new URL(f.href + ".tmp"); writeFileSync(t, JSON.stringify(j) + "\n"); renameSync(t, f); };
// work(r) adds to r.processed, r.saved and r.missing, and calls r.fail(provider, what) for a request that failed for good.
export async function job(name, about, work, dir = DIR) {
  const file = new URL(name + ".json", dir), old = load(file) || {}, started = Date.now(), log = (old.log || []).slice(-47);
  if (old.status === "RUNNING") {
    if (started - old.lastTry < BUSY) { console.log(`JOB ${name}: SKIPPED, another run is still busy`); return "SKIPPED"; }
    log.push([old.lastTry, "FAILED"]);   // it was stopped before it could write its result
  }
  const base = { ...about, lastOk: old.lastOk || null, lastData: old.lastData || null, lastTry: started, log };
  store(file, { ...base, status: "RUNNING" });
  const r = { processed: 0, saved: 0, missing: 0, errors: [], skip: null, crash: null, fail(provider, what) { const e = this.errors.find(e => e.provider === provider && e.what === what); e ? e.n++ : this.errors.push({ provider, what, n: 1 }); } };
  try { await work(r); } catch (x) { r.crash = String(x?.message || x).slice(0, 300); console.error(x); r.fail(x?.provider || "job", r.crash); }
  if (!r.crash && !r.skip && !r.saved && !r.errors.length) r.fail("job", "Nothing was received");
  const status = outcome(r), end = Date.now();
  store(file, { ...base, status, finished: end, lastOk: status === "SUCCESS" ? end : base.lastOk, lastData: r.saved ? end : base.lastData, processed: r.processed, saved: r.saved, missing: r.missing, errors: r.errors, note: r.skip, log: [...log, [started, status]] });
  console.log(`JOB ${name}: ${status} | ${r.processed} processed, ${r.saved} saved, ${r.missing} missing${r.skip ? " | " + r.skip : ""}${r.errors.length ? " | " + r.errors.map(e => `${e.provider}: ${e.what} (${e.n}x)`).join("; ") : ""}`);
  if (status === "FAILED" || r.crash) process.exitCode = 1;
  return status;
}
