/**
 * 语义徽章：
 * - default / muted：中性信息
 * - brand：Vyra 出品（青蓝）
 * - manual：手动安装（--amber + --amber-soft + 7px 前置圆点）
 * - amber：编辑精选（同 --amber 但无圆点，以形状区分）
 * - green：可一键安装 / 复制成功
 */
export default function Badge({ tone = 'default', dot = false, children }) {
  const classes = ['badge', `badge-${tone}`]
  if (dot) classes.push('badge-dot')
  return <span className={classes.join(' ')}>{children}</span>
}
