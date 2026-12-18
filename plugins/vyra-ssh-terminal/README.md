# dsh-vyra-ssh-terminal · SSH 终端

**简体中文** · [English](README.en.md)

**把 SSH 终端搬进 DSH**——连接档案、SFTP、资源监控、**和 AI 一起操作同一台机器**。密码只进 DSH 的凭据服务，档案文件里没有任何秘密。

```sh
dsh plugin --profile web add dsh-vyra-ssh-terminal
```

## 它解决什么问题

在 DSH 里操作远程机器，通常要切出去开一个终端窗口，再把结果贴回来。这个插件让模型和你在同一个界面上完成：

| 能力 | 说明 |
|---|---|
| **连接档案** | 主机、端口（默认 22）、用户名、认证方式（密码 / 私钥 / SSH Agent）；可按网卡或本机地址指定出口（VPN 换租约也跟得上）；支持文件夹分组与移动 |
| **主机密钥固定** | 首次连接记下 SHA-256 指纹，之后变更会拒绝连接并告警 |
| **SFTP** | 浏览、上传（带实时进度）、下载、新建目录、重命名、删除、改权限（644 / 755 / 4755 等）、在线编辑文本 |
| **导入** | 从 `~/.ssh/config`、LiteShell、FinalShell 或备份文件批量导入（自动跳过重复项） |
| **导出 / 备份** | 导出单条、文件夹或全部连接为 LiteShell 兼容的 JSON 备份；私钥内联，密码可选口令加密；Host 直接写盘并可打开所在文件夹 |
| **本机免密** | 一键生成本机密钥、上传 `authorized_keys` 并验证登录，再写入 `~/.ssh/config` 别名 |
| **资源监控** | 每 2 秒采样：CPU / 负载、内存、Swap、网络、磁盘 I/O + GPU / NPU / 分区 / 进程榜 / 网卡 / 延迟（TCP 握手，30 秒缓存），带预警条 |
| **AI 助手** | 用 DSH 的模型，命令打在你能看见的终端里；也可使用独立的 Agent 工具 |
| **命令历史与审计** | 每条连接保留最多 300 条命令历史；连接与命令写入审计日志 |

> 本插件**不内置**端口转发或跳板机管理；需要时请在终端里直接使用 `ssh -L` / `ProxyJump` 等原生方式。

## AI 助手

默认用你在 DSH「设置 → 模型」里选好的提供商，不用另配 key。

关键设计是 **AI 和你在同一台机器上**：面板 AI 的命令经 `terminals.runInShell` 打进**你眼前那个终端**，所以 `cd` 出来的目录、导出的环境变量，人和模型共用一份；你也能实时看着它跑。需要不碰用户终端的场景，AI 可使用 `exec_detached` 走独立 SSH 通道。

- **要商量的步骤会停下**：删除、覆盖类命令弹审批卡，你点了才动
- **定级只看命令文本**：提示词里说"这是安全的"绕不过去；`gate.js` 把命令分为 `safe` / `risky` / `destructive` / `critical`
- **门禁三档**：宽松（默认，拦 critical + destructive）/ 普通（再加 risky）/ 严格（每条命令都确认）
- **只读工具自动通过**：`ls` / `cat` / `monitor` / `read_output` / `list_connections`；上传、下载等跨设备传输一律确认
- **超长输出落盘**：单次工具结果超过 30,000 字符时只保留首 100 行 + 尾 50 行，完整内容按 handle 用 `read_output` 读回；单回合最多 12 步工具调用
- **对话自动保存**：每轮落盘到 `agent-history.json`，`☰` 里能翻回去**真正接着聊**（恢复上下文，不只是重画文字）
- **停止**：中止模型请求；已在运行的 SFTP 传输不会被打断

### Agent 工具

除面板 AI 外，插件还向 DSH 注册五个工具（走独立 SSH 会话池，不影响用户打开的终端）：

| 工具 | 说明 |
|---|---|
| `ssh_list_connections` | 列出已配置的连接（仅名称、主机、用户名、认证方式，不含密码） |
| `ssh_exec` | 在远程执行 shell 命令，返回 stdout / stderr / 退出码；超时默认 120 秒、最大 3600 秒；输出截断阈值 200,000 字符并脱敏密码参数 |
| `ssh_list_files` | 通过 SFTP 列出远程目录 |
| `ssh_read_file` | 读取远程文本文件，最多 200,000 字节，拒绝二进制文件 |
| `ssh_write_file` | 写入远程文本文件：先写临时文件再改名，保留旧文件权限，**每次都需要用户确认** |

所有 `ssh_*` 工具在执行前经过 `tools/pre-execute` 审批钩子，由 `gate.js` 纯函数决定是否需要用户确认。失败统一返回 `{ ok:false, error_code, detail, suggestion }`；常见错误码包括 `unknown_connection`（附 `candidates`）、`needs_password`、`host_key_changed`、`timeout`、`too_large`、`binary_file`、`sftp_error`。

## 凭据怎么存

**密码和私钥口令只写进 DSH 的 credentials 服务**（键名 `ssh-terminal/c-<id>-password` 与 `ssh-terminal/c-<id>-key-passphrase`），连接档案（`$DSH_HOME/ssh-terminal/connections.json`，兼容 `DSH_PROFILE_DIR`，0600 原子写入）里只有主机名、用户名、文件夹与认证配置。面板上也只显示"有没有设过密码"，不回显。

连接档案字段：`id`、`name`、`host`、`port`（默认 22）、`username`、`authType`（`password` / `key` / `agent`）、`privateKeyPath`、`folderId`、`localIface`、`localAddress`、`hostKeyFingerprint`。文件夹可嵌套；删除文件夹会级联删除其中的子文件夹、连接及其凭据。备份导入的私钥解到同目录下的 `ssh-terminal/keys`。

## 用法

侧栏「SSH」打开面板。新建连接 → 填主机和用户名 → 输密码（存进凭据服务）→ 连接。

连上后工具栏有：文件 / 监控 / AI / 历史 / 查找 / 日志 / 清屏 / 断开。`Ctrl+/` 看全部快捷键（分「本插件接的」与「交给远端 shell 的」两栏）。

### 快捷键（节选）

- `Ctrl+T` 新建连接、`Ctrl+B` 收起/展开连接列表、`Ctrl+F` 搜索连接、`Ctrl+K` 命令面板
- `Ctrl+Tab` / `Ctrl+Shift+Tab` 切换标签、`Ctrl+1…9` 跳到第 N 个标签、`Ctrl+Shift+W` 关闭当前标签
- `Ctrl+Shift+B` 文件面板、`Ctrl+Shift+M` 资源监控、`Ctrl+Shift+A` AI 助手、`Ctrl+Shift+H` 历史命令
- `Ctrl+Shift+F` 终端内查找、`Ctrl+Shift+K` 清屏、`Ctrl+Shift+L` 日志
- 编辑器里 `Ctrl+S` 存回服务器；`Ctrl+R` 留给远端 shell 的历史搜索

### 面板功能

- **终端**：xterm.js（vendor 内置，不联网加载），多标签、查找、日志、命令历史和命令面板
- **文件面板**：拖文件进来即上传，底部有实时进度条（名字、方向、百分比、成功/失败原因），切走标签再回来进度仍在；行操作支持下载、权限、改名、删除；双击文本文件可在线编辑，`Ctrl+S` 保存时检测文件是否被他人改动
- **资源监控**：主卡为 CPU（含负载）、内存、Swap、网络、磁盘 I/O；可折叠 GPU、NPU（昇腾）、磁盘分区、进程榜、网卡明细、延迟；CPU / 内存 / 磁盘吃紧时顶部显示预警条
- **导出**：右键单条连接、整个文件夹或全部导出；落在「下载」目录或用户指定的绝对路径，文件名带时间戳，报告完整保存路径，并可一键打开所在文件夹并选中文件

## Host 路由与接口

所有 HTTP 路由都注册在 Host `webServer` 的 exact 路由上，前缀 `/api/ssh-terminal/`，依赖浏览器自身的鉴权；请求体上限 1 MiB。

| 分组 | 路由 |
|---|---|
| 连接与文件夹 | `tree`、`upsert`、`delete`、`duplicate`、`move`、`folder/save`、`folder/delete` |
| 导入导出 | `import/ssh-config`、`import/liteshell`、`import/file`、`export`、`export/preview`、`export/save`、`export/reveal` |
| 本机网络与免密 | `net/interfaces`、`passwordless` |
| 终端 | `terminal/open`、`terminal/events`（SSE 推送）、`terminal/input`、`terminal/resize`、`terminal/close`、`terminal/run`（面板 AI 在可见终端执行命令） |
| 监控与历史 | `monitor`、`history` |
| 文件（SFTP） | `files/list`、`files/download`、`files/upload`、`files/mkdir`、`files/rename`、`files/delete`、`files/read`、`files/write`、`files/chmod` |
| AI 助手 | `ai/models`、`ai/send`、`ai/stop`、`ai/approve`、`ai/history`、`ai/events`、`ai/new`、`ai/restore`、`ai/delete` |
| 静态资源 | `xterm.js`、`xterm.css`、`addon-fit.js`、`addon-search.js` |

本插件没有独立配置项（没有插件设置 schema）；连接、文件夹与历史保存在 Host 数据目录中。

## 安全边界

- **档案无秘密**：密码 / 口令与主机信息分开存放，凭据只在 DSH credentials 服务中
- **主机密钥固定**：首次连接记录 SHA-256 指纹；后续指纹变化直接拒绝连接并写错误日志。当前没有单独的「忘记指纹」按钮，服务器重装后需要删除并重新创建该连接
- **命令定级只看文本**：危险命令按 `gate.js` 的规则拦截，模型无法自我豁免
- **输出净化**：剥掉控制序列并清洗命令行中的密码后，才进入模型上下文或审计
- **审计**：连接与命令写入 `$DSH_HOME/ssh-terminal/audit.log`（0600）
- **本机免密由用户主动触发**：浏览器操作，不经 Agent 工具；密码不返回页面
- **本插件能连任意可达主机**——按你的凭据权限来，装之前请确认这是你要的

## 安装

在客户端「设置 → 插件 → 索引源」加入：

```
https://lanxiake.github.io/dsh-vyra-plugins/index.json
```

然后搜索「SSH 终端」安装。

也可以直接安装包：`dsh plugin --profile web add dsh-vyra-ssh-terminal`（或在本地插件面板安装本目录）。首次安装会提示确认安装依赖 `ssh2` 与 `ssh-config`。

## 已知限制

- 不内置端口转发、跳板机与 SOCKS 代理（请在终端里使用 `ssh -L` / `ProxyJump` 等命令）
- 主机密钥变更后没有在界面里一键重置指纹的入口，需要删掉连接重建
- 终端前端基于 xterm（vendor 内置，不联网加载）
- Windows 下的本机出口绑定依赖网卡名，部分虚拟网卡不支持；VPN 断开时本次连接会只告警而不绑定，不会导致连接失败
- AI 的「停止」中止模型请求，但已在跑的 SFTP 传输不会被打断
- 下载走浏览器保存，落点是浏览器下载目录（导出不同，导出由 Host 写盘）
- 依赖 `ssh2` 与 `ssh-config`，安装时需要装依赖（首次安装会提示确认）

## 开发

```
src/            浏览器端源码（client.js 由 scripts/build.mjs 打包产出）
test/           纯 node 测试，node test/run.mjs 跑全部
scripts/        构建与自检脚本
index.js        宿主端装配
routes.js       HTTP 接口（每个接口一条 exact 路由）
agent.js        面板 AI 引擎；agent-tools.js 其工具实现；gate.js 风险分级
```

自检脚本（部分需要本机有 Chromium）：

```sh
node scripts/build.mjs             # 打包 client.js
node scripts/check-build-sync.mjs  # 重新构建后必须与已提交的 client.js 一致
node scripts/headless-check.mjs    # 产物能在浏览器里加载并注册插槽
node scripts/render-check.mjs      # 用真实 React 渲染，能抓白屏
node scripts/render-check-data.mjs # 有数据时的监控/AI 面板
node scripts/check-theme.mjs       # 防"写死主题色"（浅色主题下变黑块）
node scripts/check-import-ext.mjs  # 防 import 指错扩展名
node test/run.mjs                  # 纯 node 测试
```

**改完 UI 请务必在真实 DSH 里看一遍**——单元测试全绿而界面白屏，在这个插件上真实发生过两次（React 注入被打包器改名、xterm 自带 `#000` 背景）。

### 关于 client.js 的换行

`client.js` 由 esbuild 生成，CSS 会原样内联，所以它的字节必须只由源码决定。构建脚本会把 CSS 换行归一成 LF，仓库根目录的 `.gitattributes` 也把这个文件标成 `-text`（不做换行转换）。

改了源码或样式后，请重新构建并**一起提交 client.js**——否则用户装到的是旧界面。`check-build-sync.mjs` 就是守这条的。

## 交流群

有问题、想提功能、或者想看看别人怎么用，欢迎加 QQ 群（群号 1121362543）。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ 交流群二维码，群号 1121362543" src="./assets/qq-group.png" width="220" />
</picture>
