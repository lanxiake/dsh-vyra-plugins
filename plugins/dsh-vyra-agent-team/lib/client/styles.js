/**
 * **本插件自己的**形象位尺寸表，单位 px（设计 §5B.1 的令牌表：xs 20 / sm 26 / md 40 /
 * lg 64 / xl 96）。
 *
 * 为什么它不是一组自定义属性：`test/client-styles.test.mjs` 有一条纪律 —— 样式表里
 * **每一个 `var()` 都必须指向宿主真有的 `--dsw-*` 令牌**（那边曾出现 120 处指向不存在令牌的
 * `var()`，全部静默失效）。本插件自己定义的 `--at-*` 变量如果出现在 `var()` 里，就顶不上
 * "这个令牌这台宿主真的有"。所以尺寸在**生成样式表时**由 {@link avatarRule} 展开成字面 px：
 * `face()` 依旧只认尺寸**令牌名**（`xs|sm|md|lg|xl`），布局里依旧不出现"这个头像多少像素"，
 * 唯一写数字的地方是这一张表。
 *
 * 将来想让用户改主题就换头像大小，把这张表换成 `.at-panel--bots{--at-avatar-*:…}` 声明即可，
 * `face()` 与所有调用处都不用动。
 *
 * @type {Readonly<Record<'xs'|'sm'|'md'|'lg'|'xl', number>>}
 */
export const AVATAR_TOKENS = Object.freeze({ xs: 20, sm: 26, md: 40, lg: 64, xl: 96 })

/**
 * 生成某个尺寸的 `.at-face--<size>` 规则（宽高 + 按直径推的字号）。
 *
 * @param {'xs'|'sm'|'md'|'lg'|'xl'} size
 * @returns {string}
 */
function avatarRule(size) {
  const px = AVATAR_TOKENS[size]
  // 字号 ≈ 直径的 42%：首字母在圆里居中又不顶边（20px 头像 → 8px 字，96px → 40px 字）。
  const font = Math.round(px * 0.42)
  return `.at-face--${size}{width:${px}px;height:${px}px;font-size:${font}px}`
}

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
  /**
   * `-3` 是"比 layer-2 再深一层"的底色，用于行内代码 / 代码块 / 表头的**底衬**。
   *
   * 2026-12-10 加：它在宿主 asar 里**真实存在**（`--dsw-alias-bg-layer-3` 出现 41 次），
   * 只是本插件之前没用到、白名单里也就没登记。判断依据不是"看着像"，是在
   * `resources/app.asar` 里按字节搜过（`scripts/probe-host-tokens.mjs`）。
   * 用 `script` 里那套"猜一个名字先写上"的做法，样式会静默失效。
   */
  '--dsw-alias-bg-layer-3',
  '--dsw-alias-border-l1', '--dsw-alias-border-l2',
  '--dsw-alias-label-primary', '--dsw-alias-label-secondary', '--dsw-alias-label-tertiary',
  '--dsw-alias-state-business-primary', '--dsw-alias-state-error-primary',
  '--dsw-alias-state-idle-primary', '--dsw-alias-state-success-primary', '--dsw-alias-state-warn-primary',
  '--dsw-radius-sm', '--dsw-radius-md',
  '--dsw-font-m-18', '--dsw-font-s-14',
  /**
   * 等宽字体：行内代码与代码块用它。同样在 asar 里核实过（14 次）。
   * 不用 `font-family:monospace` 这种通用写法 —— 它会落到浏览器默认的 Courier，
   * 与宿主界面其他地方的等宽外观不一致。
   */
  '--dsw-font-mono',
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
  '.at-card{min-width:0;border-radius:var(--dsw-radius-md);border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1)}',
  '.at-card--col{display:flex;flex-direction:column;gap:2px;padding:8px 10px;background:var(--dsw-alias-bg-layer-2)}',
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
  // 待用户处理：用错误色而不是警告色 —— 它不是“可能会有问题”，而是“这个 Bot 不会再干活了”。
  '.at-badge--needs-attention{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary);font-weight:600}',
  // ---- 关系图：**自上而下的分层流程图**（2026-12-08 重做）--------------------------
  // 容器可滚动：图可能比面板宽，但**不能让面板自己撑开**
  '.at-graphwrap{flex:1;min-height:0;overflow:auto;border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-1)}',
  '.at-graph{display:block}',
  // 层带：极淡的底色 + 左侧层名。它让"纵向第几层"一眼可读 —— 这是流程图与散点图的分界。
  '.at-glayerband{fill:var(--dsw-alias-bg-layer-2);opacity:.42}',
  '.at-glayerband--lead{fill:var(--dsw-alias-state-business-primary);opacity:.06}',
  '.at-glayerband--task{opacity:.28}',
  '.at-glayerlabel{fill:var(--dsw-alias-label-tertiary);font-size:9.5px;font-weight:700;letter-spacing:.06em;text-transform:uppercase}',
  // 节点：三种形状各自可辨（领队圆角度更大、任务用虚线边框）
  '.at-gnoderect{fill:var(--dsw-alias-bg-layer-1);stroke:var(--dsw-alias-border-l2);stroke-width:1}',
  '.at-gnode--lead .at-gnoderect{stroke:var(--dsw-alias-state-business-primary);stroke-width:2}',
  '.at-gnode--task .at-gnoderect{stroke-dasharray:4 3}',
  '.at-gnode--clickable{cursor:pointer}',
  '.at-gnode--clickable:hover .at-gnoderect{stroke:var(--dsw-alias-state-business-primary)}',
  '.at-gnodetext{fill:var(--dsw-alias-label-primary);font-size:12px;font-weight:600}',
  '.at-gnodesub{fill:var(--dsw-alias-label-tertiary);font-size:10px}',
  // 四种边四种颜色，**都带箭头**（没有箭头就看不出方向，而这张图的全部意义就是方向）：
  // 派活（业务蓝）/ 在做（中性实线）/ 依赖（灰虚线）/ 汇报（绿点线，绕外圈向上）
  '.at-edge--dispatch{stroke:var(--dsw-alias-state-business-primary);stroke-width:1.6;fill:none}',
  '.at-edge--assign{stroke:var(--dsw-alias-label-tertiary);stroke-width:1.1;fill:none;opacity:.75}',
  '.at-edge--dependency{stroke:var(--dsw-alias-border-l2);stroke-width:1.2;stroke-dasharray:5 4;fill:none}',
  '.at-edge--report{stroke:var(--dsw-alias-state-success-primary);stroke-width:1.2;stroke-dasharray:2 3;fill:none}',
  // 箭头填色（`marker` 里的 path 单独上色，不然它跟随 `stroke` 会是描边空心）
  '.at-garrowhead{fill:var(--dsw-alias-label-tertiary)}',
  '.at-garrowhead--report{fill:var(--dsw-alias-state-success-primary)}',
  '.at-glegend{flex:none;display:flex;gap:12px;align-items:center;flex-wrap:wrap;font-size:11px;color:var(--dsw-alias-label-secondary);padding:4px 0}',
  '.at-glegend i{display:inline-block;width:18px;height:0;border-top-width:2px;border-top-style:solid;vertical-align:middle;margin-right:4px}',
  '.at-glegend .at-edge--dispatch{border-top-color:var(--dsw-alias-state-business-primary)}',
  '.at-glegend .at-edge--assign{border-top-color:var(--dsw-alias-label-tertiary);border-top-width:1px}',
  '.at-glegend .at-edge--dependency{border-top-color:var(--dsw-alias-border-l2);border-top-style:dashed}',
  '.at-glegend .at-edge--report{border-top-color:var(--dsw-alias-state-success-primary);border-top-style:dotted}',
  '.at-graphnote{flex:none;font-size:11px;color:var(--dsw-alias-label-tertiary)}',
  // 被筛掉多少（不显示就等于骗用户"就这么多"）。
  '.at-graphnote--scope{color:var(--dsw-alias-state-warn-primary);padding:2px 0}',
  // ---- 视角切换条（2026-12-08）：元素多时按"我现在关心什么"过滤 ----------------------
  '.at-gviews{flex:none;display:flex;flex-wrap:wrap;gap:4px;padding:2px 0}',
  '.at-gview{display:inline-flex;align-items:center;gap:5px;padding:3px 9px;border:1px solid var(--dsw-alias-border-l1);',
  '  border-radius:999px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11.5px;cursor:pointer}',
  '.at-gview:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}',
  '.at-gview--on{border-color:var(--dsw-alias-state-business-primary);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-weight:600}',
  // 计数永远显示（0 也是信息："这个视角下没有东西"）。
  '.at-gviewcount{font-size:10px;line-height:14px;padding:0 4px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);',
  '  color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}',
  '.at-gview--on .at-gviewcount{background:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-bg-layer-1)}',
  // ---- 折叠开关：收起某几层，图就清静了 ------------------------------------------------
  '.at-gcollapse{flex:none;display:flex;gap:6px;padding:0 0 2px}',
  '.at-gctoggle{display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border:1px solid var(--dsw-alias-border-l1);',
  '  border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11px;cursor:pointer}',
  '.at-gctoggle:hover{background:var(--dsw-alias-bg-layer-2)}',
  '.at-gctoggle--on{border-color:var(--dsw-alias-border-l2);color:var(--dsw-alias-label-tertiary);background:var(--dsw-alias-bg-layer-2)}',
  '.at-gcaret{width:10px;font-size:9px;color:var(--dsw-alias-label-tertiary)}',
  // ---- 选中节点时的「特效」（2026-12-08）：相关连线高亮，其余淡出 ---------------------
  // 淡出而不是隐藏：位置记忆保留，用户仍然知道"那条线通向的节点在哪"。
  '.at-edge--dim{opacity:.12}',
  '.at-edge--lit{stroke-width:2.4;filter:drop-shadow(0 0 3px currentColor)}',
  '.at-gnode--dim{opacity:.22}',
  '.at-gnode--lit{opacity:1}',
  // 被点中的自己：加一圈光晕，一眼看出"这是中心"。
  '.at-gnode--self .at-gnoderect{stroke-width:2.4;stroke:var(--dsw-alias-state-business-primary)}',
  '.at-gnode--self{filter:drop-shadow(0 0 6px var(--dsw-alias-state-business-primary))}',
  '.at-gnode--tappable{cursor:pointer}',
  // 跳转按钮：卡片右下角外沿一个小圆（点了才真的离开这张图）。
  '.at-gjump{cursor:pointer}',
  '.at-gjumpbuf{fill:var(--dsw-alias-bg-layer-1);stroke:var(--dsw-alias-border-l2);stroke-width:1}',
  '.at-gjump:hover .at-gjumpbuf{fill:var(--dsw-alias-state-business-primary);stroke:var(--dsw-alias-state-business-primary)}',
  '.at-gjumptext{fill:var(--dsw-alias-label-secondary);font-size:9px;text-anchor:middle;pointer-events:none}',
  '.at-gjump:hover .at-gjumptext{fill:var(--dsw-alias-bg-layer-1)}',
  // ---- 历史团队（P1 / §11.3）：已归档的那几支 ------------------------------------------
  // 与诊断页同构（头一行 + 可滚的行区），因为两者都是"只读清单"。
  // 归档只是"挪走"，所以这里的行**没有**红色、没有删除动作，只有一个「拉回主列表」。
  '.at-archive{display:flex;flex-direction:column;gap:8px;flex:1;min-height:0;overflow:hidden}',
  '.at-archivehead{display:flex;flex:none;align-items:center;gap:8px}',
  '.at-archivetitle{margin:0;font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary)}',
  '.at-archivecount{font-size:11px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}',
  '.at-archivehint{margin:0;flex:none;font-size:11px;line-height:1.6;color:var(--dsw-alias-label-tertiary)}',
  '.at-archiverows{flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column;gap:6px}',
  '.at-archiverow{display:flex;align-items:center;gap:10px;padding:10px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-2)}',
  '.at-archiverowbody{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}',
  '.at-archiverowname{font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.at-archiverowwhen{font-size:11px;color:var(--dsw-alias-label-tertiary)}',
  // ---- 计划审阅卡（P1 staging / §10.5）：概览页最上面的一道闸 --------------------------
  // 它比普通卡片显眼一档（左侧一道 business 色竖条）：这是**唯一**一个"你不点它就不动"的地方。
  '.at-plan{flex:none;display:flex;flex-direction:column;gap:8px;padding:12px 14px;border:1px solid var(--dsw-alias-state-business-primary);border-left-width:3px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1)}',
  '.at-planhead{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
  '.at-plantitle{font-size:13px;font-weight:650;color:var(--dsw-alias-label-primary)}',
  '.at-planstate{font-size:10.5px;line-height:16px;padding:0 5px;border-radius:var(--dsw-radius-sm);border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary)}',
  '.at-planstate--awaiting_approval{border-color:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-state-business-primary)}',
  '.at-planstate--approved{border-color:var(--dsw-alias-state-success-primary);color:var(--dsw-alias-state-success-primary)}',
  '.at-planstate--discarded{color:var(--dsw-alias-state-idle-primary)}',
  '.at-planwaited{margin-left:auto;font-size:11px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}',
  '.at-plansum{margin:0;font-size:12.5px;line-height:1.7;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}',
  '.at-plancols{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px}',
  '.at-plancol{display:flex;flex-direction:column;gap:4px;min-width:0}',
  '.at-plancoltitle{margin:0;font-size:11px;font-weight:600;letter-spacing:.02em;color:var(--dsw-alias-label-tertiary)}',
  '.at-planlist{margin:0;padding-left:16px;font-size:12px;line-height:1.8;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}',
  '.at-planwho{color:var(--dsw-alias-label-tertiary)}',
  '.at-plannone{margin:0;font-size:11.5px;color:var(--dsw-alias-label-tertiary)}',
  '.at-plannote{margin:0;font-size:11px;line-height:1.6;color:var(--dsw-alias-label-tertiary)}',
  '.at-planactions{display:flex;flex-wrap:wrap;gap:6px;justify-content:flex-end;border-top:1px solid var(--dsw-alias-border-l1);padding-top:8px}',
  // ---- 「待你处理」横幅（P2 §12.1 / §5.3）：收起与展开都显示 -----------------------------
  // 用 warn 色而不是 error：它不是"失败了"，是"卡住了，等你处理"。三种来源（blocked /
  // paused / 待核实）共用一条样式 —— 用户要做的是同一件事，分成三条只是噪音。
  '.at-attention{display:flex;align-items:flex-start;gap:8px;margin:0 13px 10px;padding:8px 10px;border:1px solid var(--dsw-alias-state-warn-primary);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-2)}',
  '.at-attentionicon{flex:none;display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-state-warn-primary);color:var(--dsw-alias-bg-layer-1);font-size:11px;font-weight:700;line-height:1}',
  '.at-attentionbody{display:flex;flex-direction:column;gap:2px;min-width:0}',
  '.at-attentiontext{font-size:12px;line-height:1.6;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}',
  '.at-attentionnote{font-size:11px;line-height:1.6;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}',
  '.at-attentionclear{margin-left:auto;flex:none;align-self:center}',
  // ---- 活动浮层（P1 / §10.1 `shell.overlay`）----
  // ⚠️ 根节点 `pointer-events:none` 是**必须的**：宿主的 `shell.overlay` 整层点击穿透，
  //    但插件自己铺一层全屏 div 会把它盖住 —— 用户会点哪儿都没反应。本体再 `auto` 收回。
  '.at-ov{position:fixed;z-index:60;pointer-events:none}',
  '.at-ov--pill{right:16px;bottom:16px}',
  '.at-ov--docked{right:16px;top:56px}',
  '.at-ov--floating{inset:0}',
  '.at-ovfloat{position:absolute}',
  '.at-ovpanel{display:flex;flex-direction:column;gap:6px;width:248px;max-height:60vh;overflow:auto;padding:10px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);box-shadow:0 8px 24px rgba(0,0,0,.16);pointer-events:auto}',
  '.at-ovpill{display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;background:var(--dsw-alias-bg-layer-1);box-shadow:0 4px 14px rgba(0,0,0,.14);cursor:pointer;pointer-events:auto;font-size:12px;color:var(--dsw-alias-label-primary)}',
  '.at-ovpill--active{border-color:var(--dsw-alias-state-business-primary)}',
  '.at-ovpill--error{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary)}',
  '.at-ovpill--idle{color:var(--dsw-alias-label-tertiary)}',
  '.at-ovpilldot{width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-business-primary);flex:none}',
  '.at-ovpill--error .at-ovpilldot{background:var(--dsw-alias-state-error-primary)}',
  '.at-ovpill--idle .at-ovpilldot{background:var(--dsw-alias-label-tertiary)}',
  '.at-ovhead{display:flex;align-items:center;gap:6px;flex:none}',
  '.at-ovtitle{font-size:12px;font-weight:650;color:var(--dsw-alias-label-primary);flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.at-ovcount{font-size:11px;color:var(--dsw-alias-label-tertiary);flex:none;font-variant-numeric:tabular-nums}',
  '.at-ovrows{display:flex;flex-direction:column;gap:2px}',
  '.at-ovrow{display:flex;align-items:center;gap:6px;padding:5px 6px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;cursor:pointer;text-align:left;font-size:12px;color:var(--dsw-alias-label-primary)}',
  '.at-ovrow:hover{background:var(--dsw-alias-bg-layer-2)}',
  '.at-ovrowdot{width:5px;height:5px;border-radius:50%;background:var(--dsw-alias-state-business-primary);flex:none}',
  '.at-ovrowname{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.at-ovrowstate{font-size:10.5px;color:var(--dsw-alias-label-tertiary);flex:none}',
  '.at-ovempty{margin:0;font-size:11.5px;color:var(--dsw-alias-label-tertiary)}',
  // ---- 普通会话的 @ agent 类目（用户 2026-12-07）----
  // ⚠️ 这里**没有**样式。第一版我画过自己的下拉框（`.at-mention*`），后来发现宿主的
  //    `@` 本来就是 `inputTriggers` 那套系统 —— 菜单、分组、键盘导航、引用 chip 全由
  //    宿主渲染。我们只是往里加了一组 source，不需要任何 CSS。
  //    （留着那段 CSS 反而有害：它会让人以为浮层还是我们画的。）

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
  // 模型设置：provider / model 两个下拉并排；窄面板时自动折成一列。
  '.at-modelfields{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:6px}',
  '.at-chips{display:flex;flex-wrap:wrap;gap:4px}',
  '.at-chip{display:inline-flex;align-items:center;gap:4px;padding:1px 6px;border-radius:var(--dsw-radius-sm);border:1px solid var(--dsw-alias-border-l2);font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);cursor:pointer}',
  '.at-chip input{accent-color:var(--dsw-alias-state-business-primary);margin:0}',
  '.at-chip--on{border-color:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-label-primary)}',
  // ============================================================================
  // "先列 Bot"这一版（`lib/client/bot-first.js`）—— M5 / 设计 §5A、§5B
  // ============================================================================
  // ---- 形象位：唯一的渲染入口（`face()`）。尺寸由 `avatarRule()` 从 AVATAR_TOKENS 生成 ----
  // 换数字人/宠物时只改 AVATAR_TOKENS 与 `.at-face--frames`，`face()` 与所有调用处都不用动。
  // `position:relative` 是抽屉的定位锚：抽屉要盖在内容上（右栏），而不是被挤到卡片下面。
  // 宿主的面板槽父级是 `static`，所以 fixed 会跑出面板、盖住整个窗口（见模块注释），
  // 这里用面板自身当包含块。
  // `display:grid` + 单格：让**内容**与**弹窗遮罩**叠在同一个格子里（弹窗盖在内容上），
  // 又不需要 `position:absolute`（宿主面板槽父级是 static，绝对定位会盖住整个窗口）。
  // 内容那一层自己用 flex 列布局。
  '.at-panel--bots{display:grid;grid-template-areas:"stack";height:100%;min-height:0;padding:12px 16px;box-sizing:border-box;overflow:hidden;color:var(--dsw-alias-label-primary)}',
  '.at-panel--bots>*{grid-area:stack;min-height:0}',
  '.at-panel--bots>.at-stack{display:flex;flex-direction:column;gap:10px;min-height:0;overflow:hidden}',
  '.at-panel--bots .at-bots{display:flex;flex-direction:column;gap:12px;flex:1;min-height:0;overflow:auto}',
  // 底色由 `face()` 按 `hueOf(bot.id)` 算成内联 `background`，这里只给缺省兜底。
  '.at-face{flex:none;display:inline-grid;place-items:center;border-radius:50%;overflow:hidden;',
  '  font-weight:700;color:#fff;background:var(--dsw-alias-state-business-primary);',
  '  outline:2px solid transparent;outline-offset:2px}',
  avatarRule('xs'),
  avatarRule('sm'),
  avatarRule('md'),
  avatarRule('lg'),
  avatarRule('xl'),
  // 媒体（图片 / 立绘）铺满圆框。
  '.at-face-media{width:100%;height:100%;object-fit:cover;display:block}',
  '.at-face-initial{line-height:1}',
  // 状态环：四种状态的判据全部来自已有数据（`faceStateOf`），不是新字段。用 `outline` 而不是
  // 伪元素绝对定位 —— 槽位父级是 static，`position:absolute` 在本文件里是明文禁止的（用例 §2）。
  '.at-face--working{outline-color:var(--dsw-alias-state-business-primary);animation:at-breathe 2s ease-in-out infinite}',
  '.at-face--queued{outline:2px dashed var(--dsw-alias-state-warn-primary);outline-offset:2px}',
  '.at-face--error{outline-color:var(--dsw-alias-state-error-primary)}',
  '.at-face--speaking{outline-color:var(--dsw-alias-state-success-primary)}',
  // 2D 立绘 + 状态帧：帧地址由 `face()` 内联成 `background-image`，这里只放共用的贴合方式。
  '.at-face--frames{background-size:cover;background-position:center top;color:transparent}',
  '@keyframes at-breathe{0%,100%{opacity:1}50%{opacity:.62}}',
  // 「正在处理」的三个点：与形象位的呼吸动画同一套节奏，降低动效时整段停掉。
  '@keyframes at-pulse{0%,100%{opacity:.35}50%{opacity:1}}',

  // ---- Bot 行（侧栏 / @ 补全共用）：形象 | 名字 + 读数 | 徽标 ------------------------------
  '.at-botnav{display:flex;flex-direction:column;gap:2px;flex:none}',
  '.at-botrow{display:grid;grid-template-columns:26px minmax(0,1fr) auto;gap:9px;align-items:center;',
  '  padding:7px 8px;border:1px solid transparent;border-radius:var(--dsw-radius-md);background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}',
  '.at-botrow:hover{background:var(--dsw-alias-bg-layer-2)}',
  '.at-botrow--on{background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l1)}',
  '.at-botname{display:flex;align-items:center;gap:6px;min-width:0;font-weight:600;font-size:var(--dsw-font-s-14)}',
  '.at-botname span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.at-botsub{display:flex;align-items:center;gap:6px;font-size:11px;line-height:1.5;color:var(--dsw-alias-label-tertiary)}',
  '.at-botsum{font-size:11px;line-height:1.5;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.at-dot{width:7px;height:7px;border-radius:50%;display:inline-block;flex:none;background:var(--dsw-alias-state-idle-primary)}',
  '.at-dot--working{background:var(--dsw-alias-state-business-primary)}',
  '.at-dot--queued{background:var(--dsw-alias-state-warn-primary)}',
  '.at-dot--error{background:var(--dsw-alias-state-error-primary)}',
  '.at-badge--warn{color:var(--dsw-alias-state-warn-primary);border-color:var(--dsw-alias-state-warn-primary)}',
  '.at-badge--cancelled{color:var(--dsw-alias-state-idle-primary);border-color:var(--dsw-alias-border-l1)}',
  '.at-badge--biz{color:var(--dsw-alias-state-business-primary);border-color:var(--dsw-alias-state-business-primary)}',
  '.at-sidehead{display:flex;align-items:center;gap:8px;margin:0;padding:2px 4px;font-size:11px;letter-spacing:.04em;',
  '  text-transform:uppercase;color:var(--dsw-alias-label-tertiary);font-weight:600}',
  '.at-sidehead .at-btn{margin-left:auto}',
  '.at-sideempty{padding:10px 8px;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-tertiary)}',
  '.at-viewe{display:flex;flex-direction:column;gap:2px;flex:none}',
  '.at-viewrow{display:flex;align-items:center;gap:9px;padding:6px 8px;border:1px solid transparent;border-radius:var(--dsw-radius-sm);',
  '  background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;text-align:left;cursor:pointer}',
  '.at-viewrow:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}',
  '.at-viewrow--on{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-weight:600}',

  // ---- Bot 头卡：形象 | 名字 + 角色 + 人设 | 并发条 --------------------------------------
  '.at-bothead{display:flex;gap:13px;align-items:flex-start;padding:13px}',
  '  border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-2)}',
  '.at-bothtitle{display:flex;align-items:center;gap:8px;min-width:0;font-size:16px;font-weight:650}',
  '.at-bothd{font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary);margin-top:2px;overflow-wrap:anywhere}',
  '.at-meterbar{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--dsw-alias-label-secondary);white-space:nowrap}',
  '.at-meter{width:74px;height:6px;border-radius:4px;background:var(--dsw-alias-bg-layer-1);overflow:hidden}',
  '.at-meter i{display:block;height:100%;background:var(--dsw-alias-state-business-primary)}',
  '.at-meter--full i{background:var(--dsw-alias-state-warn-primary)}',
  '.at-botim{font-size:11px;line-height:1.5;color:var(--dsw-alias-label-tertiary);text-align:right;margin-top:4px}',

  // ---- 任务：无依赖铺满宽度的网格；有依赖保持列式 DAG ------------------------------------
  '.at-taskgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:8px}',
  '.at-taskdag{display:flex;flex-direction:column;gap:6px}',
  '.at-taskcell{display:flex;flex-direction:column;gap:4px;min-width:0;padding:8px 10px;',
  '  border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1)}',
  '.at-taskdag .at-taskcell{border-style:dashed}',
  '.at-taskhead{display:flex;align-items:center;gap:8px;min-width:0}',
  '.at-taskhead .at-tasktitle{flex:1;min-width:0;font-weight:600;font-size:12.5px;line-height:1.5;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.at-taskmeta{display:flex;flex-wrap:wrap;gap:8px;align-items:center;font-size:11px;line-height:1.5;color:var(--dsw-alias-label-tertiary)}',
  '.at-taskmeta code{font-size:10px}',
  '.at-taskmeta .at-nosession{color:var(--dsw-alias-state-warn-primary)}',

  // ---- @ 补全：文档流内展开在输入框上方的一列候选 + 底部固定提示 -------------------------
  // 不做浮层：槽位父级是 static，`position:absolute/fixed` 在本文件里是明文禁止的（用例 §2）。
  // 把它放在输入框**上方**、限高 + 滚动，视觉上是"浮出"，但一点定位都不需要。
  '.at-composer{flex:none;display:flex;flex-direction:column;gap:6px}',
  // ★ **不要 `order:-1`**（用户 2026-12-04：打 `@` 看不到候选）。
  //   候选是 `.at-chatmain` 的直接子元素，`order:-1` 会把它排到**标题之上**——用户
  //   在底部输入框里打字，候选却出现在面板最上面，看起来就是"没有弹窗"。
  //   按 DOM 顺序渲染（消息列表之后、输入框之前）才是"就在输入框上方"。
  '.at-mentionpop{display:flex;flex-direction:column;max-height:200px;overflow-y:auto;overflow-x:hidden;',
  '  border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1)}',
  '.at-mentionpop button{display:grid;grid-template-columns:20px minmax(0,1fr) auto;gap:8px;align-items:center;',
  '  width:100%;padding:7px 10px;border:0;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}',
  '.at-mentionpop button:hover{background:var(--dsw-alias-bg-layer-2)}',
  '.at-mentionhint{padding:6px 10px;font-size:10px;line-height:1.5;color:var(--dsw-alias-label-tertiary);border-top:1px solid var(--dsw-alias-border-l1)}',
  // ★ 顶部变体（用户 2026-12-05）：贴在标题下面、消息列表上面，`flex:none` 不参与
  //   消息区的伸缩；给一点下边距与消息区分开。不动画、不浮层（不挡消息）。
  '.at-mentionpop--top{margin:8px 0 4px;flex:none}',

  // ---- 降低动效：系统的 `prefers-reduced-motion` 一开，形象位与圆点都不动 ----------------
  // 这是 `face()` 第三条硬约束的落点：`face()` 只挂类名、不写动画，动画全部集中在这里。
  '@media (prefers-reduced-motion:reduce){',
  '  .at-face,.at-face--working,.at-dot,.at-activitydots i,.at-activitytext{animation:none!important;transition:none!important}',
  '}',
  // ---- 小屏：窄于 720px 时网格折成单列、标题不再强制一行 ---------------------------------
  // 用容器宽度语义的媒体查询在宿主里最稳（槽位宽度≈视口宽度减去侧栏）。
  '@media (max-width:720px){.at-agents{grid-template-columns:1fr}.at-task{flex-wrap:wrap}.at-task-subject{white-space:normal;flex:1 1 100%}}',
  '@media (max-width:720px){.at-bothead{grid-template-columns:40px minmax(0,1fr)}.at-taskgrid{grid-template-columns:1fr}}',
  '.at-chatpane{display:flex;gap:0;min-height:0;flex:1;align-items:stretch}',
  '.at-chatside{flex:none;width:196px;display:flex;flex-direction:column;gap:2px;border-right:1px solid var(--dsw-alias-border-l1);padding-right:10px;min-height:0;overflow:auto}',
  '.at-chatsideteam{font-size:11px;font-weight:600;letter-spacing:.02em;color:var(--dsw-alias-label-tertiary);padding:2px 6px 8px}',
  '.at-chatsiderows{display:flex;flex-direction:column;gap:1px}',
  // 行高按 `md` 头像（32px）留：`min-height` 让"头像 + 两行文字"不挤在一起，
  // 也让只有一行文字的群聊行高度一致（列表不抖）。
  '.at-chatsiderow{display:flex;align-items:center;gap:9px;min-height:44px;padding:6px 7px;border:1px solid transparent;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;text-align:left;cursor:pointer}',
  '.at-chatsiderow:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}',
  '.at-chatsiderow--on{background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l1);color:var(--dsw-alias-label-primary)}',
  '.at-chatsiderowbody{display:flex;flex-direction:column;min-width:0;flex:1}',
  '.at-chatsiderowname{font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.at-chatsiderowsub{font-size:11px;color:var(--dsw-alias-label-tertiary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.at-chatmain{flex:1;min-width:0;display:flex;flex-direction:column;min-height:0;padding-left:14px}',
  '.at-chatlist{flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column;gap:12px;padding:14px}',
  '.at-msg{display:grid;grid-template-columns:26px minmax(0,1fr);gap:10px;align-items:start}',
  '.at-msgavatar{grid-column:1}',
  '.at-msgbody{grid-column:2;min-width:0;display:flex;flex-direction:column}',
  '.at-msgwho{font-size:11px;color:var(--dsw-alias-label-tertiary);margin-bottom:2px}',
  '.at-msgbubble{display:inline-block;max-width:100%;background:var(--dsw-alias-bg-layer-2);border-radius:10px;padding:8px 11px;font-size:12.5px;line-height:1.6;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word}',
  '.at-chatsys{margin:0;text-align:center;font-size:11px;line-height:1.6;color:var(--dsw-alias-label-tertiary);padding:2px 0}',
  /**
   * Markdown（2026-12-10 用户要求：「AGENT群聊中也需要支持MD格式数据的友好渲染」）。
   *
   * 气泡本身已有 `white-space:pre-wrap`，纯文本靠它保住换行；Markdown 渲染出的
   * 块级元素**必须把 pre-wrap 收回去**，否则源码里的换行符会被再渲染一次
   * （段落里的每行之间多出一个空行）。所以块级子元素统一 `white-space:normal`。
   *
   * 颜色一律走宿主令牌，深色模式自动适配。
   */
  '.at-msgbubble>div+div,.at-msgbubble>div+pre,.at-msgbubble>pre+div,.at-msgbubble>div+ul,.at-msgbubble>div+ol,.at-msgbubble>ul+div,.at-msgbubble>ol+div{margin-top:6px}',
  '.at-mdp{white-space:normal}',
  '.at-mdh{white-space:normal;font-weight:650;line-height:1.35;color:var(--dsw-alias-label-primary)}',
  '.at-mdh--1{font-size:15px}',
  '.at-mdh--2{font-size:14px}',
  '.at-mdh--3{font-size:13px}',
  '.at-mdh--4,.at-mdh--5,.at-mdh--6{font-size:12.5px;color:var(--dsw-alias-label-secondary)}',
  // 行内代码：字色偏暖、底色比气泡再深一层，能和正文一眼分开
  '.at-mdcode{font-family:var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);font-size:0.94em;padding:1px 4px;border-radius:4px;background:var(--dsw-alias-bg-layer-3,rgba(127,127,127,.16));color:var(--dsw-alias-label-primary);white-space:nowrap}',
  // 代码块：横向滚动而不是折行 —— 折行会把缩进语义弄没
  '.at-mdpre{margin:0;padding:8px 10px;border-radius:8px;background:var(--dsw-alias-bg-layer-3,rgba(127,127,127,.12));overflow-x:auto;white-space:pre;font-family:var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);font-size:11.5px;line-height:1.5}',
  '.at-mdpre code{font:inherit;background:none;padding:0;white-space:pre}',
  '.at-mdlist{margin:0;padding-left:18px;white-space:normal}',
  '.at-mdlist li+li{margin-top:2px}',
  '.at-mdquote{margin:0;padding:1px 0 1px 9px;border-left:2px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);white-space:normal}',
  '.at-mdrule{height:1px;background:var(--dsw-alias-border-l1);margin:8px 0}',
  '.at-mdlink{color:var(--dsw-alias-state-business-primary);text-decoration:underline;text-underline-offset:2px;cursor:pointer}',
  '.at-mdlink:hover{opacity:.8}',
  // 表格：grid 自适应列宽，太宽就横向滚（折行会把行列对应关系打乱）
  '.at-mdtable{display:grid;gap:1px;background:var(--dsw-alias-border-l1);border:1px solid var(--dsw-alias-border-l1);border-radius:6px;overflow-x:auto;max-width:100%;white-space:normal}',
  '.at-mdcell{padding:4px 8px;background:var(--dsw-alias-bg-layer-1);font-size:11.5px;line-height:1.5;min-width:0;overflow-wrap:anywhere}',
  '.at-mdcell--head{background:var(--dsw-alias-bg-layer-3,rgba(127,127,127,.12));font-weight:600;color:var(--dsw-alias-label-primary)}',
  '.at-chatcompose{flex:none;display:flex;align-items:flex-end;gap:8px;padding-top:12px;border-top:1px solid var(--dsw-alias-border-l1)}',
  '.at-chatcompose input{flex:1;min-width:0;padding:11px 14px;border-radius:var(--dsw-radius-md);border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:14px;line-height:1.5}',
  '.at-chatcompose input:focus{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-1px}',
  '.at-sendbtn{flex:none;min-width:72px;padding:11px 16px;font-size:14px;align-self:stretch}',
  '.at-chatguide{flex:1;min-height:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;text-align:center;padding:24px 16px}',
  '.at-chatguide-title{font-size:15px;font-weight:650;color:var(--dsw-alias-label-primary)}',
  '.at-chatguide-sub{margin:0;max-width:420px;font-size:13px;line-height:1.7;color:var(--dsw-alias-label-secondary)}',
  '.at-chatguide-trytitle{margin-top:6px;font-size:11px;font-weight:600;letter-spacing:.02em;color:var(--dsw-alias-label-tertiary)}',
  '.at-chatguide-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px;max-width:460px;width:100%}',
  '.at-chatguide-list li{font-size:12.5px;line-height:1.6;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md);padding:8px 12px;text-align:left}',
  '.at-botdock{margin-top:auto;flex:none;display:flex;flex-direction:column;gap:2px;border-top:1px solid var(--dsw-alias-border-l1);padding-top:8px;max-height:38%;overflow:auto}',
  '.at-botdock--empty{flex-direction:row;align-items:center;justify-content:space-between;padding:8px 8px 4px}',
  '.at-botdockhead{display:flex;align-items:center;gap:8px;padding:2px 4px 4px}',
  '.at-botdocktitle{flex:1;font-size:11px;font-weight:600;letter-spacing:.02em;color:var(--dsw-alias-label-tertiary)}',
  '.at-botdockadd{display:inline-flex;align-items:center;gap:4px}',
  '.at-botnav--dock{gap:1px}',
  '.at-botnametext{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.at-botmodel{display:flex;align-items:center;gap:6px;font-size:11px;line-height:1.5;color:var(--dsw-alias-label-tertiary);margin-top:2px}',
  '.at-botmodel-name{font-family:ui-monospace,monospace;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:60%}',
  '.at-botmodel-limit{flex:none}',
  '.at-emptytasks{display:flex;flex-direction:column;align-items:flex-start;gap:8px;padding:16px;border:1px dashed var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md)}',
  '.at-emptytasks-title{margin:0;font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary)}',
  '.at-emptytasks-hint{margin:0;font-size:12px;line-height:1.7;color:var(--dsw-alias-label-secondary)}',
  '.at-taskstop{margin-left:auto;flex:none}',
  '.at-taskcell--flat{display:flex;align-items:center;gap:8px;padding:6px 8px}',
  '.at-group{margin-bottom:12px}',
  '.at-grouphead{display:flex;align-items:center;gap:8px;margin-bottom:6px}',
  '.at-guide{border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md);padding:12px 14px;background:var(--dsw-alias-bg-layer-1);display:flex;flex-direction:column;gap:6px}',
  '.at-guide-head{display:flex;align-items:center;gap:8px}',
  '.at-guide-title{flex:1;font-size:12px;font-weight:650;color:var(--dsw-alias-label-primary)}',
  '.at-guide-lead{margin:0;font-size:12px;line-height:1.7;color:var(--dsw-alias-label-secondary)}',
  '.at-guide-steps{margin:0;padding-left:18px;font-size:12px;line-height:1.9;color:var(--dsw-alias-label-secondary)}',
  '.at-guide-rule{margin:0;font-size:11px;line-height:1.6;color:var(--dsw-alias-label-tertiary)}',
  // 弹窗（用户 2026-12-03：大屏上侧边抽屉不好看，改成居中弹窗）。
  //
  // ⚠️ 这里**不用** `position:fixed/absolute`：宿主的面板槽父级是 `static`，fixed 会相对
  // 视口铺满、盖住宿主标题栏与左侧菜单（模块注释第 1 条纪律，`test/client-styles` 的 ★28
  // 专门钉着）。弹窗靠**布局**居中：scrim 是面板内的 grid 容器，`place-items:center`
  // 让对话框居中，尺寸用 `min()` 限宽、`max-height:100%` 限高。
  '.at-scrim{display:grid;place-items:center;min-height:0;padding:16px;box-sizing:border-box;overflow:auto;background:rgba(16,18,24,.22);border-radius:8px}',
  '.at-dialog{width:min(640px,100%);max-height:100%;display:flex;flex-direction:column;min-height:0;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-1);box-shadow:0 12px 32px rgba(16,18,24,.16)}',
  '.at-dialog-h{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:16px 20px;border-bottom:1px solid var(--dsw-alias-border-l1)}',
  '.at-dialog-h h3{margin:0;font-size:16px;font-weight:650}',
  '.at-dialog-b{flex:1;min-height:0;overflow:auto;padding:16px 20px;display:flex;flex-direction:column;gap:12px}',
  '.at-dialog-f{display:flex;justify-content:flex-end;gap:8px;padding:14px 20px;border-top:1px solid var(--dsw-alias-border-l1)}',
  '.at-facepick{display:flex;gap:8px}',
  '.at-facepick-item{flex:1;display:flex;flex-direction:column;align-items:center;gap:4px;padding:10px 6px;border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;cursor:pointer}',
  '.at-facepick-item:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}',
  '.at-facepick-item--on{border-color:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-label-primary)}',
  '.at-facepick-icon{display:flex;align-items:center;justify-content:center}',
  '.at-mentionitem{display:flex;align-items:center;gap:8px;width:100%;padding:6px 8px;border:1px solid transparent;border-radius:var(--dsw-radius-sm);background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}',
  '.at-mentionitem--on{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}',
  '.at-form-error{margin:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-state-error-primary)}',
  '.at-form-assignee{min-width:0}',
  '.at-form-cancel{align-self:center}',
  '.at-form-submit{align-self:center}',
  '.at-sidefoot{padding:10px 8px 4px;font-size:11px;line-height:1.6;color:var(--dsw-alias-label-tertiary)}',
  '.at-imchip{display:inline-flex;align-items:center;color:var(--dsw-alias-label-tertiary)}',
  '.at-sideadd{width:20px;height:20px;display:inline-flex;align-items:center;justify-content:center;flex:none;border:1px solid transparent;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}',
  '.at-sideadd:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}',
  '.at-viewtabs{display:flex;flex-direction:column;gap:1px}',
  '.at-viewtabs--top{flex-direction:row;gap:4px;margin:0 0 4px;flex:none;border-bottom:1px solid var(--dsw-alias-border-l1);padding-bottom:2px}',
  '.at-viewtab{display:flex;align-items:center;gap:8px;padding:6px 8px;border:1px solid transparent;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;cursor:pointer}',
  '.at-viewtab:hover{background:var(--dsw-alias-bg-layer-2)}',
  '.at-viewtab--on{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-weight:600}',
  '.at-cardhint{font-size:11px;color:var(--dsw-alias-label-tertiary);margin-left:auto}',
  '.at-botheadid{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}',
  '.at-botpersona{font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}',
  '.at-botheadright{flex:none;display:flex;flex-direction:column;gap:6px;align-items:flex-end}',
  '.at-trow{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px;padding:10px 13px;border-bottom:1px solid var(--dsw-alias-border-l1)}',
  '.at-trow:last-child{border-bottom:0}',
  '.at-trowleft{min-width:0}',
  '.at-tsub{display:flex;align-items:center;gap:7px;font-weight:600;font-size:12.5px;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}',
  '.at-tmeta{font-size:11px;color:var(--dsw-alias-label-tertiary);margin-top:3px;display:flex;gap:8px;flex-wrap:wrap;align-items:center}',
  '.at-tact{display:flex;gap:5px;align-items:center;flex:none}',
  '.at-notedim{color:var(--dsw-alias-label-tertiary)}',
  '.at-nosession{color:var(--dsw-alias-label-tertiary)}',
  '.at-badge--xs{font-size:9px;line-height:15px;padding:0 4px}',
  '.at-tmetachat{color:var(--dsw-alias-state-business-primary)}',
  '.at-msgme{width:26px;height:26px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:11px;font-weight:600;border:1px solid var(--dsw-alias-border-l1)}',
  // flex:1 + min-height:0 是**必须**的：面板是 `overflow:hidden` 的列布局，卡片区不给 flex:1
  // 就只能按内容撑开，超出部分被父级裁掉且**滚不动**（真机长任务列表的下场）。
  // 概览：外层是**纵向**的分组容器（队长 / 队员），每组里才是卡片网格。
  '.at-cards{display:flex;flex-direction:column;gap:14px;flex:1;min-height:0;overflow:auto;padding-right:2px}',
  '.at-cardgroup{display:flex;flex-direction:column;gap:8px}',
  '.at-cardgrouptitle{margin:0;padding:0 2px;font-size:11px;font-weight:600;letter-spacing:.04em;color:var(--dsw-alias-label-tertiary);text-transform:uppercase}',
  '.at-cardsgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(340px,1fr));gap:12px;align-content:start}',
  // 卡片标题栏是"展开 / 收起"开关（用户 2026-12-03：有任务的 Bot 默认收起）。
  '.at-cardtoggle{display:flex;align-items:center;gap:6px;width:100%;padding:0;border:0;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}',
  '.at-cardtoggle:disabled{cursor:default}',
  '.at-cardcaret{flex:none;width:12px;font-size:10px;color:var(--dsw-alias-label-tertiary)}',
  '.at-cardsummary{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:0 13px 10px}',
  '.at-cardsummaryn{font-size:11.5px;color:var(--dsw-alias-label-secondary)}',
  // 诊断视图：日志尾部（等宽字体，便于对齐事件名与上下文）。
  '.at-diag{display:flex;flex-direction:column;gap:8px;flex:1;min-height:0;overflow:hidden}',
  '.at-diaghead{display:flex;flex:none;align-items:center;gap:8px;flex-wrap:wrap}',
  '.at-diagtitle{font-size:13px;font-weight:600}',
  '.at-diaghint{flex:1;min-width:0;font-size:11.5px;color:var(--dsw-alias-label-tertiary)}',
  '.at-diagrows{flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column;gap:1px;border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md);padding:6px 8px;background:var(--dsw-alias-bg-layer-2)}',
  // 四列：时间 / 级别 / 事件 / 正文。时间用等宽数字，行与行之间能扫读对齐。
  '.at-diagrow{display:grid;grid-template-columns:84px 52px 190px minmax(0,1fr);gap:8px;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11px;line-height:1.6;padding:1px 0}',
  '.at-diagts{color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;white-space:nowrap}',
  '.at-diaglvl{font-weight:600;text-transform:uppercase;color:var(--dsw-alias-label-tertiary)}',
  '.at-diagrow--error .at-diaglvl{color:var(--dsw-alias-state-error-primary)}',
  '.at-diagrow--warn .at-diaglvl{color:var(--dsw-alias-state-warn-primary)}',
  '.at-diagev{color:var(--dsw-alias-label-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.at-diagctx{color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}',
  '.at-botcard{display:flex;flex-direction:column;min-width:0}',
  /* Bot 管理：卡片网格 + 预览抽屉（2026-12-03） */
  // 同理：Bot 管理页也要能滚（几十个 Bot 时一屏放不下）。
  '.at-manager{display:flex;flex-direction:column;gap:10px;flex:1;min-height:0;overflow:auto;padding-right:2px}',
  '.at-mgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:10px}',
  '.at-mcard{display:flex;flex-direction:column;gap:8px;padding:12px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1)}',
  '.at-mcardtop{display:flex;align-items:center;gap:10px}',
  '.at-mcardid{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}',
  '.at-mcardname{display:flex;align-items:center;gap:6px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.at-mcardrole{font-size:12px;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.at-mcardread{font-size:12px;color:var(--dsw-alias-label-secondary);white-space:nowrap}',
  '.at-mcardread--full{color:var(--dsw-alias-state-warn-primary)}',
  '.at-mcardpersona{font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary);margin:0;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}',
  '.at-mcardmeta{display:flex;flex-wrap:wrap;gap:8px;align-items:center;font-size:12px;color:var(--dsw-alias-label-secondary)}',
  '.at-mcardactions{display:flex;flex-wrap:wrap;gap:4px;justify-content:flex-end;border-top:1px solid var(--dsw-alias-border-l1);padding-top:8px}',
  // 整张卡可点 = 预览（用户 2026-12-04）。键盘可达（tabIndex=0 + Enter/Space），
  // 焦点态用宿主令牌描边，不发明新颜色。
  '.at-mcard--clickable{cursor:pointer}',
  '.at-mcard--clickable:hover{border-color:var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2)}',
  '.at-mcard--clickable:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}',
  '.at-cardacts{display:flex;gap:4px;margin-top:4px}',
  // 只为了让形象元素在数组里拿到 key；`display:contents` 保证它不参与布局。
  '.at-cardface{display:contents}',
  '.at-btn--danger{color:var(--dsw-alias-state-error-primary,#c0392b)}',
  '.at-preview{width:min(700px,100%)}',
  '.at-previewhero{display:flex;align-items:center;gap:12px;margin-bottom:12px}',
  '.at-previewid{display:flex;flex-direction:column;gap:2px}',
  '.at-previewname{font-size:16px;font-weight:600}',
  '.at-previewrole{font-size:12px;color:var(--dsw-alias-label-secondary)}',
  '.at-psection{display:flex;flex-direction:column;gap:6px;margin:10px 0}',
  '.at-psection h4{margin:0;font-size:13px}',
  '.at-prow{display:flex;gap:8px;font-size:12px;line-height:1.6}',
  '.at-prowlabel{color:var(--dsw-alias-label-secondary);flex:none;min-width:72px}',
  '.at-prowvalue{word-break:break-all}',
  '.at-previewtext{margin:0;font-size:13px;line-height:1.6;white-space:pre-wrap}',
  '.at-cardhead{display:flex;align-items:flex-start;gap:10px;padding:12px 13px 10px}',
  '.at-cardid{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}',
  '.at-cardname{display:flex;align-items:center;gap:6px;font-size:13px;font-weight:650;color:var(--dsw-alias-label-primary)}',
  '.at-cardpersona{font-size:11.5px;line-height:1.55;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}',
  '.at-cardright{flex:none;display:flex;flex-direction:column;gap:2px;align-items:flex-end}',
  '.at-cardreadout{display:flex;align-items:center;gap:5px;font-size:11px;color:var(--dsw-alias-label-secondary);white-space:nowrap}',
  // 名额用满：读数变 warn 色（「4/4」一眼能看出"再派就得排队了"）。
  // 2026-12-08 收紧：以前这里还挂一个「满」徽标 —— 与数字说的是同一件事，现在只靠颜色。
  '.at-cardreadout--full{color:var(--dsw-alias-state-warn-primary)}',
  '.at-cardreadoutnum{font-variant-numeric:tabular-nums}',
  '.at-cardreadoutq{color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}',
  '.at-cardreadout--full .at-cardreadoutq{color:var(--dsw-alias-state-warn-primary)}',
  // IM：收紧后是一个小图标（hover 出全文），不再常驻一行文字。
  '.at-cardim{display:inline-flex;align-items:center;font-size:10.5px;color:var(--dsw-alias-label-tertiary)}',
  '.at-cardim--on{color:var(--dsw-alias-state-success-primary)}',
  // 编辑图标：一个 ✎ 就够（「预览」按钮去掉，整张卡就是预览入口）。
  '.at-cardedit{flex:none;padding:0 4px;line-height:16px}',
  // 整卡可点 = 预览（与 Bot 管理页的卡同一套视觉语言）。
  '.at-botcard--clickable{cursor:pointer}',
  '.at-botcard--clickable:hover{border-color:var(--dsw-alias-border-l2)}',
  '.at-botcard--clickable:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}',
  // 人设只留一行（截断），保证一列卡片高度一致。
  '.at-cardpersona{display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical;overflow:hidden}',
  '.at-cardbar{display:flex;align-items:center;gap:8px;padding:0 13px 8px;border-bottom:1px solid var(--dsw-alias-border-l1)}',
  '.at-cardtitle{flex:1;font-size:11.5px;font-weight:600;color:var(--dsw-alias-label-secondary);text-align:left}',
  '.at-pager{display:flex;align-items:center;gap:4px;flex:none}',
  '.at-pagernum{font-size:10.5px;color:var(--dsw-alias-label-tertiary);min-width:34px;text-align:center}',
  '.at-board{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px;padding:10px 13px 12px;align-items:start}',
  '.at-board--empty{display:flex;align-items:center;gap:8px;justify-content:flex-start}',
  '.at-boardempty{font-size:11.5px;color:var(--dsw-alias-label-tertiary)}',
  '.at-boardcol{display:flex;flex-direction:column;gap:4px;min-width:0;padding:8px 9px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2)}',
  '.at-boardcoltop{display:flex;align-items:center;gap:4px;flex-wrap:wrap}',
  '.at-boardcoltitle{font-size:11.5px;line-height:1.45;font-weight:600;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}',
  '.at-boardcolmeta{font-size:10.5px;line-height:1.45;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere}',
  '.at-boardcolstop{align-self:flex-start;margin-top:2px}',
  '.at-msg--own{grid-template-columns:minmax(0,1fr) 26px}',
  '.at-msg--own>.at-msgavatar{grid-column:2;justify-self:end}',
  // ★ 身体必须在**第 1 列**（宽度是 minmax(0,1fr)）。下面那行曾经把 grid-column 又改成 2，
  //   而第 2 列是 26px 的头像列 —— 自己发的每条消息都被压成"一行一个字"竖排（真机截图实测）。
  '.at-msg--own .at-msgbody{grid-column:1;align-items:flex-end;text-align:right}',
  '.at-msg--own .at-msgbubble{background:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-label-primary);border-bottom-right-radius:2px}',
  '.at-chatsec{padding:10px 6px 4px;font-size:10.5px;font-weight:600;letter-spacing:.03em;color:var(--dsw-alias-label-tertiary);text-transform:none}',
  // 「正在处理」状态条：不是消息，是对话尾部的活状态（像子 Agent 的 running 行）。
  '.at-activity{display:flex;align-items:center;gap:6px;padding:4px 2px;font-size:12px;color:var(--dsw-alias-label-secondary)}',
  '.at-activitydots{display:inline-flex;gap:2px}',
  '.at-activitydots i{width:4px;height:4px;border-radius:50%;background:var(--dsw-alias-label-tertiary);animation:at-pulse 1.2s infinite ease-in-out}',
  '.at-activitydots i:nth-child(2){animation-delay:.15s}',
  '.at-activitydots i:nth-child(3){animation-delay:.3s}',
  // 处理中的文字也轻微呼吸（与 DSH 主对话「深度求索中…」同一个视觉语言：动的是文字，
  // 不是整块面板）。只在 running 态挂：排队中的文字不动，用户一眼能分出两者。
  // 降低动效时由下面 `@media (prefers-reduced-motion:reduce)` 一起停掉。
  '.at-activity--running .at-activitytext{animation:at-breathe 1.6s infinite ease-in-out}',
  // 名字那一格只放形象（首字母圆），所以它是个 18px 的方块，不是一个文本容器。
  '.at-activityname{display:inline-flex;flex:none;width:18px;height:18px}',
  '.at-activitytext{color:var(--dsw-alias-label-primary)}',
  '.at-activitytime{color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}',
  // 失败态：整句标红（转圈图标不出现），与任务行的 `.at-tfail` 同一套颜色。
  '.at-activity--error .at-activitytext,.at-activity--error .at-activitytime{color:var(--dsw-alias-state-error-primary)}',
  '.at-cardshead{display:flex;align-items:center;gap:8px;flex:none;padding:0 2px 2px}',
  '.at-cardshead .at-btn{margin-left:auto;display:inline-flex;align-items:center;gap:4px}',
  '.at-cardstitle{font-size:11px;font-weight:600;letter-spacing:.02em;color:var(--dsw-alias-label-tertiary)}',
  '.at-trows{display:flex;flex-direction:column}',
  '.at-chattitle>span:first-child{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.at-chatclear{flex:none}',
  '.at-tseq{flex:none;min-width:16px;font-size:10.5px;font-weight:600;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}',
  // 失败原因：与元信息同一行，但要能一眼看出这是"错误"，且长消息能折行不撑破卡片。
  '.at-tfail{color:var(--dsw-alias-state-error-primary);overflow-wrap:anywhere}',
  // 概览卡上的「正在处理」一行：整行可点（进这个 Bot 的私聊），不抢卡片的展开/翻页。
  '.at-activity--card{width:100%;margin:0;border:0;background:transparent;color:inherit;font:inherit;cursor:pointer;border-radius:var(--dsw-radius-sm);padding:2px 4px}',
  '.at-activity--card:hover{background:var(--dsw-alias-bg-layer-2)}',
  '.at-tryitem{display:block;width:100%;text-align:left;border:0;background:transparent;color:inherit;font:inherit;font-size:12.5px;line-height:1.6;padding:0;cursor:pointer}',
  '.at-tryitem:hover{color:var(--dsw-alias-label-primary)}',
  '@media (max-width:760px){.at-cardsgrid{grid-template-columns:1fr}}',
  // ---- 编辑器四组选择器（2026-12-08）--------------------------------------------------
  // 全折起的设计：全局工具几十个，全铺开会把编辑器变成一面墙。折起那行写「已选 n / 共 m」。
  '.at-chooser{display:flex;flex-direction:column;gap:4px}',
  '.at-chooserhead{display:flex;align-items:center;gap:8px;min-width:0}',
  '.at-choosertoggle{display:flex;align-items:center;gap:6px;padding:0;border:0;background:transparent;color:inherit;font:inherit;cursor:pointer;min-width:0}',
  '.at-choosertitle{font-size:12px;font-weight:600;color:var(--dsw-alias-label-primary);white-space:nowrap}',
  '.at-choosersummary{margin-left:auto;font-size:11px;color:var(--dsw-alias-label-tertiary);white-space:nowrap;font-variant-numeric:tabular-nums}',
  // 展开后的列表：限高 + 滚动。工具多时不该把弹窗撑到无限高。
  '.at-choicerows{display:flex;flex-direction:column;gap:1px;max-height:220px;overflow:auto;padding:4px;',
  '  border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-2)}',
  '.at-choice{display:flex;align-items:flex-start;gap:7px;padding:4px 6px;border-radius:var(--dsw-radius-sm);cursor:pointer}',
  '.at-choice:hover{background:var(--dsw-alias-bg-layer-1)}',
  '.at-choice input{flex:none;margin:2px 0 0;accent-color:var(--dsw-alias-state-business-primary)}',
  '.at-choicebody{display:flex;flex-direction:column;gap:1px;min-width:0}',
  '.at-choicelabel{font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}',
  '.at-choice--on .at-choicelabel{color:var(--dsw-alias-label-primary);font-weight:600}',
  // MCP 的"部分开着"：只有一部分工具可用。用 warning 色区分于"全开"与"全关"。
  '.at-choice--partial .at-choicelabel{color:var(--dsw-alias-state-warn-primary)}',
  '.at-choicesub{font-size:10.5px;line-height:1.45;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere}',

  // ---- 任务详情抽屉（用户 2026-12-09）--------------------------------------------------
  // ★ **不脱离文档流**：`.at-panel--bots` 是 `display:grid` 的单格叠放，所有覆盖层靠
  //   `grid-area:stack` 叠在内容上（与 `at-scrim` / 编辑器弹窗同一套）。插槽的父级是
  //   static，一旦改成 `position:fixed` 就会盖住宿主标题栏和左侧菜单 —— 这条禁令在这个
  //   面板上已经踩过一次（`.wl-root` 回归），用例 `client-styles` 也一直盯着。
  '.at-taskdetail{grid-area:stack;justify-self:end;align-self:stretch;width:min(420px,92%);',
  '  display:flex;flex-direction:column;min-height:0;overflow:hidden;',
  '  background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);',
  '  border-radius:var(--dsw-radius-md);box-shadow:-4px 0 18px rgba(0,0,0,.16)}',
  '.at-tdsection{padding:12px 16px;border-bottom:1px solid var(--dsw-alias-border-l1)}',
  '.at-tdsection:last-child{border-bottom:0}',
  '.at-tdsectiontitle{margin:0 0 8px;font-size:11px;font-weight:600;letter-spacing:.02em;color:var(--dsw-alias-label-tertiary)}',
  '.at-tdrows{display:grid;grid-template-columns:auto minmax(0,1fr);gap:6px 12px;margin:0}',
  '.at-tdlabel{margin:0;font-size:11.5px;color:var(--dsw-alias-label-tertiary);white-space:nowrap}',
  '.at-tdvalue{margin:0;font-size:12.5px;line-height:1.55;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}',
  '.at-tdvalue--danger{color:var(--dsw-alias-state-error-primary)}',
  '.at-tdvalue--warn{color:var(--dsw-alias-state-warn-primary)}',
  '.at-tdvalue--success{color:var(--dsw-alias-state-success-primary)}',
  '.at-tdvalue--biz{color:var(--dsw-alias-state-business-primary)}',
  // 任务行可点：一眼能看出"这一行能点"。以前它是纯展示，点了会冒泡到卡片。
  '.at-trow--clickable{cursor:pointer}',
  '.at-trow--clickable:hover{background:var(--dsw-alias-bg-layer-2)}',
  '.at-trow--clickable:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px}',

  // ---- 对话窗口化 + 消息定位（用户 2026-12-09）----------------------------------------
  '.at-chatmore{align-self:center;flex:none;padding:5px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;',
  '  background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font:inherit;font-size:11.5px;cursor:pointer}',
  '.at-chatmore:hover{color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-l2)}',
  '.at-chatloc{flex:none}',
  '.at-chatlocbtn{display:inline-flex;align-items:center;gap:5px}',
  '.at-chatlocbtn--on{background:var(--dsw-alias-bg-layer-2)}',
  '.at-chatloccount{font-size:10.5px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}',
  // 定位列表走**文档流**（限高 + 自己滚），不做浮层：浮层要 `position:absolute`，
  // 而这块插槽里脱离文档流的元素会盖住宿主 chrome。限高之后在手机上反而更好点。
  '.at-chatlocpop{flex:none;max-height:min(220px,28vh);overflow:auto;display:flex;flex-direction:column;gap:1px;',
  '  margin:0 14px;padding:6px;border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md);',
  '  background:var(--dsw-alias-bg-layer-2)}',
  '.at-chatlocpophead{padding:2px 6px 6px;font-size:10.5px;font-weight:600;letter-spacing:.02em;color:var(--dsw-alias-label-tertiary)}',
  '.at-chatlocitem{display:grid;grid-template-columns:auto minmax(0,1fr);gap:8px;align-items:baseline;width:100%;text-align:left;',
  '  padding:5px 6px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:inherit;font:inherit;cursor:pointer}',
  '.at-chatlocitem:hover{background:var(--dsw-alias-bg-layer-1)}',
  '.at-chatlocwho{flex:none;font-size:10.5px;font-weight:600;color:var(--dsw-alias-label-tertiary);white-space:nowrap}',
  '.at-chatlocshort{min-width:0;font-size:12px;line-height:1.5;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.at-chatlatest{display:inline-flex;align-items:center;gap:5px;flex:none}',
  // 定位跳转后的高亮：长列表里滚过去之后，需要一眼确认"就是这一条"。
  '@keyframes at-flash{0%,100%{background:transparent}30%{background:var(--dsw-alias-state-business-primary)}}',
  '.at-msg--flash .at-msgbubble{animation:at-flash 1.2s ease-out 1}',
  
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
