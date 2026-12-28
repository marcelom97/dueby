import assert from "node:assert/strict";
import { test } from "node:test";
import { open, start } from "../../core/engine.ts";
import { trust } from "../../core/store.ts";
import { headline, itemText, listText, personLines, personText } from "../../core/text.ts";
import { memoryIo } from "./memory-io.ts";

const TEXT = `
[[check]]
id = "posts"
title = "Check the posts"
who = "claude"
due = 2026-12-04
steps = "SECRET STEP one.\\nThen two."

[[check]]
id = "call"
title = "Call the office"
who = "owner"
due = 2026-11-29
steps = "SECRET STEP number"

[[check]]
id = "read"
title = "Read the report"
who = "agent"
due = 2026-12-05
run = "subagent"

[[check]]
id = "evening"
title = "Evening round"
who = "claude"
repeat = "daily"
at = "19:47"
`;
const session = { agent: "claude", root: "/p", project: "/p", owner: { pid: 1, start: "s" }, seen: "2026-12-28 10:00" };

async function setup() {
  const io = memoryIo();
  io.processes.set(1, "s");
  io.put("/p/checks.toml", TEXT);
  await trust(io, "/p");
  const opening = await open(io, session, "2026-12-28 10:00");
  assert.equal(opening.kind, "list");
  if (opening.kind !== "list") throw new Error("unreachable");
  return { io, ...opening };
}

test("the list for the agent says to record a check that the person asks for in their own words", async () => {
  const { agent, person } = await setup();
  const text = listText(agent, person);
  assert.match(text, /asks for one of these in their own words/);
  assert.match(text, /mcp__dueby__done with its id and a short result/);
  assert.match(text, /don't start one from this list on your own/);
});

test("the list names each check and since when, without its steps", async () => {
  const { agent, person } = await setup();
  const text = listText(agent, person);
  for (const part of ["posts", "Check the posts", "4 Dec 2026", "call", "Call the office", "29 Nov 2026", "19:47"]) {
    assert.ok(text.includes(part), part);
  }
  assert.ok(!text.includes("SECRET STEP"));
});

test("a timed check that is due has missed its time", () => {
  const item = { id: "x", title: "Check", who: "claude", since: "2026-12-27", state: "due" as const };
  assert.equal(itemText({ ...item, at: "19:47" }), "Check (missed on 27 Dec 2026 at 19:47)");
  assert.equal(itemText(item), "Check (since 27 Dec 2026)");
});

test("the person's view has the same checks, by their ids", async () => {
  const { agent, person } = await setup();
  assert.equal(
    personText(agent.slice(0, 1), person),
    "For the agent:\n- posts: Check the posts (since 4 Dec 2026)\nFor you:\n- call: Call the office (since 29 Nov 2026)",
  );
  assert.ok(personText([], person).startsWith("For you:"));
  assert.deepEqual(personLines(agent.slice(0, 1), person), [
    "For the agent: posts: Check the posts (since 4 Dec 2026)", "For you: call: Call the office (since 29 Nov 2026)",
  ]);
});

test("the headline counts what can start now, and the person's checks", async () => {
  const { agent, person } = await setup();
  assert.equal(headline(agent, person), "2 checks due for the agent, 1 for you");
  assert.equal(headline(agent.slice(0, 1), []), "1 check due for the agent");
  assert.equal(headline([], person), "1 check due for you");
  assert.equal(headline(agent.filter((i) => i.id === "evening"), []), "1 check starts later today");
});

test("one line per check for a person", async () => {
  const item = { id: "posts", title: "Check the posts", who: "claude", since: "2026-12-04", state: "due" as const };
  assert.equal(itemText(item), "Check the posts (since 4 Dec 2026)");
  assert.equal(itemText({ ...item, at: "19:47", state: "later" }), "Check the posts (starts by itself at 19:47)");
  assert.equal(itemText({ ...item, state: "running", startedAt: "2026-12-28 19:47" }), "Check the posts (started 28 Dec 2026 at 19:47, no result yet)");
  assert.equal(
    itemText({ ...item, state: "abandoned", startedAt: "2026-12-28 19:47" }),
    "Check the posts (started 28 Dec 2026 at 19:47, not finished; may be half done)",
  );
  assert.equal(itemText({ ...item, state: "abandoned", startedAt: "" }), "Check the posts (started earlier, not finished; may be half done)");
});

test("a start carries the steps, how to record the result, and that no permission comes with it", async () => {
  const { io } = await setup();
  const { starts } = await start(io, session, ["posts", "evening"], "2026-12-28 10:00");
  const [posts, evening] = starts.map((s) => s.text);
  for (const part of ["«posts»", "Check the posts", "SECRET STEP one.\nThen two.", "/p/checks.toml", 'id "posts"', "for good", "permission"]) {
    assert.ok(posts.includes(part), part);
  }
  assert.ok(evening.includes("for today"));
  assert.ok(!posts.includes("half done"));
});

test("a sub-agent is told that it can't ask, and to hand questions back", async () => {
  const { io } = await setup();
  const { starts } = await start(io, session, ["posts", "read"], "2026-12-28 10:00");
  assert.match(starts[1].text, /can't ask the person/);
  assert.ok(!starts[0].text.includes("can't ask the person"));
});
