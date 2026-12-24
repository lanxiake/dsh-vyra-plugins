/**
 * Host path resolution for dsh-vyra-free-theme.
 *
 * One data directory per DSH profile, same convention the plugin has always
 * used (so upgrades keep their folder):
 *   web      → <DSH_HOME>/dsh-vyra-free-theme/
 *   desktop  → <DSH_HOME>/vyra-free-theme-desktop/
 *
 * The desktop app and its CLI shim must agree on the folder even though the
 * CLI runs from an arbitrary cwd (an Agent shell, a terminal anywhere), so the
 * resolution order is:
 *   1. VFT_DATA_DIR                 explicit folder override
 *   2. DSH_VYRA_THEME_PROFILE       desktop|web (baked into the generated shim)
 *   3. cwd inside <DSH_HOME>/profiles/<profile>   (the host process)
 *   4. otherwise auto-detect: the profile whose state.json was written last,
 *      or — if neither has state yet — desktop when that profile is installed.
 */
import { existsSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve, sep } from 'node:path'

export const DATA_DIRS = {
  web: 'dsh-vyra-free-theme',
  desktop: 'vyra-free-theme-desktop',
} as const

export type HostProfile = keyof typeof DATA_DIRS

export const STATE_FILE = 'state.json'
export const MARKET_CACHE_FILE = 'market-cache.json'
export const PACKS_DIR = 'packs'
/** Wallpapers: user uploads, downloaded market wallpapers, and their registry. */
export const UPLOADS_DIR = 'uploads'
export const WALLPAPERS_DIR = 'wallpapers'
export const WALLPAPER_REGISTRY_FILE = 'wallpapers.json'

export function expandHomePath(path: string): string {
  if (path === '~') return homedir()
  if (path.startsWith('~/') || path.startsWith('~\\')) return join(homedir(), path.slice(2))
  return path
}

export function dshHome(): string {
  const configured = process.env.DSH_HOME?.trim()
  return resolve(expandHomePath(configured || join(homedir(), '.dsh')))
}

function norm(p: string): string {
  const r = resolve(p)
  return process.platform === 'win32' ? r.toLowerCase() : r
}

/** dsh-desktop-host launches the Host with cwd = $DSH_HOME/profiles/desktop. */
export function hostProfileFor(root: string, cwd: string = process.cwd()): HostProfile {
  return norm(cwd) === norm(join(expandHomePath(root), 'profiles', 'desktop')) ? 'desktop' : 'web'
}

export function dataDirForProfile(root: string, profile: HostProfile): string {
  return join(expandHomePath(root), DATA_DIRS[profile])
}

function stateMtime(dir: string): number {
  try {
    return statSync(join(dir, STATE_FILE)).mtimeMs
  } catch {
    return -1
  }
}

function autoProfile(root: string): HostProfile {
  const rootAbs = expandHomePath(root)
  const desktopM = stateMtime(dataDirForProfile(rootAbs, 'desktop'))
  const webM = stateMtime(dataDirForProfile(rootAbs, 'web'))
  if (desktopM < 0 && webM < 0) {
    return existsSync(join(rootAbs, 'profiles', 'desktop')) ? 'desktop' : 'web'
  }
  return desktopM >= webM ? 'desktop' : 'web'
}

/** Resolve the data directory the host process (and the CLI) should use. */
export function resolveDataDir(env: NodeJS.ProcessEnv = process.env, cwd: string = process.cwd()): string {
  const root = env.DSH_HOME?.trim() ? resolve(expandHomePath(env.DSH_HOME.trim())) : join(homedir(), '.dsh')
  const explicitDir = env.VFT_DATA_DIR?.trim()
  if (explicitDir) return resolve(expandHomePath(explicitDir))
  const forced = env.DSH_VYRA_THEME_PROFILE?.trim().toLowerCase()
  if (forced === 'desktop' || forced === 'web') return dataDirForProfile(root, forced)
  const profilesDir = norm(join(expandHomePath(root), 'profiles'))
  const cwdNorm = norm(cwd)
  if (cwdNorm === profilesDir || cwdNorm.startsWith(profilesDir + sep)) {
    return dataDirForProfile(root, hostProfileFor(root, cwd))
  }
  return dataDirForProfile(root, autoProfile(root))
}