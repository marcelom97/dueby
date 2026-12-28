// What the core needs from the outside. Each agent's adapter fills this in.
export type Version = number | string;

export type Io = {
  /** The folder for trust and claims, readable by the user only. */
  stateDir: string;
  /** The text and the version it had just before it was read; undefined when there is no such file. */
  read(path: string): Promise<{ text: string; version: Version } | undefined>;
  /** Writes only while the file still has that version. False, and nothing written, when it changed. */
  write(path: string, text: string, version: Version): Promise<boolean>;
  /** Creates the file with its folders. True for one caller only, whichever agent or process asks. */
  create(path: string, text: string): Promise<boolean>;
  /** Removes the file; a missing one is fine. */
  remove(path: string): Promise<void>;
  /** The names in a folder; empty when there is no such folder. */
  list(folder: string): Promise<string[]>;
  /** When a process started, as text that stays the same while it lives; undefined when it is gone. */
  processStart(pid: number): Promise<string | undefined>;
  /** The git folder all worktrees share, and the path of `root` inside the worktree; undefined without git. */
  git(root: string): Promise<{ commonDir: string; prefix: string } | undefined>;
};
