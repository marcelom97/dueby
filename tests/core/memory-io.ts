// An Io in memory. Every call gives way first, so callers that run together really interleave.
import type { Io } from "../../core/io.ts";

export type Memory = Io & {
  files: Map<string, { text: string; version: number }>;
  processes: Map<number, string>;
  repositories: Map<string, { commonDir: string; prefix: string }>;
  put(path: string, text: string): void;
  text(path: string): string | undefined;
};

export function memoryIo(): Memory {
  const files: Memory["files"] = new Map();
  const processes: Memory["processes"] = new Map();
  const repositories: Memory["repositories"] = new Map();
  let clock = 0;
  const step = () => new Promise<void>((resolve) => setImmediate(resolve));
  const put = (path: string, text: string) => void files.set(path, { text, version: ++clock });
  return {
    stateDir: "/state",
    files,
    processes,
    repositories,
    put,
    text: (path) => files.get(path)?.text,
    async read(path) {
      await step();
      const file = files.get(path);
      return file && { ...file };
    },
    async write(path, text, version) {
      await step();
      if (files.get(path)?.version !== version) return false;
      put(path, text);
      return true;
    },
    async create(path, text) {
      await step();
      if (files.has(path)) return false;
      put(path, text);
      return true;
    },
    async remove(path) {
      await step();
      files.delete(path);
    },
    async list(folder) {
      await step();
      const inside = `${folder}/`;
      return [...files.keys()].filter((path) => path.startsWith(inside)).map((path) => path.slice(inside.length));
    },
    async processStart(pid) {
      await step();
      return processes.get(pid);
    },
    async git(root) {
      await step();
      return repositories.get(root);
    },
  };
}
