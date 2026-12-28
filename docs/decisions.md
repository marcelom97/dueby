# Decisions and known gaps

Choices made while building dueby. Each one ends with what it costs if it is wrong.

## File format

- `repeat = "daily"` exists because a result closes a one-off check for good. Work that comes back every evening must
  say so. If wrong: one unused rule.
- While the file has a problem, nothing starts, not even the checks without one. If wrong: a small mistake stops
  everything until it is fixed.
- A problem is told on the second look in a row, a minute later, because a file caught in the middle of a write is no
  problem. If wrong: the notice comes a minute late.

## Trust and claims

- Trust belongs to the repository, not to one version of the file. If wrong: steps nobody read. The README says so.
- A "No" is remembered like a "Yes", and `/dueby trust` turns it around. Esc is no answer. If wrong: one command to
  type.
- A check has one occasion for each day it becomes due, and a timed one-off starts by itself only once. Otherwise one
  that stopped half-way would run again the next day. If wrong: it is listed instead of started.
- A claim is one file per run, because creating a file is the only step that only one session can win. If wrong: a few
  more small files.
- Two folders of one repository that each have a `checks.toml` are separate projects. If wrong: one more question.
- Only a person's own command can trust a project, not another plugin's or a schedule's. `claude -p "/dueby trust"`
  works, because whoever can run it can also write the trust file. If wrong: a script could trust a project.

## What starts, and when

- "Not now" and "No" are the first options, because Enter on an empty prompt box picks the first. If wrong: one more
  key.
- A timed check whose time is still to come is not part of "Start all". Otherwise a session opened at 10:00 would start
  the evening's check. If wrong: `/dueby run <id>` starts it early.
- A timed check starts by itself only on the day it becomes due. A missed one is listed. If wrong: one key to start it.
- A check that can't start yet (busy session, after Esc, a disk error) is tried again every minute until midnight and
  told once for each reason. If wrong: it starts later than expected.
- A missed or half-done run can still be done the next day, and that day's own run still starts at its time. If wrong:
  one run too many, seen by the person who chose it.
- A result belongs to the run that was started: one from 23:50 that ends at 00:10 doesn't close the next day's. If
  wrong: a result dated a day early.
- A new repeating check with a time and without `from` is not shown as missed the day before, because the file can't
  tell. If wrong: its first missed run is not listed.
- "Start all" never starts a run of the same session again; `/dueby run <id>` does. If wrong: one command to type.

## In Claude Code

- `/dueby run` counts as the person's own turn where Claude Code can tell that a person typed it, and as the plugin's
  otherwise. If wrong: such a turn has fewer permissions.
- The tool that records a result goes through the normal permission check. If wrong: outside auto mode it asks once.
- Background sessions (`claude --bg`) are recognised by `CLAUDE_CODE_SESSION_KIND`, which Claude Code sets but doesn't
  document. If wrong: after an update a timed check could start in one, still only once.
- Sub-agents of one session run one after another, but two sessions can each run one. If wrong: both edit the same
  files.
- dueby labels a sub-agent's report and doesn't summarise it. If wrong: a long report stays long.

## Known gaps

- Nobody has tried it on Linux. `ps` must know `lstart`, which Alpine's doesn't.
- A monthly check that isn't done by the end of its month is no longer listed on the 1st.
- If `checks.toml` lacks a check at its minute, on another branch for example, that day's start is lost. The check is
  listed as missed the next day.
- An impossible date such as 2026-02-30 in a comment or in steps stops the whole file, with a message.
- A wrong model name is found only when the check starts.
- Checks that wait for a sub-agent are listed as started.
- A `checks.toml` that is a link can be read, but results can't be written; the tool says so.
- A write that fails half-way could leave `checks.toml` cut off; git has the old text.
- Control characters in a trusted title are not filtered.
- An editor that saves in the same milliseconds as dueby can lose one of the two changes.
- After the clock is set back a day, a check may wait a day.
- Claim files of finished one-off checks stay, about 150 bytes each.
