import assert from "node:assert/strict";
import { test } from "node:test";
import { dueChecks, runsFor } from "../../core/due.ts";
import { parse } from "../../core/format.ts";
import type { Check } from "../../core/format.ts";

const SAMPLE = `
[[check]]
id = "once"
title = "One-off"
who = "claude"
due = 2026-12-04

[[check]]
id = "once-done"
title = "One-off already done"
who = "owner"
due = 2026-11-29

[[check]]
id = "mondays"
title = "Weekly"
who = "claude"
repeat = "weekly:mon"

[[check]]
id = "early-month"
title = "Monthly range"
who = "owner"
repeat = "monthly:1-3"

[[check]]
id = "fourth"
title = "Monthly, from January"
who = "claude"
repeat = "monthly:4"
from = 2027-01-01

[[done]]
id = "once-done"
date = 2026-11-30
result = "done"

[[done]]
id = "mondays"
date = 2026-12-01
result = "done on Tuesday"
`;

const due = (text: string, today: string) => {
  const { checks, done, problems } = parse(text);
  assert.deepEqual(problems, []);
  return dueChecks(checks, done, today).map(({ check, since }) => `${check.id} ${since}`);
};
const ids = (today: string) => due(SAMPLE, today).map((line) => line.split(" ")[0]);
const one = (lines: string) => `[[check]]\nid = "x"\ntitle = "X"\nwho = "claude"\n${lines}\n`;
const only = (lines: string): Check => parse(one(lines)).checks[0];

test("a one-off is due from its date until it is done", () => {
  assert.ok(!ids("2026-12-03").includes("once"));
  assert.ok(ids("2026-12-04").includes("once"));
  assert.ok(ids("2027-02-01").includes("once"));
  assert.ok(!ids("2026-12-04").includes("once-done"));
});

test("a weekly check is due from its day until done that week", () => {
  assert.ok(ids("2026-11-30").includes("mondays"));
  assert.ok(!ids("2026-12-02").includes("mondays"));
  assert.ok(ids("2026-12-09").includes("mondays"));
});

test("a week may start in the year before", () => {
  assert.deepEqual(due(one('repeat = "weekly:mon"'), "2027-01-01"), ["x 2026-12-28"]);
  assert.deepEqual(due(one('repeat = "weekly:sun"'), "2026-12-27"), ["x 2026-12-27"]);
  assert.deepEqual(due(one('repeat = "weekly:sun"'), "2026-12-26"), ["x 2026-12-20"]);
});

test("a monthly check is due from its first day until done that month", () => {
  assert.ok(ids("2026-12-01").includes("early-month"));
  assert.ok(ids("2026-12-20").includes("early-month"));
  assert.ok(!ids("2026-12-04").includes("fourth"));
  assert.ok(!ids("2027-01-03").includes("fourth"));
  assert.ok(ids("2027-01-04").includes("fourth"));
});

test("a day past the end of the month becomes its last day", () => {
  const text = one('repeat = "monthly:31"');
  assert.deepEqual(due(text, "2027-02-27"), []);
  assert.deepEqual(due(text, "2027-02-28"), ["x 2027-02-28"]);
  assert.deepEqual(due(text, "2028-02-28"), []);
  assert.deepEqual(due(text, "2028-02-29"), ["x 2028-02-29"]);
});

test("a daily check is due again the day after it was done", () => {
  const text = `${one('repeat = "daily"\nfrom = 2026-12-11\nat = "19:47"')}\n[[done]]\nid = "x"\ndate = 2026-12-28\nresult = "ok"\n`;
  assert.deepEqual(due(text, "2026-12-10"), []);
  assert.deepEqual(due(text, "2026-12-27"), ["x 2026-12-27"]);
  assert.deepEqual(due(text, "2026-12-28"), []);
  assert.deepEqual(due(text, "2026-12-29"), ["x 2026-12-29"]);
});

test("the oldest comes first, and equal dates keep the order of the file", () => {
  assert.deepEqual(due(SAMPLE, "2027-01-05"), [
    "once 2026-12-04",
    "early-month 2027-01-01",
    "mondays 2027-01-04",
    "fourth 2027-01-04",
  ]);
});

test("a check with a time is due by its day, like any other", () => {
  assert.deepEqual(due(one('due = 2026-12-04\nat = "19:47"'), "2026-12-09"), ["x 2026-12-04"]);
  assert.deepEqual(due(one('repeat = "weekly:mon"\nat = "08:57"'), "2026-12-09"), ["x 2026-12-07"]);
});

test("who runs a check", () => {
  const who = (name: string): Check => ({ ...only("due = 2026-12-04"), who: name as Check["who"] });
  const table = ["agent", "both", "claude", "owner"].map((w) => [w, runsFor(who(w), "claude"), runsFor(who(w), "codex")]);
  assert.deepEqual(table, [
    ["agent", true, true],
    ["both", true, true],
    ["claude", true, false],
    ["owner", false, false],
  ]);
});
