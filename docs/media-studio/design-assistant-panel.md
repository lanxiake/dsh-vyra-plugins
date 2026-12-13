# 浮层 AI 面板

右侧那个「助手」按钮打开的对话，背后是一个**真实的 DSH 会话**，不是插件自制的聊天框。

## 它是什么

插件页面上浮着一个按钮。点开是右侧栏，可以直接说话，让 Agent 干活：查今天该写什么、把刚采到的线索拆了、把选题写成工单、看看哪一步堵着。

能做的事和你在 DSH 主界面里对这个会话说话时完全一样，因为**它就是那个会话**。它调用的也是插件自己的 `media_studio_*` 工具，和页面上的按钮走同一套规则（`lib/service.js` 与 `lib/pipeline.js`），不存在「界面上校验、Agent 绕过」的第二条路。

## 为什么不是一个自定义 agent

曾经考虑过给面板单独配一个只带插件工具的受限 Agent。放弃了，理由是：

- 受限 Agent 做不了「人类能做的事」。用户说「帮我查一下这个文件」，受限 Agent 没有 `read`；用户说「这稿子你拿去改」，它没有 `edit`。请求本身要求「人类可以完成的事情都可以在对话中完成」。
- 会话在 DSH 里是**一等公民**：有标题、有历史、能在左侧列表里找到、能归档。面板造一个平行宇宙，用户就没法在别处回到同一段对话。

所以面板是**窗户**，不是**新房间**。

## 怎么接的

```
浏览器 ──HTTP──> lib/api.js 四条路由 ──> lib/chat.js ──> ctx.sessionController
                                                              │
                                                        create / prompt
                                                        events / cancel
```

四条路由：

| 方法 | 路径 | 作用 |
|---|---|---|
| GET | `/chat/state` | 读当前对话（消息列表 + 是否在回复中） |
| POST | `/chat/send` | 把一句话投进会话 |
| POST | `/chat/stop` | 中止正在跑的回合 |
| POST | `/chat/reset` | 换一段新对话 |

`sessionController` 是宿主自带的会话服务，Web 主界面的输入框走的也是它。插件注入它（`inject = [..., 'sessionController']`），宿主没有这个服务时四条路由统一回 `unavailable`，面板显示「暂不可用」而不是报错。

### 会话怎么来的

每个账号一个会话，惰性创建：第一次读面板时才 `create`。按账号分开是因为面板看的是当前账号的数据，切账号不该带着上一段对话。

建好之后立刻发一条 setup 消息（`[[media-studio-panel]]` 开头），告诉 Agent 三件它无法自己推断的事：这段对话从插件浮层来、插件工具是 `media_studio_` 前缀、相关技能是哪两个。

setup 消息是**真消息**，Agent 读得到；但面板不画它，按前缀过滤。这样断言真相只有一处：会话日志。如果另存一个「隐藏」标记，它迟早会和日志漂移。

### 面板怎么画

`GET /chat/state` 返回的是 `sessionController.events` 的一页记录，在服务端被压成三种气泡：

- `user/message` → 用户气泡
- `assistant/message` → 助手气泡（文本从 `data.message.content` 取）
- `tool/call` → 一行工具名，不是正文

其余事件（reasoning、step、turn 边界）都不画。面板是对话，不是转录稿。

前端按 `seq` 合并：轮询返回的是滑动窗口，同一条读两次无害，窗口变宽只会补上更早的消息。所以没有自维护游标。

### 为什么不放在 `main` 里

面板注册在 `shell.overlay`（宿主提供的「浮在所有列之上、不在滚动容器里」的层），不是塞进 `main` 内部用 `position: fixed` 硬做。`main` 在滚动容器里，`fixed` 元素受最近建立包含块的祖先摆布，会随滚动漂。

`shell.overlay` 和插件页面是两棵不共享的树，所以插件页面挂载时调 `setPanelHosted(true)`，卸载时调 `false`；面板据此决定自己出不出现。不在插件页面时不显示:一个盖在所有屏幕上的全局悬浮按钮是请求里没要的东西。

## 边界

- **自动改数据，改完告诉用户。** 这是用户选的：不逐条确认。参数和工具调用在气泡下方以工具名栏展示，事后可见。
- **不删会话。** `reset` 只是让面板忘了这个 sessionId，旧对话仍在主界面里，用户随时能回去。面板没有资格替用户删一段真对话。
- **不碰权限。** 会话用宿主当前的权限模式跑。面板不提供放宽或收紧权限的开关，那些只能在设置里由人改。
- **宿主没有 `sessionController` 时不假装。** 回 `unavailable`，面板显示原因。

## 验证

| 层 | 怎么验 | 结果 |
|---|---|---|
| 纯函数 | `test/chat.test.mjs`，14 项 | 通过 |
| 路由（有会话服务） | `test/host-chat.mjs`，10 项断言 | 通过 |
| 路由（无会话服务） | `test/host-runtime.mjs`，走降级路径 | 通过 |
| 打包接线 | `scripts/audit-wiring.mjs`，11 条新检查 | 通过 |
| 全量 | `node --test "test/*.test.mjs"`，314 项 | 通过 |

`test/chat.test.mjs` 里有一个用例是实测抓出来的 bug：最初用 `data.message.role` 判断角色，而宿主的 `user/message` 把 role 放在 `data.role`，所有用户消息都被画成了助手。现在角色由**事件类型**决定，不猜字段。

## 已知限制

- **面板像一只眼睛，不是新的一扇门**：它只驱动**自己创建的那个**会话。你不能把左侧已有的某段对话「放进」面板。
- **宿主重启后，面板会开一段新对话。** sessionId 存在内存里的映射表中，不落盘。要做持久化得把这层映射写进插件库，还没做。
- **流式是轮询，不是真推送。** 面板每 1.4 秒读一次 `events`，所以回复是**一段一段蹦出来**的，不是逐字机打。宿主有 `observeEvent`/`follow` 这类 `mode: 'stream'` 的 Remote，走它可以做到逐字，但要处理重连和背压；当前这版没做。

## 窗口形态：中间的可拖可缩放浮窗

和「闲鱼猎手」的 `问 AI` 一致，不是右边一条抽屉。

**位置和尺寸由 state 驱动**，不用 CSS `resize: both`。理由：原生缩放角拿不回自己的尺寸，下次打开不知道用户调过多大；写成 state 就一个真相，关掉再开还在原处（同一会话内）。

**拖动绑在标题栏上**，不是整个窗口——否则选文字、拖滚动条都会误触移动。标题栏里的按钮排除在外（`event.target.closest('button')`），点「关闭」不会变成拖窗口。

**监听器挂在 `window` 上**，不是元素上：快速拖动时指针会跑出把手，挂在元素上的 `mousemove` 当场就收不到了。同时监听 `blur`，防止切走窗口后残留一个粘在鼠标上的窗口。

**下限 320×260，并保证不出屏**。窗口被拖到边上之后缩小浏览器，`resize` 会重新夹紧，不会剩半个在外面。

## 输入框：直接嵌宿主的，不复刻

浮窗里的正文和输入框是**宿主自己的组件**，不是画的。所以它自带：

- 添加文件 / 调用指令（上传）
- 模型选择、推理等级
- 访问模式（权限）
- 截图、录屏
- 真正的流式输出

复刻做不到这些——上传和模型切换不在会话数据里，在宿主的 composer 组件里。

### 怎么拿到的

两件事缺一不可：

1. **`package.json` 的 `dsh.client.inject` 声明** `dsh-client-ui-conversation` 和 `dsh-client-ui-session`。不声明，宿主不给 `SessionProvider`。
2. **`main` 注册里声明一个 session 子座位**：
   ```js
   children: { 'media-studio.assistant': { kind: 'single', scope: 'session' } }
   ```
   宿主据此把 `SessionProvider` / `renderFactorySlot` 作为 props 交给组件。

然后：

```js
h(SessionProvider, null,
  renderFactorySlot('conversation.content', {
    variant: 'embedded', phase: 'active', hero: false }))
```

### 不要传 `session`

`SessionProvider` 的源码是 `const explicit = Object.hasOwn(props, 'session')`，不传就**继承外层作用域**。

浮窗渲染在工作室页面里，而页面本身已经在会话作用域下，所以不传 `session` 就自动绑到当前会话——不需要 `sessions.retain()`，不需要管引用的生命周期。

我一开始走了 `retain` 那条路，卡了两轮才明白：`sessions` 不在 props 里（props 只有 `useSessions` hook），而 retain 出来的引用还要 release，等于自己造了一个需要同步的生命周期。**继承既简单又不会漂。**

只有一种情况需要显式传：插件要显示**和它所在页面不同**的会话。这个浮窗不属于那种情况。

### 这一步卡住的时间值得记下来

先后试错三个假设：

1. 以为 `shell.overlay` 能拿到 kit → 不能，它是 root 作用域
2. 以为改 `children` 声明就够了 → 不够，还要 `inject`
3. 以为要 `sessions.retain()` 拿引用 → 不用，`session` 参数本来就可选

诊断方法是**在浏览器里读 `MediaStudioApp` 的 fiber props**：`hasSessionProvider: true`、`hasFactory: true` 一出来，就说明 kit 早就到了，问题在我怎么用它。

## 两个前端坑，都表现为「明明改了没生效」


### `box-sizing` 必须是内联样式

CSS 里写了 `box-sizing: border-box` 也没用——宿主有更specific的全局 reset，实际算出来还是 `content-box`，于是缩放角写 `320px`、渲染成 `322px`，永远差 2px。改成内联 `style={{ boxSizing: 'border-box' }}` 才稳（内联最高特异度，后面谁声明都不动它）。

### CSS 注释里不能出现反引号

样式表是 JS 模板字符串。注释里写了一个带反引号的词，模板字符串提前闭合，**构建直接失败**——但脚本用 `Select-Object -Last 2` 看输出时把报错截掉了，看起来像「构建成功」，而文件时间戳根本没变。真正的证据是 `dist/client.js` 的修改时间，不是命令的退出观感。

教训：**改完先看产物里有没有那个字符串**，别信构建命令「没报错」。

## 三个只在真机上才会暴露的坑这三条都不是想清楚就能避开的，是点开页面看出来的。记在这里，因为下一个往 `shell.overlay` 里放东西的人会遇到同样的三个。

### 1. 浮层拿不到页面的主题变量

`--gh-*` 一整套主题变量声明在 `.ms-root` 上（工作室页面的根节点）。浮层在**它外面**，所以面板里每一个变量都是空的：背景变透明、分隔线不显示。按钮确实渲染了，但看起来像没装。

修法是面板自带一份映射（`--gh-surface: var(--dsw-alias-bg-layer-2)` 等），作用域限定在自己的两个根上。宿主令牌是全局的，所以这份映射不需要知道页面在不在。

### 2. 样式只写在「打开」那个分支里

`ASSIST_CSS` 原来只跟着抽屉一起渲染。关闭状态返回的是**裸按钮**——没有 `position: fixed`，于是缩成文字大小躺在文档左上角，还压在别的层底下。

样式必须两个分支都给。这不是「少写一行 CSS」，是那种上线后表现为「功能根本没做」的错。

### 3. 浮层整层点击穿透，条目得自己opt-in

宿主 `shell.overlay` 的层本身 `pointer-events: none`（它不能挡住后面的应用），每个条目必须自己声明 `pointer-events: auto`。漏了就是「画得出来、点不下去」。

### 顺带：不要改这个

浮层的 z-index 是 70。不要去跟「画满整屏的第三方浮层」抢层级——那类插件会把 z-index 写到 `2147483300`，抢赢了也只是把自己的按钮压在别人的开场动画上。真正该修的是那个插件（它的整屏层应当 `pointer-events: none`）。

## 前端不用重启

前端改动刷新页面即生效，理由在 `dsh-client-modules`：插件 bundle 是按 `/plugins` 的地址按需加载的，宿主每次请求都从磁盘读。宿主半（`lib/*.js`、`index.js`）才需要重启。这条界限搞错会白等一次重启，或者白改半天前端。

