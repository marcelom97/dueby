// Every text the agent or the person gets to read about a check.
import type { Listed } from "./engine.ts";
import type { Check } from "./format.ts";
import { repeatRule } from "./format.ts";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function startText(
  check: Check, since: string, how: { by: "timer" | "person"; root: string; before?: string },
): string {
  const parts = [
    `dueby: do the check «${check.id}»: ${check.title} (due since ${dayText(since)}).`,
    how.by === "timer" ? "The timer started it at its set time; the person did not type this." : "The person chose to start it.",
  ];
  if (how.before !== undefined) {
    parts.push(`An earlier run, ${startedText(how.before)}, has no result, so it may be half done. Find out what was already done before you repeat a step.`);
  }
  parts.push(`Steps, from ${how.root}/checks.toml:\n${check.steps?.trim() || "None are given; the title says what to do."}`);
  if (check.run === "subagent") {
    parts.push("You run in the background and can't ask the person. When a step needs their yes or a decision, stop there, record no result, and end with the question.");
  }
  parts.push(
    `When it is finished, call the tool mcp__dueby__done with id "${check.id}" and a short result; that closes the check ${closedFor(check)}. If it isn't finished, record nothing and say what is missing.`,
    "dueby gives no permissions: a step that needs the person's yes still needs it.",
  );
  return parts.join("\n\n");
}

/** The list for the agent, without any steps. */
export function listText(agent: Listed[], person: Listed[]): string {
  return [
    "dueby: the checks due in this project. This is only the list. dueby sends a check with its steps when the person or its timer starts it; don't start one from this list on your own.",
    "When the person asks for one of these in their own words, do it with its steps from checks.toml. Once it is finished, call the tool mcp__dueby__done with its id and a short result, so that later sessions know it was done.",
    ...block("For the agent", agent),
    ...block("For the person", person),
  ].join("\n");
}

/** The same list for the person. */
export const personText = (agent: Listed[], person: Listed[]): string =>
  [...block("For the agent", agent), ...block("For you", person)].join("\n");

/** The same again, for a place that shows only single lines. */
export const personLines = (agent: Listed[], person: Listed[]): string[] => [
  ...agent.map((item) => `For the agent: ${item.id}: ${itemText(item)}`),
  ...person.map((item) => `For you: ${item.id}: ${itemText(item)}`),
];

export function headline(agent: Listed[], person: Listed[]): string {
  const count = (state: Listed["state"][]) => agent.filter((item) => state.includes(item.state)).length;
  const [ready, later, running] = [count(["due", "abandoned"]), count(["later"]), count(["running"])];
  const parts: string[] = [];
  if (ready) parts.push(`${checks(ready)} due for the agent`);
  if (person.length) parts.push(parts.length ? `${person.length} for you` : `${checks(person.length)} due for you`);
  if (!parts.length && later) parts.push(`${checks(later)} ${later === 1 ? "starts" : "start"} later today`);
  if (!parts.length && running) parts.push(`${checks(running)} started, no result yet`);
  return parts.join(", ");
}

/** One check on one line. */
export function itemText(item: Listed): string {
  const started = startedText(item.startedAt ?? "");
  const state = {
    due: item.at === undefined ? `since ${dayText(item.since)}` : `missed on ${dayText(item.since)} at ${item.at}`,
    later: `starts by itself at ${item.at}`,
    running: `${started}, no result yet`,
    abandoned: `${started}, not finished; may be half done`,
  }[item.state];
  return `${item.title} (${state})`;
}

/** How long a result closes a check. */
export function closedFor(check: Check): string {
  const every = repeatRule(check.repeat)?.every;
  return every === undefined ? "for good" : every === "day" ? "for today" : `for this ${every}`;
}

export function dayText(day: string): string {
  return `${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`;
}

/** A claim that could not be read has no time. */
export function startedText(at: string): string {
  const [day = "", time] = at.split(" ");
  return time ? `started ${dayText(day)} at ${time}` : "started earlier";
}

const block = (title: string, items: Listed[]): string[] =>
  items.length ? [`${title}:`, ...items.map((item) => `- ${item.id}: ${itemText(item)}`)] : [];

const checks = (n: number) => `${n} ${n === 1 ? "check" : "checks"}`;
