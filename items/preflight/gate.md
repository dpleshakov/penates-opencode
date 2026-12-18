## Preflight

Run the `preflight` skill before every commit — your own and the one the user asks for — and commit only on its ready-to-publish verdict for the staged set. A
commit is history the moment it lands: a secret caught afterwards takes a history rewrite to remove — and after a push, one on every machine that pulled.

The gate must see exactly what the commit will carry: anything staged after the verdict is gated again. Fix blocking findings and re-check them before the
commit; where the fix is the author's call, bring the finding to the user instead of committing. When you report the commit, name the verdict.

A gate over one commit does not stand in for a gate over the range: before a push, a pull request, or a merge, run the skill again over the whole range.
