// The Claude Code adapter: reads the clock, asks, shows and sends. Every decision is the core's.
import type { EngineInterface, Register } from "claude-code";
import { open, record, start, tick } from "../core/engine.ts";
import type { Listed, Lists, Start } from "../core/engine.ts";
import { isTrusted, refuse, trust } from "../core/store.ts";
import { headline, listText, personLines, personText } from "../core/text.ts";
import { localTime } from "./claude-io.ts";
import { connect, detach, keep, messageOf, notStarted, recall, tell, tellWaiting, tryLater } from "./session.ts";
import type { Here } from "./session.ts";
import { enqueue, reported, resumeQueue, watchQueue } from "./subagents.ts";

const MINUTE = 60_000;
/** Time for a prompt given on the command line to arrive; with one, there is no question. */
const PROMPT_WAIT = 1500;
const MAX_OPTIONS = 4;
const PERSON = ["composer", "bridge", "sdk"];
const USAGE = [
  "/dueby                      the list, and what to start",
  "/dueby run <id>             start one check",
  "/dueby done <id> <result>   record a result",
  "/dueby trust                let dueby use this project's checks.toml",
  "/dueby untrust              stop using it",
].join("\n");

/** What this load of the plugin knows. A reload starts it over; `kept` is what stays. */
const live: {
  timer?: { cancel: () => void };
  /** A person is there to ask. */
  isWatched: boolean;
  isLooking: boolean;
  /** A question of dueby is on the screen. */
  isAsking: boolean;
  hasTool: boolean;
  hasPrompt: boolean;
  lastProblem?: string;
} = { isWatched: false, isLooking: false, isAsking: false, hasTool: false, hasPrompt: false };

export const register: Register = (on) => {
  on("session.start", async ($, e, next) => {
    // A background session (`claude --bg`) counts as interactive, but as a rule nobody watches it.
    live.isWatched = e.isInteractive && (await $.env.get("CLAUDE_CODE_SESSION_KIND")) !== "bg";
    await $.command.register({
      name: "dueby",
      description: "Show this project's due checks and start them",
      argumentHint: "[run <id> | done <id> <result> | trust | untrust]",
      immediate: true,
    });
    if (live.isWatched) {
      // First of all, so that nothing that fails below can leave the session without it.
      live.timer?.cancel();
      live.timer = $.clock.every(MINUTE, () => detach($, look($)));
    }
    try {
      const here = await connect($);
      if (here) await offerTool($, here);
      if (live.isWatched) detach($, resumeQueue($));
      if (live.isWatched) detach($, opening($));
    } catch (error) {
      tell($, cannotLook(error));
    }
    return next(e);
  });

  on("prompt.submit", (_, e, next) => {
    if (e.origin.kind !== "plugin") live.hasPrompt = true;
    return next(e);
  });

  on("agent.report", async ($, e, next) => {
    const result = await next(e);
    return result.text === undefined ? result : { ...result, text: await reported($, e.agentId, e.status, result.text) };
  });

  on("command.run", { command: "dueby" }, async ($, e) => {
    try {
      return { text: await command($, e.args.trim(), PERSON.includes(e.origin.kind)) };
    } catch (error) {
      return { text: messageOf(error) };
    }
  });

  on("tool.run", { tool: "mcp__dueby__done" }, async ($, { id, result }) => {
    try {
      const here = await connect($);
      if (!here) return { deny: "this project has no checks.toml" };
      return { result: await record(here.io, here.session, String(id ?? ""), String(result ?? ""), await localTime($)) };
    } catch (error) {
      return { deny: messageOf(error) };
    }
  });
};

/** Registers the tool in a trusted project, once. Trust and the file may come while the session is open. */
async function offerTool($: EngineInterface, { io, session }: Here): Promise<void> {
  if (live.hasTool || !(await isTrusted(io, session.project))) return;
  await $.tool.register({
    name: "done",
    title: "dueby done",
    description:
      "Records the result of a finished check from this project's checks.toml, which closes it. Call it once, only when the check is really finished.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "The check's id" },
        result: { type: "string", description: "What came out of it, in a sentence or two" },
      },
      required: ["id", "result"],
    },
    isDeferred: false,
  });
  live.hasTool = true;
}

async function opening($: EngineInterface): Promise<void> {
  let here = await connect($);
  if (!here || (await recall($)).hasOpened) return;
  await keep($, { hasOpened: true });
  await $.clock.sleep(PROMPT_WAIT);
  let found = await open(here.io, here.session, await localTime($));
  if (found.kind === "untrusted") {
    if (found.wasRefused) return;
    const what = found.checks ? `${found.checks} dated ${found.checks === 1 ? "check" : "checks"}` : "a checks.toml";
    if (live.hasPrompt) return tell($, `this project has ${what}. /dueby trust lets dueby use ${found.checks === 1 ? "it" : "them"}.`);
    const answer = await ask($, `This project has ${what}. Let dueby use ${found.checks > 1 ? "them" : "it"}?`, ["No", "Yes"]);
    if (answer === "No") {
      await refuse(here.io, here.session.project);
      tell($, "won't ask again in this project. /dueby trust turns it on.");
    }
    if (answer !== "Yes") return;
    await trust(here.io, here.session.project);
    await offerTool($, here);
    found = await open(here.io, here.session, await localTime($));
  }
  if (found.kind === "problem") return tellProblem($, badFile(found.problem));
  if (found.kind !== "list") return;
  await $.session.append({ message: { type: "user", content: [{ type: "text", text: listText(found.agent, found.person) }] } });
  if (live.hasPrompt) return tell($, `${headline(found.agent, found.person)}. /dueby shows them.`);
  for (const line of personLines(found.agent, found.person)) tell($, line);
  await offerStart($, found);
}

async function look($: EngineInterface): Promise<void> {
  if (live.isLooking) return;
  live.isLooking = true;
  try {
    const problem = await startDue($).catch(cannotLook);
    // Told on the second look in a row: a file caught in the middle of a write is no problem.
    if (problem !== undefined && problem === live.lastProblem) await tellProblem($, problem);
    if (problem === undefined && live.lastProblem !== undefined) await keep($, { toldProblem: undefined });
    live.lastProblem = problem;
  } finally {
    live.isLooking = false;
  }
}

/** Answers what kept it from looking, if anything did. */
async function startDue($: EngineInterface): Promise<string | undefined> {
  const here = await connect($);
  if (!here) return undefined;
  await offerTool($, here);
  await watchQueue($);
  const result = await tick(here.io, { ...here.session, isBusy: await isBusy($) }, await localTime($));
  await keep($, { seen: result.seen, waiting: result.waiting.map(({ id }) => id) });
  if (result.problem !== undefined) return badFile(result.problem);
  for (const { id, why } of result.waiting) tellWaiting($, id, why);
  if (result.news) tell($, `${headline(result.news.agent, result.news.person)}. /dueby shows them.`);
  if (result.starts.length) detach($, send($, here, result.starts, { isTimed: true }));
  return undefined;
}

/** Whether a prompt would have to wait. A question of dueby that nobody answered doesn't count. */
async function isBusy($: EngineInterface): Promise<boolean> {
  const { state } = await $.session.info();
  if (state === undefined || state.status === "idle") return false;
  return !(live.isAsking && state.status === "waiting" && state.waitingFor !== "permission prompt");
}

async function command($: EngineInterface, args: string, isPerson: boolean): Promise<string> {
  const here = await connect($);
  if (!here) return "This project has no checks.toml, so dueby has nothing to do here.";
  const { io, session } = here;
  const [verb, id] = args.split(/\s+/);
  const result = /^done\s+\S+\s+(\S[\s\S]*)$/.exec(args)?.[1];
  if (verb === "done" && id && result) return record(io, session, id, result, await localTime($));
  if (verb === "run" && id) {
    const started = await start(io, session, [id], await localTime($), { again: true });
    if (started.starts.length === 0) return `«${id}» did not start: ${started.refused[0]?.why}.`;
    // Inside a command only a prompt that is provably the person's is taken. A command from a phone, say, is not, so its
    // prompt goes out right after the command.
    const isForSession = started.starts[0]?.where === "session";
    if (!isForSession || (await submit($, started.starts, `Typed /dueby run ${id}`)) !== undefined) {
      $.clock.after(1, () => detach($, send($, here, started.starts, {})));
    }
    return `Starting «${id}».`;
  }
  if (args === "untrust") {
    await refuse(io, session.project);
    return "This project's checks.toml is no longer used. /dueby trust turns it on again.";
  }
  if (args === "trust") {
    if (!isPerson) return "Only a person can trust a project.";
    await trust(io, session.project);
    await offerTool($, here);
  } else if (args !== "") {
    return USAGE;
  }
  const found = await open(io, session, await localTime($));
  if (found.kind === "untrusted") return "This project's checks.toml isn't trusted yet. /dueby trust lets dueby use it.";
  if (found.kind === "problem") return badFile(found.problem);
  if (found.kind === "silent") return "Nothing is due.";
  if (live.isWatched) detach($, offerStart($, found));
  return `${headline(found.agent, found.person)}\n${personText(found.agent, found.person)}`;
}

/** Asks what to start. The question is outside the hook that led here, so nothing waits for the answer. */
async function offerStart($: EngineInterface, { agent, person }: Lists): Promise<void> {
  const ready = agent.filter((item) => item.state === "due" || item.state === "abandoned");
  if (ready.length === 0) return;
  const options = ready.length === 1 ? ["Not now", "Start"] : ["Not now", "Start all", "Choose"];
  const answer = await ask($, `${headline(agent, person)}. Start now?`, options);
  if (!answer || !options.includes(answer) || answer === "Not now") return;
  const ids = answer === "Choose" ? await choose($, ready) : ready.map((item) => item.id);
  const here = ids.length ? await connect($) : undefined;
  if (!here) return;
  const started = await start(here.io, here.session, ids, await localTime($));
  for (const { id, why } of started.refused) tell($, `«${id}» did not start: ${why}`);
  await send($, here, started.starts, { consent: `Chose «${answer}» when dueby asked` });
}

async function choose($: EngineInterface, ready: Listed[]): Promise<string[]> {
  const groups = inGroups(ready.map((item) => item.id));
  const chosen: string[] = [];
  for (const [i, ids] of groups.entries()) {
    const count = groups.length > 1 ? ` (${i + 1} of ${groups.length}; Esc for none of these)` : "";
    const answer = await ask($, `Which checks should start?${count}`, ids, true);
    chosen.push(...(answer ?? "").split(",").map((id) => id.trim()).filter((id) => ids.includes(id)));
  }
  return chosen;
}

/** Sends checks to where they run: a sub-agent, or the session, as one prompt. */
async function send($: EngineInterface, here: Here, all: Start[], how: { consent?: string; isTimed?: true }): Promise<void> {
  await enqueue($, all.filter((one) => one.where === "subagent"), how.isTimed === true);
  const starts = all.filter((one) => one.where === "session");
  if (starts.length === 0) return;
  const why = await submit($, starts, how.consent);
  if (why === undefined) return;
  if (how.isTimed) await tryLater($, here, starts, why);
  else await notStarted($, here, starts, why);
}

/** With `consent`, in a turn that counts as the person's. Answers why it was refused, if it was. */
async function submit($: EngineInterface, starts: Start[], consent?: string): Promise<string | undefined> {
  const text = starts.map((one) => one.text).join("\n\n---\n\n");
  try {
    const sent = await $.prompt.submit(consent === undefined ? { text } : { text, consent });
    return "drop" in sent ? sent.drop : undefined;
  } catch (error) {
    return messageOf(error);
  }
}

async function tellProblem($: EngineInterface, problem: string): Promise<void> {
  if ((await recall($)).toldProblem === problem) return;
  await keep($, { toldProblem: problem });
  tell($, problem);
}

/** The answer, or undefined when the question was dismissed. */
async function ask($: EngineInterface, question: string, options: string[], isMulti = false): Promise<string | undefined> {
  live.isAsking = true;
  try {
    return await $.ui.ask(question, isMulti ? { header: "dueby", options, multiSelect: true } : { header: "dueby", options });
  } catch {
    return undefined;
  } finally {
    live.isAsking = false;
  }
}

const badFile = (problem: string) => `checks.toml has a problem, so nothing starts: ${problem}`;
const cannotLook = (error: unknown) => `can't look for due checks: ${messageOf(error)}`;

/** Groups of two to four, the most a question takes. */
function inGroups(ids: string[]): string[][] {
  const groups: string[][] = [];
  for (let i = 0; i < ids.length; i += MAX_OPTIONS) groups.push(ids.slice(i, i + MAX_OPTIONS));
  const last = groups.at(-1);
  const before = groups.at(-2);
  if (last?.length === 1 && before) last.unshift(before.pop()!);
  return groups;
}
