# dueby

A Claude Code plugin for projects with dated and repeating checks. In a project with a `checks.toml` it shows what is
due when a session opens, offers to start it, and starts timed checks by itself while a session is open. In a project
without the file it does nothing.

## Install

At the prompt of a Claude Code session in a terminal:

    /plugin install dueby --marketplace marcelom97/dueby

Or from a shell:

    claude plugin install dueby --marketplace marcelom97/dueby

It needs:

- Claude Code 2.1.333 or later. It was built and tried with 2.1.358.
- macOS. On Linux it should work, but nobody has tried it. Windows is not supported.
- `git`, if the project is a git repository.

## A first check

Put a file named `checks.toml` in the folder where you open Claude Code:

    [[check]]
    id = "dependency-updates"      # lowercase-with-dashes, unique
    title = "Look at the dependency updates"
    who = "agent"                  # agent, claude (only Claude Code), owner (you), or both
    repeat = "weekly:mon"          # or due = 2026-12-04 for a one-off
    steps = """
    List the outdated packages and what changed in them. Update nothing without asking.
    """

Open a new session there. dueby asks whether to use the file, and after a "Yes" it shows what is due and offers to start
it. Read [Security](#security) before you say yes to a file that someone else can change.

## checks.toml

| Key | |
|---|---|
| `due` | The day a one-off check becomes due, without quotes: `2026-12-04`. |
| `repeat` | `"daily"`, `"weekly:mon"` … `"weekly:sun"`, or `"monthly:15"`. In `"monthly:5-10"` only the first day counts; the second is a note for you. |
| `from` | The first day of a repeating check. Give one to a new check with a time: without it, dueby can't tell a missed first run from a check that is new. |
| `at` | A time in quotes, such as `"19:47"`. The check then starts by itself, on the day it becomes due. It does nothing on a check for `owner`. |
| `run` | `"session"` (default) or `"subagent"`, which works in the background. |
| `model` | For `run = "subagent"`: `"sonnet"`, `"opus"`, `"haiku"` or `"fable"`. A table names one per agent: `{ claude = "sonnet" }`. |

Each check has either `due` or `repeat`. A result is an entry at the end of the same file:

    [[done]]
    id = "dependency-updates"
    date = 2026-12-28
    result = "Two small updates, nothing urgent."

It closes a one-off check for good, and a repeating one until its next day, week or month. A result for a repeating
check that isn't due yet is refused, because it would close nothing. The agent writes results with the tool
`mcp__dueby__done`, and you can with `/dueby done`. dueby only adds to the file, so your comments stay.

An old result also closes a new one-off check with the same `id`, so give each one its own.

If the file has a mistake, nothing starts, and one line says what is wrong.

## In a session

- **At the start:** the list, then the question what to start. "Not now" and Esc start nothing. A session opened with a
  prompt gets one line instead of the question.
- **At a set time:** the check starts in the first session that is idle. If all are busy, or the last thing you did was
  press Esc, it waits, one line says so, and dueby tries again every minute until midnight. A check for a sub-agent
  doesn't wait for a busy session, only for the sub-agent before it.
- **On a new day:** one line, if something became due.

| Command | |
|---|---|
| `/dueby` | The list, and what to start |
| `/dueby run <id>` | Start one due check, also one that this session already ran and that has no result |
| `/dueby done <id> <result>` | Record a result |
| `/dueby trust`, `/dueby untrust` | Let dueby use this project's file, or stop it |

## What it won't do

- **Use a file you didn't trust.** dueby asks once for each project and remembers a yes or a no; Esc is neither, so the
  next session asks again. `/dueby trust` and `/dueby untrust` change the answer.
- **Run a check twice.** Two open sessions share one record of what was started. If a session closes in the middle, that
  run is never started again by itself: the next session says it may be half done, and asks. The next day's, week's or
  month's run still starts at its time, and is told that the last one has no result.
- **Give permissions.** A step that needs your yes still needs it. A check the timer started doesn't count as your
  request.
- **Work without a session.** A check whose time passes with no session open is only listed afterwards, as missed. With
  the Mac asleep, a check starts after it wakes up, if that is the same day.
- **Ask or start anything by itself in `claude -p` or a background session (`claude --bg`).** `/dueby run` works there.
- **Look in other folders.** `checks.toml` has to be in the folder where you open Claude Code.
- **Keep two sessions apart.** Sub-agents of one session run one after another, but two sessions can each run one at the
  same time.

What was trusted and started is kept in `~/.local/state/dueby`.

## Security

**Whoever can change `checks.toml` can tell your agent what to do.** The steps in the file are sent to it as a prompt.
For a check with a time that happens by itself, also while nobody is watching.

- **Trust is for the project, not for one version of the file.** After your yes, dueby follows every later change
  without asking again, also from a `git pull`, on another branch or in another worktree.
- **dueby doesn't show you the steps.** Its questions show how many checks there are, and the list only their titles.
  Read the file yourself, before you trust it and when someone else has changed it.
- **What a check may do depends on your session.** dueby gives no permissions, but it doesn't take any away either. In
  auto mode, a check the timer started has edited files and made a commit without a permission prompt.

So say yes only where you trust everyone who can change the file, and say no in a repository you only want to look at.
After `/dueby untrust` no further check starts; one that is already running goes on.

## Development

    npm test                      # the rules in core/; needs Node 22.18 or later
    claude plugin test .          # the Claude Code part in hooks/
    claude plugin validate .

`core/` has every rule and knows nothing about Claude Code. `hooks/` is the part for Claude Code. Another agent needs
only its own small part next to it. `vendor/smol-toml` is a copy, because a plugin can't load npm packages by name.
[docs/decisions.md](docs/decisions.md) has the choices behind it and the known gaps.

## Licence

MIT, see [LICENSE](LICENSE). `vendor/smol-toml` has its own, BSD-3-Clause.
