import { test } from "node:test";
import assert from "node:assert/strict";
import { decidingRun, FatalApiError, githubApi, judge, waitForCi } from "../wait-for-ci.mjs";

const run = (o = {}) => ({
  id: 1, event: "push", status: "completed", conclusion: "success",
  run_started_at: "2026-01-01T00:00:00Z", html_url: "https://example.test/runs/1", ...o,
});
const job = (name, conclusion = "success", status = "completed") => ({ name, status, conclusion });
const GREEN = [job("Typecheck"), job("Security"), job("Rust")];

/** Runs waitForCi on a clock that only `sleep` moves. `answers[i]` is what poll i sees; the last one repeats. */
async function poll(answers, tagCommit = "abc") {
  let at = 0, i = 0, clock = 0;
  const result = await waitForCi({
    tag: "v1.2.3", built: "abc",
    api: {
      tagCommit: async () => tagCommit,
      runs: async () => {
        at = Math.min(i++, answers.length - 1);
        if (answers[at] instanceof Error) throw answers[at];
        return answers[at].runs;
      },
      jobs: async () => answers[at].jobs,
    },
    sleep: async (ms) => { clock += ms; },
    now: () => clock,
    log: () => {},
  });
  return { ...result, polls: i, minutes: clock / 60_000 };
}

test("passes when every job of the run passed", async () => {
  const r = await poll([{ runs: [run()], jobs: GREEN }]);
  assert.equal(r.ok, true);
  assert.equal(r.polls, 1);
});

// The v5.14.0 regression.
test("refuses when one job failed, and names it", async () => {
  const r = await poll([{ runs: [run({ conclusion: "failure" })], jobs: [job("Rust"), job("Security", "failure")] }]);
  assert.equal(r.ok, false);
  assert.match(r.reason, /Security: failure/);
  assert.doesNotMatch(r.reason, /Rust/);
  assert.match(r.reason, /runs\/1/);
});

test("cancelled, timed out and skipped are not passed", () => {
  for (const c of ["cancelled", "timed_out", "skipped", "neutral", "action_required"]) {
    assert.deepEqual(judge(run(), [job("Rust"), job("Security", c)]), { state: "refuse", reasons: [`Security: ${c}`] });
  }
});

test("a run that ended badly is refused even if no job says why", () => {
  assert.equal(judge(run({ conclusion: "startup_failure" }), []).state, "refuse");
  assert.equal(judge(run({ conclusion: "cancelled" }), GREEN).state, "refuse");
  assert.equal(judge(run(), []).state, "refuse");
});

test("waits for a run that has not appeared, then for its jobs", async () => {
  const going = { runs: [run({ status: "in_progress", conclusion: null })], jobs: [job("Rust"), job("Security", null, "in_progress")] };
  const r = await poll([{ runs: [] }, going, going, { runs: [run()], jobs: GREEN }]);
  assert.equal(r.ok, true);
  assert.equal(r.polls, 4);
});

test("a job re-run just as the run was read is waited for", () => {
  assert.equal(judge(run(), [job("Rust"), job("Security", null, "queued")]).state, "wait");
});

test("a commit CI never tested is refused with what to do", async () => {
  const r = await poll([{ runs: [] }]);
  assert.equal(r.ok, false);
  assert.match(r.reason, /never ran on abc/);
  assert.match(r.reason, /gh workflow run ci\.yml --ref v1\.2\.3/);
  assert.equal(r.minutes, 5);
});

test("installers built from another commit than the tag's are refused", async () => {
  const r = await poll([{ runs: [run()], jobs: GREEN }], "def");
  assert.equal(r.ok, false);
  assert.match(r.reason, /v1\.2\.3 points at def, but these installers were built from abc/);
  assert.match((await poll([], null)).reason, /no tag v1\.2\.3/);
});

test("a pull request's run does not count", async () => {
  const r = await poll([{ runs: [run({ event: "pull_request" })], jobs: GREEN }]);
  assert.equal(r.ok, false);
  assert.match(r.reason, /never ran/);
});

test("the run that started last decides, a re-run of an older one included", () => {
  const older = run({ id: 1, run_started_at: "2026-01-01T00:00:00Z" });
  const newer = run({ id: 2, event: "workflow_dispatch", run_started_at: "2026-01-01T01:00:00Z" });
  assert.equal(decidingRun([older, newer]).id, 2);
  assert.equal(decidingRun([{ ...older, run_started_at: "2026-01-01T02:00:00Z" }, newer]).id, 1);
});

test("gives up on a run that never ends", async () => {
  const r = await poll([{ runs: [run({ status: "in_progress" })], jobs: [job("Security", null, "queued")] }]);
  assert.equal(r.ok, false);
  assert.match(r.reason, /Gave up after 60 minutes.*Security: queued/);
  assert.equal(r.minutes, 60);
});

test("a passing API error is retried, a lasting one is not", async () => {
  assert.equal((await poll([new Error("HTTP 502"), { runs: [run()], jobs: GREEN }])).ok, true);
  const r = await poll([new FatalApiError("HTTP 403 Resource not accessible")]);
  assert.equal(r.ok, false);
  assert.equal(r.polls, 1);
  assert.match(r.reason, /HTTP 403/);
});

test("an API that stays down ends in a refusal", async () => {
  const r = await poll([new Error("HTTP 502")]);
  assert.equal(r.ok, false);
  assert.match(r.reason, /HTTP 502/);
});

test("the API reader tells a lasting error from a passing one", async () => {
  const api = (status, headers = {}, body = "{}") => githubApi({ repo: "o/r", fetchFn: async () => new Response(body, { status, headers }) });
  await assert.rejects(api(403).runs("abc"), FatalApiError);
  const passing = (e) => !(e instanceof FatalApiError);
  await assert.rejects(api(403, { "x-ratelimit-remaining": "0" }).runs("abc"), passing);
  await assert.rejects(api(500).runs("abc"), passing);
  await assert.rejects(api(200, {}, '{"total_count":2,"jobs":[{}]}').jobs(run()), /only 1 of 2 jobs/);
});

// v5.14.0 is an annotated tag, v6.13.0 a plain one.
test("the commit of a tag, annotated or not", async () => {
  const answers = {
    "git/ref/tags/v1": { object: { type: "commit", sha: "c1" } },
    "git/ref/tags/v2": { object: { type: "tag", sha: "t2" } },
    "git/tags/t2": { object: { type: "commit", sha: "c2" } },
  };
  const { tagCommit } = githubApi({
    repo: "o/r",
    fetchFn: async (url) => {
      const a = answers[url.split("/repos/o/r/")[1]];
      return new Response(JSON.stringify(a ?? {}), { status: a ? 200 : 404 });
    },
  });
  assert.equal(await tagCommit("v1"), "c1");
  assert.equal(await tagCommit("v2"), "c2");
  assert.equal(await tagCommit("v3"), null);
});
