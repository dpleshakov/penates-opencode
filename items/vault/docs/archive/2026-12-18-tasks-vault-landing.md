# 2026-12-18-tasks-vault-landing.md

**Status:** Archived

## Context

Recorded on 2026-12-19, after the fact, from the sessions of the day and the git history. The work ran on 2026-12-18, directly with the user: on `main`, in the
kit, and in the live configuration of one machine. Before it, the branch `vault-v2` held the finished port and the format-and-migration mechanism, uninstalled,
with the permissions G1 to G3 of the port open; after it, the item is `vault`, installed, and the live vault is at format 1.

One law came out of the day, from the user's question why the installation needed hand steps: an item installs without them — that is the point of penates. The
steps were traced to leftovers of the script era written by hand in the config repository, never to penates, which needed no change; four wishes dressed as
penates fixes were retracted the same day.

---

### TASK-01 `range-read`
**Description:** The whole branch read as one piece before its return to `main`. The user asked for an impression of the entire change, not a check of each
commit: every commit and every group had passed the gate, and a search behind them would spend tokens for nothing. One defect was found: the `memory → allow`
rule carried no `resource`, and opencode 2.5.1 drops such a rule at config load. It had passed every per-commit gate and the range gate of five reviewers — in a
diff it reads as data, and no test touches it.
**Definition of done:** A verdict on whether the branch can merge as it stands. Given: yes, after the fix of TASK-02.
**Status:** Done

### TASK-02 `memory-rule-resource`
**Description:** `permissions.json`: the rule gains `"resource": "*"`. The lesson is recorded in `docs/architecture.md`: a contribution meant for another system
is checked by that system's own parser at the installed version.
**Definition of done:** The rule survives the host's config load. Met the same day: a session wrote to memory through the tools without a permission question.
**Status:** Done

### TASK-03 `naming-law`
**Description:** The variant pair replaced by the user's law: the opencode v2 form is the norm and carries no suffix and no line in its name or description; the
v1 form is the exotic, marked by the `opencode-v1` tag. `vault-v2` becomes `vault` at 0.7.0 — the version continues the line and stands above the 0.6.1 of
`vault-v1`, where 0.1.0 would have said "a new item"; `done-v2` becomes `done` at 0.2.1; `done-v1` and `ask` rise to 0.1.1 with the `opencode-v2` tag dropped;
the script item `vault` becomes `vault-v1`, its id inherited by the plugin in the same change, so that no installed copy is orphaned. The inheritance is the one
sanctioned exception to "item ids never change"; the rule stays in the kit's AGENTS.md unqualified, by the user's word. Committed as three commits so that git
keeps both lineages: the fix of TASK-02 on the old paths, then the script item stepping aside, then the plugin taking the name. Rejected on the way: the
symmetric `vault-v1`/`vault-v2` pair, which strands an installed copy at each future rename; one item holding both mechanisms — a kit has no conditionals, and
the skill cannot be two texts; dropping v1 from the kit — no v1 machine is on record, and the user keeps v1 for a while.
**Definition of done:** The item directory equals the id for every item; the YAML parses; the kit loads; the plugin's tests and the script item's suite are
green; `git log --follow` reaches into both lineages — for the plugin's `SKILL.md` the history of the plugin, for the script item's the history of the script.
**Status:** Done

### TASK-04 `return-to-main`
**Description:** `main` fast-forwarded to the tip of the branch — thirty commits; `main` was an ancestor, so no rebase and no file on disk changed. Over the
range: no whitespace errors, subjects within 72 columns, the secret scan over the whole diff and all the messages clean — matches only in the synthetic fixtures
of the tests and in the detector itself.
**Definition of done:** `main` at the tip of the branch, the tree clean.
**Status:** Done

### TASK-05 `install-without-hand-steps`
**Description:** 0.7.1, committed on `main` directly: the README's recommended paragraph for AGENTS.md is dropped. The start view carries the data and the
skill's description carries the trigger to load it, as for every other skill in the kit; the README names the leftovers of the script era instead of prescribing
a step for them.
**Definition of done:** Nothing in the item asks for a hand step; the README and `item.yaml` agree on the installed files.
**Status:** Done

### TASK-06 `install-and-migrate`
**Description:** The permissions G1 and G2, on the user's word, in one session. A backup first: a tarball with its dates kept, a checksum beside it, and the dry
run's report with the source hash; verified by unpacking and a recursive diff against the live vault — 86 files of 86. The replacement: `penates remove` of the
script item, then `penates install` of the plugin — not `update`, whose dry run leaves the resolver on disk; the compiled bytecode of the removed script deleted
by hand. opencode loaded the plugin without a reload: the tools appeared in the open session; the start view showed the format notice for format 0; `read` and
`search` refused; `vault.migrate` with `dry: true` was clean. Then the migration, on the user's word in that session: seven pockets, 71 topics, `_dreams.md`
carried; the tool's verify — 71 of 71 INDEX lines, 71 bodies byte for byte; the command line's `--verify` agreed. The old layout stayed beside the vault as the
backup the report names and matched the tarball byte for byte.

Two findings of the first live migration went to the backlog: `hashTree` digests in directory order, and a write to the shared pocket from a project directory
recorded that project's root on it — the second closed in 0.10.0, `archive/2026-12-19-tasks-vault-shared-pocket.md`. The permanent installation came directly:
no temporary copy and no smoke test on a copy through `VAULT_DIR`, as the order of the port had drafted.
**Definition of done:** The item installed through penates; the live vault at format 1, verified by the tool and independently from the command line; the
backups named for the user to delete. The backups were deleted on 2026-12-19, after a health check and a byte-for-byte diff proving the folder copy and the
tarball one snapshot.
**Status:** Done

### TASK-07 `script-era-leftovers`
**Description:** The permission G3, closed otherwise than drafted. The `### Vault` paragraph was deleted from the config repository's AGENTS.md, not rewritten:
the user judged the hooks and the skill's description sufficient. The two shell rules for the resolver were retired in a commit of their own; ignore lines cover
the installed plugin directory and the penates-owned commands; the `external_directory` and `edit` rules on the vault path stayed as the user's own. The smoke
test of the tools' removal from subagents and of the plan-mode transform was not run.
**Definition of done:** No mention of the resolver remains in the config repository; the tools work from a fresh session.
**Status:** Done
