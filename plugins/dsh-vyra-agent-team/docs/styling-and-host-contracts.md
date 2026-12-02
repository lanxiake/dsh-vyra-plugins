# 面板样式与宿主契约（task 28）

本文记录三件事的**证据**，都是从本机装好的 `app.asar` 里读出来核过的，不是推断。

## 1. 样式现状：之前面板确实没有样式

`lib/client/index.js` 从 task 24 起就渲染 `.at-panel` / `.at-card` / `.at-head` / `.at-agents` /
`.at-tasks` / `.at-badge` 等类名，但 **`grep` 全仓库没有任何一条针对 `at-*` 的 CSS 规则**——命中的
只有 JS 渲染代码与用例里的类名断言。

所以真机上是一个裸 `<section class="at-panel">` 套几个 `<ul>/<li>`：成员卡片竖着堆、标题与徽标
挤在一行、任务列表没有分隔与留白。这就是「竖着占地方」的来源。

**样式缺失不是「侧栏看不到」的原因。** 侧栏那一行由 `sidebar.panellist` 的注册决定，与 CSS 无关
（见 §3）。两者是独立的两个问题。

## 2. 样式怎么进浏览器：append 一个**不带** `data-plugin` 的 `<style>`

`dsh-client-modules/lib/client.js`（装好的 asar）：

```js
const untaggedStyles = () => new Set(document.querySelectorAll(`style:not([data-plugin])`));
const claimStyles = (id, before) => {
  if (typeof document === `undefined`) return [];
  for (const el of untaggedStyles()) if (!before.has(el)) el.setAttribute(`data-plugin`, id);
  const owned = [];
  for (const el of document.querySelectorAll(`style[data-plugin=${JSON.stringify(id)}]`)) owned.push(...);
  return owned;
};
function removeOwnedStyles(id) {
  for (const el of document.querySelectorAll(`style[data-plugin]`))
    if (el.getAttribute(`data-plugin`) === id) el.remove();
}
```

契约：**插件自己在 bundle 执行期间 append 未标记的 `<style>`，宿主把它认领成这条 entry 的 id。**

推论（写进 `lib/client/styles.js` 的注释）：插件**不要**自己写死 `data-plugin`。写错了值，
`removeOwnedStyles` 就删不到，热重载后旧样式残留并叠加。只 append，标记留给宿主。

`test/client-styles.test.mjs` 把上面两个函数**逐行照抄**成测试替身，并且比宿主更严：DOM 替身真的
维护 `children`，`querySelectorAll` 只实现宿主实际用到的那三个选择器、其余抛错，所以不会被宽松替身
蒙混过去。

## 3. `dsh.client.immediately` 与 `inject`：保持原样（有依据）

有人怀疑 `"immediately": true` 会让插件在依赖就绪前被 import。**asar 里不支持这个读法**：

- `parseDshClient()` 只校验类型，产出 `{ platform, inject?, external?, immediately? }`；
- `graphRow()` 里 `...fields.immediately ? { immediately: true } : {}`，它只进**图行**；
- `ClientEntries.start()` 对 `this.desired.plugins` **全部** `await this.create(loader, id)`，
  并且 `start()` 早于 `reconcile()`——也就是说**所有**插件 entry 都先 `create`、再按图排序
  `prefetch`/`import`；
- `bootstrapIds` 只装宿主自己的 bootstrap 模块（`stripClientSuffix(options.bootstrapModule.id)`），
  **不是** `immediately` 插件的集合。

结论：`immediately` 是**预取档位**（bootstrap tier 里先加载），不改变 import 顺序、不抢先于依赖。
改 `false` 只会让面板晚一点就绪，不能修任何东西。本仓库 16 个插件都用 `true`，与事实一致。

`inject: []` 同理：`inject` 是图排序/外部依赖元数据，**不是**"先 await 这些模块再 apply"。
而且本插件在 `apply()` 里只用 `ctx.slots` / `ctx.locale`——两个都是宿主注入的服务，不是跨插件模块。
更关键的是 `ui-sidebar` 在**自己的 `apply()`** 就 `ctx.slots.subscribe('sidebar.panellist', syncPanels)`，
所以面板注册早于或晚于侧栏挂载都会生效。**"inject 为空导致看不到"这个假设被证伪。**

纯面板插件在侧栏就绪前注册是安全的：`ctx.slots.inject('sidebar.panellist', …)` 是往槽表里登记
一条 declaration，不是往侧栏 DOM 里挂节点。

## 4. 布局纪律（宿主槽位里的硬要求）

来自 `vyra-wechat-local` 的真实事故：`.wl-root { position: absolute; inset: 0; }` 把宿主标题栏和
左侧菜单整个盖住——DSH 面板槽位在 **static 定位**的父级里，`absolute` 找不到已定位祖先就相对
**视口**铺满。

本面板因此遵守（并由用例钉住）：

1. 槽位容器上**绝不** `position: absolute/fixed`（也不用 `sticky`）；
2. 根 `.at-panel`：`height:100%; display:flex; flex-direction:column; min-height:0;`
   —— `min-height:0` 是 flex 子项能收缩的关键，少了它长列表会把面板撑破；
3. 列表区 `.at-tasks`：`flex:1; overflow:auto; min-height:0;`
4. 成员卡片用 `grid-template-columns: repeat(auto-fill, minmax(220px, 1fr))` —— **横排网格**，
   不是竖着的大块；任务一行一条（徽标 | 标题 | 折叠数）；
5. 窄于 720px：网格折成单列、任务标题允许换行；
6. 面板里不渲染 `aside` 竖栏。

颜色/间距/圆角**只用宿主真实存在的令牌**。本机 asar 的 `dsh-client-ui-theme` 定义 450 个
`--dsw-*`，本样式表用 16 个，逐个核对过。用例会比对 `HOST_TOKENS` 白名单与 CSS 实际用到的集合，
两侧必须**完全相等**（多一个少一个都红）——这正是另一个插件 120 处无效 `var()` 的防线。

> 实际踩到一次：初稿写了 `--dsw-font-s-16`，宿主的真实名字是 `--dsw-font-s-14`。白名单当场抓出。

## 5. 真机自检（Playwright）

`http://127.0.0.1:53140` 返回 **401**：

```
status 401
body: dsh web authentication required; reopen the URL printed by dsh web.
```

`dsh-client-connection` 的 `writeUnauthorized()` 是这句话的来源：它校验一个签名的 `Cookie`
（`authenticate()` → `decodeCookie(value, this.secret)`），不带凭据就 401。

**没有伪造会话**（那需要窃取/伪造签名 Cookie）。真机验证因此需要用户提供带凭据的 URL，
或由用户手工看一眼。用户可以按 §6 的自检清单在 DevTools 里核对。
