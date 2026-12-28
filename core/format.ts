// Reads checks.toml: the checks, the recorded results, and every problem in the file.
import { parse as parseToml, TomlDate, TomlError } from "../vendor/smol-toml/index.js";

const WHO = ["agent", "claude", "owner", "both"] as const;
const RUN = ["session", "subagent"] as const;

export type Who = (typeof WHO)[number];
export type Check = {
  id: string;
  title: string;
  who: Who;
  due?: string;
  repeat?: string;
  from?: string;
  steps?: string;
  at?: string;
  run: (typeof RUN)[number];
  model?: string | Record<string, string>;
};
export type Done = { id: string; date: string; result: string };
export type Parsed = { checks: Check[]; done: Done[]; problems: string[] };
export type Rule = { every: "day" } | { every: "week"; weekday: number } | { every: "month"; day: number };

type Table = Record<string, unknown>;

const CHECK_KEYS = ["id", "title", "who", "due", "repeat", "from", "steps", "at", "run", "model"];
const DONE_KEYS = ["id", "date", "result"];
const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const AT = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const REPEAT = /^(?:daily|weekly:(mon|tue|wed|thu|fri|sat|sun)|monthly:(\d{1,2})(?:-(\d{1,2}))?)$/;

export function parse(text: string): Parsed {
  let data: Table;
  try {
    data = parseToml(text);
  } catch (error) {
    return { checks: [], done: [], problems: [syntaxProblem(error)] };
  }
  const problems = Object.keys(data)
    .filter((key) => key !== "check" && key !== "done")
    .map((key) => `unknown top-level key «${key}»`);
  problems.push(...impossibleDates(text).map((date) => `${date} is not a real date`));
  const seen = new Set<string>();
  const checks: Check[] = [];
  for (const table of tables(data, "check", problems)) {
    const found = checkProblems(table, seen);
    if (found.length === 0) checks.push(toCheck(table));
    problems.push(...found);
  }
  const done: Done[] = [];
  for (const table of tables(data, "done", problems)) {
    const found = doneProblems(table);
    if (found.length === 0) done.push({ id: table.id as string, date: day(table.date)!, result: table.result as string });
    problems.push(...found);
  }
  return { checks, done, problems };
}

/** A `repeat` text as a rule; undefined when it isn't one. Weekdays count from Monday = 0. */
export function repeatRule(value: unknown): Rule | undefined {
  const match = typeof value === "string" ? REPEAT.exec(value) : null;
  if (!match) return undefined;
  if (match[1]) return { every: "week", weekday: WEEKDAYS.indexOf(match[1]) };
  if (!match[2]) return { every: "day" };
  const first = Number(match[2]);
  const last = Number(match[3] ?? match[2]);
  return 1 <= first && first <= last && last <= 31 ? { every: "month", day: first } : undefined;
}

// The TOML error text goes on with a piece of the file. Only its first line is kept.
function syntaxProblem(error: unknown): string {
  const whole = error instanceof Error ? error.message : String(error);
  const message = whole.replace(/\n[\s\S]*$/, "").replace(/^Invalid TOML document: /, "");
  return error instanceof TomlError ? `not valid TOML, line ${error.line}: ${message}` : `not valid TOML: ${message}`;
}

// The TOML reader turns 2026-02-30 into 2 March without a word, so such dates are looked up in the text. An impossible
// month or day such as 2026-99-99 is an error in the reader already, or only stands in a text.
function impossibleDates(text: string): string[] {
  return [...text.matchAll(/\b(?:due|from|date)\s*=\s*(\d{4}-\d{2}-\d{2})\b/g)]
    .map((match) => match[1]!)
    .filter((date) => {
      const parsed = new Date(date);
      return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) !== date;
    });
}

function tables(data: Table, key: "check" | "done", problems: string[]): Table[] {
  const value = data[key] ?? [];
  if (Array.isArray(value) && value.every(isTable)) return value;
  problems.push(`${key} must be written as [[${key}]]`);
  return [];
}

function checkProblems(c: Table, seen: Set<string>): string[] {
  const where = isText(c.id) ? `check «${c.id}»` : "a check without id";
  const out = unknownKeys(c, CHECK_KEYS);
  if (!isId(c.id)) out.push("id must be lowercase-with-dashes");
  else if (seen.has(c.id)) out.push("duplicate id");
  else seen.add(c.id);
  if (!isText(c.title)) out.push("missing title");
  if (!WHO.includes(c.who as Who)) out.push(`who must be one of ${WHO.join(", ")}`);
  if ("due" in c === "repeat" in c) out.push("needs exactly one of due or repeat");
  if ("due" in c && !day(c.due)) out.push("due must be a date like 2026-12-04");
  if ("repeat" in c && !repeatRule(c.repeat)) {
    out.push("repeat must be daily, weekly:mon…sun, monthly:N or monthly:N-M (days 1–31)");
  }
  if ("from" in c && !("repeat" in c && day(c.from))) out.push("from is a date, and only for repeating checks");
  if ("steps" in c && typeof c.steps !== "string") out.push("steps must be text");
  if ("at" in c && !(typeof c.at === "string" && AT.test(c.at))) {
    out.push('at must be a time in quotes, like "19:47"');
  }
  if ("run" in c && !RUN.includes(c.run as Check["run"])) out.push("run must be session or subagent");
  if ("model" in c) {
    if (c.run !== "subagent") out.push('model only works with run = "subagent"');
    if (!isModel(c.model)) out.push('model must be a name, or a table like { claude = "sonnet" }');
  }
  return out.map((problem) => `${where}: ${problem}`);
}

function doneProblems(d: Table): string[] {
  const where = isText(d.id) ? `done «${d.id}»` : "a done entry without id";
  const out = unknownKeys(d, DONE_KEYS);
  if (!isId(d.id)) out.push("id must be lowercase-with-dashes");
  if (!day(d.date)) out.push("date must be a date like 2026-11-27");
  if (!isText(d.result)) out.push("missing result");
  return out.map((problem) => `${where}: ${problem}`);
}

function toCheck(c: Table): Check {
  const check = { ...c, run: c.run ?? "session" } as Check;
  if ("due" in c) check.due = day(c.due);
  if ("from" in c) check.from = day(c.from);
  if (isTable(c.model)) check.model = { ...c.model } as Record<string, string>;
  return check;
}

const unknownKeys = (table: Table, known: string[]) =>
  Object.keys(table).filter((key) => !known.includes(key)).map((key) => `unknown key «${key}»`);

const isTable = (value: unknown): value is Table =>
  typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof Date);

const isText = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

const isId = (value: unknown): value is string => typeof value === "string" && ID.test(value);

const isModel = (value: unknown) =>
  isText(value) || (isTable(value) && Object.keys(value).length > 0 && Object.values(value).every(isText));

/** A TOML date without a time as YYYY-MM-DD; undefined for anything else. */
const day = (value: unknown): string | undefined =>
  value instanceof TomlDate && value.isDate() && value.isValid() ? value.toISOString() : undefined;
