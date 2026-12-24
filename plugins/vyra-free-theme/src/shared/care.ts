/**
 * 「情绪关怀」映射：把用户流露的情绪翻译成一套主题 + 一张壁纸 + 一句安慰。
 *
 * 全部落在 4 套精选内置主题（天青 / 青莲 / 琥珀 / 朱砂）与内置壁纸（15 张，含 5s 视频
 * 壁纸「茶山少女」与 6 张治愈系画作）上，离线可用、不会因为市场下载失败而卡住。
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
    keywords: ['难过', '伤心', '低落', '委屈', '沮丧', '失落', '想哭', '哭了', '心碎', '郁闷', '不开心', '好丧', '悲伤', '心累', '崩溃', '失恋', 'sad'],
    theme: 'official.ripple', wallpaper: 'wp.tea',
    message: '给你换上「天青 · 云栖茶山」——山雾慢慢散开，风雨里也自有韧性。抱抱你，愿意的话可以慢慢跟我说说。',
  },
  {
    emotion: 'anxious', label: '焦虑紧张',
    keywords: ['焦虑', '紧张', '压力', '担心', '害怕', '不安', '心慌', '着急', '截止', '焦虑症', 'anxious', 'anxiety'],
    theme: 'official.ripple', wallpaper: 'wp.ripple',
    message: '给你换上「天青 · 天青烟雨」——雨过天青云破处，天大的事也等雨停再说，先把呼吸放慢一点。',
  },
  {
    emotion: 'tired', label: '疲惫劳累',
    keywords: ['累', '疲惫', '好困', '困', '没力气', '撑不住', '加班', '熬夜', 'tired', 'exhausted'],
    theme: 'official.amber', wallpaper: 'wp.harvest',
    message: '给你换上「琥珀 · 秋日稻浪」——稻香混着暖光，今天辛苦了，先歇一会儿。',
  },
  {
    emotion: 'angry', label: '生气烦躁',
    keywords: ['生气', '气死', '愤怒', '烦躁', '烦死', '恼火', '火大', '讨厌', '崩溃', 'angry', 'annoyed'],
    theme: 'official.lavender', wallpaper: 'wp.firefly',
    message: '给你换上「青莲 · 星野萤火」——让夜风和流萤把这口气带走，先把情绪放远一点，我站你这边。',
  },
  {
    emotion: 'happy', label: '开心兴奋',
    keywords: ['开心', '高兴', '快乐', '兴奋', '激动', '太棒', '好耶', '爽', '幸福', '哈哈', 'happy', 'excited', 'great'],
    theme: 'official.cinnabar', wallpaper: 'wp.lighthouse',
    message: '给你换上「朱砂 · 海风灯塔」——晚霞落在海面上，好心情就该配一盏亮着的灯，替你高兴！',
  },
  {
    emotion: 'calm', label: '平静放松',
    keywords: ['平静', '放松', '安静', '舒服', '惬意', '悠闲', 'calm', 'relaxed'],
    theme: 'official.lavender', wallpaper: 'wp.lavender',
    message: '给你换上「青莲 · 青莲月雾」——月光落在薄雾上，愿你此刻的安稳再久一点。',
  },
  {
    emotion: 'lonely', label: '孤独想念',
    keywords: ['孤独', '寂寞', '想家', '想念', '一个人', '孤独感', 'lonely'],
    theme: 'official.amber', wallpaper: 'wp.snowlamp',
    message: '给你换上「琥珀 · 雪屋暖灯」——雪夜里留着一盏暖灯等你，我在这里陪你。',
  },
  {
    emotion: 'festive', label: '庆祝好消息',
    keywords: ['过节', '节日', '庆祝', '恭喜', '成功了', '上岸', 'offer', '通过', '中奖', '生日', 'festive', 'celebrate'],
    theme: 'official.cinnabar', wallpaper: 'wp.cinnabar',
    message: '给你换上「朱砂 · 江花日出」——日出江花红胜火，值得庆祝！',
  },
  {
    emotion: 'focused', label: '需要专注',
    keywords: ['专注', '专心', '学习', '工作', '写代码', '赶稿', '备考', '专注力', 'focused', 'focus'],
    theme: 'official.ripple', wallpaper: 'wp.sage',
    message: '给你换上「天青 · 竹影清风」——风过竹林，陪你沉下心来做手头的事。',
  },
  {
    emotion: 'morning', label: '清晨元气',
    keywords: ['早上', '清晨', '起床', '元气', '新的一天', '早安', 'morning'],
    theme: 'official.ripple', wallpaper: 'wp.flow',
    message: '给你换上「天青 · 茶山少女」——一窗晴日，半盏清茶，新的一天，元气满满。',
  },
]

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