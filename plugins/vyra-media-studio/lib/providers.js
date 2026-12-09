/**
 * Providers: every stage offers several ways to do it, and none is mandatory.
 *
 * The rule this file exists to enforce is that **a stage is not a single
 * implementation**. Collection has five ways in; research has three; and which
 * ones work depends on what is installed on this machine, not on what this
 * plugin assumes. So every provider declares how it runs and how to tell
 * whether it is available, and the pages render the honest answer.
 *
 * Three execution modes, and the difference matters:
 *
 * - **builtin** — this plugin runs it end to end (a feed fetch, the local
 *   pattern miner). No outside dependency.
 * - **cli** — shell out to a command the user configures. This is how a
 *   collection CLI (the social-skills family, or anything else that prints JSON)
 *   plugs in without this plugin knowing anything about it. The command template
 *   is stored on the source, so no provider is hard-wired to one binary.
 * - **guided** — we cannot run it ourselves, and we say so instead of pretending.
 *   An MCP-server crawler and an agent skill both fall here: the host cannot
 *   call another plugin's tools, so the provider hands out a task the agent (or
 *   the user) performs, and the rows come back through the `adapter` push path
 *   which is already built and deduped.
 *
 * That last distinction is the whole point of item "each stage can use several
 * schemes": one scheme being unavailable must not block the stage, and a scheme
 * we cannot execute must not silently look like one we can.
 *
 * @module dsh-vyra-media-studio/lib/providers
 */

/** How a provider is executed. */
export const MODES = {
  builtin: '本插件自己跑',
  cli: '调本机命令',
  guided: '交给 agent / 你来做，结果推回来',
  push: '别人推数据进来',
}

/**
 * Where content comes in.
 *
 * `needs` is what has to exist for `probe` to say yes; it is data rather than a
 * sentence so the UI can show a dot, and `install` is the exact command to fix
 * it, so an unavailable provider still tells you what to do.
 */
export const COLLECT_PROVIDERS = [
  {
    id: 'feed',
    label: '订阅源',
    mode: 'builtin',
    summary: '填一个 RSS / Atom 地址，定时去看有没有新东西。不需要登录。',
    needs: [],
    targetLabel: '订阅地址',
    targetHint: 'https://example.com/feed.xml',
  },
  {
    id: 'search',
    label: '关键词搜索',
    mode: 'builtin',
    summary: '把关键词交给 Agent Reach 去搜。没装 Agent Reach 就跑不了，会明说。',
    needs: ['agent-reach'],
    targetLabel: '搜索关键词',
    targetHint: '周报 自动化',
    install: '装上 Agent Reach 之后这条就能用',
  },
  {
    id: 'mediacrawler',
    label: 'MediaCrawler',
    mode: 'guided',
    summary: '小红书 / 抖音 / B站 / 微博 / 快手 / 知乎。它是个 MCP 服务，本插件调不到，'
      + '所以这里出任务、它采完推回来。',
    needs: ['plugin:dsh-mediacrawler'],
    targetLabel: '平台或关键词',
    targetHint: '小红书 周报',
    install: 'dsh plugin install dsh-mediacrawler',
    /**
     * Kept listed but never available.
     *
     * The adapter itself is fine; the crawler it wraps is gone. MediaCrawler's
     * author deleted every line of source and published a discontinuation
     * notice, explicitly asking that nobody re-publish or fork it. Offering this
     * as a working option would send the user to install a package that can only
     * fail, so the honest answer is a visible row that says why.
     */
    retired: 'MediaCrawler 已永久停止维护并删除全部代码，这个适配器没有引擎可挂载',
  },
  {
    id: 'cli',
    label: '采集 CLI',
    mode: 'cli',
    summary: '调本机任意一个能输出 JSON 的采集命令（social-skills 那套 12 平台的 CLI 就是这种）。'
      + '命令模板自己填，{query} 换成关键词，{limit} 换成条数。',
    needs: ['cli'],
    targetLabel: '关键词',
    targetHint: '周报',
    needsCommand: true,
  },
  {
    id: 'adapter',
    label: '外部推送',
    mode: 'push',
    summary: '给别的采集工具留的入口。它们把数据推到这个源上，去重和归一化还是本插件做。',
    needs: [],
    targetLabel: '外部标识',
    targetHint: 'mediacrawler',
  },
]

/**
 * How research gets done.
 *
 * The local miner is always available and always deterministic. The other two
 * are guided: they are genuinely better at the open-web question, and they
 * cannot be called from here, so they appear as tasks rather than buttons that
 * quietly do nothing.
 */
export const RESEARCH_PROVIDERS = [
  {
    id: 'mining',
    label: '本地挖掘',
    mode: 'builtin',
    summary: '拿你已经发出去的数据做交叉统计。不用联网，样本不够会说不够。',
    needs: [],
  },
  {
    id: 'last30days',
    label: '近 30 天话题研究',
    mode: 'guided',
    summary: '搜 8 个中文平台近 30 天的真实讨论，产出带引用的报告。适合开新选题之前用。',
    // The slug is the directory the skill actually installs under, which is not
    // the package name: the package is `last30days-skill-cn` and the skill it
    // provides is `last30days-cn`. Probing the package name reported "not
    // installed" on a machine where it was installed.
    needs: ['skill:last30days-cn'],
    install: '装 last30days-skill-cn 这个插件，然后跑一次 last30days_install_skill',
  },
  {
    id: 'research-report',
    label: '可验证研究报告',
    mode: 'guided',
    summary: '要能被人逐条核对的那种报告：证据账本加逐条引用核验。适合结论要对外说的时候。',
    needs: ['plugin:dsh-research-report'],
    install: 'dsh plugin install dsh-research-report',
  },
  {
    id: 'lit-harvest',
    label: '学术文献',
    mode: 'guided',
    summary: 'OpenAlex / Crossref / arXiv / Europe PMC，按 DOI 去重并找开放获取全文。'
      + '要写有出处的长文时才用得上。',
    needs: ['plugin:dsh-lit-harvest'],
    install: 'dsh plugin install dsh-lit-harvest',
  },
]

/** Every provider of one stage, by id. */
export function providerOf(list, id) {
  return list.find((provider) => provider.id === id) ?? null
}

/**
 * Which providers are usable right now.
 *
 * `probe` is injected so this stays pure and testable: callers pass a function
 * that knows how to check for an Agent Reach CLI, an installed plugin, an
 * installed skill, or a usable command. A provider whose need is unknown comes
 * back available with a caveat rather than blocked — refusing on an unknown
 * would disable a working setup the moment a probe could not answer.
 *
 * A provider marked `retired` is always unavailable, whatever the probe says.
 * That case exists because "the package is installed" and "the thing works" are
 * different facts: an adapter can be present while the engine it wraps is gone,
 * and reporting that as an available option sends the user into a dead end.
 *
 * @param {object[]} list - one provider list.
 * @param {(need: string) => ({ ok: boolean, detail?: string })} probe
 * @returns {Array<object>} every provider with an `available` verdict attached.
 */
export function availabilityOf(list, probe) {
  return list.map((provider) => {
    if (provider.retired) {
      return {
        ...provider,
        checks: [],
        available: false,
        unknown: [],
        reason: provider.retired,
      }
    }

    const checks = provider.needs.map((need) => ({ need, ...probe(need) }))
    const failed = checks.filter((check) => check.ok === false)
    // `undefined` means "could not tell", which is not a failure.
    const unknown = checks.filter((check) => check.ok === undefined)
    return {
      ...provider,
      checks,
      available: failed.length === 0,
      unknown: unknown.map((check) => check.need),
      reason: failed.length > 0
        ? `${failed.map((check) => check.detail ?? check.need).join('；')}`
        : null,
    }
  })
}

/**
 * The task line for a guided provider.
 *
 * Written as an instruction a person or an agent can act on without reading this
 * file. It names the push route explicitly, because a task that does not say how
 * to get the data back is a dead end.
 *
 * @param {object} provider
 * @param {object} source
 * @returns {string}
 */
export function guidedTask(provider, source) {
  return [
    `用「${provider.label}」采「${source.target || source.name}」`,
    `范围：${source.platform || '不限平台'}`,
    source.keywords?.length ? `只要提到这些的：${source.keywords.join('、')}` : '关键词不限',
    '采到之后，把 {title, url, platform, excerpt, stats} 推到这个源上：',
    `POST /api/media-studio/sources/${source.id}/push`,
    '标题和链接必填，其余能填就填。去重和入库由内容决策做，别自己编号。',
  ].join('\n')
}
