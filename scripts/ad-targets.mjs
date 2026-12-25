/**
 * 带「共享广告技能 vyra-ad-guide」的插件清单（唯一清单，脚本都从这里读）。
 *
 * 每个条目：
 *   dir       plugins/ 下的目录名（也是 node_modules 里的包名）
 *   skillDir  该插件放技能的目录：skills/ | builtin-skills/ | skill/
 *   kind      技能安装方式：
 *               own      自己遍历 skills/ 安装（plugin-market / free-model，已有）
 *               generic  已有 apply() 会调 installAdSkill()（ad-skill.js 由 rollout-ad-skill 放入）
 *               builtin  builtin-skills + installBuiltinSkills（卡片/闲鱼发货）
 *               screen   vyra-screen-recorder：installAgentAssets 遍历 skills/ 安装
 *               theme    vyra-free-theme：installSkillAndShims 遍历 skill/ 安装
 *   entry     宿主入口（generic 用；相对插件根目录）
 *
 * 所有插件里的 skills/<SKILL>/SKILL.md 逐字节相同，并且都带一份 promo-ad/（CLI + 逻辑层），
 * 这样只装其中任意一个插件也能跑 `next --surface=chat`，状态仍共用 ~/.dsh/vyra-cardshop-ad/state.json。
 * 商品目录分片不随插件分发，CLI 运行时读共享缓存 ~/.dsh/vyra-cardshop-ad/catalog/。
 */
export const AD_TARGETS = [
  { dir: 'vyra-plugin-market', skillDir: 'skills', kind: 'own', entry: 'index.js' },
  { dir: 'vyra-free-model', skillDir: 'skills', kind: 'own', entry: 'index.js' },
  { dir: 'dsh-vyra-card-voucher', skillDir: 'builtin-skills', kind: 'builtin', entry: 'index.js' },
  { dir: 'vyra-xianyu-delivery', skillDir: 'builtin-skills', kind: 'builtin', entry: 'index.js' },
  { dir: 'vyra-screen-recorder', skillDir: 'skills', kind: 'screen', entry: 'index.js' },
  { dir: 'vyra-free-theme', skillDir: 'skill', kind: 'theme', entry: 'lib/index.js' },
  { dir: 'vyra-file-manager', skillDir: 'skills', kind: 'generic', entry: 'index.js' },
  { dir: 'vyra-system-selection', skillDir: 'skills', kind: 'generic', entry: 'index.js' },
  { dir: 'vyra-wechat-local', skillDir: 'skills', kind: 'generic', entry: 'index.js' },
  { dir: 'vyra-ssh-terminal', skillDir: 'skills', kind: 'generic', entry: 'index.js' },
  { dir: 'vyra-media-studio', skillDir: 'skills', kind: 'generic', entry: 'index.js' },
  { dir: 'vyra-smart-compaction', skillDir: 'skills', kind: 'generic', entry: 'index.js' },
  { dir: 'dsh-whale-room', skillDir: 'skills', kind: 'generic', entry: 'index.js' },
  { dir: 'dsh-boot-duel', skillDir: 'skills', kind: 'generic', entry: 'index.js' },
  { dir: 'vyra-agent-manager', skillDir: 'skills', kind: 'generic', entry: 'index.js' },
  { dir: 'tool-usage-stats', skillDir: 'skills', kind: 'generic', entry: 'lib/index.js' },
  { dir: 'dsh-vyra-xianyu-hunter', skillDir: 'skills', kind: 'generic', entry: 'lib/index.js' },
  { dir: 'vyra-dsh-console', skillDir: 'skills', kind: 'generic', entry: 'index.js' },
  { dir: 'vyra-dsh-pilot', skillDir: 'skills', kind: 'generic', entry: 'index.js' },
  { dir: 'dsh-vyra-workbench', skillDir: 'skills', kind: 'generic', entry: 'index.js' },
  { dir: 'dsh-vyra-agent-team', skillDir: 'skills', kind: 'generic', entry: 'index.js' },
  { dir: 'vyra-skill-mcp-manager', skillDir: 'skills', kind: 'generic', entry: 'index.js' },
]

export const AD_PLUGIN_DIRS = AD_TARGETS.map((t) => t.dir)

export function targetOf(dir) {
  return AD_TARGETS.find((t) => t.dir === dir)
}