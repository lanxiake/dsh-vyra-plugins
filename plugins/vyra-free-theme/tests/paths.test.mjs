import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { mkTmpDir } from './helpers.mjs'
import { dataDirForProfile, resolveDataDir } from '../src/host/paths.ts'

const touch = (file, mtimeSec) => utimesSync(file, mtimeSec, mtimeSec)

test('resolveDataDir: explicit VFT_DATA_DIR wins over everything', () => {
  const root = mkTmpDir()
  const custom = join(root, 'custom')
  assert.equal(resolveDataDir({ DSH_HOME: root, VFT_DATA_DIR: custom, DSH_VYRA_THEME_PROFILE: 'web' }, mkTmpDir()), custom)
})

test('resolveDataDir: DSH_VYRA_THEME_PROFILE pins the folder from any cwd', () => {
  const root = mkTmpDir()
  assert.equal(resolveDataDir({ DSH_HOME: root, DSH_VYRA_THEME_PROFILE: 'desktop' }, mkTmpDir()), join(root, 'vyra-free-theme-desktop'))
  assert.equal(resolveDataDir({ DSH_HOME: root, DSH_VYRA_THEME_PROFILE: 'web' }, mkTmpDir()), join(root, 'dsh-vyra-free-theme'))
  // bogus value falls through to auto-detection instead of throwing
  assert.equal(resolveDataDir({ DSH_HOME: root, DSH_VYRA_THEME_PROFILE: 'nope' }, mkTmpDir()), join(root, 'dsh-vyra-free-theme'))
})

test('resolveDataDir: cwd inside a profile dir keeps the host semantics', () => {
  const root = mkTmpDir()
  // desktop host cwd → desktop dir, even if a web state.json is newer
  mkdirSync(join(root, 'profiles', 'desktop'), { recursive: true })
  mkdirSync(join(root, 'dsh-vyra-free-theme'), { recursive: true })
  writeFileSync(join(root, 'dsh-vyra-free-theme', 'state.json'), '{}')
  assert.equal(resolveDataDir({ DSH_HOME: root }, join(root, 'profiles', 'desktop')), join(root, 'vyra-free-theme-desktop'))
  // web / headless / anything else under profiles → web dir
  assert.equal(resolveDataDir({ DSH_HOME: root }, join(root, 'profiles', 'web')), join(root, 'dsh-vyra-free-theme'))
  assert.equal(resolveDataDir({ DSH_HOME: root }, join(root, 'profiles', 'headless')), join(root, 'dsh-vyra-free-theme'))
})

test('resolveDataDir: outside a profile dir (Agent shell) auto-detects the folder the app is writing', () => {
  const root = mkTmpDir()
  mkdirSync(join(root, 'profiles', 'desktop'), { recursive: true })
  const shellCwd = mkTmpDir()
  const desktopDir = dataDirForProfile(root, 'desktop')
  const webDir = dataDirForProfile(root, 'web')
  mkdirSync(desktopDir, { recursive: true })
  mkdirSync(webDir, { recursive: true })
  writeFileSync(join(desktopDir, 'state.json'), '{}')
  writeFileSync(join(webDir, 'state.json'), '{}')

  touch(join(desktopDir, 'state.json'), 1_800_000_000)
  touch(join(webDir, 'state.json'), 1_700_000_000)
  assert.equal(resolveDataDir({ DSH_HOME: root }, shellCwd), desktopDir, 'newer desktop state wins (the real-client case)')

  touch(join(webDir, 'state.json'), 1_900_000_000)
  assert.equal(resolveDataDir({ DSH_HOME: root }, shellCwd), webDir, 'newer web state wins')

  // Desktop app installed but never launched with the plugin → prefer desktop.
  const freshRoot = mkTmpDir()
  mkdirSync(join(freshRoot, 'profiles', 'desktop'), { recursive: true })
  assert.equal(resolveDataDir({ DSH_HOME: freshRoot }, shellCwd), join(freshRoot, 'vyra-free-theme-desktop'))

  // No desktop profile installed (web-only install) → web folder.
  const webOnlyRoot = mkTmpDir()
  assert.equal(resolveDataDir({ DSH_HOME: webOnlyRoot }, shellCwd), join(webOnlyRoot, 'dsh-vyra-free-theme'))
})