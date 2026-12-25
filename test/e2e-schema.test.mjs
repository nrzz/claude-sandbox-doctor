// Every key of the sandbox block that Claude Code's own settings schema lists (claude --settings-schema) is a key this tool knows,
// so that `lint` never calls a real key a typo. A release that adds a key turns this red.
import test from "node:test";
import assert from "node:assert/strict";
import { atLeast, claudeNoApi, claudeInfo, sandbox, skip } from "./claude-sandbox.mjs";
import { SANDBOX_KEYS, GROUPS } from "../src/facts.mjs";

test("the sandbox keys of `claude --settings-schema` and of the tool's table are the same", { skip: skip(), timeout: 180000 }, async (t) => {
  const r = await claudeNoApi(sandbox("schema"), ["--settings-schema"]);
  if (r.code !== 0 || !r.out.startsWith("{")) return t.skip(`${claudeInfo().version} has no --settings-schema`);
  const block = JSON.parse(r.out).properties.sandbox.properties;
  const keys = Object.entries(block).flatMap(([k, v]) => (GROUPS.includes(k) ? Object.keys(v.properties).map((n) => `${k}.${n}`) : [k]));
  t.diagnostic(`Claude Code ${claudeInfo().version}: ${keys.length} keys`);
  assert.deepEqual(keys.filter((k) => !(k in SANDBOX_KEYS)), [], "keys of Claude Code that the tool does not know");
  // the other way round only on the release the table was read from, and later: older ones list fewer
  if (atLeast(2, 1, 358)) assert.deepEqual(Object.keys(SANDBOX_KEYS).filter((k) => !GROUPS.includes(k) && !keys.includes(k) && k !== "enabledPlatforms"), [], "keys of the tool that Claude Code does not list");
});
