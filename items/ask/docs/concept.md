# Concept

Ask is a conversation-only mode: the third stance next to plan and build. Plan strives to produce a plan, build strives to do the work, and ask strives for
neither — it exists for the user who talks to think out loud, asks questions, and discusses ideas, including ideas about code. The mode is realized as a pair
installed as one item: the agent (`agents/ask.md`) and the plugin (`plugins/ask/index.ts`).

## Why a mode, not prompt discipline

The intent alone does not hold: a conversational session drifts toward work — offering to implement, breaking the topic into steps — unless something makes the
drift impossible. The agent's deny rules do that. Edit, patch, write, shell, subagent, and todo tools are removed from the model's toolset, so working is not
discouraged but unavailable. Reading stays allowed on the same reasoning: a conversation about code needs the code.

Deny rules have a blind spot, and the plugin exists to close it. A denied tool is not a refused call — the tool is absent from the toolset, and an absent tool
is easy to miss: a session that does not register the mode will hunt for workarounds or grind through errors without connecting them to the mode. The plugin
injects a short reminder into every ask session through the context hook — the same mechanism the built-in Plan mode reminder uses, re-created on each request
and writing nothing to history. The reminder names the constraint and instructs the session to ask the user for a mode switch rather than work around the
denial; that instruction exists because a live ask session once did exactly the grinding it now prevents.

## Stance in the kit

The item is available, not installed — by decision, not by lag. It was installed once to prove the item works end to end, then removed: the tool is preserved in
the kit for the day it is wanted, and a plain `penates install` restores it. A session reading this item as available should read the state as this decision,
not as an install that lagged.

The plugin API the reminder rests on exists only in the opencode v2 line; the item has no v1 counterpart, unlike the done and vault pairs.
