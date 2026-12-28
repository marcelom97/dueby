/** A check for a sub-agent: the first of the queue runs, the others wait for it. */
export type Queued = {
  id: string;
  title: string;
  occasion: string;
  n: number;
  text: string;
  model?: string;
  /** The timer started it, so it is tried again when it can't start. */
  isTimed?: true;
  /** Set before the sub-agent is asked for; its id comes with the answer. */
  isStarted?: true;
  agentId?: string;
};

/** What a plugin reload must not forget. It counts only for the process that wrote it. */
export type Kept = {
  owner: { pid: number; start: string };
  /** The last time the timer looked. */
  seen: string;
  /** The timed checks that could not start yet. */
  waiting: string[];
  /** The opening question was asked, or left out on purpose. */
  hasOpened: boolean;
  /** The problem of checks.toml the person was told about. */
  toldProblem?: string;
  queue: Queued[];
};

declare module "claude-code" {
  interface PluginState {
    dueby: { kept: Shaped<Kept | null> };
  }
  interface McpToolInputs {
    mcp__dueby__done: { id: string; result: string };
  }
}
