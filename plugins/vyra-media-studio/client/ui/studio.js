/**
 * 轻量版几个页面共用的小件：阶段名、数据项、研究状态标签和几个纯函数。
 *
 * @module dsh-vyra-media-studio/client/ui/studio
 */

import { createElement as h } from 'react'

import { Pill } from './kit.js'

/** 作品的四个阶段，顺序就是写作的顺序。 */
export const STAGES = [
  { value: 'idea', label: '待研究' },
  { value: 'researched', label: '已研究' },
  { value: 'drafting', label: '写作中' },
  { value: 'published', label: '已发布' },
]

/**
 * 阶段值转成中文名；不认识的原样返回。
 * @param {string} value
 */
export function stageLabel(value) {
  return STAGES.find((stage) => stage.value === value)?.label ?? value
}

/** 复盘能填的数据项，和后端 `METRIC_LABELS` 一一对应。 */
export const METRICS = [
  { key: 'views', label: '阅读/播放' },
  { key: 'likes', label: '点赞' },
  { key: 'comments', label: '评论' },
  { key: 'saves', label: '收藏' },
  { key: 'shares', label: '转发' },
]

/**
 * 把填过的数据拼成一行，例如「阅读/播放 900，点赞 20」；一项都没有时返回空串。
 * @param {Record<string, number> | undefined} metrics
 */
export function metricLine(metrics) {
  return METRICS
    .filter((metric) => typeof metrics?.[metric.key] === 'number')
    .map((metric) => `${metric.label} ${metrics[metric.key]}`)
    .join('，')
}

/** 研究状态对应的标签文字和色调；`idle` 不显示。 */
const RESEARCH_TONES = {
  done: ['ok', '研究完成'],
  failed: ['bad', '研究失败'],
  interrupted: ['warn', '研究中断'],
}

/**
 * 研究状态标签：研究中显示当前步骤，没研究过不显示。
 * @param {{ research?: { status: string, step?: string } }} props
 */
export function ResearchPill({ research }) {
  if (!research || research.status === 'idle') return null
  if (research.status === 'running') return h(Pill, { tone: 'info' }, `研究中：${research.step || '准备中'}`)
  const [tone, label] = RESEARCH_TONES[research.status] ?? ['info', research.status]
  return h(Pill, { tone }, label)
}

/**
 * ISO 时间转成「12月18日」；空值返回空串。
 * @param {string | null | undefined} iso
 */
export function shortDate(iso) {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return `${date.getMonth() + 1}月${date.getDate()}日`
}

/**
 * 复制文字到剪贴板，返回是否成功。
 * @param {string} text
 */
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

/**
 * 取接口返回的第一条错误；没有时用兜底文案。
 * @param {object | null | undefined} answer
 * @param {string} fallback
 */
export function firstError(answer, fallback) {
  return answer?.errors?.[0] || fallback
}

/**
 * 多行文本拆成去空白的行列表。
 * @param {string} text
 */
export function splitLines(text) {
  return String(text ?? '').split('\n').map((line) => line.trim()).filter(Boolean)
}
