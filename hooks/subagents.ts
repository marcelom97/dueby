// Checks that run in a sub-agent: one after another, because they share the project's files.
import type { EngineInterface } from "claude-code";
import { progress } from "../core/engine.ts";
import type { Start } from "../core/engine.ts";
import type { Queued } from "../types";
import { connect, detach, keep, messageOf, notStarted, recall, tell, tryLater } from "./session.ts";

/** This load of the plugin is asking for a sub-agent right now. */
let isStarting = false;
/** The sub-agent that had ended at the last look, with no report until then. */
let endedId: string | undefined;

export async function enqueue($: EngineInterface, starts: Start[], isTimed: boolean): Promise<void> {
  if (starts.length === 0) return;
  const added = starts.map(({ where: _, ...one }): Queued => (isTimed ? { ...one, isTimed } : one));
  await keep($, ({ queue }) => ({ queue: [...queue, ...added] }));
  later($);
}

/** After a plugin reload. A check whose start was cut off by it may be running: it is not started again by itself. */
export async function resumeQueue($: EngineInterface): Promise<void> {
  if (isStarting || !(await connect($))) return;
  await keep($, ({ queue }) => ({ queue: queue.filter((one) => !one.isStarted || one.agentId !== undefined) }));
  later($);
}

/** For a sub-agent that ended while its report never came: seen on two looks in a row, the next one may start. */
export async function watchQueue($: EngineInterface): Promise<void> {
  const [first] = (await recall($)).queue;
  if (first && !first.isStarted) later($);
  const agentId = first?.agentId;
  if (agentId === undefined) return;
  const status = (await $.agent.list()).find((agent) => agent.id === agentId)?.status;
  const hasEnded = status === undefined || status === "completed" || status === "failed" || status === "killed";
  if (hasEnded && endedId === agentId) await reported($, agentId, "completed", "");
  endedId = hasEnded ? agentId : undefined;
}

/** Tells the person how the check ended, and answers the report as the session should read it. */
export async function reported($: EngineInterface, agentId: string, status: string, text: string): Promise<string> {
  let one: Queued | undefined;
  await keep($, ({ queue }) => {
    one = queue.find((queued) => queued.agentId === agentId);
    return { queue: queue.filter((queued) => queued.agentId !== agentId) };
  });
  if (!one) return text;
  later($);
  const ended = { failed: "failed", stopped: "was stopped" }[status] ?? "ended";
  let result: string | undefined;
  try {
    const here = await connect($);
    result = here && (await progress(here.io, here.session, one)).result;
  } catch (error) {
    tell($, `«${one.id}» ${ended}, but its result can't be read: ${messageOf(error)}`);
    return `dueby started this sub-agent for the check «${one.id}»: ${one.title}.\n\n${text}`;
  }
  tell($, result === undefined ? `«${one.id}» ${ended} without a result, so it stays open.` : `«${one.id}» is done: ${result}`);
  const state = result === undefined
    ? `It ${ended} without a result, so the check is still open. If the report has a question, ask the person.`
    : "Its result is recorded, so there is nothing left to do for it.";
  return `dueby started this sub-agent for the check «${one.id}»: ${one.title}. ${state}\n\n${text}`;
}

/** Outside the hook that led here, which would otherwise count as the sub-agent's parent. */
function later($: EngineInterface): void {
  $.clock.after(1, () => detach($, startNext($)));
}

async function startNext($: EngineInterface): Promise<void> {
  if (isStarting) return;
  isStarting = true;
  try {
    for (;;) {
      const next = (await recall($)).queue[0];
      if (!next || next.isStarted) return;
      const why = await startOne($, next);
      if (why === undefined) return tell($, `«${next.id}» started in a sub-agent.`);
      await keep($, ({ queue }) => ({ queue: queue.slice(1) }));
      const here = await connect($);
      if (here && next.isTimed) await tryLater($, here, [next], why);
      else if (here) await notStarted($, here, [next], why);
    }
  } finally {
    isStarting = false;
  }
}

/** Answers why it did not start, if it didn't. */
async function startOne($: EngineInterface, next: Queued): Promise<string | undefined> {
  try {
    const here = await connect($);
    if (!here || !(await progress(here.io, here.session, next)).isOpen) return "it is no longer open";
    await keep($, ({ queue: [first, ...rest] }) => ({ queue: first ? [{ ...first, isStarted: true }, ...rest] : rest }));
    const what = { prompt: next.text, description: `dueby: ${next.id}` };
    const started = await $.agent.spawn(next.model === undefined ? what : { ...what, model: next.model });
    if (started.deny !== undefined) return started.deny;
    // Without an id another plugin answered, and as a rule nothing runs; the list has the last word. The test kit never
    // gives an id either.
    const agentId = started.agentId ?? (await $.agent.list()).findLast((agent) => agent.description === what.description)?.id;
    if (agentId === undefined) return "another plugin took its place";
    await keep($, ({ queue: [first, ...rest] }) => ({ queue: first ? [{ ...first, agentId }, ...rest] : rest }));
    return undefined;
  } catch (error) {
    return messageOf(error);
  }
}
