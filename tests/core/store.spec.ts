import assert from "node:assert/strict";
import { test } from "node:test";
import { claim, isTrusted, lastOccasion, projectKey, refuse, release, runState, takeOver, trust, wasRefused } from "../../core/store.ts";
import { memoryIo } from "./memory-io.ts";

const A = { pid: 100, start: "Mon Dec 28 08:00:00 2026" };
const B = { pid: 200, start: "Mon Dec 28 09:00:00 2026" };
const DAY = "2026-12-28";
const AT = "2026-12-28 19:47";

function setup() {
  const io = memoryIo();
  io.processes.set(A.pid, A.start);
  io.processes.set(B.pid, B.start);
  return io;
}

test("worktrees of one repository are one project, other repositories are not", async () => {
  const io = setup();
  io.repositories.set("/work/app", { commonDir: "/work/app/.git", prefix: "" });
  io.repositories.set("/work/app-fix", { commonDir: "/work/app/.git", prefix: "" });
  io.repositories.set("/work/other", { commonDir: "/work/other/.git", prefix: "" });
  await trust(io, await projectKey(io, "/work/app"));
  await claim(io, await projectKey(io, "/work/app"), "x", DAY, A, AT);
  assert.equal(await isTrusted(io, await projectKey(io, "/work/app-fix")), true);
  assert.equal(await claim(io, await projectKey(io, "/work/app-fix"), "x", DAY, B, AT), "taken");
  assert.equal(await isTrusted(io, await projectKey(io, "/work/other")), false);
  assert.equal(await claim(io, await projectKey(io, "/work/other"), "x", DAY, B, AT), "mine");
});

test("two folders of one repository are two projects, the same one in both worktrees", async () => {
  const io = setup();
  io.repositories.set("/mono/a", { commonDir: "/mono/.git", prefix: "a/" });
  io.repositories.set("/mono/b", { commonDir: "/mono/.git", prefix: "b/" });
  io.repositories.set("/mono-fix/a", { commonDir: "/mono/.git", prefix: "a/" });
  await trust(io, await projectKey(io, "/mono/a"));
  assert.equal(await isTrusted(io, await projectKey(io, "/mono/b")), false);
  assert.equal(await isTrusted(io, await projectKey(io, "/mono-fix/a")), true);
});

test("a folder without git is its own project", async () => {
  const io = setup();
  await trust(io, await projectKey(io, "/notes"));
  assert.equal(await isTrusted(io, await projectKey(io, "/notes")), true);
  assert.equal(await isTrusted(io, await projectKey(io, "/notes/sub")), false);
});

test("trust can be given twice and taken back", async () => {
  const io = setup();
  await trust(io, "/p");
  await trust(io, "/p");
  assert.equal(await isTrusted(io, "/p"), true);
  await refuse(io, "/p");
  assert.equal(await isTrusted(io, "/p"), false);
  await refuse(io, "/p");
  assert.equal(await isTrusted(io, "/p"), false);
  await trust(io, "/p");
  assert.equal(await isTrusted(io, "/p"), true);
});

test("a no is remembered for its project alone, until a yes", async () => {
  const io = setup();
  assert.equal(await wasRefused(io, "/p"), false);
  await refuse(io, "/p");
  assert.deepEqual([await wasRefused(io, "/p"), await wasRefused(io, "/q")], [true, false]);
  await trust(io, "/p");
  assert.equal(await wasRefused(io, "/p"), false);
});

test("a no still counts when another session answers at the same moment", async () => {
  const io = setup();
  await trust(io, "/p");
  const write = io.write;
  io.write = async (path, text, version) => {
    io.write = write;
    io.put(path, "/p");
    return write(path, text, version);
  };
  await refuse(io, "/p");
  assert.equal(await isTrusted(io, "/p"), false);
});

test("a trust file that names another project gives no trust", async () => {
  const io = setup();
  await trust(io, "/p");
  const [path] = [...io.files.keys()];
  io.put(path, "/somewhere/else");
  assert.equal(await isTrusted(io, "/p"), false);
  await trust(io, "/p");
  assert.equal(await isTrusted(io, "/p"), true);
});

test("of many claims at the same moment exactly one is mine", async () => {
  const io = setup();
  const got = await Promise.all([A, B, A, B, A].map((owner) => claim(io, "/p", "x", DAY, owner, AT)));
  assert.deepEqual(got.toSorted(), ["mine", "taken", "taken", "taken", "taken"]);
});

test("another check, day or project has its own claim", async () => {
  const io = setup();
  assert.equal(await claim(io, "/p", "x", DAY, A, AT), "mine");
  assert.equal(await claim(io, "/p", "x-y", DAY, B, AT), "mine");
  assert.equal(await claim(io, "/q", "x", DAY, B, AT), "mine");
  assert.equal(await claim(io, "/p", "x", "2026-12-29", B, AT), "mine");
});

test("a claim whose process is gone, or whose pid is a newer process, is abandoned", async () => {
  for (const later of [undefined, "Tue Dec 29 07:00:00 2026"]) {
    const io = setup();
    await claim(io, "/p", "x", DAY, A, AT);
    if (later) io.processes.set(A.pid, later);
    else io.processes.delete(A.pid);
    assert.equal(await claim(io, "/p", "x", DAY, B, AT), "abandoned");
    assert.equal(await claim(io, "/p", "x", DAY, B, AT), "abandoned", "asking changes nothing");
    assert.deepEqual(await runState(io, "/p", "x", DAY), { status: "abandoned", at: AT, owner: A });
  }
});

test("the state of a run", async () => {
  const io = setup();
  assert.equal(await runState(io, "/p", "x", DAY), undefined);
  await claim(io, "/p", "x", DAY, A, AT);
  assert.deepEqual(await runState(io, "/p", "x", DAY), { status: "running", at: AT, owner: A });
});

test("an unreadable claim is never taken as free", async () => {
  for (const text of ["", "{", "[]", '{"pid":"100"}', "null"]) {
    const io = setup();
    await claim(io, "/p", "x", DAY, A, AT);
    const [path] = [...io.files.keys()];
    io.put(path, text);
    assert.equal(await claim(io, "/p", "x", DAY, B, AT), "abandoned", text);
  }
});

test("an abandoned run can be taken over by one session only", async () => {
  const io = setup();
  io.processes.set(300, "s");
  await claim(io, "/p", "x", DAY, { pid: 999, start: "gone" }, AT);
  const again = await Promise.all([A, B, { pid: 300, start: "s" }].map((o) => takeOver(io, "/p", "x", DAY, o, "2026-12-28 21:00")));
  assert.deepEqual(again.toSorted(), [2, undefined, undefined]);
  const run = await runState(io, "/p", "x", DAY);
  assert.equal(run?.status, "running");
  assert.equal(run?.at, "2026-12-28 21:00");
});

test("a free run can be taken over, this session's own only when asked to, one of a live session never", async () => {
  const io = setup();
  assert.equal(await takeOver(io, "/p", "x", DAY, A, AT), 1);
  assert.equal(await takeOver(io, "/p", "x", DAY, A, AT), undefined);
  assert.equal(await takeOver(io, "/p", "x", DAY, B, AT, true), undefined);
  assert.equal(await takeOver(io, "/p", "x", DAY, A, "2026-12-28 20:00", true), 2);
  await release(io, "/p", "x", DAY, 3, A);
  assert.equal((await runState(io, "/p", "x", DAY))?.at, "2026-12-28 20:00");
  await release(io, "/p", "x", DAY, 2, A);
  assert.equal((await runState(io, "/p", "x", DAY))?.at, AT);
  await release(io, "/p", "x", DAY, 1, A);
  assert.equal(await runState(io, "/p", "x", DAY), undefined);
});

test("a released claim is free again, and only its owner can release it", async () => {
  const io = setup();
  await claim(io, "/p", "x", DAY, A, AT);
  await release(io, "/p", "x", DAY, 1, B);
  assert.equal(await claim(io, "/p", "x", DAY, B, AT), "taken");
  await release(io, "/p", "x", DAY, 1, A);
  assert.equal(await claim(io, "/p", "x", DAY, B, AT), "mine");
});

test("claims of earlier days are cleaned up, those of other checks stay", async () => {
  const io = setup();
  await claim(io, "/p", "x", "2026-12-27", A, AT);
  await claim(io, "/p", "x-y", "2026-12-27", A, AT);
  await claim(io, "/p", "x", DAY, A, AT);
  assert.equal(io.files.size, 2);
  assert.equal((await runState(io, "/p", "x-y", "2026-12-27"))?.status, "running");
});

test("the last occasion of a check", async () => {
  const io = setup();
  assert.equal(await lastOccasion(io, "/p", "x"), undefined);
  await claim(io, "/p", "x-y", "2026-12-29", A, AT);
  await claim(io, "/p", "x", "2026-12-27", A, AT);
  assert.equal(await lastOccasion(io, "/p", "x"), "2026-12-27");
});
