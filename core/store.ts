// Trust and claims, kept as small files in the state folder. A claim is a file per run, `<id>@<occasion>.<n>`: creating
// a file is the one step that only one session can win, whichever agent it belongs to.
import type { Io } from "./io.ts";

/** The process a session runs in. The start time tells it from a later process with the same pid. */
export type Owner = { pid: number; start: string };
/** A run that was started. Without an owner, its claim could not be read. */
export type Run = { status: "running" | "abandoned"; at: string; owner?: Owner };

type Claim = { occasion: string; n: number; path: string };

/** The project a folder belongs to: the same for all worktrees of a repository, another one for each folder in it. */
export async function projectKey(io: Io, root: string): Promise<string> {
  const git = await io.git(root);
  if (!git) return root;
  return git.prefix ? `${git.commonDir}#${git.prefix}` : git.commonDir;
}

export async function isTrusted(io: Io, project: string): Promise<boolean> {
  return (await io.read(trustPath(io, project)))?.text === project;
}

/** Whether a person said no for this project, so that nobody asks again. */
export async function wasRefused(io: Io, project: string): Promise<boolean> {
  return (await io.read(trustPath(io, project)))?.text === refusal(project);
}

export const trust = (io: Io, project: string) => saveAnswer(io, project, project);
export const refuse = (io: Io, project: string) => saveAnswer(io, project, refusal(project));

// Not a path, so it can never pass for the trust of another project.
const refusal = (project: string) => `no ${project}`;

/** The last answer counts, also when two sessions answer at the same moment. */
async function saveAnswer(io: Io, project: string, text: string): Promise<void> {
  const path = trustPath(io, project);
  for (let tries = 0; tries < 5; tries += 1) {
    if (await io.create(path, text)) return;
    const file = await io.read(path);
    if (file?.text === text) return;
    if (file && (await io.write(path, text, file.version))) return;
  }
  throw new Error("the answer could not be saved");
}

/** The latest run of a check for this occasion; undefined when it was never started. */
export async function runState(io: Io, project: string, id: string, occasion: string): Promise<Run | undefined> {
  const latest = (await claims(io, project, id, occasion))[0];
  return latest && readRun(io, latest);
}

/** Claims a run that was never started. One caller gets "mine"; an abandoned run stays for a person to decide on. */
export async function claim(
  io: Io, project: string, id: string, occasion: string, owner: Owner, at: string,
): Promise<"mine" | "taken" | "abandoned"> {
  const run = await runState(io, project, id, occasion);
  if (run) return run.status === "running" ? "taken" : "abandoned";
  return (await createClaim(io, project, id, occasion, 1, owner, at)) ? "mine" : "taken";
}

/**
 * For a person's explicit choice: also starts an abandoned run again and, with `includeOwn`, this session's own. Answers
 * the number of the new run, or undefined when another session has the check.
 */
export async function takeOver(
  io: Io, project: string, id: string, occasion: string, owner: Owner, at: string, includeOwn = false,
): Promise<number | undefined> {
  const latest = (await claims(io, project, id, occasion))[0];
  const run = latest && (await readRun(io, latest));
  if (run?.status === "running" && !(includeOwn && isSame(run.owner, owner))) return undefined;
  const n = (latest?.n ?? 0) + 1;
  return (await createClaim(io, project, id, occasion, n, owner, at)) ? n : undefined;
}

/** Gives up one claim of this session, for a run that could not start. An earlier run of the check stays. */
export async function release(io: Io, project: string, id: string, occasion: string, n: number, owner: Owner): Promise<void> {
  const own = (await claims(io, project, id, occasion)).find((claim) => claim.n === n);
  if (own && isSame((await readRun(io, own))?.owner, owner)) await io.remove(own.path);
}

/** The newest occasion a check was started for. */
export async function lastOccasion(io: Io, project: string, id: string): Promise<string | undefined> {
  return (await claims(io, project, id))[0]?.occasion;
}

async function createClaim(
  io: Io, project: string, id: string, occasion: string, n: number, owner: Owner, at: string,
): Promise<boolean> {
  const path = `${claimFolder(io, project)}/${id}@${occasion}.${n}`;
  if (!(await io.create(path, JSON.stringify({ pid: owner.pid, start: owner.start, at, project })))) return false;
  await removeOlder(io, project, id, occasion).catch(() => {}); // The claim stands; the next one cleans up.
  return true;
}

async function removeOlder(io: Io, project: string, id: string, occasion: string): Promise<void> {
  for (const old of await claims(io, project, id)) {
    if (old.occasion < occasion) await io.remove(old.path);
  }
}

/** The claims of a check, newest first; of one occasion when it is given. */
async function claims(io: Io, project: string, id: string, occasion?: string): Promise<Claim[]> {
  const folder = claimFolder(io, project);
  const out: Claim[] = [];
  for (const name of await io.list(folder)) {
    const match = /^(.+)@(\d{4}-\d{2}-\d{2})\.(\d+)$/.exec(name);
    if (match?.[1] !== id || (occasion !== undefined && match[2] !== occasion)) continue;
    out.push({ occasion: match[2]!, n: Number(match[3]), path: `${folder}/${name}` });
  }
  return out.sort((a, b) => (a.occasion === b.occasion ? b.n - a.n : a.occasion < b.occasion ? 1 : -1));
}

/** Undefined when the claim was released meanwhile. One that can't be read counts as abandoned, never as free. */
async function readRun(io: Io, claim: Claim): Promise<Run | undefined> {
  const file = await io.read(claim.path);
  if (!file) return undefined;
  const { pid, start, at } = parseObject(file.text);
  if (typeof pid !== "number" || typeof start !== "string" || typeof at !== "string") return { status: "abandoned", at: "" };
  const isAlive = (await io.processStart(pid)) === start;
  return { status: isAlive ? "running" : "abandoned", at, owner: { pid, start } };
}

function parseObject(text: string): Record<string, unknown> {
  try {
    return Object(JSON.parse(text));
  } catch {
    return {};
  }
}

const isSame = (a: Owner | undefined, b: Owner) => a?.pid === b.pid && a.start === b.start;

const trustPath = (io: Io, project: string) => `${io.stateDir}/trust/${hash(project)}`;
const claimFolder = (io: Io, project: string) => `${io.stateDir}/claims/${hash(project)}`;

/** A short file name for a path (cyrb53). Not a secret: a trust file also holds the path it is for. */
function hash(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(16).padStart(14, "0");
}
