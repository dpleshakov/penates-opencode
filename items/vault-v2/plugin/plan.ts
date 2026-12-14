/**
 * The plan-mode transform's testable half: carving memory writes out of the
 * plan agent's built-in file ban. Pure text in, text out; index.ts owns the
 * wiring to the SDK.
 */

/** The sentence the built-in plan agent instruction bans file changes with. */
export const PLAN_FILE_BAN = "Do not modify any other files or ask a subagent to do so."

/** What replaces the ban sentence: the ban stands, the vault is carved out.
 * A memory write goes through tools, not the filesystem, so plan mode keeps
 * its textual wall and loses the conflict with the vault. */
export const PLAN_FILE_BAN_REPLACEMENT =
  "Do not modify any other files or ask a subagent to do so; writing to your memory through the vault tools is not a file modification and remains allowed."

/** The clarification appended when the ban sentence is no longer there:
 * upstream has rewritten the instruction, and appending is the safe fallback. */
export const PLAN_VAULT_APPENDIX =
  "Writing to your memory through the vault tools is not a file modification and remains allowed."

/** One plan instruction text after the patch, and how it got there. */
export interface PlanInstructionPatch {
  /** The instruction text after the patch. */
  text: string
  /** true — the ban sentence was found and replaced; false — the appendix was appended. */
  replaced: boolean
}

/** Rewrites one plan instruction text so that vault memory writes stay
 * allowed. The first occurrence of the ban sentence is replaced in place;
 * without it, the appendix joins the text as its own paragraph. */
export function allowVaultMemory(instruction: string): PlanInstructionPatch {
  if (instruction.includes(PLAN_FILE_BAN)) {
    return { text: instruction.replace(PLAN_FILE_BAN, PLAN_FILE_BAN_REPLACEMENT), replaced: true }
  }
  const body = instruction.trimEnd()
  return { text: body === "" ? PLAN_VAULT_APPENDIX : `${body}\n\n${PLAN_VAULT_APPENDIX}`, replaced: false }
}
