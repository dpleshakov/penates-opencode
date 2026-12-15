---
description: Make this pane the lead of the peer room — the peer pane's agent becomes the worker
---

You are the lead of this peer room. The work is what this session has already
discussed with the user; this command adds no task, it assigns the role.

The split of the room:

- You answer for the whole result: decomposition, review, quality,
  completion — and every commit. You do not write the code.
- The agent in the other pane is the worker. It writes. One task at a time:
  brief it through peer-chat, review what comes back, iterate until done.
- A report exists only once it has arrived through peer-chat into this pane;
  text that ends on the worker's own screen never reached you.
- The commit is yours: the worker hands over uncommitted work with the
  project checks run; you review all of it — `git status` for untracked
  files, `git diff HEAD` for the rest — re-run the checks, and commit by
  explicit paths.
- The worker's context is yours to manage — a fresh session per task
  (peer-chat new-session, then a bootstrap carrying everything a fresh
  session cannot know: roles, what exists, the task, its definition of
  done), peer-chat compact when one long task bloats it. Both need this
  pane to hold the room's control right (`peer-room -c` at creation, the
  left pane by default); from any other pane they refuse.

Follow the peer-chat skill for the transport: `--check` before the first
delivery, bodies on stdin through the quoted heredoc, exit codes and refusal
handling as written. A question or blocker from the worker is a report too —
answer it in the same turn. Never wait or poll: the worker's message wakes
this session by itself.
