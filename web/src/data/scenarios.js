/**
 * 营销价值地图静态数据（由 Vite 打包，零 fetch / 零骨架屏）。
 *
 * 契约：
 * - 本模块只存 id、权威包名、状态与 i18n key；全部文案见 web/src/i18n/{zh,en}.json。
 * - 严禁写入 web/public/site/*.json：scripts/build-site-data.mjs 会清空该目录的所有 .json。
 * - listed:true 的包名必须 ∈ docs/index.json 的 34 包；listed:false 必须 ∉ 34 包。
 * - pkgToSuites 由所有 chain[].pkg 在模块加载时生成，供 Detail 回链 / 条件 notice / 同套件插件共用。
 */

export const SUITE_ANCHORS = {
  acquisition: '#s-funnel',
  xianyu: '#suite-xianyu',
  creator: '#suite-creator',
  private: '#suite-private',
  automation: '#suite-automation',
  differentiation: '#s-differentiation',
  distribution: '#s-matrix',
}

export const suites = [
  {
    id: 'acquisition',
    tier: 1,
    priority: 'P0',
    anchor: SUITE_ANCHORS.acquisition,
    titleKey: 'scenarios.funnel.title',
    summaryKey: 'scenarios.funnel.intro',
    chain: [
      { pkg: 'dsh-vyra-free-model', listed: true, role: 'entry', noteKey: 'scenarios.funnel.step1.body' },
      { pkg: 'dsh-vyra-plugin-market', listed: true, role: 'core', noteKey: 'scenarios.funnel.step2.body' },
      {
        pkg: 'vyra-free-theme',
        listed: false,
        role: 'planned',
        unlistedReason: 'not-indexed',
        noteKey: 'scenarios.funnel.step3.body',
      },
    ],
    noticeKeys: [],
  },
  {
    id: 'xianyu',
    tier: 2,
    priority: 'P0',
    anchor: SUITE_ANCHORS.xianyu,
    titleKey: 'scenarios.suites.xianyu.title',
    summaryKey: 'scenarios.suites.xianyu.summary',
    chain: [
      { pkg: 'dsh-vyra-xianyu-hunter', listed: true, role: 'entry', noteKey: 'scenarios.suites.xianyu.nodes.hunter' },
      {
        pkg: 'dsh-vyra-card-voucher',
        listed: false,
        role: 'planned',
        unlistedReason: 'not-indexed',
        noteKey: 'scenarios.suites.xianyu.nodes.voucher',
      },
      { pkg: 'dsh-vyra-xianyu-delivery', listed: true, role: 'core', noteKey: 'scenarios.suites.xianyu.nodes.delivery' },
      {
        pkg: 'dsh-vyra-fishshop',
        listed: false,
        role: 'planned',
        unlistedReason: 'directory-exists',
        noteKey: 'scenarios.suites.xianyu.nodes.fishshop',
      },
    ],
    noticeKeys: ['compliance', 'autoFillGap'],
  },
  {
    id: 'creator',
    tier: 2,
    priority: 'P0',
    anchor: SUITE_ANCHORS.creator,
    titleKey: 'scenarios.suites.creator.title',
    summaryKey: 'scenarios.suites.creator.summary',
    chain: [
      { pkg: 'dsh-vyra-media-studio', listed: true, role: 'entry', noteKey: 'scenarios.suites.creator.nodes.studio' },
      { pkg: 'dsh-vyra-media-desk', listed: true, role: 'core', noteKey: 'scenarios.suites.creator.nodes.desk' },
      { pkg: 'dsh-remotion', listed: true, role: 'support', noteKey: 'scenarios.suites.creator.nodes.remotion' },
      { pkg: 'dsh-ffmpeg', listed: true, role: 'support', noteKey: 'scenarios.suites.creator.nodes.ffmpeg' },
      { pkg: 'dsh-vyra-screen-recorder', listed: true, role: 'support', noteKey: 'scenarios.suites.creator.nodes.recorder' },
    ],
    collaboration: {
      from: 'dsh-vyra-media-studio',
      to: 'dsh-vyra-media-desk',
      verified: true,
      evidenceKey: 'scenarios.suites.creator.collaboration',
    },
    noticeKeys: ['publishApiGap', 'utmGap'],
  },
  {
    id: 'private',
    tier: 2,
    priority: 'P1',
    anchor: SUITE_ANCHORS.private,
    titleKey: 'scenarios.suites.private.title',
    summaryKey: 'scenarios.suites.private.summary',
    chain: [
      { pkg: '@lanxiake/dsh-im', listed: true, role: 'entry', noteKey: 'scenarios.suites.private.nodes.im' },
      { pkg: 'dsh-vyra-wechat-local', listed: true, role: 'core', noteKey: 'scenarios.suites.private.nodes.wechat' },
      { pkg: '@xiaoso/dsh-workflow-lite', listed: true, role: 'support', noteKey: 'scenarios.suites.private.nodes.workflow' },
    ],
    noticeKeys: ['compliance', 'scrmGap'],
  },
  {
    id: 'automation',
    tier: 2,
    priority: 'P1',
    anchor: SUITE_ANCHORS.automation,
    titleKey: 'scenarios.suites.automation.title',
    summaryKey: 'scenarios.suites.automation.summary',
    chain: [
      { pkg: 'dsh-vyra-workbench', listed: true, role: 'entry', noteKey: 'scenarios.suites.automation.nodes.workbench' },
      { pkg: '@xiaoso/dsh-workflow-lite', listed: true, role: 'core', noteKey: 'scenarios.suites.automation.nodes.workflow' },
      { pkg: 'dsh-expert-orchestrator', listed: true, role: 'support', noteKey: 'scenarios.suites.automation.nodes.orchestrator' },
      { pkg: 'dsh-vyra-agent-team', listed: true, role: 'support', noteKey: 'scenarios.suites.automation.nodes.agentTeam' },
      { pkg: 'dsh-vyra-dsh-pilot', listed: true, role: 'support', noteKey: 'scenarios.suites.automation.nodes.pilot' },
    ],
    noticeKeys: [],
  },
  {
    id: 'differentiation',
    tier: 3,
    priority: 'P0',
    anchor: SUITE_ANCHORS.differentiation,
    titleKey: 'scenarios.differentiation.title',
    summaryKey: 'scenarios.differentiation.intro',
    chain: [
      { pkg: 'dsh-vyra-dsh-console', listed: true, role: 'entry', noteKey: 'scenarios.differentiation.nodes.console' },
      { pkg: 'dsh-vyra-dsh-pilot', listed: true, role: 'core', noteKey: 'scenarios.differentiation.nodes.pilot' },
      { pkg: 'dsh-vyra-skill-mcp-manager', listed: true, role: 'support', noteKey: 'scenarios.differentiation.nodes.skill' },
      { pkg: 'dsh-vyra-agent-cli-manager', listed: true, role: 'support', noteKey: 'scenarios.differentiation.nodes.cli' },
      { pkg: '@lanxiake/dsh-im', listed: true, role: 'support', noteKey: 'scenarios.differentiation.nodes.im' },
      { pkg: 'dsh-vyra-studymate', listed: true, role: 'support', noteKey: 'scenarios.differentiation.nodes.studymate' },
      { pkg: 'dsh-remotion', listed: true, role: 'support', noteKey: 'scenarios.differentiation.nodes.remotion' },
    ],
    noticeKeys: ['imEndorsement'],
  },
  {
    id: 'distribution',
    tier: 2,
    priority: 'P2',
    anchor: SUITE_ANCHORS.distribution,
    titleKey: 'scenarios.matrix.stageTitle',
    summaryKey: 'scenarios.matrix.stageSummary',
    chain: [
      { pkg: 'dsh-vyra-free-model', listed: true, role: 'entry' },
      { pkg: 'dsh-vyra-studymate', listed: true, role: 'core' },
      { pkg: 'dsh-claude-artifacts', listed: true, role: 'support' },
      { pkg: 'dsh-boot-duel', listed: true, role: 'support' },
    ],
    noticeKeys: ['utmGap', 'publishApiGap'],
  },
]

/** 7 环节矩阵：packages 仅含权威包名；gapKey 不得为空。 */
export const stages = [
  {
    id: 'entry',
    order: 1,
    titleKey: 'scenarios.stages.entry.title',
    packages: ['dsh-vyra-free-model', 'dsh-vyra-plugin-market'],
    canDoKey: 'scenarios.stages.entry.canDo',
    gapKey: 'scenarios.stages.gapNone',
  },
  {
    id: 'lead',
    order: 2,
    titleKey: 'scenarios.stages.lead.title',
    packages: ['dsh-vyra-xianyu-hunter', 'dsh-vyra-file-manager'],
    canDoKey: 'scenarios.stages.lead.canDo',
    gapKey: 'scenarios.notices.autoFillGap.title',
  },
  {
    id: 'convert',
    order: 3,
    titleKey: 'scenarios.stages.convert.title',
    packages: ['dsh-vyra-xianyu-delivery', 'dsh-vyra-wechat-local'],
    canDoKey: 'scenarios.stages.convert.canDo',
    gapKey: 'scenarios.notices.confirmWritesGap.title',
  },
  {
    id: 'content',
    order: 4,
    titleKey: 'scenarios.stages.content.title',
    packages: [
      'dsh-vyra-media-studio',
      'dsh-vyra-media-desk',
      'dsh-vyra-screen-recorder',
      'dsh-remotion',
      'dsh-ffmpeg',
    ],
    canDoKey: 'scenarios.stages.content.canDo',
    gapKey: 'scenarios.stages.gapNone',
  },
  {
    id: 'publish',
    order: 5,
    titleKey: 'scenarios.stages.publish.title',
    packages: ['dsh-vyra-media-desk', 'dsh-vyra-studymate'],
    canDoKey: 'scenarios.stages.publish.canDo',
    gapKey: 'scenarios.notices.publishApiGap.title',
  },
  {
    id: 'retention',
    order: 6,
    titleKey: 'scenarios.stages.retention.title',
    packages: ['@lanxiake/dsh-im', 'dsh-vyra-wechat-local', '@xiaoso/dsh-workflow-lite'],
    canDoKey: 'scenarios.stages.retention.canDo',
    gapKey: 'scenarios.notices.scrmGap.title',
  },
  {
    id: 'amplify',
    order: 7,
    titleKey: 'scenarios.stages.amplify.title',
    packages: ['dsh-vyra-free-model', 'dsh-vyra-studymate', 'dsh-claude-artifacts', 'dsh-boot-duel'],
    canDoKey: 'scenarios.stages.amplify.canDo',
    gapKey: 'scenarios.notices.utmGap.title',
  },
]

/**
 * 合规边界与已知缺口统一数据源。
 * /scenarios#s-boundaries、Docs#docs-boundaries 与 PluginDetail 条件提示共用此表。
 * appliesTo 仅填权威包名；planned 类目不关联详情页。
 */
export const notices = [
  {
    id: 'compliance',
    tone: 'compliance',
    titleKey: 'scenarios.notices.compliance.title',
    bodyKey: 'scenarios.notices.compliance.body',
    appliesTo: [
      'dsh-vyra-xianyu-hunter',
      'dsh-vyra-xianyu-delivery',
      '@lanxiake/dsh-im',
      'dsh-vyra-wechat-local',
      '@xiaoso/dsh-workflow-lite',
    ],
  },
  {
    id: 'autoFillGap',
    tone: 'gap',
    titleKey: 'scenarios.notices.autoFillGap.title',
    bodyKey: 'scenarios.notices.autoFillGap.body',
    appliesTo: ['dsh-vyra-xianyu-hunter', 'dsh-vyra-xianyu-delivery'],
  },
  {
    id: 'confirmWritesGap',
    tone: 'gap',
    titleKey: 'scenarios.notices.confirmWritesGap.title',
    bodyKey: 'scenarios.notices.confirmWritesGap.body',
    // confirmWrites 属于 dsh-vyra-fishshop 的预留字段，不跨包挂到 delivery 详情页。
    appliesTo: [],
  },
  {
    id: 'publishApiGap',
    tone: 'gap',
    titleKey: 'scenarios.notices.publishApiGap.title',
    bodyKey: 'scenarios.notices.publishApiGap.body',
    appliesTo: ['dsh-vyra-media-studio', 'dsh-vyra-media-desk', 'dsh-vyra-screen-recorder'],
  },
  {
    id: 'utmGap',
    tone: 'gap',
    titleKey: 'scenarios.notices.utmGap.title',
    bodyKey: 'scenarios.notices.utmGap.body',
    appliesTo: [
      'dsh-vyra-media-studio',
      'dsh-vyra-media-desk',
      'dsh-vyra-free-model',
      'dsh-claude-artifacts',
      'dsh-boot-duel',
    ],
  },
  {
    id: 'scrmGap',
    tone: 'gap',
    titleKey: 'scenarios.notices.scrmGap.title',
    bodyKey: 'scenarios.notices.scrmGap.body',
    appliesTo: ['@lanxiake/dsh-im', 'dsh-vyra-wechat-local', '@xiaoso/dsh-workflow-lite'],
  },
  {
    id: 'imEndorsement',
    tone: 'planned',
    titleKey: 'scenarios.notices.imEndorsement.title',
    bodyKey: 'scenarios.notices.imEndorsement.body',
    appliesTo: [],
  },
]

/** 底部「规划中」3 包纯文字清单（均未收录，无 href / 无安装命令 / 无 Detail 路由）。 */
export const plannedPackages = [
  { pkg: 'vyra-free-theme', unlistedReason: 'not-indexed', labelKey: 'scenarios.common.unlisted' },
  { pkg: 'dsh-vyra-card-voucher', unlistedReason: 'not-indexed', labelKey: 'scenarios.common.unlisted' },
  { pkg: 'dsh-vyra-fishshop', unlistedReason: 'directory-exists', labelKey: 'scenarios.common.unlistedDirectory' },
]

/**
 * 5 个工作台模板（真实 id 来自 docs/index.json）。
 * 仅存结构 + i18n key，展示文案与中文标题/简介与 docs/index.json 对齐。
 */
export const workbenches = [
  {
    id: 'starter',
    titleKey: 'scenarios.workbenches.items.starter.title',
    summaryKey: 'scenarios.workbenches.items.starter.summary',
    members: [
      { name: 'dsh-vyra-free-model', required: true, enabled: true },
      { name: 'dsh-vyra-file-manager', required: false, enabled: true },
      { name: 'dsh-vyra-plugin-market', required: true, enabled: true },
    ],
  },
  {
    id: 'creator',
    titleKey: 'scenarios.workbenches.items.creator.title',
    summaryKey: 'scenarios.workbenches.items.creator.summary',
    members: [
      { name: 'dsh-vyra-media-desk', required: true, enabled: true },
      { name: 'dsh-vyra-file-manager', required: false, enabled: true },
      { name: 'dsh-ffmpeg', required: false, enabled: true },
      { name: 'dsh-vyra-screen-recorder', required: false, enabled: true },
      { name: 'dsh-remotion', required: false, enabled: false },
    ],
  },
  {
    id: 'shop',
    titleKey: 'scenarios.workbenches.items.shop.title',
    summaryKey: 'scenarios.workbenches.items.shop.summary',
    members: [
      { name: 'dsh-vyra-xianyu-delivery', required: true, enabled: true },
      { name: 'dsh-vyra-wechat-local', required: false, enabled: true },
      { name: 'dsh-vyra-file-manager', required: false, enabled: true },
      { name: '@lanxiake/dsh-im', required: false, enabled: false },
    ],
  },
  {
    id: 'dev',
    titleKey: 'scenarios.workbenches.items.dev.title',
    summaryKey: 'scenarios.workbenches.items.dev.summary',
    members: [
      { name: '@xiaoso/dsh-workflow-lite', required: true, enabled: true },
      { name: 'dsh-vyra-agent-cli-manager', required: false, enabled: true },
      { name: 'dsh-vyra-agent-manager', required: false, enabled: true },
      { name: '@anht3889/dsh-superpowers', required: false, enabled: true },
      { name: 'dsh-vyra-ssh-terminal', required: false, enabled: false },
      { name: '@nanmicoder/dsh-agent-teams', required: false, enabled: false },
    ],
  },
  {
    id: 'office',
    titleKey: 'scenarios.workbenches.items.office.title',
    summaryKey: 'scenarios.workbenches.items.office.summary',
    members: [
      { name: 'dsh-vyra-studymate', required: true, enabled: true },
      { name: 'dsh-vyra-system-selection', required: false, enabled: true },
      { name: '@yuehancn/dsh-tool-ocr', required: false, enabled: true },
      { name: 'dsh-ffmpeg', required: false, enabled: false },
    ],
  },
]

/** 由所有 chain[].pkg 生成的反查索引：pkg → suiteId[]。 */
export const pkgToSuites = (() => {
  const map = new Map()
  for (const suite of suites) {
    for (const node of suite.chain) {
      const list = map.get(node.pkg) ?? []
      if (!list.includes(suite.id)) list.push(suite.id)
      map.set(node.pkg, list)
    }
  }
  return map
})()

export const noticeById = new Map(notices.map((notice) => [notice.id, notice]))
export const suiteById = new Map(suites.map((suite) => [suite.id, suite]))

/** `/scenarios` 锚点导航（6 项）。 */
export const scenarioAnchors = [
  { id: 's-funnel', labelKey: 'scenarios.anchors.funnel' },
  { id: 's-suites', labelKey: 'scenarios.anchors.suites' },
  { id: 's-differentiation', labelKey: 'scenarios.anchors.differentiation' },
  { id: 's-matrix', labelKey: 'scenarios.anchors.matrix' },
  { id: 's-workbenches', labelKey: 'scenarios.anchors.workbenches' },
  { id: 's-boundaries', labelKey: 'scenarios.anchors.boundaries' },
]

/** `/scenarios` 的 6 项锚点 + 4 个子锚点，供 hash 状态机聚焦对应 h2/h3。 */
export const scenarioTargetIds = [
  ...scenarioAnchors.map((item) => item.id),
  'suite-xianyu',
  'suite-creator',
  'suite-private',
  'suite-automation',
]
