/**
 * 插件数据目录的布局（规格 §3.1）。
 *
 * 所有状态都落在 `$DSH_HOME/agent-team/` 下面，这样同一个用户的两个 DSH 窗口（Web 与
 * Desktop）读到、写到的就是同一份团队数据 —— 单写者锁（`lock.js`）之所以有意义，
 * 前提是它们争的是**同一个**锁文件。
 *
 * ```
 * <root>/
 * ├── teams/<teamId>.json
 * ├── events/<teamId>.jsonl
 * ├── work.sqlite
 * ├── archive/
 * └── state.lock
 * ```
 *
 * 返回的是**字符串**而不是建好的目录：调用方在真正写盘时再 `mkdir -p`。模块加载时
 * 在用户家目录下造目录，会让「只看一眼配置」的代码路径也产生副作用。
 *
 * @module dsh-vyra-agent-team/state/paths
 */
import { homedir } from 'node:os'
import { join } from 'node:path'

/** `<root>` 下面的子目录名，集中在这里免得各模块各写一份字面量。 */
const TEAMS_DIR = 'teams'
const EVENTS_DIR = 'events'
const BOTS_DIR = 'bots'
const TASKS_DIR = 'tasks'
const TASKS_BY_BOT_DIR = 'by-bot'
const LOCK_FILE = 'state.lock'
const WORK_DB_FILE = 'work.sqlite'

/**
 * 团队 id 里不允许出现的字符：`/`、`\` 拼进路径会跑出目录，`:` 是 DSH 的
 * `scope:name` 分隔符，NUL 会在部分系统调用里截断字符串。`..` 单独列出，因为它在
 * Windows 上不带分隔符也能越过一层目录。
 */
const UNSAFE_IN_TEAM_ID = /[/\\:\0]|\.\./

/**
 * 数据根目录：`$DSH_HOME/agent-team`，没有 `DSH_HOME` 时用 `~/.dsh/agent-team`。
 *
 * 空字符串按「未设置」处理：`DSH_HOME=''` 拼出来的 `path.join('', 'agent-team')` 是
 * 相对路径，会悄悄落到进程当前工作目录（可能是任意一个用户的工程目录）里，而团队
 * 数据必须只有一个确定的落点。
 *
 * @param {Record<string, string | undefined>} [env] - 环境变量来源，默认 `process.env`。
 * @returns {string} 数据根目录的绝对路径。
 */
export function dataRoot(env = process.env) {
  const home = env?.DSH_HOME
  const base = typeof home === 'string' && home.trim() !== '' ? home : join(homedir(), '.dsh')
  return join(base, 'agent-team')
}

/**
 * 拒绝会把路径带出数据目录的团队 id。
 *
 * @param {unknown} teamId - 来自磁盘上的团队文件或 HTTP 参数的团队 id。
 * @returns {string} 原样的 id。
 * @throws 类型不是非空字符串、或含分隔符/`:`/NUL/`..` 时。
 */
function requireSafeTeamId(teamId) {
  if (typeof teamId !== 'string' || teamId === '') {
    throw new TypeError(`团队 id 必须是非空字符串：${JSON.stringify(teamId)}`)
  }
  if (UNSAFE_IN_TEAM_ID.test(teamId)) {
    throw new TypeError(`团队 id 不能含路径分隔符、".."、":" 或 NUL：${JSON.stringify(teamId)}`)
  }
  return teamId
}

/**
 * @param {string} root - {@link dataRoot} 的返回值。
 * @param {string} teamId - 团队 id。
 * @returns {string} `teams/<teamId>.json`（团队名册，整份重写）。
 */
export function teamPath(root, teamId) {
  return join(root, TEAMS_DIR, `${requireSafeTeamId(teamId)}.json`)
}

/**
 * @param {string} root - {@link dataRoot} 的返回值。
 * @returns {string} 事件账本目录（每团队一个 `.jsonl`）。
 */
export function eventsDir(root) {
  return join(root, EVENTS_DIR)
}

/**
 * @param {string} root - {@link dataRoot} 的返回值。
 * @param {string} teamId - 团队 id。
 * @returns {string} `events/<teamId>.jsonl`（append-only 的对话账本）。
 */
export function eventsPath(root, teamId) {
  return join(eventsDir(root), `${requireSafeTeamId(teamId)}.jsonl`)
}

/**
 * @param {string} root - {@link dataRoot} 的返回值。
 * @returns {string} 单写者锁文件的路径。
 */
export function lockPath(root) {
  return join(root, LOCK_FILE)
}

/**
 * @param {string} root - {@link dataRoot} 的返回值。
 * @returns {string} `work.sqlite`（协调账本：work / call / wait / inbox，规格 §3.3）。
 */
export function workDbPath(root) {
  return join(root, WORK_DB_FILE)
}

// ---------------------------------------------------------------------------
// M0：Bot 与任务（设计 2026-12-02-bot-first-class §2.1）
// ---------------------------------------------------------------------------
//
// 为什么 Bot 与任务要各占一个目录、各占一个文件：
//   - Bot 是 **profile 级**实体，不随团队存亡（团队删了 Bot 还在）；
//   - 任务会持续增长，塞进 `teams/<teamId>.json` 会让那个"小而热"的文件变成"大而热"，
//     而它每写一次都是全量重写。

/**
 * 拒绝会把路径带出数据目录的 id（Bot / 任务共用同一套判据）。
 *
 * @param {unknown} id - Bot id 或任务 id。
 * @param {string} what - 出错信息里点名的东西（`"Bot id"` / `"任务 id"`）。
 * @returns {string} 原样的 id。
 * @throws 类型不是非空字符串、或含分隔符/`:`/NUL/`..` 时。
 */
function requireSafeId(id, what) {
  if (typeof id !== 'string' || id === '') {
    throw new TypeError(`${what} 必须是非空字符串：${JSON.stringify(id)}`)
  }
  if (UNSAFE_IN_TEAM_ID.test(id)) {
    throw new TypeError(`${what} 不能含路径分隔符、".."、":" 或 NUL：${JSON.stringify(id)}`)
  }
  return id
}

/**
 * @param {string} root - {@link dataRoot} 的返回值。
 * @returns {string} `bots/` 目录（每个 Bot 一个文件）。
 */
export function botsDir(root) {
  return join(root, BOTS_DIR)
}

/**
 * @param {string} root - {@link dataRoot} 的返回值。
 * @param {string} botId - Bot id。
 * @returns {string} `bots/<botId>.json`。
 */
export function botPath(root, botId) {
  return join(botsDir(root), `${requireSafeId(botId, 'Bot id')}.json`)
}

/**
 * @param {string} root - {@link dataRoot} 的返回值。
 * @returns {string} `tasks/` 目录（每条任务一个文件）。
 */
export function tasksDir(root) {
  return join(root, TASKS_DIR)
}

/**
 * @param {string} root - {@link dataRoot} 的返回值。
 * @param {string} taskId - 任务 id。
 * @returns {string} `tasks/<taskId>.json`。
 */
export function taskPath(root, taskId) {
  return join(tasksDir(root), `${requireSafeId(taskId, '任务 id')}.json`)
}

/**
 * 按 Bot 归集的索引目录。
 *
 * 为什么要有它：`activeTasksOfBot` 是**同步**调用（被 agent/status 边与每次工具调用打到），
 * 不能每次都把所有任务文件读一遍。索引目录让"这个 Bot 名下有哪几条任务"变成一次目录列举，
 * 再把具体任务读出来即可 —— 复杂度从 O(全部任务) 降到 O(这个 Bot 的任务)。
 * 索引本身只存**文件名**，真相仍是 `tasks/<taskId>.json`。
 *
 * @param {string} root - {@link dataRoot} 的返回值。
 * @param {string} botId - Bot id。
 * @returns {string} `tasks/by-bot/<botId>/`。
 */
export function tasksByBotDir(root, botId) {
  return join(tasksDir(root), TASKS_BY_BOT_DIR, requireSafeId(botId, 'Bot id'))
}

/**
 * @param {string} root - {@link dataRoot} 的返回值。
 * @param {string} botId - Bot id。
 * @param {string} taskId - 任务 id。
 * @returns {string} `tasks/by-bot/<botId>/<taskId>.json`（索引条目，内容为 `{}` 的占位）。
 */
export function taskIndexPath(root, botId, taskId) {
  return join(tasksByBotDir(root, botId), `${requireSafeId(taskId, '任务 id')}.json`)
}
