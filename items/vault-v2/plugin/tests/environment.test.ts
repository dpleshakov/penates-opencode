import assert from "node:assert/strict"
import { mkdtemp, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"

import { defaultVaultRoot } from "../core/index.ts"
import { detectWsl, folderRoot } from "../core/git.ts"

const options = { home: "/home/u", wsl: false }

test("the vault root: the config directory, $VAULT_DIR, and ~", () => {
  const home = "/home/u"
  assert.equal(defaultVaultRoot({}, home), join(home, ".config", "opencode", "vault"))
  assert.equal(defaultVaultRoot({ VAULT_DIR: "  " }, home), join(home, ".config", "opencode", "vault"))
  assert.equal(defaultVaultRoot({ VAULT_DIR: "/data/vault" }, home), "/data/vault")
  assert.equal(defaultVaultRoot({ VAULT_DIR: "~" }, home), home)
  assert.equal(defaultVaultRoot({ VAULT_DIR: "~/v" }, home), join(home, "v"))
})

test("WSL detection reads the kernel version string", () => {
  assert.equal(detectWsl(() => "Linux version 5.15.153.1-microsoft-standard-WSL2 (user@host)"), true)
  assert.equal(detectWsl(() => "Linux version 6.1.0-18-amd64 (debian)"), false)
  assert.equal(detectWsl(() => null), false)
})

test("the root of a folder outside git is the folder itself, in real form", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "vault-env-"))
  t.after(() => rm(dir, { recursive: true, force: true }))
  assert.equal(await folderRoot(dir, options), await realpath(dir))
  assert.equal(await folderRoot(join(dir, "sub"), options), join(await realpath(dir), "sub"))
  assert.equal(await folderRoot("~/x", options), "/home/u/x")
})
