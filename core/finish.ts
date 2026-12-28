// Records a finished check: a [[done]] entry at the end of checks.toml. What stands before it is never touched.
import { parse } from "./format.ts";
import type { Done } from "./format.ts";
import type { Io } from "./io.ts";

const TRIES = 3;

export async function finish(io: Io, root: string, entry: Done): Promise<void> {
  if (entry.result.trim() === "") throw new Error("the result is empty");
  const path = `${root}/checks.toml`;
  for (let i = 0; i < TRIES; i++) {
    const file = await io.read(path);
    if (!file) throw new Error(`no checks.toml in ${root}`);
    if (await io.write(path, withResult(file.text, entry), file.version)) return;
  }
  throw new Error(`checks.toml kept changing; after ${TRIES} tries nothing was written`);
}

function withResult(text: string, entry: Done): string {
  const before = parse(text);
  if (!before.checks.some((check) => check.id === entry.id)) {
    throw new Error([`no check «${entry.id}» in checks.toml`, ...before.problems].join("; "));
  }
  const gap = text.endsWith("\n") ? "\n" : "\n\n";
  const after = `${text}${gap}[[done]]\nid = "${entry.id}"\ndate = ${entry.date}\nresult = ${quote(entry.result)}\n`;
  const { problems, done } = parse(after);
  if (problems.length !== before.problems.length || done.length !== before.done.length + 1) {
    throw new Error(`cannot add the result to checks.toml: ${problems.at(-1)}`);
  }
  return after;
}

// JSON's escapes are all valid in a TOML string. TOML also wants DEL escaped, and has no half characters.
const quote = (text: string) => JSON.stringify(text.replace(/\p{Surrogate}/gu, "\ufffd")).replaceAll("\u007f", "\\u007f");
