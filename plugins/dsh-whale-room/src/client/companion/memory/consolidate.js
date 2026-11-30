/**
 * 从事件里提炼画像和反思。
 *
 * ## 为什么需要这一层
 *
 * 事件是「发生过什么」（几百条，30 天滚动）；
 * 画像是「她知道的关于你的事」（几十条，长期）；
 * 反思是「从多件事推出来的结论」（十几条）。
 *
 * 三者不是同一层级的东西。如果只存事件，找「用户偏深夜工作」
 * 要翻遍所有事件——那不叫记得，那叫会搜索。
 *
 * ## 为什么不做成 LLM 调用
 *
 * Memobase / ai-town 都用 LLM 做这件事（反思 prompt、画像合并 prompt）。
 * 但我们默认无模型，所以这里用**规则**：
 *
 *   · 画像：从事件里抽「稳定的属性」（作息 / 偏好 / 关注的事）
 *   · 反思：多条同类事件出现 3 次以上 → 提炼成一句结论
 *
 * 粗糙，但比没有强。而且**格式和 LLM 产出的完全一致**——
 * 将来接了模型，直接替换这个模块，调用方不用改。
 *
 * ## 借鉴的提示词（接模型时直接用）
 *
 * ai-town 的反思 prompt：
 *   "What 3 high-level insights can you infer from the above statements?"
 *   (example format: insight (because of 1, 5, 3))
 *
 * Memobase 的画像合并：
 *   APPEND / UPDATE / ABORT 三选一，防止记忆膨胀
 */

/** 画像主题：按关键词归类。 */
const TOPICS = [
  { topic: '作息', re: /深夜|凌晨|熬夜|早起|睡觉|几点|通宵|睡眠/ },
  { topic: '工作', re: /工作|上班|deadline|项目|任务|加班|提交|上线/ },
  { topic: '学习', re: /学习|看书|课程|考试|论文|研究|笔记/ },
  { topic: '技术', re: /代码|bug|函数|框架|数据库|接口|重构|npm|python|javascript/i },
  { topic: '健康', re: /健身|跑步|运动|生病|医院|睡觉|休息|累/ },
  { topic: '饮食', re: /吃|饭|咖啡|喝|外卖|拉面|早餐|午饭|晚饭/ },
  { topic: '情绪', re: /开心|难过|焦虑|压力|烦|累|兴奋|沮丧/ },
]

/**
 * 判断一条事件属于哪个主题。
 * 命中最靠前的主题——顺序按「越具体越靠前」排。
 */
export function topicOf(text) {
  if (!text) return null
  for (const t of TOPICS) {
    if (t.re.test(text)) return t.topic
  }
  return null
}

/** 哪些事件算「值得进画像」——重要性够高的。 */
const PROFILE_MIN_IMPORTANCE = 6

/**
 * 从事件流里提炼画像。
 *
 * 策略：**同一主题出现 2 次以上，且至少一次重要性 ≥ 6** → 建一条画像。
 *
 * 为什么是 2 次而不是 1 次：说一次「我今天很累」是状态，不是特征。
 * 说两次就有点意思了。这是 heuristic，但比「说一次就记成画像」准得多。
 *
 * @returns 要写入的画像数组 [{ topic, subTopic, content, pinned }]
 */
export function deriveProfiles(events, opts = {}) {
  const now = opts.now ?? Date.now()
  const minCount = opts.minCount ?? 2
  const windowMs = opts.windowMs ?? 14 * 24 * 3600e3   // 只看最近两周

  const byTopic = new Map()
  for (const e of events ?? []) {
    if (!e?.text || e.ts < now - windowMs) continue
    const topic = topicOf(e.text)
    if (!topic) continue
    if (!byTopic.has(topic)) byTopic.set(topic, [])
    byTopic.get(topic).push(e)
  }

  const out = []
  for (const [topic, list] of byTopic) {
    if (list.length < minCount) continue
    // 至少要有一条「够重要」的，否则只是闲聊重复
    const hasImportant = list.some((e) => (e.importance ?? 0) >= PROFILE_MIN_IMPORTANCE)
    if (!hasImportant) continue

    // 画像内容是「最新的那条」还是「总结」？
    // 无模型时用最新的那条——它通常最完整。
    const latest = list.reduce((a, b) => (b.ts > a.ts ? b : a))
    out.push({
      topic,
      subTopic: '近期',
      content: latest.text,
      // 出现 3 次以上且都很重要 → 钉住，不被淘汰
      pinned: list.length >= 3 && list.every((e) => (e.importance ?? 0) >= 6),
    })
  }

  return out
}

/** 反思的最小事件数。低于这个数不提炼。 */
const REFLECT_MIN_EVENTS = 3

/**
 * 从事件流里提炼反思。
 *
 * 策略：**同一主题出现 3 次以上 → 提炼成一句结论**。
 *
 * 和画像的区别：
 *   · 画像记「事实」（用户在赶 deadline）
 *   · 反思记「规律」（用户经常在赶东西）
 *
 * 阈值 3 是刻意比画像高的——规律要比事实更谨慎才成立。
 *
 * @returns 要写入的反思数组 [{ text, derivedFrom }]
 */
export function deriveReflections(events, opts = {}) {
  const now = opts.now ?? Date.now()
  const minCount = opts.minCount ?? REFLECT_MIN_EVENTS
  const windowMs = opts.windowMs ?? 30 * 24 * 3600e3

  const byTopic = new Map()
  for (const e of events ?? []) {
    if (!e?.text || e.ts < now - windowMs) continue
    const topic = topicOf(e.text)
    if (!topic) continue
    if (!byTopic.has(topic)) byTopic.set(topic, [])
    byTopic.get(topic).push(e)
  }

  const out = []
  for (const [topic, list] of byTopic) {
    if (list.length < minCount) continue
    out.push({
      // 模板化的结论。不用 LLM 就只能这样——
      // 但它比「什么都没有」强，而且读起来不假。
      text: `用户最近常提到${TOPIC_PHRASE[topic] ?? topic}（${list.length} 次）`,
      derivedFrom: list.map((e) => e.id),
    })
  }
  return out
}

/** 主题 → 自然语言短语。让反思读起来不像机器写的。 */
const TOPIC_PHRASE = {
  作息: '作息',
  工作: '工作上的事',
  学习: '学习',
  技术: '技术问题',
  健康: '身体状态',
  饮食: '吃喝',
  情绪: '心情',
}

/**
 * 一次完整的提炼：写画像 + 写反思。
 *
 * 调用时机：**不在每轮对话后跑**——和事件一样，用低频触发。
 * 建议每 10 轮，或者会话结束时。参考 Memobase 的 buffer 思路。
 *
 * @param store   createMemoryStore() 的返回值
 * @param opts.now
 * @returns { profiles, reflections } 这次新写了多少
 */
export function consolidate(store, opts = {}) {
  const data = store.get()
  const now = opts.now ?? Date.now()

  const profiles = deriveProfiles(data.events, { now, ...opts })
  const reflections = deriveReflections(data.events, { now, ...opts })

  let newProfiles = 0
  for (const p of profiles) {
    // upsertProfile 内部会做「同 topic+subTopic 覆盖」，
    // 所以重复跑不会产生重复条目
    const before = data.profiles.find(
      (x) => x.topic === p.topic && x.subTopic === p.subTopic,
    )
    store.upsertProfile(p)
    if (!before) newProfiles += 1
  }

  // 反思去重：同样的文本已经有了就跳过
  let newReflections = 0
  const existing = new Set(data.reflections.map((r) => r.text))
  for (const r of reflections) {
    if (existing.has(r.text)) continue
    store.addReflection(r)
    newReflections += 1
  }

  return { profiles: newProfiles, reflections: newReflections }
}