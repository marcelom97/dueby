import assert from "node:assert/strict";
import { test } from "node:test";
import { parse } from "../../core/format.ts";

const check = (lines: string) => `[[check]]\nid = "x"\ntitle = "X"\nwho = "claude"\n${lines}\n`;
const problems = (text: string) => parse(text).problems.join("\n");

test("a valid file gives its checks and results, with dates as text", () => {
  const parsed = parse(`
[[check]]
id = "once"
title = "One-off"
who = "claude"
due = 2026-12-04
at = "19:47"
steps = "Step one."

[[check]]
id = "fourth"
title = "Μηνιαίο"
who = "agent"
repeat = "monthly:4"
from = 2027-01-01

[[done]]
id = "once"
date = 2026-12-05
result = "done"
`);
  assert.deepEqual(parsed, {
    checks: [
      { id: "once", title: "One-off", who: "claude", due: "2026-12-04", at: "19:47", steps: "Step one.", run: "session" },
      { id: "fourth", title: "Μηνιαίο", who: "agent", repeat: "monthly:4", from: "2027-01-01", run: "session" },
    ],
    done: [{ id: "once", date: "2026-12-05", result: "done" }],
    problems: [],
  });
});

test("an empty file is valid", () => {
  assert.deepEqual(parse(""), { checks: [], done: [], problems: [] });
});

test("every problem is reported", () => {
  const text = problems(`
top = 1

[[check]]
id = "Bad Id"
title = ""
who = "someone"
due = "4 Dec"
repeat = "hourly"
colour = "red"

[[check]]
id = "x"
title = "Duplicate"
who = "claude"
repeat = "monthly:5-2"
steps = 3

[[check]]
id = "x"
title = "Duplicate"
who = "claude"
due = 2026-12-04
from = 2026-12-01

[[check]]
title = "No id"
who = "claude"
due = 2026-12-04

[[done]]
id = "x"
result = ""
colour = "red"
`);
  for (const expected of [
    "unknown top-level key «top»",
    "check «Bad Id»: id must be lowercase-with-dashes",
    "check «Bad Id»: missing title",
    "check «Bad Id»: who must be one of",
    "check «Bad Id»: needs exactly one of due or repeat",
    "check «Bad Id»: due must be a date",
    "check «Bad Id»: unknown key «colour»",
    "check «Bad Id»: repeat must be",
    "check «x»: repeat must be",
    "check «x»: steps must be text",
    "check «x»: duplicate id",
    "check «x»: from is a date, and only for repeating checks",
    "a check without id: id must be lowercase-with-dashes",
    "done «x»: date must be a date",
    "done «x»: missing result",
    "done «x»: unknown key «colour»",
  ]) {
    assert.ok(text.includes(expected), `${expected}\nnot in:\n${text}`);
  }
});

test("a check with a problem is left out, the others stay", () => {
  const parsed = parse(`${check("due = 2026-12-04")}\n[[check]]\nid = "bad"\ntitle = "B"\nwho = "nobody"\ndue = 2026-12-04\n`);
  assert.deepEqual(parsed.checks.map((c) => c.id), ["x"]);
  assert.equal(parsed.problems.length, 1);
});

test("broken TOML is one problem, on one line, with the line number", () => {
  const parsed = parse('[[check]]\nid = "secret step"\ntitle = \n');
  assert.equal(parsed.problems.length, 1);
  assert.match(parsed.problems[0], /^not valid TOML, line 3: [^\n]+$/);
  assert.ok(!parsed.problems[0].includes("secret step"));
});

test("check and done must be lists of tables", () => {
  assert.match(problems("check = 3"), /check must be written as \[\[check\]\]/);
  assert.match(problems('[done]\nid = "x"'), /done must be written as \[\[done\]\]/);
  assert.match(problems("check = [1, 2]"), /check must be written as \[\[check\]\]/);
});

test("at must be a time of day in text", () => {
  for (const good of ["00:00", "09:05", "23:59"]) assert.equal(problems(check(`due = 2026-12-04\nat = "${good}"`)), "");
  for (const bad of ['"7pm"', '"24:00"', '"9:05"', '"19:60"', "19:47:00"]) {
    assert.match(problems(check(`due = 2026-12-04\nat = ${bad}`)), /at must be a time in quotes, like "19:47"/, bad);
  }
});

test("a date must be a real day, without a time", () => {
  for (const bad of ["2026-02-30", "2026-13-01", "2026-12-04T10:00:00", "2026-12-04T10:00:00Z", '"2026-12-04"']) {
    assert.notEqual(problems(check(`due = ${bad}`)), "", bad);
  }
  assert.match(problems(check("due = 2026-02-30")), /2026-02-30 is not a real date/);
  assert.equal(problems(check('due = 2028-02-29\nsteps = "The date = 2026-99-99 is only text."')), "");
});

test("an id that isn't text is a problem, not a crash", () => {
  for (const id of ["{ a = 1 }", "[1]", "3", "2026-12-04"]) {
    const text = `[[check]]\nid = ${id}\ntitle = "X"\nwho = "claude"\ndue = 2026-12-04\n\n[[done]]\nid = ${id}\ndate = 2026-12-04\nresult = "ok"\n`;
    assert.equal(parse(text).problems.filter((p) => p.endsWith("id must be lowercase-with-dashes")).length, 2, id);
  }
});

test("repeat takes daily, weekly and monthly rules", () => {
  for (const good of ["daily", "weekly:sun", "monthly:1", "monthly:31", "monthly:14-16"]) {
    assert.equal(problems(check(`repeat = "${good}"`)), "", good);
  }
  for (const bad of ["weekly", "weekly:monday", "monthly:0", "monthly:32", "monthly:5-2", "Daily", ""]) {
    assert.match(problems(check(`repeat = "${bad}"`)), /repeat must be/, bad);
  }
});

test("run and model", () => {
  const sub = 'due = 2026-12-04\nrun = "subagent"\n';
  assert.equal(parse(check(sub)).checks[0].run, "subagent");
  assert.equal(parse(check(`${sub}model = "sonnet"`)).checks[0].model, "sonnet");
  assert.deepEqual(parse(check(`${sub}model = { claude = "sonnet", codex = "x" }`)).checks[0].model, {
    claude: "sonnet",
    codex: "x",
  });
  assert.match(problems(check('due = 2026-12-04\nrun = "background"')), /run must be session or subagent/);
  for (const line of ['model = "sonnet"', 'run = "session"\nmodel = "sonnet"']) {
    assert.match(problems(check(`due = 2026-12-04\n${line}`)), /model only works with run = "subagent"/);
  }
  for (const bad of ['""', "3", "{ claude = 3 }", '["sonnet"]', "{}"]) {
    assert.match(problems(check(`${sub}model = ${bad}`)), /model must be a name/, bad);
  }
});
