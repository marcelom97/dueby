import { expect, test } from "claude-code/testing";
import type { Engine } from "claude-code/testing";
import {
  at, check, command, EVENING, FILE, MINUTE, MORNING, openSession, PERSON, record, refused, ROOT, trusted, TWO, type, world,
} from "./world.ts";

type World = ReturnType<typeof world>;

test("a project without checks.toml shows nothing", async ($, on) => {
  const w = world(on, { now: MORNING });
  await openSession($, w);
  await w.clock.advance(3 * MINUTE);
  expect([w.asked, w.logs, w.prompts, w.tools, w.session.appended(), [...w.files.keys()]]).toEqual([[], [], [], [], [], []]);
});

test("the trust question comes once, and after a no there is nothing more", async ($, on) => {
  const w = world(on, { now: "2026-12-28 19:40", file: TWO + EVENING, answers: ["No"] });
  await openSession($, w);
  expect(w.asked).toEqual([{ question: "This project has 3 dated checks. Let dueby use them?", options: ["No", "Yes"], isMulti: false }]);
  await w.clock.advance(20 * MINUTE);
  expect([w.asked.length, w.prompts, w.tools, w.session.appended()]).toEqual([1, [], [], []]);
  expect(w.logs).toEqual(["won't ask again in this project. /dueby trust turns it on."]);
});

for (const prompt of [undefined, "fix the bug"]) {
  test(`after a no, a new session ${prompt ? "with a prompt " : ""}says nothing, and /dueby trust still works`, async ($, on) => {
    const w = world(on, { now: MORNING, file: TWO, answers: ["Not now"] });
    await refused($, w);
    await $.session.start({ cwd: ROOT, surface: "terminal", isInteractive: true });
    if (prompt) await type($, prompt);
    await w.clock.advance(3 * MINUTE);
    expect([w.asked, w.logs, w.prompts, w.tools, w.session.appended()]).toEqual([[], [], [], [], []]);
    expect(await command($, w, "trust")).toContain("Title of a");
  });
}

for (const [name, answer] of [["Esc", new Error("dismissed")], ["another answer", "what is this?"]] as const) {
  test(`${name} at the trust question is no answer, so it isn't remembered`, async ($, on) => {
    const w = world(on, { now: MORNING, file: TWO, answers: [answer] });
    await openSession($, w);
    expect([w.asked.length, w.logs, [...w.files.keys()]]).toEqual([1, [], [FILE]]);
  });
}

test("after /dueby untrust a new session doesn't ask either", async ($, on) => {
  const w = world(on, { now: MORNING, file: TWO });
  await trusted($, w);
  await command($, w, "untrust");
  await openSession($, w);
  expect([w.asked, w.logs]).toEqual([[], []]);
});

test("after a yes the list reaches the agent without steps, and the start question follows", async ($, on) => {
  const w = world(on, { now: MORNING, file: TWO + PERSON, answers: ["Yes", "Not now"] });
  await openSession($, w);
  expect(w.asked[1]).toEqual({
    question: "2 checks due for the agent, 1 for you. Start now?", options: ["Not now", "Start all", "Choose"], isMulti: false,
  });
  expect(w.context()).toContain("Title of a");
  expect(w.context()).not.toContain("Steps of a");
  expect(w.prompts).toEqual([]);
  expect(w.tools).toEqual(["done"]);
});

test("the person sees what is due before the question", async ($, on) => {
  const w = world(on, { now: MORNING, file: TWO + PERSON, answers: ["Yes", "Not now"] });
  await openSession($, w);
  for (const part of ["Title of a", "Title of b", "Title of call"]) expect(w.logs.join("\n")).toContain(part);
});

test("Start all sends every check for the agent as one prompt", async ($, on) => {
  const w = world(on, { now: MORNING, file: TWO + PERSON + EVENING, answers: ["Yes", "Start all"] });
  await openSession($, w);
  expect(w.prompts.length).toBe(1);
  expect(w.prompts[0]).toContain("Steps of a.");
  expect(w.prompts[0]).toContain("Steps of b.");
  expect(w.prompts[0]).not.toContain("Steps of call.");
  expect(w.prompts[0]).not.toContain("Steps of evening.");
});

test("Choose asks which, and starts only those", async ($, on) => {
  const w = world(on, { now: MORNING, file: TWO + check("c", "due = 2026-12-06"), answers: ["Yes", "Choose", "a, c"] });
  await openSession($, w);
  expect(w.asked[2]).toEqual({ question: "Which checks should start?", options: ["a", "b", "c"], isMulti: true });
  expect(w.prompts[0]).toContain("Steps of a.");
  expect(w.prompts[0]).toContain("Steps of c.");
  expect(w.prompts[0]).not.toContain("Steps of b.");
});

test("Choose asks again when there are more than four, and never with a single option", async ($, on) => {
  const five = [1, 2, 3, 4, 5].map((n) => check(`c${n}`, `due = 2026-12-0${n}`)).join("");
  const w = world(on, { now: MORNING, file: five, answers: ["Yes", "Choose", new Error("none of these"), "c5"] });
  await openSession($, w);
  expect(w.asked.slice(2).map((q) => q.options)).toEqual([["c1", "c2", "c3"], ["c4", "c5"]]);
  expect(w.prompts[0]).toContain("Steps of c5.");
  expect(w.prompts[0]).not.toContain("Steps of c1.");
});

test("a single check is offered without Choose", async ($, on) => {
  const w = world(on, { now: MORNING, file: check("a", "due = 2026-12-04"), answers: ["Yes", "Start"] });
  await openSession($, w);
  expect(w.asked[1]?.options).toEqual(["Not now", "Start"]);
  expect(w.prompts.length).toBe(1);
});

for (const answer of [new Error("dismissed"), "maybe later"]) {
  test(`nothing starts when the answer is ${answer instanceof Error ? "Esc" : "something else"}`, async ($, on) => {
    const w = world(on, { now: MORNING, file: TWO, answers: ["Yes", answer] });
    await openSession($, w);
    expect(w.asked.length).toBe(2);
    expect(w.prompts).toEqual([]);
  });
}

test("a session opened with a prompt gets a notice and no question", async ($, on) => {
  const w = world(on, { now: MORNING, file: TWO });
  await trusted($, w);
  await $.session.start({ cwd: ROOT, surface: "terminal", isInteractive: true });
  await type($, "fix the bug");
  await w.clock.advance(5000);
  expect(w.asked).toEqual([]);
  expect(w.logs).toEqual(["2 checks due for the agent. /dueby shows them."]);
});

test("in an untrusted project, a session opened with a prompt gets a notice too", async ($, on) => {
  const w = world(on, { now: MORNING, file: TWO });
  await $.session.start({ cwd: ROOT, surface: "terminal", isInteractive: true });
  await type($, "fix the bug");
  await w.clock.advance(5000);
  expect(w.asked).toEqual([]);
  expect(w.logs).toEqual(["this project has 2 dated checks. /dueby trust lets dueby use them."]);
});

test("without a check to start now there is a notice and no question", async ($, on) => {
  const w = world(on, { now: MORNING, file: PERSON + EVENING });
  await trusted($, w);
  await openSession($, w);
  expect(w.asked).toEqual([]);
  expect(w.logs).toEqual([
    "For the agent: evening: Title of evening (starts by itself at 19:47)", "For you: call: Title of call (since 1 Dec 2026)",
  ]);
});

test("the timer starts a check at its time, once", async ($, on) => {
  const w = world(on, { now: "2026-12-28 19:40", file: EVENING });
  await trusted($, w);
  await openSession($, w);
  await w.clock.set(at("2026-12-28 19:46"));
  expect(w.prompts).toEqual([]);
  await w.clock.set(at("2026-12-28 19:48"));
  expect(w.prompts.length).toBe(1);
  expect(w.prompts[0]).toContain("Steps of evening.");
  await w.clock.advance(10 * MINUTE);
  expect(w.prompts.length).toBe(1);
});

test("a timed check whose prompt is refused waits, says so once, and starts when it can", async ($, on) => {
  const w = world(on, { now: "2026-12-28 19:40", file: EVENING });
  await trusted($, w);
  await openSession($, w);
  w.logs.length = 0;
  w.drop = "no prompts now";
  await w.clock.set(at("2026-12-28 19:58"));
  expect(w.logs).toEqual(["«evening» waits: no prompts now"]);
  w.drop = undefined;
  w.prompts.length = 0;
  await w.clock.advance(3 * MINUTE);
  expect(w.prompts.length).toBe(1);
  expect(w.prompts.at(-1)).toContain("Steps of evening.");
  expect(w.prompts.at(-1)).not.toContain("half done");
});

test("a new day with something new gives one notice", async ($, on) => {
  const w = world(on, { now: "2026-12-28 23:50", file: check("tuesday", 'repeat = "weekly:tue"\nfrom = 2026-12-29') });
  await trusted($, w);
  await openSession($, w);
  expect(w.logs).toEqual([]);
  await w.clock.set(at("2026-12-29 00:30"));
  expect(w.logs).toEqual(["1 check due for the agent. /dueby shows them."]);
  expect(w.asked).toEqual([]);
});

test("a broken file gives one notice until it changes, and works again once fixed", async ($, on) => {
  const w = world(on, { now: "2026-12-28 19:40", file: EVENING });
  await trusted($, w);
  await openSession($, w);
  w.logs.length = 0;
  w.put(FILE, "[[check]\n");
  await w.clock.advance(5 * MINUTE);
  expect(w.logs.length).toBe(1);
  expect(w.logs[0]).toContain("not valid TOML");
  w.put(FILE, EVENING.replace("claude", "nobody"));
  await w.clock.advance(5 * MINUTE);
  expect(w.logs.length).toBe(2);
  expect(w.prompts).toEqual([]);
  w.put(FILE, EVENING);
  await w.clock.advance(2 * MINUTE);
  expect(w.prompts.length).toBe(1);
});

test("a file caught half written is not reported", async ($, on) => {
  const w = world(on, { now: MORNING, file: EVENING });
  await trusted($, w);
  await openSession($, w);
  w.logs.length = 0;
  w.put(FILE, "[[check]\n");
  await w.clock.advance(MINUTE);
  w.put(FILE, EVENING);
  await w.clock.advance(5 * MINUTE);
  expect(w.logs).toEqual([]);
});

test("a file that is broken when the session opens is reported once", async ($, on) => {
  const w = world(on, { now: MORNING, file: EVENING });
  await trusted($, w);
  w.put(FILE, "[[check]\n");
  await openSession($, w);
  await w.clock.advance(5 * MINUTE);
  expect(w.logs.length).toBe(1);
  expect(w.asked).toEqual([]);
});

test("/dueby shows the list and brings the question back", async ($, on) => {
  const w = world(on, { now: MORNING, file: TWO + PERSON, answers: ["Yes", "Not now", "Start all"] });
  await openSession($, w);
  const text = await command($, w, "");
  for (const part of ["Title of a", "Title of b", "Title of call"]) expect(text).toContain(part);
  expect(w.asked.length).toBe(3);
  expect(w.prompts.length).toBe(1);
});

test("/dueby run starts one check, also one that already ran here, and says why not", async ($, on) => {
  const w = world(on, { now: MORNING, file: TWO + PERSON });
  await trusted($, w);
  expect(await command($, w, "run a")).toContain("«a»");
  expect(w.prompts.length).toBe(1);
  await command($, w, "run a");
  expect(w.prompts[1]).toContain("half done");
  expect(await command($, w, "run call")).toContain("for the person");
  expect(await command($, w, "run nope")).toContain("no such check");
  expect(w.prompts.length).toBe(2);
});

test("/dueby done records a result", async ($, on) => {
  const w = world(on, { now: MORNING, file: TWO });
  await trusted($, w);
  expect(await command($, w, "done a all  good")).toContain("for good");
  expect(w.text()).toContain('[[done]]\nid = "a"\ndate = 2026-12-28\nresult = "all  good"\n');
  expect(await command($, w, "done a")).toContain("/dueby done <id> <result>");
  expect(await command($, w, "done nope ok")).toContain("no check «nope»");
});

test("/dueby untrust stops everything until /dueby trust, which only a person can give", async ($, on) => {
  const w = world(on, { now: "2026-12-28 19:40", file: EVENING });
  await trusted($, w);
  await openSession($, w);
  await command($, w, "untrust");
  await w.clock.set(at("2026-12-28 19:50"));
  expect(w.prompts).toEqual([]);
  expect(await command($, w, "")).toContain("/dueby trust");
  await command($, w, "trust", "plugin");
  expect(await command($, w, "")).toContain("/dueby trust");
  await command($, w, "trust");
  expect(await command($, w, "")).toContain("Title of evening");
});

test("/dueby with anything else shows how to use it, and says so without a file", async ($, on) => {
  const w = world(on, { now: MORNING });
  expect(await command($, w, "")).toContain("no checks.toml");
  w.put(FILE, TWO);
  await command($, w, "trust");
  expect(await command($, w, "dance")).toContain("/dueby run <id>");
});

test("the agent's tool records a result, and a refusal says why", async ($, on) => {
  const w = world(on, { now: MORNING, file: TWO });
  await trusted($, w);
  expect(JSON.stringify(await record($, "a", "it went well"))).toContain("for good");
  expect(w.text()).toContain('result = "it went well"');
  expect((await record($, "nope", "x")).deny).toContain("no check «nope»");
  expect((await record($, "a", "")).deny).toContain("empty");
});

for (const [name, env, isInteractive] of [
  ["without a person", {}, false],
  // `claude --bg` says it is interactive, because a person can attach to it.
  ["in a background session", { CLAUDE_CODE_SESSION_KIND: "bg" }, true],
] as const) {
  test(`${name} there is no question and no timer, but the tool works`, async ($, on) => {
    const w = world(on, { now: "2026-12-28 19:40", file: TWO + EVENING, env });
    await trusted($, w);
    await openSession($, w, isInteractive);
    await w.clock.set(at("2026-12-28 20:00"));
    expect([w.asked, w.logs, w.prompts, w.session.appended()]).toEqual([[], [], [], []]);
    expect(w.tools).toEqual(["done"]);
    await record($, "a", "ok");
    expect(w.text()).toContain('id = "a"\ndate = 2026-12-28');
  });
}

test("a plugin reload asks nothing again and starts nothing twice", async ($, on) => {
  const w = world(on, { now: "2026-12-28 19:40", file: TWO + EVENING, answers: ["Yes", "Not now"] });
  await openSession($, w);
  const logs = w.logs.length;
  await openSession($, w);
  expect([w.asked.length, w.logs.length]).toEqual([2, logs]);
  await w.clock.set(at("2026-12-28 19:50"));
  expect(w.prompts.length).toBe(1);
});

test("a chosen check whose prompt is refused is free again, and the person is told", async ($, on) => {
  const w = world(on, { now: MORNING, file: TWO, answers: ["Yes", "Start all"] });
  w.drop = "no prompts now";
  await openSession($, w);
  expect(w.logs.slice(-2)).toEqual(["«a» did not start: no prompts now", "«b» did not start: no prompts now"]);
  expect(await command($, w, "")).not.toContain("half done");
});

test("a busy session starts a timed check once it is idle, and says once that it waits", async ($, on) => {
  const w = world(on, { now: "2026-12-28 19:40", file: EVENING });
  await trusted($, w);
  await openSession($, w);
  w.logs.length = 0;
  w.state = { status: "waiting", waitingFor: "permission prompt" };
  await w.clock.set(at("2026-12-28 20:00"));
  expect([w.prompts, w.logs]).toEqual([[], ["«evening» waits: this session is busy"]]);
  w.state = { status: "idle" };
  await w.clock.advance(5 * MINUTE);
  expect(w.prompts.length).toBe(1);
});

test("dueby's own question, left open, doesn't keep a timed check from starting", async ($, on) => {
  const w = world(on, { now: "2026-12-28 19:40", file: TWO + EVENING, answers: [new Promise(() => {})] });
  await trusted($, w);
  await openSession($, w);
  expect(w.asked.length).toBe(1);
  w.state = { status: "waiting", waitingFor: "input needed" };
  await w.clock.set(at("2026-12-28 19:50"));
  expect(w.prompts.length).toBe(1);
});

for (const [name, answers, waitingFor] of [
  ["a permission question behind dueby's own", [new Promise<string>(() => {})], "permission prompt"],
  ["someone else's question", ["Not now"], "input needed"],
] as const) {
  test(`a timed check waits for ${name}`, async ($, on) => {
    const w = world(on, { now: "2026-12-28 19:40", file: TWO + EVENING, answers: [...answers] });
    await trusted($, w);
    await openSession($, w);
    w.state = { status: "waiting", waitingFor };
    await w.clock.set(at("2026-12-28 19:50"));
    expect(w.prompts).toEqual([]);
  });
}

test("a session that said no gets the tool once the project is trusted elsewhere", async ($, on) => {
  const w = world(on, { now: "2026-12-28 19:40", file: EVENING, answers: ["No"] });
  await openSession($, w);
  expect(w.tools).toEqual([]);
  await trusted($, w);
  await w.clock.set(at("2026-12-28 19:50"));
  expect([w.tools, w.prompts.length]).toEqual([["done"], 1]);
});

test("a checks.toml that appears later works, tool included", async ($, on) => {
  const w = world(on, { now: "2026-12-28 19:40", file: EVENING });
  await trusted($, w);
  w.files.delete(FILE);
  await openSession($, w);
  expect(w.tools).toEqual([]);
  w.put(FILE, EVENING);
  await w.clock.set(at("2026-12-28 19:50"));
  expect([w.tools, w.prompts.length]).toEqual([["done"], 1]);
});

test("a file that can't be read when the session opens is reported, and works once it can", async ($, on) => {
  const w = world(on, { now: "2026-12-28 19:40", file: EVENING });
  await trusted($, w);
  w.broken = /checks\.toml/;
  await openSession($, w);
  await w.clock.advance(3 * MINUTE);
  expect(w.logs.join()).toContain("disk error");
  w.broken = undefined;
  await w.clock.set(at("2026-12-28 19:50"));
  expect([w.tools, w.prompts.length]).toEqual([["done"], 1]);
});

test("trust that can't be saved is told", async ($, on) => {
  const w = world(on, { now: MORNING, file: TWO, answers: ["Yes"] });
  w.broken = /^write .*trust/;
  await openSession($, w);
  expect(w.logs.length).toBe(1);
  expect(w.logs[0]).toContain("disk error");
});

const GIT = "/work/.git";
const key = async ($: Engine, w: World) => {
  await command($, w, "trust");
  return [...w.files].filter(([path]) => path.startsWith("/home/me/.local/state/dueby/trust/")).map(([, file]) => file.text);
};

test("a worktree shares its repository's trust", async ($, on) => {
  const w = world(on, { now: MORNING, file: TWO });
  w.put(`${ROOT}/.git`, `gitdir: ${GIT}`);
  w.git = {
    "rev-parse": { exitCode: 0, stdout: `${GIT}\n${ROOT}\n\n` },
    worktree: { exitCode: 0, stdout: `worktree /work\nHEAD 1\n\nworktree ${ROOT}\nHEAD 1\n\n` },
  };
  expect(await key($, w)).toEqual([GIT]);
});

test("a folder that only points at another repository has no share in its trust", async ($, on) => {
  const w = world(on, { now: MORNING, file: TWO });
  w.put(`${ROOT}/.git`, `gitdir: ${GIT}`);
  w.git = {
    "rev-parse": { exitCode: 0, stdout: `${GIT}\n${ROOT}\n\n` },
    worktree: { exitCode: 0, stdout: "worktree /work\nHEAD 1\n\n" },
  };
  expect(await key($, w)).toEqual([ROOT]);
});

test("git that fails for another reason stops dueby, instead of making the folder a new project", async ($, on) => {
  const w = world(on, { now: MORNING, file: TWO });
  w.put(`${ROOT}/.git/HEAD`, "ref: refs/heads/main");
  w.git = { "rev-parse": { exitCode: 69, stdout: "", stderr: "You have not agreed to the Xcode license.\nmore" } };
  expect(await command($, w, "trust")).toContain("You have not agreed to the Xcode license.");
  expect(await key($, w)).toEqual([]);
  w.git = { "rev-parse": { exitCode: 128, stdout: "", stderr: "fatal: not a git repository: (null)" } };
  expect(await key($, w)).toEqual([ROOT]);
});
