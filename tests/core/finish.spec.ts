import assert from "node:assert/strict";
import { test } from "node:test";
import { finish } from "../../core/finish.ts";
import { parse } from "../../core/format.ts";
import { memoryIo } from "./memory-io.ts";

const FILE = "/p/checks.toml";
const CHECK = `# Σχόλιο που μένει
[[check]]
id = "x"   # keep me
title = "X"
who = "claude"
due = 2026-12-04
`;
const entry = { id: "x", date: "2026-12-28", result: "ok" };

function setup(text: string) {
  const io = memoryIo();
  io.put(FILE, text);
  return io;
}

test("the result is added at the end and everything before it stays", async () => {
  for (const text of [CHECK, CHECK.trimEnd(), `${CHECK}\n\n`, CHECK.replaceAll("\n", "\r\n")]) {
    const io = setup(text);
    await finish(io, "/p", entry);
    const after = io.text(FILE)!;
    assert.ok(after.startsWith(text));
    assert.deepEqual(parse(after).problems, []);
    assert.deepEqual(parse(after).done, [entry]);
  }
});

test("any text reads back the same", async () => {
  const results = [
    'He said "done"',
    "C:\\new\\table",
    "line one\nline two\r\nline three",
    '"""',
    "'''",
    "Έγινε: 61,10 € «καλά» 🎉",
    "tab\tand \u0000 \u001b \u007f \u0085 \u2028",
    "ends with a backslash \\",
    "# not a comment",
  ];
  const io = setup(CHECK);
  for (const result of results) await finish(io, "/p", { ...entry, result });
  const parsed = parse(io.text(FILE)!);
  assert.deepEqual(parsed.problems, []);
  assert.deepEqual(parsed.done.map((d) => d.result), results);
});

test("half a character becomes a replacement mark, not a broken file", async () => {
  const io = setup(CHECK);
  await finish(io, "/p", { ...entry, result: "cut \ud83c" });
  assert.deepEqual(parse(io.text(FILE)!).done[0].result, "cut \ufffd");
});

test("edits made in between are kept", async () => {
  for (const edits of [1, 2]) {
    const io = setup(CHECK);
    const read = io.read;
    let made = 0;
    io.read = async (path) => {
      const file = await read(path);
      if (made < edits) io.put(FILE, `${io.text(FILE)}# edit ${++made}\n`);
      return file;
    };
    await finish(io, "/p", entry);
    for (let i = 1; i <= edits; i++) assert.ok(io.text(FILE)!.includes(`# edit ${i}\n`), `edit ${i} of ${edits}`);
    assert.deepEqual(parse(io.text(FILE)!).done, [entry]);
  }
});

test("two results at the same moment are both kept", async () => {
  const io = setup(CHECK);
  await Promise.all([finish(io, "/p", { ...entry, result: "one" }), finish(io, "/p", { ...entry, result: "two" })]);
  assert.deepEqual(parse(io.text(FILE)!).done.map((d) => d.result).toSorted(), ["one", "two"]);
});

test("after three tries on a file that keeps changing it gives up and writes nothing", async () => {
  const io = setup(CHECK);
  let tries = 0;
  io.write = async () => (tries++, false);
  await assert.rejects(finish(io, "/p", entry), /kept changing/);
  assert.equal(tries, 3);
  assert.equal(io.text(FILE), CHECK);
});

test("it refuses what would not count, and writes nothing", async () => {
  const cases: [string, Partial<typeof entry>, RegExp][] = [
    [CHECK, { id: "nope" }, /no check «nope»/],
    [CHECK, { result: "  " }, /result is empty/],
    ["[[check]\n", {}, /not valid TOML/],
    [`done = []\n${CHECK}`, {}, /cannot add/],
  ];
  for (const [text, change, expected] of cases) {
    const io = setup(text);
    await assert.rejects(finish(io, "/p", { ...entry, ...change }), expected);
    assert.equal(io.text(FILE), text);
  }
  await assert.rejects(finish(memoryIo(), "/p", entry), /no checks\.toml/);
});

test("a problem elsewhere in the file does not stop a result", async () => {
  const io = setup(`${CHECK}\n[[check]]\nid = "other"\ntitle = "O"\nwho = "nobody"\ndue = 2026-12-04\n`);
  await finish(io, "/p", entry);
  assert.deepEqual(parse(io.text(FILE)!).done, [entry]);
});
