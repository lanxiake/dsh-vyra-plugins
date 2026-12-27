/**
 * `vft` — the agent-facing CLI for dsh-vyra-free-theme.
 *
 * Talks to the same files as the host half (state.json + packs/), so it works
 * whether or not the DSH window is open: the client polls state and applies a
 * change within a couple of seconds. No HTTP port to discover, no token.
 *
 *   vft list | current | apply <id|mood:calm> | install <id> | uninstall <id>
 *   vft wallpaper list | apply <id|auto|off> | install <id> | upload <file> | remove <id> | opacity <0-100>
 *   vft auto [status | on | off | mood <m> | interval <min> | triggers a,b]
 *   vft market [--refresh]
 */
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { fetchMarketIndex, installFromMarket, installWallpaperFromMarket, MarketError } from './host/market.js'
import { resolveDataDir } from './host/paths.js'
import { addUserWallpaper, applyPackById, knownPacks, localWallpapers, readState, removeWallpaper, uninstallPack, StoreError, patchState } from './host/store.js'
import { mergeMarket, mergeWallpaperMarket } from './shared/market.js'
import { AUTO_THEME_ID, BUILTIN_BY_ID, DEFAULT_PACK_ID, NATIVE_PACK_ID, SPECIAL_PACK_IDS } from './shared/packs.js'
import { DEFAULT_WALLPAPER_ID } from './shared/wallpapers.js'
import { CARE_MAP, careEmotionList, pickCare } from './shared/care.js'
import { applyCare } from './host/care.js'
import { MOODS, INTERVAL_MINUTES, type Mood, type PackManifest, type VyraState, type WallpaperMeta } from './shared/types.js'
import { AUTO_TRIGGERS } from './shared/types.js'
import { PLUGIN_VERSION } from './meta.js'

const argv = process.argv.slice(2)
const asJson = argv.includes('--json')
const args = argv.filter(a => a !== '--json')
const [command, ...rest] = args

const out = (line: string) => process.stdout.write(`${line}\n`)
const fail = (message: string, code = 1): never => {
  process.stderr.write(`${message}\n`)
  process.exit(code)
}

function packLabel(p: Pick<PackManifest, 'id' | 'name' | 'nameEn'>): string {
  return `${p.id}  ${p.name}${p.nameEn ? ` (${p.nameEn})` : ''}`
}

function mmhh(ts: number): string {
  if (!ts) return '-'
  const d = new Date(ts)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function autoSummary(state: VyraState): string {
  const a = state.auto
  const lock = state.lockUntil > Date.now() ? `；锁定至 ${mmhh(state.lockUntil)}` : ''
  if (!a.enabled) return `自动切换：关${lock}`
  const parts = [`触发=${a.triggers.join('+') || '无'}`]
  if (a.mood) parts.push(`心情=${a.mood}`)
  if (a.triggers.includes('interval')) parts.push(`周期=${a.intervalMinutes}分钟`)
  return `自动切换：开（${parts.join('，')}）${lock}`
}

function stateLine(dir: string): string {
  const state = readState(dir)
  const packs = knownPacks(dir)
  const active = packs.find(p => p.id === state.active)
  return `当前主题：${active ? packLabel(active) : state.active}；壁纸：${wallpaperSummary(dir, state)}；${autoSummary(state)}`
}

/** What is on screen right now: off · pinned id · follow-the-theme recommendation. */
function effectiveWallpaper(dir: string, state: VyraState): { id: string | null; mode: 'off' | 'pinned' | 'theme'; wallpaper?: WallpaperMeta } {
  if (state.wallpaperTakeover === false) return { id: null, mode: 'off' }
  if (!state.wallpaperEnabled || state.active === NATIVE_PACK_ID) return { id: null, mode: 'off' }
  const pool = localWallpapers(dir)
  if (state.wallpaperId) return { id: state.wallpaperId, mode: 'pinned', wallpaper: pool.find(w => w.id === state.wallpaperId) }
  if (state.active === AUTO_THEME_ID) {
    const fallback = pool.find(w => w.id === DEFAULT_WALLPAPER_ID) ?? pool[0]
    return { id: fallback?.id ?? null, mode: 'theme', wallpaper: fallback }
  }
  const pack = knownPacks(dir).find(p => p.id === state.active)
  const follow = (pack?.defaultWallpaper ? pool.find(w => w.id === pack.defaultWallpaper) : undefined) ?? pool.find(w => w.theme === state.active)
  return { id: follow?.id ?? null, mode: 'theme', wallpaper: follow }
}

function wallpaperSummary(dir: string, state: VyraState): string {
  if (state.wallpaperTakeover === false) return '壁纸接管已关闭（不接管壁纸）'
  if (state.active === NATIVE_PACK_ID) return '官方原版不叠加壁纸'
  const eff = effectiveWallpaper(dir, state)
  if (eff.mode === 'off') return '关闭'
  if (!eff.wallpaper) return '跟随主题（无可用推荐壁纸）'
  return `${eff.wallpaper.name}（${eff.wallpaper.id}，${eff.mode === 'theme' ? '跟随主题' : '固定'}）`
}

function help(): void {
  out(`vft ${PLUGIN_VERSION} — Vyra 主题壁纸商店 CLI`)
  out('')
  out('用法：')
  out('  vft list [--json]                     列出 4 套精选主题与 2 种特殊模式')
  out('  vft current [--json]                  当前主题与自动切换状态')
  out('  vft apply <id|mood:calm> [--lock 分钟]  切换主题（mood: 由心情规则选一套，默认锁定 60 分钟）')
  out(`                                        特殊模式：${NATIVE_PACK_ID}（官方原版）、${AUTO_THEME_ID}（跟随壁纸）`)
  out('  vft install <id>                      从官方市场安装/更新主题包')
  out('  vft uninstall <id>                    卸载已安装的主题包（内置包不可卸载）')
  out('  vft wallpaper list                    列出壁纸（内置 / 市场已下载 / 我的上传）')
  out('  vft wallpaper apply <id|auto|off>     切换壁纸；auto=跟随当前主题推荐，off=关闭壁纸')
  out('  vft wallpaper install <market-id>     从壁纸市场下载并应用一张壁纸')
  out('  vft wallpaper upload <文件路径>        上传本地图片或视频作为壁纸并应用')
  out('  vft wallpaper remove <id>             删除已上传/已下载的壁纸（内置壁纸不可删）')
  out('  vft wallpaper opacity <0-100>         设置壁纸透明度（数值越大壁纸越清晰，0 只剩当前主题底色）')
  out('  vft care <情绪词> [--lock 分钟]       情绪关怀：按情绪自动换一套主题 + 壁纸，并给出一句安慰（默认锁定 90 分钟）')
  out('  vft care --list                       查看支持的情绪与对应的主题壁纸')
  out('  vft auto [status|on|off|mood <m>|interval <min>|triggers a,b]')
  out('  vft market [--refresh]                查看官方市场索引')
  out('  vft --json                           以上命令均可加，输出机器可读 JSON')
  out('')
  out(`心情词表：${MOODS.join(', ')}`)
  out(`触发源：${AUTO_TRIGGERS.join(', ')}；周期可选：${INTERVAL_MINUTES.join('/')} 分钟`)
}

async function main(): Promise<void> {
  const dir = resolveDataDir()
  if (!command || command === '--help' || command === '-h' || command === 'help') {
    help()
    return
  }
  if (command === '--version' || command === '-v') {
    out(PLUGIN_VERSION)
    return
  }

  if (command === 'list') {
    const state = readState(dir)
    const packs = knownPacks(dir)
    if (asJson) {
      out(JSON.stringify({ dir, active: state.active, packs: packs.map(p => ({ ...p, active: p.id === state.active, builtin: BUILTIN_BY_ID.has(p.id), special: SPECIAL_PACK_IDS.includes(p.id), installed: state.installed[p.id] ?? (BUILTIN_BY_ID.has(p.id) ? p.version : undefined) })) }, null, 2))
      return
    }
    for (const p of packs) {
      const mark = p.id === state.active ? '*' : ' '
      const kind = SPECIAL_PACK_IDS.includes(p.id) ? '模式' : BUILTIN_BY_ID.has(p.id) ? '内置' : `已安装 ${state.installed[p.id] ?? ''}`.trim()
      out(`${mark} ${packLabel(p)}  [${kind}]  情绪:${p.tags.mood.join('/') || '-'}`)
    }
    return
  }

  if (command === 'current') {
    const state = readState(dir)
    const active = knownPacks(dir).find(p => p.id === state.active)
    const eff = effectiveWallpaper(dir, state)
    if (asJson) {
      out(JSON.stringify({ active: state.active, pack: active ?? null, wallpaperEnabled: state.wallpaperEnabled, wallpaperTakeover: state.wallpaperTakeover !== false, wallpaper: eff, wallpaperOpacity: state.wallpaperOpacity, auto: state.auto, lockUntil: state.lockUntil, history: state.history.slice(-5) }, null, 2))
      return
    }
    out(stateLine(dir))
    const last = state.history[state.history.length - 1]
    if (last) out(`最近一次切换：${last.at}  ${last.from} → ${last.to}  (${last.trigger})`)
    return
  }

  if (command === 'apply') {
    const spec = rest[0]
    if (!spec) fail('用法：vft apply <id|mood:calm> [--lock 分钟]')
    const lockIdx = rest.indexOf('--lock')
    const lockMinutes = lockIdx >= 0 ? Number(rest[lockIdx + 1]) : undefined
    const result = applyPackById(dir, spec, {
      trigger: spec.startsWith('mood:') ? `agent:mood` : 'agent',
      lockMinutes: Number.isFinite(lockMinutes) ? lockMinutes : undefined,
    })
    const pack = knownPacks(dir).find(p => p.id === result.to)
    if (asJson) {
      out(JSON.stringify({ from: result.from, to: result.to, trigger: result.trigger, state: result.state }, null, 2))
      return
    }
    out(`已切换：${result.from} → ${pack ? packLabel(pack) : result.to}`)
    out(stateLine(dir))
    return
  }

  if (command === 'install') {
    const id = rest[0]
    if (!id) fail('用法：vft install <id>（用 vft market 查看可安装的包）')
    const { result, entry } = await installFromMarket(dir, id)
    if (asJson) {
      out(JSON.stringify({ installed: result.manifest.id, version: result.manifest.version, entry }, null, 2))
      return
    }
    out(`已安装：${packLabel(result.manifest)}  v${result.manifest.version}`)
    out(`用 vft apply ${result.manifest.id} 切换到它。`)
    return
  }

  if (command === 'uninstall') {
    const id = rest[0]
    if (!id) fail('用法：vft uninstall <id>')
    const state = uninstallPack(dir, id)
    if (asJson) {
      out(JSON.stringify({ removed: id, active: state.active }, null, 2))
      return
    }
    out(`已卸载：${id}；当前主题：${state.active}`)
    return
  }

  if (command === 'care') {
    if (rest[0] === '--list' || rest[0] === 'list') {
      if (asJson) {
        out(JSON.stringify({ emotions: CARE_MAP.map(c => ({ emotion: c.emotion, label: c.label, theme: c.theme, wallpaper: c.wallpaper, keywords: c.keywords })) }, null, 2))
        return
      }
      for (const c of CARE_MAP) out(`${c.emotion.padEnd(8)} ${c.label}  →  ${c.theme} + ${c.wallpaper}  （${c.keywords.slice(0, 5).join('、')}…）`)
      return
    }
    const word = rest[0]
    if (!word) fail(`用法：vft care <情绪词>（可选：${careEmotionList().join(' / ')}，或中文如「难过」「焦虑」「开心」）`)
    const mapping = pickCare(word)
    if (!mapping) fail(`没认出「${word}」对应的情绪；可用：${CARE_MAP.map(c => `${c.emotion}(${c.label})`).join('、')}`)
    const lockIdx = rest.indexOf('--lock')
    const lockMinutes = lockIdx >= 0 ? Number(rest[lockIdx + 1]) : 90
    const applied = applyCare(dir, mapping, {
      lockMinutes: Number.isFinite(lockMinutes) ? lockMinutes : 90,
    })
    const state = readState(dir)
    const pack = knownPacks(dir).find(p => p.id === state.active)
    const wp = localWallpapers(dir).find(w => w.id === state.wallpaperId)
    if (asJson) {
      out(JSON.stringify({
        emotion: mapping.emotion,
        label: mapping.label,
        message: mapping.message,
        theme: { id: state.active, name: pack?.name ?? state.active, poem: pack?.poem ?? '' },
        wallpaper: wp ? { id: wp.id, name: wp.name, poem: wp.poem ?? '' } : { id: state.wallpaperId },
        from: applied.from,
        state,
      }, null, 2))
      return
    }
    out(mapping.message)
    out(`已切换主题：${pack ? packLabel(pack) : state.active}；壁纸：${wp ? wp.name : state.wallpaperId}`)
    return
  }

  if (command === 'wallpaper') {
    const sub = rest[0] ?? 'list'
    const state = readState(dir)
    if (sub === 'list') {
      const pool = localWallpapers(dir)
      const eff = effectiveWallpaper(dir, state)
      if (asJson) {
        out(JSON.stringify({ enabled: state.wallpaperEnabled, takeover: state.wallpaperTakeover !== false, pinned: state.wallpaperId, active: eff.id, mode: eff.mode, opacity: state.wallpaperOpacity, wallpapers: pool.map(w => ({ id: w.id, name: w.name, kind: w.kind, source: w.source, theme: w.theme ?? null, active: w.id === eff.id })) }, null, 2))
        return
      }
      out(`壁纸：${wallpaperSummary(dir, state)}（透明度 ${state.wallpaperOpacity} / 100）`)
      for (const w of pool) {
        const mark = w.id === eff.id ? '*' : ' '
        const src = w.source === 'builtin' ? '内置' : w.source === 'market' ? '市场' : '我的'
        out(`${mark} ${w.id}  ${w.name}  [${src}${w.kind === 'video' ? '·视频' : ''}]${w.theme ? `  推荐主题:${w.theme}` : ''}`)
      }
      return
    }
    if (sub === 'apply') {
      const target = rest[1]
      if (!target) fail('用法：vft wallpaper apply <id|auto|off>')
      if (target === 'auto') {
        patchState(dir, { wallpaperId: null, wallpaperEnabled: true, wallpaperTakeover: true })
        out(asJson ? JSON.stringify({ mode: 'theme', state: readState(dir) }) : `壁纸已改为跟随当前主题：${wallpaperSummary(dir, readState(dir))}`)
        return
      }
      if (target === 'off') {
        patchState(dir, { wallpaperEnabled: false })
        out(asJson ? JSON.stringify({ mode: 'off', state: readState(dir) }) : '壁纸已关闭。')
        return
      }
      patchState(dir, { wallpaperId: target, wallpaperEnabled: true })
      const next = readState(dir)
      out(asJson ? JSON.stringify({ mode: 'pinned', active: next.wallpaperId, state: next }) : `壁纸已切换：${wallpaperSummary(dir, next)}`)
      return
    }
    if (sub === 'install') {
      const id = rest[1]
      if (!id) fail('用法：vft wallpaper install <market-id>（vft market --json 的 wallpapers 里可查看）')
      const { wallpaper } = await installWallpaperFromMarket(dir, id)
      patchState(dir, { wallpaperId: wallpaper.id, wallpaperEnabled: true })
      out(asJson ? JSON.stringify({ installed: wallpaper, state: readState(dir) }, null, 2) : `已下载并应用壁纸：${wallpaper.name}（${wallpaper.id}）`)
      return
    }
    if (sub === 'upload') {
      const file = rest[1]
      if (!file) fail('用法：vft wallpaper upload <图片或视频文件路径>')
      let data: Buffer
      try { data = readFileSync(file) } catch { fail(`读不到文件：${file}`) }
      const { wallpaper } = addUserWallpaper(dir, { name: basename(file), data, apply: true })
      out(asJson ? JSON.stringify({ uploaded: wallpaper, state: readState(dir) }, null, 2) : `已上传并应用壁纸：${wallpaper.name}（${wallpaper.id}，${wallpaper.kind === 'video' ? '视频' : '图片'}）`)
      return
    }
    if (sub === 'remove') {
      const id = rest[1]
      if (!id) fail('用法：vft wallpaper remove <id>')
      const next = removeWallpaper(dir, id)
      out(asJson ? JSON.stringify({ removed: id, state: next }) : `已删除壁纸：${id}；当前壁纸：${wallpaperSummary(dir, next)}`)
      return
    }
    if (sub === 'opacity') {
      const n = Number(rest[1])
      if (!Number.isFinite(n)) fail('用法：vft wallpaper opacity <0-100>')
      const next = patchState(dir, { wallpaperOpacity: n })
      out(asJson ? JSON.stringify({ wallpaperOpacity: next.wallpaperOpacity }) : `壁纸透明度：${next.wallpaperOpacity} / 100`)
      return
    }
    fail(`未知子命令：wallpaper ${sub}（可选：list | apply | install | upload | remove | opacity）`)
  }

  if (command === 'market') {
    const state = readState(dir)
    const fetched = await fetchMarketIndex(dir, state, { force: rest.includes('--refresh') })
    const rows = mergeMarket(fetched.index, state.installed)
    const wpRows = mergeWallpaperMarket(fetched.index, state.installedWallpapers)
    if (asJson) {
      out(JSON.stringify({ url: fetched.url, fromCache: fetched.fromCache, generatedAt: fetched.index.generatedAt, packs: rows, wallpapers: wpRows }, null, 2))
      return
    }
    const labels: Record<string, string> = { 'not-installed': '未安装', installed: '已安装', 'update-available': '可更新', revoked: '已撤回' }
    out(`市场索引：${fetched.url}${fetched.fromCache ? '（缓存）' : ''}  生成于 ${fetched.index.generatedAt}`)
    for (const row of rows) {
      const bits: string[] = [labels[row.status] ?? row.status]
      if (row.status === 'update-available' && row.installedVersion) bits.push(`${row.installedVersion} → ${row.version}`)
      if (row.status === 'installed' && row.installedVersion) bits.push(row.installedVersion)
      else if (row.status === 'not-installed') bits.push(row.version)
      out(`  ${row.id}  ${row.name}${row.nameEn ? ` (${row.nameEn})` : ''}  ${bits.join(' ')}  ${(row.size / 1024).toFixed(1)} KB`)
    }
    if (wpRows.length > 0) {
      out('壁纸市场：')
      for (const row of wpRows) {
        const status = labels[row.status] ?? row.status
        const kind = row.official ? '[官方动态]' : row.kind === 'video' ? '[视频]' : ''
        const size = row.size >= 1024 * 1024 ? `${(row.size / 1024 / 1024).toFixed(1)} MB` : `${(row.size / 1024).toFixed(1)} KB`
        out(`  ${row.id}  ${row.name}${kind ? ` ${kind}` : ''}  ${status}  ${size}`)
      }
    }
    return
  }

  if (command === 'auto') {
    const sub = rest[0] ?? 'status'
    const state = readState(dir)
    if (sub === 'status') {
      if (asJson) {
        out(JSON.stringify({ auto: state.auto, lockUntil: state.lockUntil }, null, 2))
        return
      }
      out(autoSummary(state))
      return
    }
    if (sub === 'on' || sub === 'off') {
      const next = patchState(dir, { auto: { enabled: sub === 'on' } })
      out(asJson ? JSON.stringify({ auto: next.auto }) : autoSummary(next))
      return
    }
    if (sub === 'mood') {
      const value = rest[1]
      if (!value) fail(`用法：vft auto mood <${MOODS.join('|')}|none>`)
      const mood: Mood | null = value === 'none' || value === 'null' ? null : value as Mood
      if (mood !== null && !(MOODS as readonly string[]).includes(mood)) fail(`未知心情：${value}（可选：${MOODS.join(', ')} 或 none）`)
      const next = patchState(dir, { auto: { mood } })
      out(asJson ? JSON.stringify({ auto: next.auto }) : autoSummary(next))
      return
    }
    if (sub === 'interval') {
      const minutes = Number(rest[1])
      if (!(INTERVAL_MINUTES as readonly number[]).includes(minutes)) fail(`周期只能是：${INTERVAL_MINUTES.join(' / ')} 分钟`)
      const next = patchState(dir, { auto: { intervalMinutes: minutes } })
      out(asJson ? JSON.stringify({ auto: next.auto }) : autoSummary(next))
      return
    }
    if (sub === 'triggers') {
      const list = (rest[1] ?? '').split(',').map(s => s.trim()).filter(Boolean)
      const bad = list.filter(t => !(AUTO_TRIGGERS as readonly string[]).includes(t))
      if (bad.length > 0 || list.length === 0) fail(`触发源只能是 ${AUTO_TRIGGERS.join(', ')} 的子集（逗号分隔）`)
      const next = patchState(dir, { auto: { triggers: list as VyraState['auto']['triggers'] } })
      out(asJson ? JSON.stringify({ auto: next.auto }) : autoSummary(next))
      return
    }
    fail(`未知子命令：auto ${sub}（可选：status | on | off | mood | interval | triggers）`)
  }

  fail(`未知命令：${command}（用 vft --help 查看用法）`)
}

main().catch(err => {
  if (err instanceof StoreError || err instanceof MarketError) fail(`失败（${err.code}）：${err.message}`)
  fail(err instanceof Error ? `失败：${err.message}` : String(err))
})

export { DEFAULT_PACK_ID }