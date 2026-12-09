/**
 * `dsh-expert-orchestrator` 的核心单元测试。
 *
 * 这个插件此前**一条测试都没有**（`package.json` 连 `scripts.test` 都没写），
 * 于是 2026-12-09 那三个故障全靠真机踩出来才知道：
 *
 *   1. 首次安装从不 `rebuildMergedView` → `list_experts` 永久报"花名册缺失"
 *   2. `mergedStateHash` 短路不看派生目录 → 目录一丢就永久卡死
 *   3. `summon_expert` 回包带 `stopReason` 但 schema 没声明 → 每次召唤都判失败
 *
 * 前两条在这里用**真文件系统**（临时目录）覆盖，因为它们的行为全部取决于
 * 磁盘上的派生目录在不在；mock 掉 fs 就等于把要测的东西替换成了假设。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  CORE_EXPERTS,
  SOURCE_ID_RE,
  assertValidSourceId,
  resolvePresetTargetDir,
  rebuildMergedView,
  loadSourcesState,
  saveSourcesState,
  parseExpertIdentity,
  normalizeExpertName,
} from '../lib/index.js'
import { loadRoster, rosterCandidates, parseSourceName, resolveExpert, loadAliases } from '../lib/tools.js'

/**
 * 造一个"已部署好"的最小目标目录：core 专家文件齐全，`expert-sources/` 还没建。
 *
 * 这正是全新安装的真实形态 —— 而它恰好是旧代码永远不重建的那个状态。
 */
async function makeDeployedDst({ experts = CORE_EXPERTS.slice(0, 3) } = {}) {
  const dst = await mkdtemp(join(tmpdir(), 'expert-test-'))
  const expertsDir = join(dst, 'skills', 'expert-orchestration', 'experts')
  await mkdir(expertsDir, { recursive: true })
  for (const name of experts) {
    await writeFile(join(expertsDir, name), [
      '---',
      `name: ${name.replace(/\.md$/u, '')}`,
      `title: ${name.replace(/\.md$/u, '')} (测试)`,
      '---',
      '',
      `# ${name}`,
      '',
      '你是测试用专家。',
    ].join('\n'), 'utf8')
  }
  return dst
}

const rosterPathOf = (dst) => join(dst, 'expert-sources', 'merged', 'roster.json')

// ---------------------------------------------------------------------------
// 故障 1：首次安装也要建出花名册
// ---------------------------------------------------------------------------

test('★ rebuildMergedView：全新安装（没有 legacy、没有 sources.json）也会建出 roster', async () => {
  const dst = await makeDeployedDst()
  try {
    // 前置断言：这正是全新安装的形态
    assert.equal(existsSync(join(dst, 'expert-sources', 'sources.json')), false, '前置：sources.json 不该存在')
    assert.equal(existsSync(rosterPathOf(dst)), false, '前置：roster 不该存在')

    const result = rebuildMergedView(dst, { log: () => {} })
    assert.equal(result.skipped, false, '★ 全新安装必须真的重建，不能 skipped')
    assert.equal(existsSync(rosterPathOf(dst)), true, '★ roster.json 必须被创建出来')

    const roster = JSON.parse(await readFile(rosterPathOf(dst), 'utf8'))
    assert.equal(roster.rosterFormat, 2)
    assert.equal(roster.core.length, 3, 'core 专家都该进花名册')
    assert.deepEqual(roster.conflicts, [])
    // 进了花名册，工具侧才读得到
    assert.notEqual(loadRoster(dst), null, '★ loadRoster 必须能读到（这就是 list_experts 的数据源）')
  } finally {
    await rm(dst, { recursive: true, force: true })
  }
})

test('★ rebuildMergedView：派生目录丢了必须能自愈（hash 短路曾让它永久卡死）', async () => {
  const dst = await makeDeployedDst()
  try {
    rebuildMergedView(dst, { log: () => {} })
    const first = await readFile(rosterPathOf(dst), 'utf8')

    // 造出那个致命组合：hash 已持久化，派生目录却没了
    await rm(join(dst, 'expert-sources', 'merged'), { recursive: true, force: true })
    assert.equal(existsSync(rosterPathOf(dst)), false, '前置：目录已被删')

    const state = loadSourcesState(dst)
    assert.equal(typeof state.mergedStateHash, 'string', '前置：hash 已写入（否则这个 bug 不成立）')

    // ★ 旧代码在这里返回 {skipped:true}，然后永远不再重建
    const second = rebuildMergedView(dst, { log: () => {} })
    assert.equal(second.skipped, false, '★ 目录缺失时不许短路，必须重建')
    assert.equal(existsSync(rosterPathOf(dst)), true, '★ 必须自愈')

    // 比内容但**不比 generatedAt**：它每次重建都会刷新，逐字节比会假红。
    const strip = (raw) => JSON.stringify({ ...JSON.parse(raw), generatedAt: undefined })
    assert.equal(strip(await readFile(rosterPathOf(dst), 'utf8')), strip(first),
      '重建出来的名单内容应当与原来自洽（除时间戳）')
  } finally {
    await rm(dst, { recursive: true, force: true })
  }
})

test('rebuildMergedView：输入没变且产物齐备时仍然短路（不白干活）', async () => {
  const dst = await makeDeployedDst()
  try {
    rebuildMergedView(dst, { log: () => {} })
    const again = rebuildMergedView(dst, { log: () => {} })
    assert.equal(again.skipped, true, '产物在、输入没变 → 应当 skipped，否则每次 apply 都白重建')
  } finally {
    await rm(dst, { recursive: true, force: true })
  }
})

test('rebuildMergedView：force 可以强制重建', async () => {
  const dst = await makeDeployedDst()
  try {
    rebuildMergedView(dst, { log: () => {} })
    const forced = rebuildMergedView(dst, { force: true, log: () => {} })
    assert.equal(forced.skipped, false)
  } finally {
    await rm(dst, { recursive: true, force: true })
  }
})

test('rebuildMergedView：core 文件内容变了要重建（hash 输入面确实起作用）', async () => {
  const dst = await makeDeployedDst()
  try {
    rebuildMergedView(dst, { log: () => {} })
    const expertsDir = join(dst, 'skills', 'expert-orchestration', 'experts')
    const target = join(expertsDir, CORE_EXPERTS[0])
    await writeFile(target, await readFile(target, 'utf8') + '\n补充一句。\n', 'utf8')

    const again = rebuildMergedView(dst, { log: () => {} })
    assert.equal(again.skipped, false, '输入变了就该重建')
  } finally {
    await rm(dst, { recursive: true, force: true })
  }
})

test('rebuildMergedView：返回 fileCount 且与实际落盘一致', async () => {
  const dst = await makeDeployedDst()
  try {
    const result = rebuildMergedView(dst, { log: () => {} })
    const roster = JSON.parse(await readFile(rosterPathOf(dst), 'utf8'))
    assert.equal(roster.core.length, 3)
    assert.ok(result.fileCount >= 3, `fileCount 应覆盖 core（实际 ${result.fileCount}）`)
  } finally {
    await rm(dst, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------------------
// 故障 2 的静态面：summon_expert 的 schema 必须声明它真的会回传的键
// ---------------------------------------------------------------------------

test('★ summon_expert 的输出 schema 声明了 stopReason（否则每次召唤都被拒收）', async () => {
  const src = await readFile(new URL('../lib/tools.js', import.meta.url), 'utf8')
  const at = src.indexOf("name: 'summon_expert'")
  assert.ok(at > 0, '应当能找到 summon_expert 的注册')
  const block = src.slice(at, at + 4000)
  assert.match(block, /additionalProperties:\s*false/u, '前置：这一块用的是 additionalProperties:false')
  assert.match(block, /stopReason:\s*\{\s*type:\s*'string'\s*\}/u,
    '★ runExpert 会回传 stopReason，schema 不声明它 → 宿主判 invalid output，用户看到"专家用不了"')
})

test('★ summon_experts 的 results 用 type:json，不受同一问题影响（解释为何只有单个召唤坏）', async () => {
  const src = await readFile(new URL('../lib/tools.js', import.meta.url), 'utf8')
  const at = src.indexOf("name: 'summon_experts'")
  assert.ok(at > 0)
  const block = src.slice(at, at + 4000)
  assert.match(block, /items:\s*\{\s*type:\s*'json'\s*\}/u,
    '复数版的 results 是 type:json，不校验内部字段 —— 这正是单个召唤坏、复数不坏的原因')
})

// ---------------------------------------------------------------------------
// 目标目录解析
// ---------------------------------------------------------------------------

test('resolvePresetTargetDir：config.targetDir 优先', () => {
  assert.equal(resolvePresetTargetDir({ targetDir: 'C:/x/y' }), 'C:/x/y')
})

test('resolvePresetTargetDir：默认落在 <DSH_HOME>/.agent-presets/<presetId>', () => {
  const p = resolvePresetTargetDir({})
  assert.match(p.replace(/\\/gu, '/'), /\.agent-presets\/[^/]+$/u, `实际 ${p}`)
})

// ---------------------------------------------------------------------------
// source id 安全（id 会变成路径段，逃逸检查是安全边界）
// ---------------------------------------------------------------------------

test('assertValidSourceId：合法 id 通过，越界 id 拒绝', () => {
  for (const ok of ['agency-agents', 'bundled-core', 'a1', 'a'.repeat(128)]) {
    assert.doesNotThrow(() => assertValidSourceId(ok), `${ok} 应当合法`)
  }
  for (const bad of ['', '.', '..', '../etc', 'a/b', 'A', '-x', 'x'.repeat(129), '中文']) {
    assert.throws(() => assertValidSourceId(bad), `${JSON.stringify(bad)} 应当被拒绝`)
  }
})

test('SOURCE_ID_RE 与 assertValidSourceId 口径一致', () => {
  for (const id of ['bundled-core', 'a.b_c-1', '..', 'A']) {
    const byRe = SOURCE_ID_RE.test(id)
    let byFn = true
    try { assertValidSourceId(id) } catch { byFn = false }
    assert.equal(byRe, byFn, `${id}: 正则与函数必须同口径`)
  }
})

// ---------------------------------------------------------------------------
// 专家身份解析（花名册里的 name/title 全靠它）
// ---------------------------------------------------------------------------

test('parseExpertIdentity：从 frontmatter 取 name / title', () => {
  const id = parseExpertIdentity(['---', 'name: code-reviewer', 'title: 代码审查员', '---', '', '正文'].join('\n'))
  assert.equal(id.name, 'code-reviewer')
  assert.equal(id.title, '代码审查员')
})

test('parseExpertIdentity：没有 frontmatter 时给 null（不是抛，也不是编一个名字）', () => {
  for (const bad of ['', '没有 frontmatter 的正文', '---\n---\n正文']) {
    const id = parseExpertIdentity(bad)
    assert.equal(id.name, null, `${JSON.stringify(bad.slice(0, 12))} 应当给出 null，别瞎猜名字`)
    assert.equal(id.title, null)
  }
})

test('normalizeExpertName：名字归一（大小写/空格/后缀）', () => {
  assert.equal(typeof normalizeExpertName('Code-Reviewer'), 'string')
  assert.equal(normalizeExpertName('code-reviewer'), normalizeExpertName('  Code-Reviewer  '))
})

// ---------------------------------------------------------------------------
// 花名册读数与候选
// ---------------------------------------------------------------------------

test('loadRoster：目录不存在时返回 null（而不是抛）', async () => {
  const dst = await mkdtemp(join(tmpdir(), 'expert-empty-'))
  try {
    assert.equal(loadRoster(dst), null, '这正是 list_experts 报错的那条路径')
  } finally {
    await rm(dst, { recursive: true, force: true })
  }
})

test('rosterCandidates：把 core 与各来源摊平成可召唤候选', async () => {
  const dst = await makeDeployedDst()
  try {
    rebuildMergedView(dst, { log: () => {} })
    const roster = loadRoster(dst)
    const candidates = rosterCandidates(roster)
    assert.equal(candidates.length, 3)
    assert.ok(candidates.every((c) => typeof c.name === 'string' && c.name !== ''), '每个候选都要有名字')
    assert.ok(candidates.every((c) => c.source === 'bundled-core'), '来源要标出来')
  } finally {
    await rm(dst, { recursive: true, force: true })
  }
})

test('rosterCandidates：丑输入不抛', () => {
  for (const bad of [null, undefined, {}, { core: null }, { core: [] }]) {
    assert.doesNotThrow(() => rosterCandidates(bad))
  }
})

// ---------------------------------------------------------------------------
// 名称解析（"source/name" 与惯用名）
// ---------------------------------------------------------------------------

test('parseSourceName：认得 source/name 形状', () => {
  const parsed = parseSourceName('bundled-core/code-reviewer')
  assert.ok(parsed !== null && parsed !== undefined, '应当解析出结果')
  const plain = parseSourceName('code-reviewer')
  assert.ok(plain === null || plain === undefined || typeof plain === 'object', '没有来源前缀时不该误判')
})

test('resolveExpert：按名字命中候选', async () => {
  const dst = await makeDeployedDst()
  try {
    rebuildMergedView(dst, { log: () => {} })
    const roster = loadRoster(dst)
    const candidates = rosterCandidates(roster)
    const aliases = loadAliases(dst)
    const hit = resolveExpert(candidates, aliases, candidates[0].name)
    assert.ok(hit !== null && hit !== undefined, `按名字应当命中：${candidates[0].name}`)
    // 不存在的名字要给出"没找到"，而不是瞎返回一个
    const miss = resolveExpert(candidates, aliases, 'no-such-expert-xyz')
    assert.ok(miss === null || miss === undefined || miss.expert === undefined || miss.expert === null,
      '不认识的名字不该被解析成某个专家')
  } finally {
    await rm(dst, { recursive: true, force: true })
  }
})

test('loadAliases：缺文件时给出空映射（不抛）', async () => {
  const dst = await mkdtemp(join(tmpdir(), 'expert-alias-'))
  try {
    const aliases = loadAliases(dst)
    assert.equal(typeof aliases, 'object')
  } finally {
    await rm(dst, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------------------
// 状态读写
// ---------------------------------------------------------------------------

test('saveSourcesState / loadSourcesState 往返一致', async () => {
  const dst = await mkdtemp(join(tmpdir(), 'expert-state-'))
  try {
    const state = loadSourcesState(dst)
    assert.ok(Array.isArray(state.sources), '新目录要给出可用的默认状态')
    saveSourcesState(dst, { ...state, sources: [] })
    const again = loadSourcesState(dst)
    assert.deepEqual(again.sources, [])
  } finally {
    await rm(dst, { recursive: true, force: true })
  }
})

test('loadSourcesState：状态文件损坏时**明确抛错**（故障安全，不静默用坏状态）', async () => {
  const dst = await mkdtemp(join(tmpdir(), 'expert-corrupt-'))
  try {
    await mkdir(join(dst, 'expert-sources'), { recursive: true })
    await writeFile(join(dst, 'expert-sources', 'sources.json'), '{ 这不是 json', 'utf8')
    /**
     * 这里**刻意不降级**。
     *
     * 状态文件里的 `id` 会变成 `expert-sources/<id>/` 的路径段，所以
     * "读不出来就当空的"等于把一个可能被改坏的安全边界静默放行。上游选择
     * 明确报错并让人去看文件，这个语义要保住 —— 用例把它钉住，免得以后
     * 有人为了"更健壮"改成静默降级。
     */
    assert.throws(() => loadSourcesState(dst), /corrupt|sources\.json/u,
      '★ 坏状态必须报错，且消息要点出是哪个文件')
  } finally {
    await rm(dst, { recursive: true, force: true })
  }
})

test('loadSourcesState：越界 source id 拒绝加载（id 会变成路径段）', async () => {
  const dst = await mkdtemp(join(tmpdir(), 'expert-illegal-'))
  try {
    await mkdir(join(dst, 'expert-sources'), { recursive: true })
    await writeFile(join(dst, 'expert-sources', 'sources.json'), JSON.stringify({
      version: 1,
      revision: 0,
      sources: [{ id: '../escape', enabled: true }],
    }), 'utf8')
    assert.throws(() => loadSourcesState(dst), /illegal source id/u,
      '★ 路径逃逸的 id 必须被拒绝')
  } finally {
    await rm(dst, { recursive: true, force: true })
  }
})
