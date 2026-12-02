/**
 * The workbench templates (`vyra.workbench/1`) the market publishes.
 *
 * A template is a curated bundle of plugins for one business scenario: the data
 * behind a shelf card, not an npm package. `build-index.mjs` projects this list
 * into the index's top-level `workbenches[]`; `verify-index.ts` checks what was
 * written back against `workbench-schema.mjs`.
 *
 * Order is shelf order: `starter` is the cold-start recommendation and leads.
 * Member names must be the exact package names `docs/index.json` carries (scopes
 * included) — a renamed member fails the build rather than shipping a broken
 * promise. Every `when.platforms` value must be in `WHEN_PLATFORMS`.
 *
 * A member without `role` is a plain plugin (`member`); `workbench` is the
 * member whose panel is this workbench's home, `domain`/`tool` say how it helps.
 *
 * @module dsh-vyra-plugins/workbench-manifest
 */

/** Every template shares this revision stamp; bump all of them together. */
const UPDATED_AT = '2026-12-02T00:00:00Z'

/**
 * `nav[].id` for a template's main panel.
 * @param member - the package that owns the panel.
 * @returns `workbench|<package>` — the panel key a workbench uses for `main`.
 */
const panel = (member) => `workbench|${member}`

/** The `main` panel key a template opens by default. */
export const WORKBENCH_TEMPLATES = [
  {
    schema: 'vyra.workbench/1',
    id: 'starter',
    title: { zh: '入门三件套', en: 'Getting started' },
    description: {
      zh: '刚装上 DSH 的最小起点：一个能直接用的模型、一个文件面板、一个插件市场。',
      en: 'The smallest sensible start: a model you can use right away, a file panel and the plugin market.',
    },
    audience: { roles: ['beginner'], notes: '第一次用 DSH，想先跑起来' },
    source: 'vyra',
    members: [
      { name: 'dsh-vyra-free-model', title: { zh: '免费模型' }, required: true, role: 'workbench' },
      { name: 'dsh-vyra-file-manager', title: { zh: '文件管理' }, role: 'domain' },
      { name: 'dsh-vyra-plugin-market', title: { zh: '插件市场' }, required: true, role: 'tool' },
    ],
    nav: [{ id: panel('dsh-vyra-free-model'), label: { zh: '模型', en: 'Models' }, workbench: 'dsh-vyra-free-model' }],
    actions: [
      { id: 'open-market', label: { zh: '逛插件市场', en: 'Open the market' }, workbench: 'dsh-vyra-plugin-market' },
      { id: 'open-files', label: { zh: '打开文件面板', en: 'Open files' }, workbench: 'dsh-vyra-file-manager' },
    ],
    capabilities: {
      zh: '在这个工作台里，我可以帮你挑一个能直接用的免费模型、翻看和整理本地文件、从插件市场按需加装能力；遇到不熟悉的插件名时我会先去市场里确认，不会编造包名。',
      en: 'Here I can help you pick a free model that works out of the box, browse and tidy local files, and add capabilities from the plugin market as you need them; when a plugin name is unclear I look it up in the market instead of guessing.',
    },
    updatedAt: UPDATED_AT,
  },
  {
    schema: 'vyra.workbench/1',
    id: 'creator',
    title: { zh: '自媒体创作', en: 'Creator' },
    description: {
      zh: '一句话记灵感，一路做到脚本、封面、分镜与成片。',
      en: 'Capture an idea in one line, then take it to a script, cover, storyboard and final cut.',
    },
    audience: { roles: ['creator'], notes: '面向短视频与公众号作者' },
    source: 'vyra',
    members: [
      { name: 'dsh-vyra-media-desk', title: { zh: '自媒体工作台' }, required: true, role: 'workbench' },
      { name: 'dsh-vyra-file-manager', title: { zh: '文件管理' }, role: 'domain' },
      { name: 'dsh-ffmpeg', title: { zh: '音视频处理' }, role: 'tool' },
      { name: 'dsh-vyra-screen-recorder', title: { zh: '录屏' }, role: 'tool' },
      {
        name: 'dsh-remotion',
        title: { zh: 'Remotion 视频' },
        enabled: false,
        role: 'tool',
        when: { platforms: ['win32', 'darwin'] },
      },
    ],
    nav: [
      { id: panel('dsh-vyra-media-desk'), label: { zh: '灵感', en: 'Ideas' }, workbench: 'dsh-vyra-media-desk' },
    ],
    actions: [
      { id: 'capture-idea', label: { zh: '记一个灵感', en: 'Capture an idea' }, workbench: 'dsh-vyra-media-desk' },
      { id: 'make-cover', label: { zh: '生成封面', en: 'Make a cover' }, workbench: 'dsh-vyra-media-desk' },
      { id: 'export-clip', label: { zh: '导出成片', en: 'Export the clip' }, workbench: 'dsh-ffmpeg' },
    ],
    capabilities: {
      zh: '在这个工作台里，我可以帮你把一句话扩写成脚本、按你的风格出封面和分镜、把素材拼成成片、安排发布时间；需要录屏或剪辑时我会调用对应的插件完成。',
      en: 'Here I can turn one line into a script, produce style-matched covers and storyboards, cut assets into a clip and plan a posting schedule, calling the screen recorder or the media tools when a step needs them.',
    },
    updatedAt: UPDATED_AT,
  },
  {
    schema: 'vyra.workbench/1',
    id: 'shop',
    title: { zh: '电商客服', en: 'Shop support' },
    description: {
      zh: '盯闲鱼与微信里的买家消息，按商品资料回话，售出后自动发货。',
      en: 'Watch buyer messages on Xianyu and WeChat, answer from your product notes, and deliver automatically after a sale.',
    },
    audience: { roles: ['business'], notes: '个体卖家与小店客服' },
    source: 'vyra',
    members: [
      { name: 'dsh-vyra-xianyu-delivery', title: { zh: '闲鱼客服' }, required: true, role: 'workbench' },
      { name: 'dsh-vyra-wechat-local', title: { zh: '本地微信' }, role: 'domain' },
      { name: 'dsh-vyra-file-manager', title: { zh: '文件管理' }, role: 'domain' },
      { name: '@lanxiake/dsh-im', title: { zh: '即时通讯桥接' }, enabled: false, role: 'tool' },
    ],
    nav: [
      { id: panel('dsh-vyra-xianyu-delivery'), label: { zh: '买家消息', en: 'Buyer chats' }, workbench: 'dsh-vyra-xianyu-delivery' },
    ],
    actions: [
      { id: 'reply-buyer', label: { zh: '回一条买家消息', en: 'Answer a buyer' }, workbench: 'dsh-vyra-xianyu-delivery' },
      { id: 'deliver-order', label: { zh: '自动发货', en: 'Deliver the order' }, workbench: 'dsh-vyra-xianyu-delivery' },
    ],
    capabilities: {
      zh: '在这个工作台里，我可以帮你列出未读的买家消息、按商品资料与议价底线回话、在订单售出后按卡券自动发货，并把需要你本人决定的问题挑出来问你。',
      en: 'Here I can list unread buyer messages, reply from your product notes within your price floor, deliver an order automatically from its card pool, and bring you the questions that need your own decision.',
    },
    updatedAt: UPDATED_AT,
  },
  {
    schema: 'vyra.workbench/1',
    id: 'dev',
    title: { zh: '开发', en: 'Developer' },
    description: {
      zh: '把需求拆成可跑的流程，交给子代理并行实现，再在一台机器上收口。',
      en: 'Turn a request into a runnable workflow, fan it out to subagents, and land it from one terminal.',
    },
    audience: { roles: ['developer'], notes: '写代码、跑工作流、管多智能体' },
    source: 'vyra',
    members: [
      { name: '@xiaoso/dsh-workflow-lite', title: { zh: '轻量工作流' }, required: true, role: 'workbench' },
      { name: 'dsh-vyra-agent-cli-manager', title: { zh: 'Agent CLI 管理' }, role: 'tool' },
      { name: 'dsh-vyra-agent-manager', title: { zh: '智能体管理' }, role: 'domain' },
      { name: '@anht3889/dsh-superpowers', title: { zh: 'Superpowers 技能' }, role: 'tool' },
      { name: 'dsh-vyra-ssh-terminal', title: { zh: 'SSH 终端' }, enabled: false, role: 'tool' },
      { name: '@nanmicoder/dsh-agent-teams', title: { zh: '智能体团队' }, enabled: false, role: 'tool' },
    ],
    nav: [
      { id: panel('@xiaoso/dsh-workflow-lite'), label: { zh: '工作流', en: 'Workflows' }, workbench: '@xiaoso/dsh-workflow-lite' },
    ],
    actions: [
      { id: 'new-workflow', label: { zh: '起一张工作流图', en: 'Start a workflow' }, workbench: '@xiaoso/dsh-workflow-lite' },
      { id: 'new-agent', label: { zh: '造一个智能体', en: 'Build an agent' }, workbench: 'dsh-vyra-agent-manager' },
      { id: 'browse-skills', label: { zh: '翻技能', en: 'Browse skills' }, workbench: '@anht3889/dsh-superpowers' },
    ],
    capabilities: {
      zh: '在这个工作台里，我可以帮你把需求拆成一张工作流图、按技能流程一步步实现、用一个智能体承接重复的活、需要并行时交给智能体团队，并在远端机器上执行命令。',
      en: 'Here I can turn a request into a workflow graph, implement it step by step with the bundled skills, hand repetitive work to a configured agent, fan out to an agent team when that pays off, and run commands on a remote machine.',
    },
    updatedAt: UPDATED_AT,
  },
  {
    schema: 'vyra.workbench/1',
    id: 'office',
    title: { zh: '办公与写作', en: 'Office and writing' },
    description: {
      zh: '读资料、整笔记、写稿子：选中即问、OCR 取字、音视频转文字。',
      en: 'Read, organise and write: ask about a selection, pull text out of scans, and turn audio into notes.',
    },
    audience: { roles: ['writer'], notes: '写稿、读长文、整理资料' },
    source: 'vyra',
    members: [
      { name: 'dsh-vyra-studymate', title: { zh: '学习伴侣' }, required: true, role: 'workbench' },
      { name: 'dsh-vyra-system-selection', title: { zh: '系统划词' }, role: 'domain' },
      { name: '@yuehancn/dsh-tool-ocr', title: { zh: 'OCR 取字' }, role: 'tool' },
      { name: 'dsh-ffmpeg', title: { zh: '音视频处理' }, enabled: false, role: 'tool' },
    ],
    nav: [
      { id: panel('dsh-vyra-studymate'), label: { zh: '资料', en: 'Library' }, workbench: 'dsh-vyra-studymate' },
    ],
    actions: [
      { id: 'open-library', label: { zh: '打开学习资料', en: 'Open the library' }, workbench: 'dsh-vyra-studymate' },
      { id: 'read-scan', label: { zh: '从图片取字', en: 'Read text from an image' }, workbench: '@yuehancn/dsh-tool-ocr' },
    ],
    capabilities: {
      zh: '在这个工作台里，我可以帮你把长文、扫描件和音视频整理成可检索的笔记，按你的语气起草和改写稿件，并从你随手划选的文字出发回答或续写。',
      en: 'Here I can turn long articles, scans and recordings into searchable notes, draft and revise in your own voice, and answer or continue from whatever text you select anywhere on screen.',
    },
    updatedAt: UPDATED_AT,
  },
]
