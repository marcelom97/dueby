// The core's view of the outside, through Claude Code's plugin API.
import type { EngineInterface } from "claude-code";
import type { Io } from "../core/io.ts";
import type { Owner } from "../core/store.ts";

export async function claudeIo($: EngineInterface): Promise<Io> {
  return {
    // Always the same folder: two sessions that looked in different ones would both start a check.
    stateDir: `${await $.env.get("HOME")}/.local/state/dueby`,
    // The version is taken first: a change between the two calls then makes a later write miss, never overwrite.
    read: (path) =>
      unlessGone($, path, undefined, async () => {
        const { version } = await $.fs.stat(path);
        if (version === undefined) throw new Error(`${path} has no version`);
        return { version, text: await $.fs.read(path) };
      }),
    write: async (path, text, version) => (await $.fs.write(path, text, { ifVersion: Number(version) })).isSet,
    create: async (path, text) => (await $.fs.write(path, text, { ifVersion: 0 })).isSet,
    remove: (path) => unlessGone($, path, undefined, () => $.fs.remove(path)),
    list: (folder) => unlessGone($, folder, [], async () => (await $.fs.list(folder)).map((entry) => entry.name)),
    processStart: (pid) => processStart($, pid),
    git: (root) => gitFolder($, root),
  };
}

async function gitFolder($: EngineInterface, root: string): Promise<{ commonDir: string; prefix: string } | undefined> {
  if (!(await isInRepository($, root))) return undefined;
  const parts = ["--path-format=absolute", "--git-common-dir", "--show-toplevel", "--show-prefix"];
  const ran = await git($, root, ["rev-parse", ...parts]);
  if (/not a git repository|must be run in a work tree/.test(ran.stderr)) return undefined;
  if (ran.exitCode !== 0) throw gitError(ran.stderr);
  const [commonDir = "", top = "", prefix = ""] = ran.stdout.split("\n");
  // A folder can name any repository as its own, an unpacked archive for one. Only the repository knows its worktrees.
  const trees = await git($, root, ["worktree", "list", "--porcelain"]);
  if (trees.exitCode !== 0) throw gitError(trees.stderr);
  return trees.stdout.split("\n").includes(`worktree ${top}`) ? { commonDir, prefix } : undefined;
}

async function isInRepository($: EngineInterface, root: string): Promise<boolean> {
  for (let folder = root; folder !== ""; folder = folder.slice(0, folder.lastIndexOf("/"))) {
    if (await $.fs.exists(`${folder}/.git`)) return true;
  }
  return false;
}

function git($: EngineInterface, root: string, args: string[]) {
  return $.process.run(["git", "-C", root, ...args], { env: { LC_ALL: "C" } });
}

// Not the same as "no repository": a folder that counted as another project for a while would start a check twice.
const gitError = (stderr: string) => new Error(`git can't tell which repository this is: ${stderr.trim().replace(/\n[\s\S]*$/, "")}`);

/** The Claude Code process itself: the parent of any command it runs. */
export async function ownProcess($: EngineInterface): Promise<Owner> {
  const pid = Number((await $.process.run(["sh", "-c", "echo $PPID"])).stdout);
  const start = await processStart($, pid);
  if (start === undefined) throw new Error("cannot tell which process this session runs in");
  return { pid, start };
}

/** Now, as local `YYYY-MM-DD HH:MM`. */
export async function localTime($: EngineInterface): Promise<string> {
  const date = new Date(await $.clock.now());
  const two = (n: number) => String(n).padStart(2, "0");
  const day = [date.getFullYear(), two(date.getMonth() + 1), two(date.getDate())].join("-");
  return `${day} ${two(date.getHours())}:${two(date.getMinutes())}`;
}

// In a fixed language and time zone, so that the text stays the same when the Mac's settings change.
async function processStart($: EngineInterface, pid: number): Promise<string | undefined> {
  const ran = await $.process.run(["ps", "-o", "lstart=", "-p", String(pid)], { env: { LC_ALL: "C", TZ: "UTC" } });
  return ran.exitCode === 0 ? ran.stdout.trim() || undefined : undefined;
}

/** The call's answer, or `value` when the path does not exist, also when another session has just removed it. */
async function unlessGone<T, U>($: EngineInterface, path: string, value: U, call: () => Promise<T>): Promise<T | U> {
  try {
    return await call();
  } catch (error) {
    if (await $.fs.exists(path)) throw error;
    return value;
  }
}
