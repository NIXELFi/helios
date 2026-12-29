// Wait for CI on the exact commit a release was tagged at, and refuse the release
// unless every CI job passed: the last thing before `publish` un-drafts it.
//
// Why this exists: v5.14.0 went out although "Vault RLS/RPC security tests" had
// failed on its commit. release.yml runs its own typecheck and tests, but not the
// security suite, and it never looked at what CI said.
//
// CI for main and the release start within seconds of each other, so this polls.
//
// There is no list of required jobs to keep. GitHub makes a run's jobs from ci.yml
// as it is AT THAT COMMIT, so "every job of the run" covers a job added yesterday.
// It asks for `success`: failed, cancelled, timed out and skipped all refuse. (So a
// job in ci.yml that is skipped on main would block releases; split it out.)
//
// Which run counts: the one that started last, of the runs that tested this commit
// itself (a push to main, or CI started by hand). Re-running a run moves its start
// time and replaces its jobs, so a re-run counts and what it replaced does not. A
// pull request's run does not count: it tested a merge with main, not this commit.
//
// Inputs (env):
//   RELEASE_TAG       - the tag about to be published
//   BUILT_SHA         - the commit the installers were built from
//   GITHUB_REPOSITORY - owner/name
//   GH_TOKEN          - needs `actions: read`. Not needed for a public repo, so a
//                       past release can be checked by hand:
//     RELEASE_TAG=v6.13.0 BUILT_SHA=$(git rev-parse "v6.13.0^{commit}") \
//       GITHUB_REPOSITORY=NIXELFi/helios node scripts/wait-for-ci.mjs
// Exit code 0 = every CI job passed on the tagged commit; 1 = do not publish.

import { pathToFileURL } from "node:url";

const MINUTE = 60_000;
const POLL_MS = MINUTE / 2;
/** How long a commit may have no CI run at all before that is the answer. */
const NO_RUN_MS = 5 * MINUTE;
/** CI takes about ten minutes; this leaves room for a queue. */
const TIMEOUT_MS = 60 * MINUTE;

/** An API answer that asking again will not change. */
export class FatalApiError extends Error {}

/** The run whose jobs decide, or undefined when CI never tested this commit. */
export function decidingRun(runs) {
  return runs
    .filter((r) => r.event === "push" || r.event === "workflow_dispatch")
    .sort((a, b) => Date.parse(b.run_started_at) - Date.parse(a.run_started_at))[0];
}

/** What a run says: `wait`, `pass`, or `refuse` with the reasons. */
export function judge(run, jobs) {
  const open = jobs.filter((j) => j.status !== "completed");
  if (run.status !== "completed" || open.length > 0) {
    return { state: "wait", reasons: open.map((j) => `${j.name}: ${j.status}`) };
  }
  const bad = jobs.filter((j) => j.conclusion !== "success").map((j) => `${j.name}: ${j.conclusion}`);
  if (bad.length === 0 && run.conclusion !== "success") bad.push(`the run as a whole: ${run.conclusion}`);
  if (jobs.length === 0) bad.push("the run has no jobs");
  return bad.length > 0 ? { state: "refuse", reasons: bad } : { state: "pass", reasons: [] };
}

/**
 * Poll until CI has an answer. Resolves to { ok: true } or { ok: false, reason }.
 * An API error is retried until time is up, except one that will not change.
 * `built` is the commit the installers were built from.
 */
export async function waitForCi({ tag, built, api, sleep, now = Date.now, log = console.log }) {
  const start = now();
  const redo = 'Then use "Re-run failed jobs" on this release; the installers are kept.';
  for (;;) {
    let last;
    try {
      const sha = await api.tagCommit(tag);
      // A release started by hand builds the branch it was started from, whatever tag was typed.
      if (sha !== built) {
        return {
          ok: false,
          reason: sha
            ? `${tag} points at ${sha}, but these installers were built from ${built}.\n` +
              `Start the release from the tag: \`gh workflow run release.yml --ref ${tag} -f tag=${tag}\``
            : `There is no tag ${tag} on GitHub. Push it, on the commit to release, before releasing it.`,
        };
      }
      const run = decidingRun(await api.runs(sha));
      if (run) {
        const jobs = await api.jobs(run);
        const { state, reasons } = judge(run, jobs);
        if (state === "pass") {
          for (const j of jobs) log(`  OK    ${j.name}`);
          return { ok: true };
        }
        if (state === "refuse") {
          return {
            ok: false,
            reason: `CI did not pass on ${sha}, the commit ${tag} points at:\n` +
              reasons.map((r) => `  - ${r}`).join("\n") + `\n${run.html_url}\n` +
              `If a job failed by chance, re-run it there and wait until it passes. ${redo}\n` +
              "If the code is wrong, fix it on main and release a new version.",
          };
        }
        last = `CI has not finished (${reasons.join(", ") || run.status}): ${run.html_url}`;
      } else {
        last = `no CI run for ${sha} yet`;
        if (now() - start >= NO_RUN_MS) {
          return {
            ok: false,
            reason: `CI never ran on ${sha}, the commit ${tag} points at. It runs for the last commit of a ` +
              "push to main; a pull request's run tests a merge, not this commit.\n" +
              `Start it by hand with \`gh workflow run ci.yml --ref ${tag}\` and wait until it passes. ${redo}\n` +
              'If GitHub says ci.yml has no "workflow_dispatch" trigger, the tag is older than that trigger: ' +
              "release a new version from main.",
          };
        }
      }
    } catch (e) {
      if (e instanceof FatalApiError) return { ok: false, reason: `Could not read CI's result: ${e.message}` };
      last = `could not read CI's result (${e.message})`;
    }
    if (now() - start >= TIMEOUT_MS) {
      return {
        ok: false,
        reason: `Gave up after ${TIMEOUT_MS / MINUTE} minutes: ${last}\nWait until CI has passed. ${redo}`,
      };
    }
    log(`${last}; looking again in ${POLL_MS / 1000} s`);
    await sleep(POLL_MS);
  }
}

/** Reads the GitHub API. `fetchFn` is replaced in the tests. */
export function githubApi({ repo, token, fetchFn = fetch }) {
  const get = async (path) => {
    const res = await fetchFn(`https://api.github.com/repos/${repo}/${path}`, {
      headers: {
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
    });
    if (res.ok) return res.json();
    const message = `${path}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`;
    const limited = res.status === 429 || res.headers.get("x-ratelimit-remaining") === "0" || res.headers.has("retry-after");
    throw Object.assign(res.status < 500 && !limited ? new FatalApiError(message) : new Error(message), { status: res.status });
  };
  return {
    /** The commit a tag points at, or null without that tag. An annotated tag is an object of its own in between. */
    tagCommit: async (tag) => {
      let { object } = await get(`git/ref/tags/${encodeURIComponent(tag)}`).catch((e) => {
        if (e.status === 404) return { object: null };
        throw e;
      });
      while (object?.type === "tag") ({ object } = await get(`git/tags/${object.sha}`));
      return object?.sha ?? null;
    },
    runs: async (sha) => (await get(`actions/workflows/ci.yml/runs?head_sha=${sha}&per_page=100`)).workflow_runs,
    /** Each job's latest attempt. */
    jobs: async (run) => {
      const { total_count, jobs } = await get(`actions/runs/${run.id}/jobs?filter=latest&per_page=100`);
      if (jobs.length < total_count) throw new FatalApiError(`only ${jobs.length} of ${total_count} jobs were read`);
      return jobs;
    },
  };
}

async function main() {
  const { RELEASE_TAG: tag, BUILT_SHA: built, GITHUB_REPOSITORY: repo, GH_TOKEN: token } = process.env;
  if (!tag || !built || !repo) throw new Error("RELEASE_TAG, BUILT_SHA and GITHUB_REPOSITORY must be set");
  console.log(`wait-for-ci: ${tag}, built from ${built}`);
  const result = await waitForCi({
    tag,
    built,
    api: githubApi({ repo, token }),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  });
  if (!result.ok) throw new Error(result.reason);
  console.log("wait-for-ci: every CI job passed on this commit");
}

// Only run when invoked directly, so the unit test can import the functions.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main();
  } catch (e) {
    console.error(`wait-for-ci: ${e.message}\n\nThe release has NOT been published.`);
    // Shows on the run's page. A command is one line, so its line breaks are escaped.
    if (process.env.GITHUB_ACTIONS) console.log(`::error title=Release not published::${e.message.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A")}`);
    process.exitCode = 1;
  }
}
