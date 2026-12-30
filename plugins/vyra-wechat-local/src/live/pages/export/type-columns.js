// 导出页表格的**媒体类型列**：微信消息类型码 → 表格那一列。
//
// ## 我们要填的是哪几列
//
// 用户给的截图里，表格从「最新消息时间」往右有 5 列：
//
//     表情包   语音   图片   视频   文件
//
// 数据来自 `live_stats` 的 `talkerTypes`（`allTalkers: true`）：
//
//     { talker: { count, mine, theirs, system, byType: { "类型码": 条数 } } }
//
// ## 类型码从哪来
//
// 微信的 `local_type`（`vyra_live.py` 里那一套 `_IMAGE_TYPE` / `_VOICE_TYPE` …）：
//
//     1      文本
//     3      图片
//     34     语音
//     43     视频
//     47     表情包（微信「自定义表情」）
//     49     文件 / 链接 / 小程序 / 引用回复（一个"大杂烩"类型，见下面的说明）
//     10000  系统消息
//
// ## 关于 49 的一个诚实说明
//
// 类型 49 是微信的**复合类型**：文件、链接、小程序、引用回复、转账…全都记在 49 下，
// 靠 XML 里的 `<appmsg><type>` 再细分。`live_stats` 的一次扫表**不解析 XML**
// （那是为了快），所以这里只能把 49 整体算进「文件」列。
//
// 所以这一列的含义是「**文件类消息**（含链接/小程序）」，不是"纯文件"。
// 表格的表头也照这个说，不假装它只数文件。

/** 表格里的媒体列（顺序与用户截图一致）。 */
export const TYPE_COLUMNS = Object.freeze([
  { id: 'sticker', label: '表情包', codes: ['47'] },
  { id: 'voice', label: '语音', codes: ['34'] },
  { id: 'image', label: '图片', codes: ['3'] },
  { id: 'video', label: '视频', codes: ['43'] },
  // 49 = 文件 / 链接 / 小程序 / 引用…（见文件头说明）
  { id: 'file', label: '文件', codes: ['49'], hint: '文件类消息：包含文件、链接、小程序、引用和转账等应用消息' },
])

/**
 * 一个会话的 `byType` → 各列的条数。
 *
 * 缺的列给 `null`（**不是 0**）：`null` = 这次统计没拿到这一列的数（比如整个
 * `talkerTypes` 还没加载完），`0` = 确实一条都没有。两者在表格里显示不同。
 *
 * @param {{ byType?: Record<string, number> } | undefined} entry `talkerTypes[talker]`
 * @returns {Record<string, number | null>}
 */
export function typeColumnsOf(entry) {
  const byType = entry && typeof entry.byType === 'object' && entry.byType ? entry.byType : null
  if (!byType) {
    // 没有这一家的账：全部列都"未知"。
    return Object.fromEntries(TYPE_COLUMNS.map((column) => [column.id, null]))
  }
  return Object.fromEntries(TYPE_COLUMNS.map((column) => [
    column.id,
    column.codes.reduce((sum, code) => sum + (Number(byType[code]) || 0), 0),
  ]))
}

/** 这个会话在这段时间里的**总条数**（`null` = 没算到）。 */
export function totalOf(entry) {
  if (entry?.count === null || entry?.count === undefined) return null
  const count = Number(entry.count)
  return Number.isFinite(count) ? count : null
}