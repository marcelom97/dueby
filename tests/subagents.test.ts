import { expect, test } from "claude-code/testing";
import type { Engine } from "claude-code/testing";
import {
  at, check, command, MINUTE, MORNING, openSession, record, trusted, TWO, world,
} from "./world.ts";

const watch = (id: string, lines = "") => check(id, `due = 2026-12-04\nrun = "subagent"\n${lines}`);
const NIGHT = check("night", 'repeat = "daily"\nat = "19:47"\nrun = "subagent"\nmodel = "haiku"');

type World = ReturnType<typeof world>;

/** The sub-agent ends; answers what the main session gets to read. */
async function report($: Engine, w: World, agentId: string, text: string, status = "completed") {
  const agent = w.agents.get(agentId);
  if (agent) agent.status = status === "completed" ? "completed" : "failed";
  const out = await $.agent.report({
    agentId, status, text, subagentType: "general-purpose", provider: { plugin: "engine", tier: "core" },
  } as never);
  await w.clock.advance(10);
  return (out as { text?: string }).text ?? "";
}

test("a check starts in a sub-agent with its model, and none is passed without one", async ($, on) => {
  const w = world(on, { now: MORNING, file: watch("a", 'model = "sonnet"') + watch("b") });
  await trusted($, w);
  await command($, w, "run a");
  await report($, w, "agent-1", "ok");
  await command($, w, "run b");
  expect(w.prompts).toEqual([]);
  expect(w.spawned.map((one) => one.model)).toEqual(["sonnet", undefined]);
  expect(w.spawned[0]?.prompt).toContain("Steps of a.");
  expect(w.spawned[0]?.prompt).toContain("can't ask the person");
});

test("the timer starts one at its time, also while the session works", async ($, on) => {
  const w = world(on, { now: "2026-12-28 19:40", file: NIGHT });
  await trusted($, w);
  await openSession($, w);
  await w.clock.set(at("2026-12-28 19:50"));
  expect(w.spawned.map((one) => one.model)).toEqual(["haiku"]);
  expect(w.logs.at(-1)).toBe("«night» started in a sub-agent.");
});

test("a choice of both kinds sends one to the session and one to a sub-agent", async ($, on) => {
  const w = world(on, { now: MORNING, file: TWO + watch("c"), answers: ["Yes", "Start all"] });
  await openSession($, w);
  expect(w.prompts.length).toBe(1);
  expect(w.prompts[0]).not.toContain("Steps of c.");
  expect(w.spawned.length).toBe(1);
});

for (const status of ["completed", "failed", "stopped"]) {
  test(`the second starts only when the first has ended: ${status}`, async ($, on) => {
    const w = world(on, { now: MORNING, file: watch("a") + watch("b"), answers: ["Yes", "Start all"] });
    await openSession($, w);
    await w.clock.advance(5 * MINUTE);
    expect(w.spawned.length).toBe(1);
    await report($, w, "agent-1", "", status);
    expect(w.spawned.length).toBe(2);
    expect(w.spawned[1]?.prompt).toContain("Steps of b.");
  });
}

test("a model that isn't available starts nothing, says why, frees the check and lets the next one start", async ($, on) => {
  const w = world(on, { now: MORNING, file: watch("a", 'model = "gpt-9"') + watch("b") });
  await trusted($, w);
  w.noAgent = "no model gpt-9";
  await command($, w, "run a");
  expect(w.logs).toEqual(["«a» did not start: no model gpt-9"]);
  w.noAgent = undefined;
  await command($, w, "run b");
  expect(w.spawned.length).toBe(1);
  await report($, w, "agent-1", "ok");
  await command($, w, "run a");
  expect(w.spawned[1]?.prompt).not.toContain("half done");
});

test("at the end the person gets one notice, and the agent a report that says where it is from", async ($, on) => {
  const w = world(on, { now: MORNING, file: watch("a") });
  await trusted($, w);
  await command($, w, "run a");
  await record($, "a", "nothing new");
  w.logs.length = 0;
  const text = await report($, w, "agent-1", "I looked and found nothing new.");
  expect(w.logs).toEqual(["«a» is done: nothing new"]);
  expect(text).toContain("dueby started this sub-agent for the check «a»");
  expect(text).toContain("Its result is recorded");
  expect(text).toContain("I looked and found nothing new.");
});

test("a sub-agent that needs a yes leaves the check open and hands over its question", async ($, on) => {
  const w = world(on, { now: MORNING, file: watch("a") });
  await trusted($, w);
  await command($, w, "run a");
  w.logs.length = 0;
  const text = await report($, w, "agent-1", "Shall I merge PR 12?");
  expect(w.logs).toEqual(["«a» ended without a result, so it stays open."]);
  expect(text).toContain("still open");
  expect(text).toContain("ask the person");
  expect(text).toContain("Shall I merge PR 12?");
  expect(await command($, w, "")).toContain("no result yet");
  expect(w.text()).not.toContain("[[done]]");
});

test("other agents' reports pass unchanged", async ($, on) => {
  const w = world(on, { now: MORNING, file: watch("a") });
  await trusted($, w);
  await command($, w, "run a");
  w.logs.length = 0;
  expect(await report($, w, "agent-of-someone-else", "Done.")).toBe("Done.");
  expect(w.logs).toEqual([]);
});

test("a sub-agent whose report never came doesn't hold up the next one", async ($, on) => {
  const w = world(on, { now: MORNING, file: watch("a") + watch("b"), answers: ["Yes", "Start all"] });
  await openSession($, w);
  w.agents.clear();
  await w.clock.advance(3 * MINUTE);
  expect(w.spawned.length).toBe(2);
});

test("a report that takes a minute to arrive is still labelled", async ($, on) => {
  const w = world(on, { now: MORNING, file: watch("a") });
  await trusted($, w);
  await openSession($, w);
  await command($, w, "run a");
  w.agents.clear();
  await w.clock.advance(MINUTE);
  expect(await report($, w, "agent-1", "Here it is.")).toContain("for the check «a»");
});

test("a plugin reload keeps the queue and starts nothing twice", async ($, on) => {
  const w = world(on, { now: MORNING, file: watch("a") + watch("b"), answers: ["Yes", "Start all"] });
  await openSession($, w);
  await openSession($, w);
  expect(w.spawned.length).toBe(1);
  await report($, w, "agent-1", "ok");
  expect(w.spawned.length).toBe(2);
});

test("a queued check that got its result in the meantime doesn't start", async ($, on) => {
  const w = world(on, { now: MORNING, file: watch("a") + watch("b"), answers: ["Yes", "Start all"] });
  await openSession($, w);
  await record($, "b", "did it by hand");
  await report($, w, "agent-1", "ok");
  expect(w.spawned.length).toBe(1);
  expect(w.logs.at(-1)).toBe("«b» did not start: it is no longer open");
});

test("/dueby untrust also stops what still waits", async ($, on) => {
  const w = world(on, { now: MORNING, file: watch("a") + watch("b"), answers: ["Yes", "Start all"] });
  await openSession($, w);
  await command($, w, "untrust");
  await report($, w, "agent-1", "ok");
  expect(w.spawned.length).toBe(1);
});

test("a disk error before a start is told, and doesn't stop the queue", async ($, on) => {
  const w = world(on, { now: MORNING, file: watch("a") + watch("b"), answers: ["Yes", "Start all"] });
  await openSession($, w);
  w.broken = /^read .*checks\.toml/;
  await report($, w, "agent-1", "ok");
  w.broken = undefined;
  await w.clock.advance(5 * MINUTE);
  expect(w.logs.join("\n")).toMatch(/«b» did not start: .*disk error/);
  expect(w.logs.join("\n")).toMatch(/«a» ended, but its result can't be read: .*disk error/);
  await command($, w, "run b");
  expect(w.spawned.length).toBe(2);
  expect(w.spawned[1]?.prompt).not.toContain("half done");
});

test("a timed sub-agent check that is refused waits and is tried again", async ($, on) => {
  const w = world(on, { now: "2026-12-28 19:40", file: NIGHT });
  await trusted($, w);
  await openSession($, w);
  w.logs.length = 0;
  w.noAgent = "the session was stopped";
  await w.clock.set(at("2026-12-28 20:00"));
  expect(w.logs).toEqual(["«night» waits: the session was stopped"]);
  w.noAgent = undefined;
  await w.clock.advance(3 * MINUTE);
  expect(w.spawned.length).toBe(1);
});

test("a check that can't even be freed doesn't stop the queue", async ($, on) => {
  const w = world(on, { now: MORNING, file: watch("a") + watch("b") + watch("c"), answers: ["Yes", "Start all"] });
  await openSession($, w);
  w.noAgent = "no";
  w.broken = /^list .*claims/;
  await report($, w, "agent-1", "ok");
  w.noAgent = w.broken = undefined;
  await w.clock.advance(2 * MINUTE);
  expect(w.spawned.at(-1)?.prompt).toContain("Steps of c.");
});
