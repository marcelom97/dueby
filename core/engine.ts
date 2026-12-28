// All decisions: what to show, what to start, and what a result closes. Times are local `YYYY-MM-DD HH:MM` text.
import { dayAfter, dayBefore, dueChecks, dueSince, runsFor } from "./due.ts";
import type { Due } from "./due.ts";
import { finish } from "./finish.ts";
import { parse } from "./format.ts";
import type { Check, Parsed } from "./format.ts";
import type { Io } from "./io.ts";
import { claim, isTrusted, lastOccasion, release, runState, takeOver, wasRefused } from "./store.ts";
import type { Owner, Run as Claimed } from "./store.ts";
import { closedFor, dayText, startedText, startText } from "./text.ts";

/** `project` is projectKey(root); `seen` is the last time tick() looked, or when the session opened. */
export type Session = {
  agent: string;
  root: string;
  project: string;
  owner: Owner;
  seen: string;
  /** The checks the last tick() left waiting. */
  waiting?: string[];
  /** The session can't take work right now. */
  isBusy?: boolean;
};
export type Listed = {
  id: string;
  title: string;
  who: string;
  since: string;
  at?: string;
  /** later: starts by itself today. running: started, without a result yet. abandoned: its session is gone. */
  state: "due" | "later" | "running" | "abandoned";
  startedAt?: string;
};
export type Lists = { agent: Listed[]; person: Listed[] };
export type Opening =
  | { kind: "silent" }
  | { kind: "untrusted"; checks: number; wasRefused: boolean }
  | { kind: "problem"; problem: string }
  | ({ kind: "list" } & Lists);
export type Start = {
  id: string;
  title: string;
  occasion: string;
  /** Which run of this occasion it is. */
  n: number;
  text: string;
  where: "session" | "subagent";
  model?: string;
};
/** One run of a check. */
export type Run = Pick<Start, "id" | "occasion" | "n">;
export type NotStarted = { id: string; why: string };
export type Started = { starts: Start[]; refused: NotStarted[] };
/** `seen` and the ids of `waiting` are for the next tick. */
export type Tick = { starts: Start[]; waiting: NotStarted[]; news?: Lists; problem?: string; seen: string };

const UNTRUSTED = "this project is not trusted yet";

/** What a session shows when it opens, or when the person asks for the list. */
export async function open(io: Io, session: Session, now: string): Promise<Opening> {
  const file = await load(io, session);
  if (!file || (file.checks.length === 0 && file.problems.length === 0)) return { kind: "silent" };
  if (!file.isTrusted) {
    return { kind: "untrusted", checks: file.checks.length, wasRefused: await wasRefused(io, session.project) };
  }
  if (file.problems.length) return { kind: "problem", problem: file.problems.join("; ") };
  const lists = await listDue(io, session, file, now);
  return lists.agent.length || lists.person.length ? { kind: "list", ...lists } : { kind: "silent" };
}

/**
 * Called every minute: starts the timed checks whose time came since the last look, today. One that can't start yet
 * waits: the next look tries again, until the day is over.
 */
export async function tick(io: Io, session: Session, now: string): Promise<Tick> {
  const file = await load(io, session);
  if (!file?.isTrusted) return { starts: [], waiting: [], seen: now };
  // `seen` stays, so a check whose time comes while the file is broken starts once it is fixed.
  if (file.problems.length) return { starts: [], waiting: waitOn(session), problem: file.problems.join("; "), seen: session.seen };
  const today = dayOf(now);
  const result: Tick = { starts: [], waiting: [], seen: now };
  for (const due of dueChecks(file.checks, file.done, today)) {
    const { check, since } = due;
    const time = `${since} ${check.at}`;
    if (check.at === undefined || since !== today || time > now || !runsFor(check, session.agent)) continue;
    if (session.seen >= time && !session.waiting?.includes(check.id)) continue;
    try {
      if (await runState(io, session.project, check.id, since)) continue;
      const earlier = await earlierRun(io, session, file, due);
      const why = whyWait(session, check, earlier, today);
      if (why !== undefined) result.waiting.push({ id: check.id, why });
      else if ((await claim(io, session.project, check.id, since, session.owner, now)) === "mine") {
        result.starts.push(toStart(session, check, since, 1, { by: "timer", before: earlier?.at }));
      }
    } catch (error) {
      result.waiting.push({ id: check.id, why: messageOf(error) });
    }
  }
  if (dayOf(session.seen) < today) {
    // What was just claimed must be sent, whatever happens to the news.
    const lists = await listDue(io, session, file, now).catch(() => undefined);
    if (lists && [...lists.agent, ...lists.person].some((item) => isNews(item, session.seen))) result.news = lists;
  }
  return result;
}

/** Starts what the person chose. With `again`, also a check that has a run without a result in this session. */
export async function start(
  io: Io, session: Session, ids: string[], now: string, options: { again?: boolean } = {},
): Promise<Started> {
  const out: Started = { starts: [], refused: [] };
  const file = await load(io, session);
  const due = file ? dueChecks(file.checks, file.done, dayOf(now)) : [];
  for (const id of ids) {
    const item = due.find(({ check }) => check.id === id);
    try {
      const why = whyNot(session, file, id, item);
      if (why !== undefined || !file || !item) throw new Error(why ?? "it is not due");
      out.starts.push(await startOne(io, session, file, item, now, options.again === true));
    } catch (error) {
      out.refused.push({ id, why: messageOf(error) });
    }
  }
  return out;
}

async function startOne(io: Io, session: Session, file: Parsed, due: Due, now: string, again: boolean): Promise<Start> {
  const { check } = due;
  const { occasion, state, run } = await standing(io, session, file, due, now);
  const refuse = (at = "") => new Error(`it was already ${startedText(at)}`);
  if (state === "running" && !again) throw refuse(run?.at);
  const n = await takeOver(io, session.project, check.id, occasion, session.owner, now, again);
  if (n === undefined) throw refuse((await runState(io, session.project, check.id, occasion))?.at);
  return toStart(session, check, occasion, n, { by: "person", before: run?.at });
}

/** What became of a started check: its result, and whether it is still there to be done. */
export async function progress(io: Io, session: Session, run: Omit<Run, "n">): Promise<{ result?: string; isOpen: boolean }> {
  const file = await load(io, session);
  const result = file?.done.findLast((d) => d.id === run.id && d.date >= run.occasion)?.result;
  if (result !== undefined) return { result, isOpen: false };
  return { isOpen: file?.isTrusted === true && file.checks.some((check) => check.id === run.id) };
}

/** For a check that was claimed but could not start: it is free again. */
export async function giveUp(io: Io, session: Session, start: Run): Promise<void> {
  await release(io, session.project, start.id, start.occasion, start.n, session.owner);
}

/** Records a result in checks.toml and answers what that closed. */
export async function record(io: Io, session: Session, id: string, result: string, now: string): Promise<string> {
  const file = await load(io, session);
  if (file && !file.isTrusted) throw new Error(UNTRUSTED);
  const today = dayOf(now);
  const check = file?.checks.find((c) => c.id === id);
  const date = file && check ? await resultDate(io, session, file, check, today) : today;
  await finish(io, session.root, { id, date, result });
  const closed = date === today ? `It is closed ${closedFor(check!)}.` : "That closes the earlier run, not the next one.";
  return `Recorded a result for «${id}», dated ${dayText(date)}. ${closed}`;
}

// A run that began before midnight and ended after it belongs to the day, week or month it began in, and so does a
// missed run done later. Dated today, its result would hide the new one.
async function resultDate(io: Io, session: Session, file: Parsed, check: Check, today: string): Promise<string> {
  if (check.repeat === undefined) return today;
  const since = dueSince(check, today);
  const last = await lastOccasion(io, session.project, check.id);
  if (last !== undefined && (since === undefined || last < since) && !isRecorded(file, check.id, last, since)) {
    const run = await runState(io, session.project, check.id, last);
    const isOwn = run?.owner?.pid === session.owner.pid && run.owner.start === session.owner.start;
    if (run && isOwn) return since === undefined ? dayOf(run.at) : dayBefore(since);
  }
  // Its next run would come all the same.
  if (since === undefined) throw new Error(`«${check.id}» isn't due before ${dayText(nextDue(check, today))}, so a result now would close nothing`);
  return today;
}

async function load(io: Io, session: Session): Promise<(Parsed & { isTrusted: boolean }) | undefined> {
  const file = await io.read(`${session.root}/checks.toml`);
  return file && { ...parse(file.text), isTrusted: await isTrusted(io, session.project) };
}

async function listDue(io: Io, session: Session, file: Parsed, now: string): Promise<Lists> {
  const lists: Lists = { agent: [], person: [] };
  for (const due of dueChecks(file.checks, file.done, dayOf(now))) {
    const { check } = due;
    const isForAgent = runsFor(check, session.agent);
    const isForPerson = check.who === "owner" || check.who === "both";
    if (!isForAgent && !isForPerson) continue;
    const { occasion, state, run } = await standing(io, session, file, due, now);
    const item: Listed = { id: check.id, title: check.title, who: check.who, since: occasion, state };
    if (check.at !== undefined && isForAgent) item.at = check.at;
    if (run) item.startedAt = run.at;
    if (isForAgent) lists.agent.push(item);
    if (isForPerson) lists.person.push(item);
  }
  return lists;
}

type Standing = { occasion: string; state: Listed["state"]; run?: Claimed };

/** Where a due check stands: what to show and start now, and its last run when that has no result. */
async function standing(io: Io, session: Session, file: Parsed, due: Due, now: string): Promise<Standing> {
  const { check, since } = due;
  const current = await runState(io, session.project, check.id, since);
  if (current) return { occasion: since, state: current.status, run: current };
  const run = await earlierRun(io, session, file, due);
  const isLater = runsFor(check, session.agent) && check.at !== undefined && `${since} ${check.at}` > now;
  if (!isLater) return run ? { occasion: since, state: run.status, run } : { occasion: since, state: "due" };
  // Before its time today, what is open is the time before.
  if (run) return { occasion: run.occasion, state: run.status, run };
  const missed = dueSince(check, dayBefore(since));
  if (missed !== undefined && isKnown(file, check) && !isRecorded(file, check.id, missed, since)) {
    return { occasion: missed, state: "due" };
  }
  return { occasion: since, state: "later" };
}

/** The last run from before this day, week or month, when it has no result. */
async function earlierRun(io: Io, session: Session, file: Parsed, { check, since }: Due) {
  const occasion = await lastOccasion(io, session.project, check.id);
  if (occasion === undefined || occasion >= since || isRecorded(file, check.id, occasion, since)) return undefined;
  const run = await runState(io, session.project, check.id, occasion);
  return run && { ...run, occasion };
}

const isRecorded = (file: Parsed, id: string, from: string, before = "9999") =>
  file.done.some((d) => d.id === id && from <= d.date && d.date < before);

/** Whether the check existed before today, as far as the file tells. */
const isKnown = (file: Parsed, check: Check) => check.from !== undefined || file.done.some((d) => d.id === check.id);

/** Whether an item became due, or missed its time, after the last look. */
function isNews(item: Listed, seen: string): boolean {
  if (item.state === "later") return false;
  if (item.state === "abandoned") return true;
  return item.since > dayOf(seen) || (item.at !== undefined && item.state === "due" && `${item.since} ${item.at}` > seen);
}

function whyWait(session: Session, check: Check, earlier: Claimed | undefined, today: string): string | undefined {
  // Later days start anyway, and the text says that the last run has no result.
  if (earlier?.status === "running" && dayOf(earlier.at) === today) return `its run of ${earlier.at.slice(11)} has no result yet`;
  return session.isBusy && check.run === "session" ? "this session is busy" : undefined;
}

const waitOn = (session: Session): NotStarted[] => (session.waiting ?? []).map((id) => ({ id, why: "checks.toml has a problem" }));

function whyNot(session: Session, file: (Parsed & { isTrusted: boolean }) | undefined, id: string, due?: Due) {
  if (!file) return "this project has no checks.toml";
  if (!file.isTrusted) return UNTRUSTED;
  if (file.problems.length) return `checks.toml has a problem: ${file.problems[0]}`;
  const check = file.checks.find((c) => c.id === id);
  if (!check) return "there is no such check";
  if (check.who === "owner") return "it is for the person, not for the agent";
  if (!runsFor(check, session.agent)) return `it is for ${check.who} only`;
  return due ? undefined : "it is not due";
}

function toStart(session: Session, check: Check, since: string, n: number, how: { by: "timer" | "person"; before?: string }): Start {
  const text = startText(check, since, { ...how, root: session.root });
  const start: Start = { id: check.id, title: check.title, occasion: since, n, text, where: check.run };
  const model = modelFor(check, session.agent);
  if (model !== undefined) start.model = model;
  return start;
}

/** A plain model name is Claude Code's; in a table, each agent has its own. */
function modelFor(check: Check, agent: string): string | undefined {
  if (typeof check.model === "string") return agent === "claude" ? check.model : undefined;
  return check.model?.[agent];
}

function nextDue(check: Check, today: string): string {
  let day = check.from !== undefined && check.from > today ? check.from : today;
  // Every rule comes round within a month.
  for (let i = 0; i < 62 && dueSince(check, day) === undefined; i++) day = dayAfter(day);
  return day;
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const dayOf = (time: string): string => time.slice(0, 10);
