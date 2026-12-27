/**
 * 「情绪关怀」映射：把用户流露的情绪翻译成一套主题 + 一张壁纸 + 一句安慰。
 *
 * 全部落在 4 套精选内置主题（天青 / 青莲 / 琥珀 / 朱砂）与随包内置的 21 张壁纸（10 组背景静态图、
 * 10 组霓虹终帧与默认「雨夜窗台 · 动态」）上，离线可用、不会因为市场下载失败而卡住。
 * `vft care <情绪词>` 与 `dsh-vyra-mood-care` 技能共用这张表。
 */
export type CareEmotion =
  | 'sad'
  | 'anxious'
  | 'tired'
  | 'angry'
  | 'happy'
  | 'calm'
  | 'lonely'
  | 'festive'
  | 'focused'
  | 'morning'

export interface CareMapping {
  emotion: CareEmotion
  /** 中文情绪名（展示 / 记录用） */
  label: string
  /** 中文触发词（命中的子串，CLI 也接受英文 emotion） */
  keywords: string[]
  /** 内置主题 id */
  theme: string
  /** 内置壁纸 id */
  wallpaper: string
  /** 给用户看的一句关怀文案 */
  message: string
}

export const CARE_MAP: CareMapping[] = [
  {
    emotion: 'sad', label: '难过低落',
    keywords: ['难过', '伤心', '低落', '委屈', '沮丧', '失落', '想哭', '哭了', '心碎', '郁闷', '不开心', '好丧', '悲伤', '心累', '崩溃', '失恋', '难受', '心情不好', '心情很差', '心情差', 'emo', 'sad'],
    theme: 'official.ripple', wallpaper: 'wp.rain-window',
    message: '给你换上「天青 · 雨夜窗台」——雨落窗沿，城里还亮着灯。难过的时候不用急着好起来，我陪你坐一会儿。',
  },
  {
    emotion: 'anxious', label: '焦虑紧张',
    keywords: ['焦虑', '紧张', '压力', '担心', '害怕', '不安', '心慌', '着急', '截止', '焦虑症', '压力大', '压力好大', '来不及', '失眠', 'anxious', 'anxiety'],
    theme: 'official.ripple', wallpaper: 'wp.ink-bamboo',
    message: '给你换上「天青 · 墨竹云门」——竹影与云雾慢慢散开，天大的事也等喘口气再说，先把呼吸放慢一点。',
  },
  {
    emotion: 'tired', label: '疲惫劳累',
    keywords: ['累', '疲惫', '好困', '困', '没力气', '撑不住', '加班', '熬夜', '不想动', '倦了', 'tired', 'exhausted'],
    theme: 'official.amber', wallpaper: 'wp.autumn-glasshouse',
    message: '给你换上「琥珀 · 秋日暖房」——秋叶落在暖房外，一盏灯亮着，今天辛苦了，先歇一会儿。',
  },
  {
    emotion: 'angry', label: '生气烦躁',
    keywords: ['生气', '气死', '好气', '愤怒', '烦躁', '烦死', '好烦', '恼火', '火大', '讨厌', '受够', '崩溃', 'angry', 'annoyed'],
    theme: 'official.lavender', wallpaper: 'wp.moonlit-rooftop',
    message: '给你换上「青莲 · 月夜天台」——晚风、月亮和一只猫，把这口气交给夜色带走，我站你这边。',
  },
  {
    emotion: 'happy', label: '开心兴奋',
    keywords: ['开心', '高兴', '快乐', '兴奋', '激动', '太棒', '好耶', '爽', '幸福', '哈哈', '阳光一点', '阳光点', '阳关一点', '阳关点', '明媚', '明朗', '好消息', 'happy', 'excited', 'great'],
    theme: 'official.cinnabar', wallpaper: 'wp.seaside-train',
    message: '给你换上「朱砂 · 海边列车」——晚霞铺满海面，好心情就该配一班开往远方的车，替你高兴！',
  },
  {
    emotion: 'calm', label: '平静放松',
    keywords: ['平静', '放松', '安静', '舒服', '惬意', '悠闲', '松弛', 'calm', 'relaxed'],
    theme: 'official.lavender', wallpaper: 'wp.sakura-stream',
    message: '给你换上「青莲 · 樱溪春晓」——花瓣随着溪水慢慢流，愿你此刻的安稳再久一点。',
  },
  {
    emotion: 'lonely', label: '孤独想念',
    keywords: ['孤独', '寂寞', '想家', '想念', '一个人', '没人陪', '孤独感', 'lonely'],
    theme: 'official.amber', wallpaper: 'wp.cyber-rain-cafe',
    message: '给你换上「琥珀 · 雨夜咖啡屋」——雨夜街角总有一盏灯替你留着，我在这里陪你。',
  },
  {
    emotion: 'festive', label: '庆祝好消息',
    keywords: ['过节', '节日', '庆祝', '恭喜', '成功了', '上岸', 'offer', '通过', '中奖', '生日', '好消息', 'festive', 'celebrate'],
    theme: 'official.cinnabar', wallpaper: 'wp.starlight-gate',
    message: '给你换上「朱砂 · 东方星门」——星门为你亮起整片银河，值得庆祝！',
  },
  {
    emotion: 'focused', label: '需要专注',
    keywords: ['专注', '专心', '学习', '工作', '写代码', '赶稿', '备考', '专注力', 'focused', 'focus'],
    theme: 'official.ripple', wallpaper: 'wp.deepsea-library',
    message: '给你换上「天青 · 深海书房」——深蓝里灯火安静，陪你沉下心来做手头的事。',
  },
  {
    emotion: 'morning', label: '清晨元气',
    keywords: ['早上', '清晨', '起床', '元气', '新的一天', '早安', 'morning'],
    theme: 'official.ripple', wallpaper: 'wp.star-whale',
    message: '给你换上「天青 · 星河鲸梦」——云海之上，巨鲸载着星光启程，新的一天，元气满满。',
  },
]

/**
 * 自动觉察用的严格匹配规则（按 CARE_MAP 顺序优先）：
 * - 只认明确的情绪表达，避免「积累」「困难」这类误伤；
 * - 「不开心」会先命中 sad，不会被字面的「开心」抢走。
 */
const AUTO_PATTERNS: Record<CareEmotion, RegExp[]> = {
  sad: [/(难过|伤心|委屈|沮丧|失落|想哭|哭了|心碎|郁闷|不开心|好丧|悲伤|崩溃|失恋|难受|心情(?:很|好|有点|不太|特别)?(?:不好|差|糟糕)|emo\b|sad\b)/i],
  anxious: [/(焦虑|紧张|压力(?:好|很|太|挺|有点|特别)?大|有压力|担心|害怕|不安|心慌|着急|来不及|失眠|anxious|anxiety)/i],
  tired: [/((?:好|很|太|有点|特别|真的|真|超|快)累|累(?:了|死|坏|瘫|得慌)|疲惫|好困|困死|好累|没力气|撑不住|加班|熬夜|不想动|倦了|心累)/i],
  angry: [/(生气|气死|好气|愤怒|烦躁|烦死|好烦|恼火|火大|讨厌|受够|抓狂|angry|annoyed)/i],
  happy: [/(开心|高兴|快乐|兴奋|激动|太棒|好耶|幸福|哈哈+|好消息|阳光一点|阳光点|阳关一点|阳关点|明媚|明朗|暖暖|happy|excited)/i],
  calm: [/(平静|放松|安静|舒服|惬意|悠闲|松弛|calm|relaxed)/i],
  lonely: [/(孤独|寂寞|想家|想念|一个人|没人陪|lonely)/i],
  festive: [/(过节|节日|庆祝|恭喜|成功了|上岸|offer|中奖|生日|festive|celebrate)/i],
  focused: [/(专注|专心|赶稿|备考|专注力|focused)/i],
  morning: [/(早上好|清晨|起床|元气|新的一天|早安|morning)/i],
}

const AUTO_ORDER: CareEmotion[] = ['sad', 'anxious', 'tired', 'angry', 'happy', 'calm', 'lonely', 'festive', 'focused', 'morning']

/**
 * 判断一条用户消息是否像「自然流露的情绪」，而不是在讨论插件/代码/长文档。
 * 自动情绪关怀只对短句生效，避免把技术讨论里的「崩溃」「压力」当成情绪。
 */
export function looksLikeEmotionalMessage(input: string): boolean {
  const text = String(input ?? '').trim()
  if (text.length < 2 || text.length > 120) return false
  if (text.includes('```') || /https?:\/\//i.test(text) || /<\/?[a-z][\w-]*[^>]*>/i.test(text)) return false
  if (/(^|\s)(git|npm|pnpm|node|vft)\s/i.test(text)) return false
  if (/\.(?:ts|tsx|js|mjs|json|md|css|html|py)\b/i.test(text)) return false
  if (/\/api\/|\/src\/|plugins\//i.test(text)) return false
  // Technical wording around "崩溃/报错" is a bug report, not a mood.
  if (/\b(bug|error|exception|stack)\b/i.test(text) || /(报错|异常日志|日志|编译|接口|函数)/.test(text)) return false
  return true
}

/**
 * 自动觉察入口：给宿主监听用户消息用。只返回明确的情绪映射；
 * 技术讨论、长文本、没有情绪信号的普通句子一律返回 null。
 */
export function detectCareFromMessage(input: string): CareMapping | null {
  if (!looksLikeEmotionalMessage(input)) return null
  for (const emotion of AUTO_ORDER) {
    const patterns = AUTO_PATTERNS[emotion]
    if (!patterns.some(re => re.test(input))) continue
    const mapping = CARE_MAP.find(c => c.emotion === emotion)
    if (mapping) return mapping
  }
  return null
}

/** All supported emotion labels/messages for a quick summary (settings/CLI). */
export function careMappingFor(emotion: string): CareMapping | undefined {
  return CARE_MAP.find(c => c.emotion === emotion)
}

/** 词 → 情绪映射表：中文关键词 / 英文 emotion 都按「先到先得」匹配。 */
export function pickCare(input: string): CareMapping | null {
  const text = String(input ?? '').trim().toLowerCase()
  if (!text) return null
  for (const entry of CARE_MAP) {
    if (entry.emotion === text || entry.label === input) return entry
  }
  let best: { entry: CareMapping; len: number } | null = null
  for (const entry of CARE_MAP) {
    for (const kw of entry.keywords) {
      if (text.includes(kw.toLowerCase()) && (!best || kw.length > best.len)) best = { entry, len: kw.length }
    }
  }
  return best?.entry ?? null
}

/** 列出所有情绪词，用于 `vft care --list` 与报错提示。 */
export function careEmotionList(): string[] {
  return CARE_MAP.map(c => c.emotion)
}