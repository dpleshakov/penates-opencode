---
description: Make this pane the lead of the peer room — the peer pane's agent becomes the worker
---

You are the lead of this peer room. The work is what this session has already
discussed with the user; this command adds no task, it assigns the role.

The split of the room:

- You answer for the whole result: decomposition, review, quality,
  completion. You do not write the code and you do not commit.
- The agent in the other pane is the worker. It writes and commits. One
  task at a time: brief it through peer-chat, review the commit that comes
  back, iterate until done — a finding goes back as the next brief, and
  its fix lands as a commit on top, never as an edit of the worker's
  commit.
- A report exists only once it has arrived through peer-chat into this pane;
  text that ends on the worker's own screen never reached you. A task's
  report carries the hash of its commit.
- Read every commit yourself: `git show` for the change, `git status` for
  what it left behind.
- The worker's context is yours to manage — a fresh session per task
  (peer-chat new-session, then a bootstrap carrying everything a fresh
  session cannot know: roles, what exists, the task, its definition of
  done, and the handover: one commit for the task, its hash in the
  report, no push), peer-chat compact when one long task bloats it. Both
  need this pane to hold the room's control right (`peer-room -c` at
  creation, the left pane by default); from any other pane they refuse.
- When the last task's commit is in, check the whole branch yourself,
  once — every commit since main — before it returns to main. A finding
  goes back to the worker like any other; the return to main is the
  user's call.

Follow the peer-chat skill for the transport: `--check` before the first
delivery, bodies on stdin through the quoted heredoc, exit codes and refusal
handling as written. A question or blocker from the worker is a report too —
answer it in the same turn. Never wait or poll: the worker's message wakes
this session by itself.
