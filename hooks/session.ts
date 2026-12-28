// The project and process a hook runs in, and what a plugin reload must not forget.
import { atom, read, update } from "claude-code";
import type { EngineInterface } from "claude-code";
import { giveUp } from "../core/engine.ts";
import type { Run, Session } from "../core/engine.ts";
import type { Io } from "../core/io.ts";
import { projectKey } from "../core/store.ts";
import type { Owner } from "../core/store.ts";
import type { Kept } from "../types";
import { claudeIo, localTime, ownProcess } from "./claude-io.ts";

export type Here = { io: Io; session: Session };

const kept = atom({ plugin: "dueby", key: "kept" } as const, null, { shape: "kept-1" });
let owner: Owner | undefined;
let project: { root: string; key: string } | undefined;

/** Undefined in a project without the file, before anything else is looked up. */
export async function connect($: EngineInterface): Promise<Here | undefined> {
  const root = await $.session.root();
  if (!(await $.fs.exists(`${root}/checks.toml`))) return undefined;
  const io = await claudeIo($);
  owner ??= await ownProcess($);
  if (project?.root !== root) project = { root, key: await projectKey(io, root) };
  const { seen, waiting } = await recall($);
  return { io, session: { agent: "claude", root, project: project.key, owner, seen, waiting } };
}

/** What was kept by this process, before a plugin reload too; a resumed session starts afresh. */
export async function recall($: EngineInterface): Promise<Kept> {
  const mine = (owner ??= await ownProcess($));
  const isMine = (value: Kept | null) => value?.owner.pid === mine.pid && value.owner.start === mine.start;
  const value = await read($, kept);
  if (value && isMine(value)) return value;
  const fresh: Kept = { owner: mine, seen: await localTime($), waiting: [], hasOpened: false, queue: [] };
  // Another hook may have got here first.
  await update($, kept, (now) => (isMine(now) ? now : fresh));
  return (await read($, kept)) ?? fresh;
}

export async function keep($: EngineInterface, change: Partial<Kept> | ((value: Kept) => Partial<Kept>)): Promise<void> {
  await update($, kept, (value) => value && { ...value, ...(typeof change === "function" ? change(value) : change) });
}

/** For checks that could not start: they are free again, and the person is told. */
export async function notStarted($: EngineInterface, here: Here, starts: Run[], why: string): Promise<void> {
  for (const one of starts) {
    tell($, `«${one.id}» did not start: ${why}`);
    await giveUp(here.io, here.session, one);
  }
}

/** The same for checks the timer started: the next look tries again. */
export async function tryLater($: EngineInterface, here: Here, starts: Run[], why: string): Promise<void> {
  for (const one of starts) {
    tellWaiting($, one.id, why);
    await giveUp(here.io, here.session, one);
    await keep($, ({ waiting }) => ({ waiting: [...waiting, one.id] }));
  }
}

const toldWaiting = new Set<string>();

/** Once for each reason, not at every look. */
export function tellWaiting($: EngineInterface, id: string, why: string): void {
  const text = `«${id}» waits: ${why}`;
  if (!toldWaiting.has(text)) tell($, text);
  toldWaiting.add(text);
}

/** A notice for the person. Claude Code draws it as one line and puts the plugin's name in front. */
export function tell($: EngineInterface, text: string): void {
  $.ui.log(text.replace(/\s+/g, " "));
}

/** Lets work run on after its hook; a failure is told. */
export function detach($: EngineInterface, work: Promise<void>): void {
  work.catch((error) => tell($, `something went wrong: ${messageOf(error)}`));
}

export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
