import { Link } from '../../router.jsx'

/** 未收录节点：仅虚线灰字 + 可见文字标签，无 href、无安装命令。 */
export function UnlistedNode({ pkg, labelKey, t }) {
  return (
    <span className="chain-node chain-node--unlisted" aria-disabled="true">
      <span className="sr-only">{t('scenarios.common.unlistedAria', { pkg })}</span>
      <span aria-hidden="true">{pkg}</span>
      <span className="chain-unlisted-label">{t(labelKey)}</span>
    </span>
  )
}

/** 已收录节点：绿点 + 青蓝文字链 → Detail。 */
export function ListedNode({ pkg }) {
  return (
    <Link
      className="chain-node chain-node--listed"
      to={`/plugins/${encodeURIComponent(pkg)}`}
      aria-label={pkg}
    >
      {pkg}
    </Link>
  )
}

/**
 * 套件链路 <ol>：flex-wrap，箭头为 aria-hidden 的 → 字符。
 * <640px 竖排并将箭头旋转 90deg（样式由 global.css 控制）。
 */
export default function Chain({ chain, t }) {
  return (
    <ol className="suite-chain">
      {chain.map((node, index) => (
        <li className="chain-item" key={`${node.pkg}-${index}`}>
          {node.listed ? (
            <ListedNode pkg={node.pkg} />
          ) : (
            <UnlistedNode
              pkg={node.pkg}
              labelKey={node.unlistedReason === 'directory-exists'
                ? 'scenarios.common.unlistedDirectory'
                : 'scenarios.common.unlisted'}
              t={t}
            />
          )}
          {index < chain.length - 1 && (
            <span className="chain-arrow" aria-hidden="true">→</span>
          )}
        </li>
      ))}
    </ol>
  )
}
