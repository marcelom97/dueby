// What lies beneath the plugin in a test: a disk, processes, a clock and a person, all in memory.
import { mock } from "claude-code/testing";
import type { AgentInfo, AgentSpawnInput, On, SessionState } from "claude-code";
import type { Engine } from "claude-code/testing";
import type { Io } from "../core/io.ts";
import { refuse, trust } from "../core/store.ts";

export const ROOT = "/p";
export const FILE = `${ROOT}/checks.toml`;
export const at = (time: string) => new Date(`${time.replace(" ", "T")}:00`).getTime();

type Options = { now: string; file?: string; env?: Record<string, string>; trusted?: boolean; answers?: (string | Error | Promise<string>)[] };

export function world(on: On, options: Options) {
  const files = new Map<string, { text: string; version: number }>();
  let version = 0;
  const put = (path: string, text: string) => void files.set(path, { text, version: ++version });
  const missing = { deny: "ENOENT" };
  const fails = (call: string, path: string) => world.broken?.test(`${call} ${path}`) && { deny: "disk error" };

  const asked: { question: string; options: string[]; isMulti: boolean }[] = [];
  const answers = [...(options.answers ?? [])];
  const prompts: string[] = [];
  const logs: string[] = [];
  const tools: string[] = [];
  const spawned: AgentSpawnInput[] = [];
  const world = {
    files, put, asked, answers, prompts, logs, tools, spawned,
    text: () => files.get(FILE)?.text ?? "",
    clock: mock.clock(on, { now: at(options.now) }),
    session: mock.session(on),
    /** What a submitted prompt is answered with. */
    drop: undefined as string | undefined,
    /** What the session is doing. */
    state: { status: "idle" } as SessionState,
    /** File calls that fail, matched against `<call> <path>`. */
    broken: undefined as RegExp | undefined,
    /** What git answers, by its first argument. */
    git: {} as Record<string, { exitCode: number; stdout: string; stderr?: string }>,
    /** Why the next sub-agent can't start. */
    noAgent: undefined as string | undefined,
    /** Where each sub-agent stands; one that isn't here is gone. */
    agents: new Map<string, { description: string; status: AgentInfo["status"] }>(),
    context: () =>
      world.session.appended().map((row) => JSON.stringify(row.message.content)).join("\n"),
  };
  if (options.file !== undefined) put(FILE, options.file);

  mock.env(on, { HOME: "/home/me", XDG_STATE_HOME: "/somewhere/else", ...options.env });
  on("session.root", () => ({ value: ROOT }));
  on("session.info", () => ({ value: { transcriptPath: "", state: world.state } }));
  on("session.start", (_, e) => ({ cwd: e.cwd }));
  on("command.register", (_, e) => ({ value: { command: e.name } }));
  on("tool.register", (_, e) => {
    tools.push(e.name);
    return { value: { tool: `mcp__dueby__${e.name}` } };
  });
  on("ui.log", (_, e) => {
    // Drawn as one line with the plugin's name in front.
    if (e.to !== "debug") logs.push(/\n|^dueby/.test(e.text) ? `BADLY DRAWN: ${e.text}` : e.text);
    return { value: undefined };
  });
  on("prompt.submit", (_, e) => {
    if (e.origin.kind === "plugin") prompts.push(e.text);
    return world.drop === undefined ? { text: e.text } : { drop: world.drop };
  });
  on("tool.call", { tool: "AskUserQuestion" }, async (_, e) => {
    const question = e.questions[0]!;
    asked.push({
      question: question.question,
      options: question.options.map((o) => o.label),
      isMulti: question.multiSelect === true,
    });
    const answer = (await answers.shift()) ?? new Error("dismissed");
    if (answer instanceof Error) return { deny: answer.message };
    return { result: { questions: e.questions, answers: { [question.question]: answer } } };
  });

  on("agent.spawn", (_, e) => {
    if (world.noAgent !== undefined) return { deny: world.noAgent };
    spawned.push(e);
    const agentId = `agent-${spawned.length}`;
    world.agents.set(agentId, { description: e.description, status: "running" });
    return { model: e.model ?? "opus" };
  });
  on("agent.report", (_, e) => ({ text: e.text }));
  on("agent.list", () => ({
    value: [...world.agents].map(([id, agent]) => ({ id, ...agent }) as AgentInfo),
  }));

  on("process.run", (_, e) => {
    const line = e.argv.join(" ");
    const done = (stdout: string, exitCode = 0) =>
      ({ value: { exitCode, stdout, stderr: "", isStdoutTruncated: false, isStderrTruncated: false } });
    if (line.includes("$PPID")) return done("100\n");
    if (line.startsWith("ps ")) return line.endsWith(" 100") ? done("Mon Dec 28 07:00:00 2026    \n") : done("", 1);
    const ran = world.git[e.argv[3] ?? ""];
    return ran ? { value: { ...done(ran.stdout, ran.exitCode).value, stderr: ran.stderr ?? "" } } : done("", 128);
  });
  on("fs.exists", (_, e) => ({
    value: files.has(e.path) || [...files.keys()].some((path) => path.startsWith(`${e.path}/`)),
  }));
  on("fs.stat", (_, e) => {
    const failed = fails("stat", e.path);
    if (failed) return failed;
    const file = files.get(e.path);
    if (!file) return missing;
    return { value: { kind: "file", size: file.text.length, mtimeMs: 0, isLink: false, version: file.version } };
  });
  on("fs.read", (_, e) => {
    const failed = fails("read", e.path);
    if (failed) return failed;
    const file = files.get(e.path);
    if (!file) return missing;
    return { value: file.text };
  });
  on("fs.write", (_, e) => {
    const failed = fails("write", e.path);
    if (failed) return failed;
    const current = files.get(e.path)?.version ?? 0;
    if (e.ifVersion !== undefined && e.ifVersion !== current) return { value: { isSet: false, version: current } };
    put(e.path, e.text);
    return { value: { isSet: true, version } };
  });
  on("fs.remove", (_, e) => {
    const failed = fails("remove", e.path);
    if (failed) return failed;
    if (!files.delete(e.path)) return missing;
    return { value: undefined };
  });
  on("fs.list", (_, e) => {
    const failed = fails("list", e.path);
    if (failed) return failed;
    const inside = `${e.path}/`;
    const names = [...files.keys()].filter((path) => path.startsWith(inside)).map((path) => path.slice(inside.length));
    if (names.length === 0) return missing;
    return { value: names.map((name) => ({ name, kind: "file" as const, size: 1, mtimeMs: 0, isLink: false })) };
  });
  return world;
}

export const check = (id: string, lines: string, who = "claude") =>
  `[[check]]\nid = "${id}"\ntitle = "Title of ${id}"\nwho = "${who}"\n${lines}\nsteps = "Steps of ${id}."\n\n`;
export const TWO = check("a", "due = 2026-12-04") + check("b", "due = 2026-12-05");
export const PERSON = check("call", "due = 2026-12-01", "owner");
export const EVENING = check("evening", 'repeat = "daily"\nat = "19:47"');
export const MORNING = "2026-12-28 10:00";
export const MINUTE = 60_000;

type World = ReturnType<typeof world>;

export async function openSession($: Engine, w: World, isInteractive = true) {
  await $.session.start({ cwd: ROOT, surface: isInteractive ? "terminal" : null, isInteractive });
  await w.clock.advance(5000);
}
export const type = ($: Engine, text: string) => $.prompt.submit({ text, wait: false, origin: { kind: "composer" } });
export const command = async ($: Engine, w: World, args: string, kind = "composer") => {
  const ran = await $.command.run({
    command: "dueby", args, origin: { kind, name: "other" }, presentation: { isFullscreen: false, columns: 80 },
  } as never);
  await w.clock.advance(10);
  return ran.text ?? "";
};
export const record = ($: Engine, id: string, result: string) => $.tool.run({ tool: "mcp__dueby__done", id, result } as never);
/** Answers for the project, as another session would. */
export const trusted = (_: Engine, w: World) => trust(elsewhere(w), ROOT);
export const refused = (_: Engine, w: World) => refuse(elsewhere(w), ROOT);
const elsewhere = (w: World) => {
  const create = async (path: string, text: string) => {
    w.put(path, text);
    return true;
  };
  return { stateDir: "/home/me/.local/state/dueby", create } as unknown as Io;
};
