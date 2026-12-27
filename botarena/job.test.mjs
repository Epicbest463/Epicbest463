import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { job } from "./job.mjs";
const fresh = () => pathToFileURL(mkdtempSync(tmpdir() + "/job-") + "/"), about = { title: "T", chains: ["solana"], sources: ["X"], every: 1 };
const read = d => JSON.parse(readFileSync(new URL("t.json", d)));
const go = async (d, f) => { const s = await job("t", about, f, d); process.exitCode = 0; return s; };
test("a job says what really happened", async () => {
  const d = fresh();
  assert.equal(await go(d, r => { r.processed = 5; r.saved = 5; }), "SUCCESS"); const first = read(d); assert.equal(first.lastOk, first.lastData);
  assert.equal(await go(d, r => { r.processed = 5; r.saved = 3; r.missing = 2; r.fail("X", "timeout"); r.fail("X", "timeout"); }), "PARTIAL_SUCCESS");
  let j = read(d); assert.deepEqual(j.errors, [{ provider: "X", what: "timeout", n: 2 }]); assert.equal(j.lastOk, first.lastOk); assert.ok(j.lastData >= first.lastData); assert.equal(j.missing, 2);
  assert.equal(await go(d, r => { r.fail("X", "refused"); }), "FAILED"); assert.equal(read(d).lastData, j.lastData);
  assert.equal(await go(d, r => { r.skip = "Nothing was due"; }), "SKIPPED"); assert.equal(read(d).lastOk, first.lastOk);
  assert.deepEqual(read(d).log.map(q => q[1]), ["SUCCESS", "PARTIAL_SUCCESS", "FAILED", "SKIPPED"]); assert.deepEqual(readdirSync(d), ["t.json"]);
});
test("an empty answer and a crash are never a success", async () => {
  const d = fresh(); assert.equal(await go(d, () => {}), "FAILED");
  assert.equal(await job("t", about, () => { throw new Error("boom"); }, d), "FAILED"); assert.equal(process.exitCode, 1); process.exitCode = 0;
  assert.equal(await job("t", about, r => { r.saved = 2; throw new Error("boom"); }, d), "PARTIAL_SUCCESS"); assert.equal(process.exitCode, 1); process.exitCode = 0; assert.equal(read(d).errors[0].what, "boom");
});
test("a run that was killed counts as failed, a busy one is left alone", async () => {
  const d = fresh(), put = t => writeFileSync(new URL("t.json", d), JSON.stringify({ ...about, status: "RUNNING", lastTry: t, log: [] }));
  put(Date.now() - 6e4); let ran = 0; assert.equal(await go(d, () => { ran++; }), "SKIPPED"); assert.equal(ran, 0);
  put(Date.now() - 36e5); assert.equal(await go(d, r => { r.saved = 1; }), "SUCCESS"); assert.deepEqual(read(d).log.map(q => q[1]), ["FAILED", "SUCCESS"]);
});
test("a broken record stops the job instead of being replaced", async () => { const d = fresh(); writeFileSync(new URL("t.json", d), "{"); await assert.rejects(job("t", about, () => {}, d)); });
