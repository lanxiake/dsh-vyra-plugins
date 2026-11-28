// 回复策略的「一档」长什么样、怎么改。**行尾与明细面板共用这一份**。
//
// 为什么单独一个文件：同一个档位在两个地方出现——通讯录每行右边一个小胶囊、明细面板里一排
// 可点的档位。两处各画一遍，迟早会出现「行尾说只提醒我、面板里那一档没按下去」。
//
// 行尾那个胶囊**点一下就换档**（不是打开人再改）：这正是把「品牌名单」搬进通讯录的理由——
// 一眼看出谁在什么档位、顺手就能改。它是与主按钮并列的兄弟节点（见 `ListRow`），
// 所以点它不会顺带把这个人选中。
import { h } from '../react.js'
import { MODE_OPTIONS, UNLISTED_LABEL, modeLabel } from '../policy.js'

/**
 * 行尾的档位胶囊。
 *
 * @param {object} props
 * @param {string|null} props.mode 当前档位（`null` = 不在名单里）
 * @param {boolean} [props.known] 策略读到了没有。没读到时画一个「—」，**不**画成「没配过」。
 * @param {string|null} [props.error] 读不到的原因（放进悬停说明）
 * @param {boolean} [props.busy] 正在保存（这一行的点击暂时不接受）
 * @param {boolean} [props.disabled]
 * @param {() => void} props.onClick 换了下一档
 */
export function PolicyChip({ mode, known = true, error = null, busy = false, disabled = false, onClick }) {
  const label = !known ? '—' : modeLabel(mode)
  const title = !known
    ? `读不到回复策略${error ? `：${error}` : ''}`
    : `回复策略：${label}（点一下换下一档）`
  return h('button', {
    type: 'button',
    className: 'wl-policy-chip',
    'data-policy-chip': known ? (mode ?? 'unlisted') : 'unknown',
    'aria-label': `回复策略：${label}`,
    title,
    disabled: disabled || busy || !known,
    onClick: (event) => {
      // 行本身是一个 `div`（不是按钮），但外层可能有别的点击处理：别让换档变成"选中这个人"。
      event?.stopPropagation?.()
      onClick()
    },
  }, busy ? '保存中…' : label)
}

/**
 * 明细面板里那一排可点的档位。
 *
 * @param {object} props
 * @param {'loading'|'ready'|'error'|'idle'} props.status 策略读到了没有
 * @param {string|null} props.current 当前档位
 * @param {boolean} props.saving
 * @param {(mode: string|null) => void} props.onChoose
 */
export function PolicyChoices({ status, current, saving, onChoose }) {
  const ready = status === 'ready'
  return h('div', { className: 'wl-policy-choices', role: 'group', 'aria-label': '改成哪一档' },
    MODE_OPTIONS.map((option) => h('button', {
      key: option.value,
      type: 'button',
      className: 'wl-chip',
      'data-mode': option.value,
      'aria-pressed': ready && current === option.value ? 'true' : 'false',
      disabled: saving || !ready,
      onClick: () => onChoose(option.value),
    }, option.label)),
    // 「不在名单里」= 把这个人从名单删掉。它是一档**处置**，不是一档策略。
    h('button', {
      key: 'unlisted',
      type: 'button',
      className: 'wl-chip',
      'data-mode': 'unlisted',
      'aria-pressed': ready && current === null ? 'true' : 'false',
      disabled: saving || !ready,
      title: `把这个人从名单里去掉（${UNLISTED_LABEL}；再选一档会原样放回去）`,
      onClick: () => onChoose(null),
    }, '不在名单里'))
}
