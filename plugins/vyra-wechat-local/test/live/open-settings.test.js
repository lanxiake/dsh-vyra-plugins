// 「⚙」打开宿主设置并停在「微信 Live」那一节：DSH 0.4 优先走公开的
// `settingsNavigation` 服务（ui-settings-general 在设置外壳就绪时 provide），
// 而不是 `sidebar.settings` 槽位里的 store。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  OPEN_SETTINGS_TEST_HOOKS,
  SETTINGS_SECTION_ID,
  openSettings,
  wireSettingsOpener,
} from '../../src/live/open-settings.js'

test('settingsNavigation 就绪后：open() 带 section 调它一次', async () => {
  OPEN_SETTINGS_TEST_HOOKS.reset()
  const seen = []
  let service
  const ctx = {
    get(name) {
      return name === 'settingsNavigation' ? service : undefined
    },
  }
  assert.equal(wireSettingsOpener(ctx), true)
  // 服务可能比插件 apply 晚出现：opener 每次现查，第一次没有就如实回 false。
  assert.equal(await openSettings(), false, '服务还没提供时不假装打开了')
  service = { open: (target) => seen.push(target) }
  assert.equal(await openSettings(), true)
  assert.deepEqual(seen, [{ section: SETTINGS_SECTION_ID }])
  assert.equal(SETTINGS_SECTION_ID, 'wechat-local')
})

test('没有 settingsNavigation 时：open() 回 false，不抛', async () => {
  OPEN_SETTINGS_TEST_HOOKS.reset()
  assert.equal(wireSettingsOpener({ get: () => undefined }), true)
  assert.equal(await openSettings(), false)
  OPEN_SETTINGS_TEST_HOOKS.reset()
})
