// Ubuntu 26.04 (issue #4): the packaged AppArmor profile for bwrap strips the capabilities of everything bubblewrap starts, so
// Claude Code's seccomp helper cannot create the user namespace it needs and every sandboxed command fails with "apply-seccomp:
// write /proc/self/setgroups (nested userns is capability-restricted; ...)". The e2e workflow's job on ubuntu-26.04 runs this file
// twice, with CSD_STAGE=before on the machine as it comes (check must say that no command can run, and the real Claude Code must
// show it) and, after the job has put the profile of the Claude Code docs in place of Ubuntu's, with CSD_STAGE=after (check must say
// yes, and every probe of check --live must give the answer of a working sandbox). Without CSD_STAGE, and anywhere but on Linux
// with bubblewrap and the Claude Code binary, the tests are skipped. If GitHub's image ever stops shipping that profile, the
// "before" stage turns red: that is the news, not a fault of the tool.
import test from "node:test";
import assert from "node:assert/strict";
import { claudeInfo, skip } from "./claude-sandbox.mjs";
import { realSys } from "../src/host.mjs";
import { run, world } from "./helpers.mjs";

const STAGE = process.env.CSD_STAGE || "";
const SKIP = skip() || (process.platform !== "linux" && "bubblewrap exists on Linux only") || (!realSys().which("bwrap") && "bubblewrap is not installed on this machine") || (!["before", "after"].includes(STAGE) && "CSD_STAGE is not before or after");
const SKIP_BEFORE = SKIP || (STAGE !== "before" && "this is the stage after the fix");
const SKIP_AFTER = SKIP || (STAGE !== "after" && "this is the stage before the fix");

test("before the fix: bubblewrap starts, check says that no command can run in it, names Ubuntu's profile and gives the fix", { skip: SKIP_BEFORE, timeout: 120000 }, async (t) => {
  const w = world("u2604-before");
  const r = await run(["check", "--json"], w);
  const c = r.json();
  const by = Object.fromEntries(c.items.map((i) => [i.id, i]));
  t.diagnostic(`Claude Code ${claudeInfo().version}; check says: ${c.summary}`);
  t.diagnostic(`nested-userns: ${by["nested-userns"] && by["nested-userns"].title}`);
  assert.equal(r.code, 1);
  assert.equal(c.ok, false);
  assert.equal(by.namespaces.status, "ok", "the first trial starts");
  assert.equal(by["nested-userns"].status, "fail");
  assert.match(by["nested-userns"].detail, /bwrap\/\/&unpriv_bwrap/);
  assert.match(by["nested-userns"].fix, /apparmor_parser -R \/etc\/apparmor\.d\/bwrap-userns-restrict/);
  assert.match(c.summary, /no command can run in it/);
});

test("before the fix: check --live puts it to the real Claude Code, and every command ends with the error of the seccomp helper", { skip: SKIP_BEFORE, timeout: 300000 }, async (t) => {
  const w = world("u2604-before-live");
  const r = await run(["check", "--live", "--json", "--claude", "claude"], w);
  const c = r.json();
  t.diagnostic(`probes: ${c.live.probes.map((p) => `${p.id}=${p.outcome} (${p.evidence})`).join("; ")}`);
  assert.equal(c.ok, false);
  assert.equal(r.code, 1);
  assert.equal(c.live.skipped, false);
  assert.equal(c.live.ok, false);
  assert.deepEqual(c.live.probes.map((p) => p.outcome), ["error", "error", "error"]);
  for (const p of c.live.probes) assert.match(p.evidence, /apply-seccomp: write \/proc\/self\/setgroups \(nested userns is capability-restricted/);
});

test("after the fix: check says the sandbox can start and that a user namespace can be made inside it", { skip: SKIP_AFTER, timeout: 120000 }, async (t) => {
  const w = world("u2604-after");
  const r = await run(["check", "--json"], w);
  const c = r.json();
  const by = Object.fromEntries(c.items.map((i) => [i.id, i]));
  t.diagnostic(`check says: ${c.summary}; nested-userns: ${by["nested-userns"] && by["nested-userns"].detail}`);
  assert.equal(r.code, 0);
  assert.equal(c.ok, true);
  assert.equal(by["nested-userns"].status, "ok");
  assert.match(c.summary, /can start/);
});

test("after the fix: check --live finds a working sandbox: the command runs inside, the write and the connection are refused", { skip: SKIP_AFTER, timeout: 300000 }, async (t) => {
  const w = world("u2604-after-live");
  const r = await run(["check", "--live", "--json", "--claude", "claude"], w);
  const c = r.json();
  t.diagnostic(`probes: ${c.live.probes.map((p) => `${p.id}=${p.outcome} (${p.evidence})`).join("; ")}`);
  assert.equal(r.code, 0);
  assert.equal(c.live.ok, true);
  assert.deepEqual(c.live.probes.map((p) => p.outcome), ["inside", "blocked", "blocked"]);
});
