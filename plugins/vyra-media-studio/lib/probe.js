/**
 * Probing what is actually installed, so a stage can offer every scheme it has.
 *
 * `providers.js` declares *what* each scheme needs; this file answers *whether*
 * it is here. The split matters because the declaration is pure data that the
 * UI and the tests both read, while the answer depends on this machine and must
 * never be baked into the declaration.
 *
 * Three verdicts, and the third is the important one:
 *
 * - `ok: true` — present;
 * - `ok: false` — absent, with the reason and the install command;
 * - `ok: undefined` — **could not tell**. Not a failure. Treating "I could not
 *   check" as "not installed" is how a working setup gets disabled by a probe
 *   that simply did not have the information.
 *
 * @module dsh-vyra-media-studio/lib/probe
 */

import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

/** Where skills are looked for, in the order the host itself uses. */
function skillRoots(home) {
  return [
    join(home, 'skills'),
    join(home, 'market', 'skills'),
  ]
}

/** Whether one skill directory is installed under any known root. */
function hasSkill(home, slug) {
  for (const root of skillRoots(home)) {
    try {
      if (existsSync(join(root, slug, 'SKILL.md'))) return true
    } catch {
      // An unreadable root is not evidence either way; keep looking.
    }
  }
  return false
}

/**
 * Whether a plugin is installed in this profile.
 *
 * Reads the profile's `node_modules` rather than the plugin inventory because
 * that is what the loader resolves at boot: a package sitting there is loadable,
 * and one that merely appears in an index is not.
 */
function hasPlugin(profileRoot, name) {
  if (!profileRoot) return undefined
  try {
    return existsSync(join(profileRoot, 'node_modules', name, 'package.json'))
  } catch {
    return undefined
  }
}

/**
 * Build the probe the pipeline hands to `availabilityOf`.
 *
 * Everything is injected rather than read from module scope so a test can
 * describe a machine that is not this one, and so the host can pass the paths it
 * genuinely knows.
 *
 * @param {{ home: string, profileRoot?: string, hasReach: () => Promise<boolean> | boolean, commandExists?: (name: string) => boolean }} deps
 * @returns {(need: string) => ({ ok: boolean | undefined, detail?: string })}
 */
export function createProbe(deps) {
  const { home, profileRoot, hasReach, commandExists } = deps

  return (need) => {
    if (need === 'agent-reach') {
      // The bridge already knows how to answer this; reuse it rather than
      // looking for a binary name that differs per install.
      let installed
      try {
        installed = hasReach?.()
      } catch {
        installed = undefined
      }
      if (installed === undefined) return { ok: undefined, detail: '没法确认 Agent Reach 装没装' }
      return installed
        ? { ok: true }
        : { ok: false, detail: '没装 Agent Reach' }
    }

    if (need === 'cli') {
      // A CLI source carries its own command template, so there is nothing to
      // probe ahead of time: the only honest answer is "we will find out when
      // you run it". Reporting that as unavailable would hide a working setup.
      return { ok: true }
    }

    if (need.startsWith('skill:')) {
      const slug = need.slice('skill:'.length)
      return hasSkill(home, slug)
        ? { ok: true }
        : { ok: false, detail: `没装技能 ${slug}` }
    }

    if (need.startsWith('plugin:')) {
      const name = need.slice('plugin:'.length)
      const found = hasPlugin(profileRoot, name)
      if (found === undefined) return { ok: undefined, detail: '不知道这个插件装没装' }
      return found ? { ok: true } : { ok: false, detail: `没装插件 ${name}` }
    }

    if (need.startsWith('command:')) {
      const name = need.slice('command:'.length)
      if (typeof commandExists !== 'function') return { ok: undefined, detail: `没法确认 ${name} 在不在` }
      return commandExists(name) ? { ok: true } : { ok: false, detail: `PATH 里没有 ${name}` }
    }

    return { ok: undefined, detail: `不认识的依赖 ${need}` }
  }
}

/** Every skill slug installed, for diagnostics. */
export function installedSkills(home) {
  const out = []
  for (const root of skillRoots(home)) {
    try {
      for (const entry of readdirSync(root, { withFileTypes: true })) {
        if (entry.isDirectory() && existsSync(join(root, entry.name, 'SKILL.md'))) out.push(entry.name)
      }
    } catch {
      // A missing root is normal on a fresh profile.
    }
  }
  return out
}
