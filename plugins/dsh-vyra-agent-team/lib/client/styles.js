/**
 * 面板样式：**必须**随 bundle 注入，并由宿主的 `claimStyles()` 认领。
 *
 * ## 为什么这个文件必须存在（task 28）
 *
 * `lib/client/index.js` 从 task 24 起就渲染 `.at-panel` / `.at-card` / `.at-head` 这些类名，
 * 但**全仓库没有一条针对它们的 CSS**（`grep` 只命中 JS 与用例）。真机上那就是一个裸
 * `<section>` 套几个 `<ul>/<li>`：卡片竖着堆、标题和徽标挤成一行、没有留白、没有分隔。
 * 用户的原话是「竖着占地方」。样式缺失本身不是「侧栏看不到」的原因（那是注册/图的问题），
 * 但它让面板即使挂上了也认不出来。
 *
 * ## 样式怎么进浏览器（不是猜的，从装好的 asar 核过）
 *
 * `dsh-client-modules/lib/client.js` 里：
 *
 * ```js
 * const untaggedStyles = () => new Set(document.querySelectorAll(`style:not([data-plugin])`));
 * const claimStyles = (id, before) => {
 *   if (typeof document === `undefined`) return [];
 *   for (const el of untaggedStyles()) if (!before.has(el)) el.setAttribute(`data-plugin`, id);
 *   const owned = [];
 *   for (const el of document.querySelectorAll(`style[data-plugin=${JSON.stringify(id)}]`)) owned.push(...);
 *   return owned;
 * }
 * ```
 *
 * 也就是说：**插件自己在 bundle 执行期间往 `document.head` 里 append 一个没有 `data-plugin`
 * 的 `<style>`，宿主会把"这份 bundle 执行前后新出现的未标记 `<style>`"认领给它**，并在
 * `removeOwnedStyles(id)`（HMR 替换 / 条目销毁）时按 `data-plugin` 精确删掉。
 *
 * 反过来，插件**自己写死** `data-plugin="…"` 是危险的：如果那个值不等于宿主给这条 entry 的
 * id，`removeOwnedStyles` 就删不到它，热重载后旧样式残留并叠加。所以这里**不写** attribute，
 * 只 append，让宿主标记。
 *
 * 纯对象产品的做法：`vyra-free-model` 自己写 `data-plugin` 并自己 dispose（见它的用例）；
 * 本插件跟它对齐的一点是「自己 dispose」（认领之后 `removeOwnedStyles` 也会兜住），
 * 但**标记留给宿主**，因为 id 是宿主的事实。
 *
 * ## 布局纪律（宿主槽位里的硬要求）
 *
 * `.wl-root` 那段教训：DSH 面板的槽位处在一个 **static 定位**的父级里，`position: absolute`
 * 找不到已定位的祖先就相对**视口**铺满，把标题栏和左侧菜单整个盖住。所以：
 *
 * 1. **槽位容器上绝不出现 `position: absolute/fixed`**（`sticky` 也不用：它不是本面板需要的）；
 * 2. 根元素 `height: 100%; display: flex; flex-direction: column; min-height: 0;`
 *    —— `min-height: 0` 是 flex 子项能收缩的关键，没有它长列表会把面板撑破；
 * 3. 列表区 `flex: 1; overflow: auto; min-height: 0;`
 * 4. 卡片/任务**横排或网格**；窄于 720px 自动折行；
 * 5. 面板里**不渲染 `aside` 竖栏**（那会把主区域挤成一条）。
 *
 * 颜色/间距/圆角**只用宿主真实存在的令牌**。令牌名取自 `@deepseek-ai/dsh-client-ui-theme/lib`
 * 的 `--dsw-*` 定义（本机装好的 asar 里扫出 450 个，逐个核对过），不是凭印象写的 ——
 * 另一个插件曾留下 120 处指向不存在令牌的 `var()`，全部静默失效。用例
 * `test/client-styles.test.mjs` 会拿这份白名单**逐条核对**本文件里的每一个 `var(--…)`。
 *
 * @module dsh-vyra-agent-team/client/styles
 */

/** 本样式表用到的宿主令牌（用例与 CSS 用同一份清单，避免"文档写了、代码漏了"）。 */
export const HOST_TOKENS = Object.freeze([
  '--dsw-alias-bg-layer-1', '--dsw-alias-bg-layer-2',
  '--dsw-alias-border-l1', '--dsw-alias-border-l2',
  '--dsw-alias-label-primary', '--dsw-alias-label-secondary', '--dsw-alias-label-tertiary',
  '--dsw-alias-state-business-primary', '--dsw-alias-state-error-primary',
  '--dsw-alias-state-idle-primary', '--dsw-alias-state-success-primary', '--dsw-alias-state-warn-primary',
  '--dsw-radius-sm', '--dsw-radius-md',
  '--dsw-font-m-18', '--dsw-font-s-14',
])

/**
 * 样式表正文。
 *
 * 每个类名都以 `at-` 开头：插件样式注入到宿主同一个 document，短类名会撞车。
 *
 * @type {string}
 */
export const CSS = [
  // ---- 根：填满槽位，留在文档流里 -------------------------------------------------------
  // height:100% 让面板吃满 main 槽；flex 列 + min-height:0 允许内部列表收缩。
  // 这里**刻意没有** position:absolute/fixed —— 槽位父级是 static，绝对定会相对视口铺满。
  '.at-panel{display:flex;flex-direction:column;gap:8px;height:100%;min-height:0;padding:12px 16px;box-sizing:border-box;overflow:hidden;color:var(--dsw-alias-label-primary)}',
  // ---- 标题行：横排一行，不折 -----------------------------------------------------------
  '.at-head{display:flex;flex:none;align-items:center;gap:8px;min-width:0}',
  '.at-title{flex:1;min-width:0;margin:0;font-size:var(--dsw-font-m-18);font-weight:600;line-height:1.4;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
  '.at-readonly{flex:none;padding:2px 8px;border-radius:var(--dsw-radius-sm);font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1)}',
  '.at-team-select{display:flex;flex:none;align-items:center;gap:6px;font-size:13px;color:var(--dsw-alias-label-secondary)}',
  '.at-team-select-label{white-space:nowrap}',
  '.at-team-select select{min-width:0;max-width:220px;padding:3px 6px;border-radius:var(--dsw-radius-sm);border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit}',
  // ---- 通知条 / 引导文案 ----------------------------------------------------------------
  '.at-notice{margin:0;padding:6px 10px;border-radius:var(--dsw-radius-sm);font-size:13px;line-height:1.5;background:var(--dsw-alias-bg-layer-1);border-left:3px solid var(--dsw-alias-label-tertiary);color:var(--dsw-alias-label-secondary)}',
  '.at-notice--warn{border-left-color:var(--dsw-alias-state-warn-primary)}',
  '.at-notice--error{border-left-color:var(--dsw-alias-state-error-primary)}',
  '.at-notice--info{border-left-color:var(--dsw-alias-state-business-primary)}',
  '.at-body{margin:0;color:var(--dsw-alias-label-secondary);font-size:14px;line-height:1.6}',
  // ---- 按钮：横排一行，左对齐 -----------------------------------------------------------
  '.at-btn{flex:none;align-self:flex-start;padding:5px 12px;border-radius:var(--dsw-radius-sm);border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;cursor:pointer}',
  '.at-btn--primary{border-color:transparent;background:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-label-primary)}',
  // ---- 成员：网格横排（不是竖着的大块）--------------------------------------------------
  // auto-fill + minmax：宽屏一行多张，窄屏自动降列，小于 720px 再切单列（见媒体查询）。
  '.at-agents{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:8px;margin:0;padding:0;list-style:none}',
  '.at-card{display:flex;flex-direction:column;gap:2px;min-width:0;padding:8px 10px;border-radius:var(--dsw-radius-md);border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2)}',
  // 名称与徽标**同一行**，徽标靠右。
  '.at-card-top{display:flex;align-items:center;gap:6px;min-width:0}',
  '.at-card-name{display:block;flex:1;min-width:0;font-weight:600;font-size:var(--dsw-font-s-14);line-height:1.4;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
  '.at-card-sub{display:block;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}',
  // ---- 任务：一行一条（徽标 | 标题 | 折叠提示），不竖排堆叠 ------------------------------
  '.at-tasks{flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column;gap:4px;margin:0;padding:0;list-style:none}',
  '.at-task{display:flex;align-items:center;gap:8px;min-width:0;padding:5px 8px;border-radius:var(--dsw-radius-sm);border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1)}',
  '.at-task-subject{flex:1;min-width:0;font-size:13px;line-height:1.5;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
  '.at-task-more{flex:none;font-size:12px;color:var(--dsw-alias-label-tertiary)}',
  // ---- 徽标：小胶囊，颜色按语义走宿主的 state 令牌 ---------------------------------------
  '.at-badge{flex:none;display:inline-flex;align-items:center;padding:0 6px;border-radius:var(--dsw-radius-sm);font-size:11px;line-height:18px;white-space:nowrap;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2)}',
  '.at-badge--working{color:var(--dsw-alias-state-business-primary);border-color:var(--dsw-alias-state-business-primary)}',
  '.at-badge--failed{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}',
  '.at-badge--blocked{color:var(--dsw-alias-state-warn-primary);border-color:var(--dsw-alias-state-warn-primary)}',
  '.at-badge--delivered,.at-badge--completed{color:var(--dsw-alias-state-success-primary);border-color:var(--dsw-alias-state-success-primary)}',
  '.at-badge--pending,.at-badge--claimed,.at-badge--open{color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-l2)}',
  '.at-badge--unassigned,.at-badge--unknown,.at-badge--removed{color:var(--dsw-alias-state-idle-primary);border-color:var(--dsw-alias-border-l1)}',
  '.at-card--lead{border-color:var(--dsw-alias-state-business-primary)}',
  // ---- 区段头（成员 / 任务）：标题在左，动作在右 ------------------------------------------
  // 竖排的 section 让「成员」与「任务」两块各自有边界；头一行不折（否则按钮会挤到标题下方）。
  '.at-section{display:flex;flex-direction:column;gap:6px;min-height:0}',
  '.at-section-head{display:flex;flex:none;align-items:center;gap:8px;min-width:0}',
  '.at-section-title{flex:1;min-width:0;margin:0;font-size:13px;font-weight:600;line-height:1.4;color:var(--dsw-alias-label-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
  // 卡片右下角的小动作：始终贴在本行末尾，不与名称争宽。
  '.at-card-actions{display:flex;flex:none;justify-content:flex-end;gap:4px;margin-top:4px}',
  // ---- 按钮变体（小号 / 幽灵 / 危险）------------------------------------------------------
  '.at-btn--sm{align-self:center;padding:2px 8px;font-size:12px;line-height:18px}',
  '.at-btn--ghost{border-color:transparent;background:transparent;color:var(--dsw-alias-label-secondary)}',
  '.at-btn--ghost:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}',
  '.at-btn--danger{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary);background:transparent}',
  '.at-btn--danger:hover{background:var(--dsw-alias-bg-layer-2)}',
  '.at-btn:disabled{opacity:.55;cursor:default}',
  // ---- 表单（新建 / 编辑成员、新建任务）---------------------------------------------------
  // 面板里就地展开的一段卡片，不做浮层：槽位父级是 static，浮层会相对视口定位（见模块注释）。
  '.at-form{display:flex;flex-direction:column;gap:6px;padding:10px;border-radius:var(--dsw-radius-md);border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2)}',
  '.at-form-title{margin:0;font-size:13px;font-weight:600;line-height:1.4;color:var(--dsw-alias-label-primary)}',
  '.at-field{display:flex;flex-direction:column;gap:2px;min-width:0}',
  '.at-field-label{font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary)}',
  '.at-field input,.at-field textarea,.at-field select{min-width:0;padding:4px 6px;border-radius:var(--dsw-radius-sm);border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px}',
  '.at-field textarea{resize:vertical;min-height:56px}',
  '.at-field--bad input,.at-field--bad textarea,.at-field--bad select{border-color:var(--dsw-alias-state-error-primary)}',
  '.at-field-error{margin:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-state-error-primary)}',
  '.at-form-actions{display:flex;justify-content:flex-end;gap:6px}',
  '.at-chips{display:flex;flex-wrap:wrap;gap:4px}',
  '.at-chip{display:inline-flex;align-items:center;gap:4px;padding:1px 6px;border-radius:var(--dsw-radius-sm);border:1px solid var(--dsw-alias-border-l2);font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);cursor:pointer}',
  '.at-chip input{accent-color:var(--dsw-alias-state-business-primary);margin:0}',
  '.at-chip--on{border-color:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-label-primary)}',
  // ---- 小屏：窄于 720px 时网格折成单列、标题不再强制一行 ---------------------------------
  // 用容器宽度语义的媒体查询在宿主里最稳（槽位宽度≈视口宽度减去侧栏）。
  '@media (max-width:720px){.at-agents{grid-template-columns:1fr}.at-task{flex-wrap:wrap}.at-task-subject{white-space:normal;flex:1 1 100%}}',
].join('\n')

/** `<style>` 元素上的 id（方便人肉排查；**不**是 `data-plugin`，那个由宿主写）。 */
export const STYLE_ID = 'dsh-vyra-agent-team-styles'

/**
 * 把样式表注入 `document.head`。**已存在就复用**，绝不重复 append（热重载 / 多次
 * `apply()` 会各来一次）。返回一个 dispose：把元素摘掉。
 *
 * 没有 `document`（Node 用例、SSR）时什么都不做，返回 `undefined` —— 面板仍然能渲染，
 * 只是没样式。**不抛**：样式是外观，不该让整个面板因为样式挂掉。
 *
 * @param {object} [document] - 宿主 document（缺省取全局；用例注入替身）。
 * @returns {(() => void) | undefined}
 */
export function installStyles(document) {
  const doc = document ?? (typeof globalThis.document !== 'undefined' ? globalThis.document : undefined)
  if (doc === null || typeof doc !== 'object' || typeof doc.createElement !== 'function') return undefined
  const head = doc.head ?? doc.documentElement
  if (head === null || head === undefined || typeof head.appendChild !== 'function') return undefined

  const existing = typeof doc.getElementById === 'function' ? doc.getElementById(STYLE_ID) : null
  if (existing !== null && existing !== undefined) {
    // 已挂着：复用，返回一个"摘掉它"的 dispose（第二次 apply 也拿得到能撤的手柄）。
    return () => {
      if (typeof existing.remove === 'function') existing.remove()
    }
  }

  const style = doc.createElement('style')
  style.id = STYLE_ID
  // 刻意不写 data-plugin：宿主 claimStyles() 会把"这次 bundle 执行期间新出现的未标记
  // <style>"标记成它自己的 id，removeOwnedStyles(id) 才删得掉。见模块注释。
  style.textContent = CSS
  head.appendChild(style)
  return () => {
    if (typeof style.remove === 'function') style.remove()
  }
}
