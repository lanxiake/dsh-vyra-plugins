/**
 * 历史团队视图（P1 / 设计 §11.3 的末条）：把"已经结束的团队"和"还在用的"分开。
 *
 * ## 为什么需要它
 *
 * `list-teams` 一直返回**全部**团队。跑过十几个项目之后，切换团队的那个下拉里就全是
 * 名字 —— 而用户此刻只关心手上这一两支。归档不是删数据，是**从主列表里挪走**。
 *
 * ## 一条纪律：归档不是删除，也不等于"跑完了"
 *
 * 归档只看 `archivedAt`（用户显式动作），**不看**"这个团队有没有未完成的任务"。
 * 两件事分开：
 *
 * - 有未完成任务 → **不让归档**（`blockedBy`），否则用户会以为它停了；
 * - 已经归档 → 出现在历史里，随时能拉回来（数据一个字节都没动）。
 *
 * @module dsh-vyra-agent-team/client/archive-view
 */

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/** 任务处于这些状态时，这个团队"还没跑完"。 */
const OPEN_TASK_STATUS = Object.freeze(['pending', 'claimed', 'in_progress'])

/**
 * 一个团队的归档可行性。
 *
 * @param {object} team - `list-teams` 的一项（`id` / `name` / `phase` / `archivedAt` / `taskCount`…）。
 * @returns {{ canArchive: boolean, blockedBy: string | null, blockedDetail: string }}
 *   `blockedBy` 为 `'archived'` 时表示"已经归档了"，为 `'open-tasks'` / `'staged'` 时表示"先处理"。
 */
export function archivabilityOf(team) {
  const record = isRecord(team) ? team : {}
  if (Number.isFinite(record.archivedAt) && record.archivedAt !== null) {
    return { canArchive: false, blockedBy: 'archived', blockedDetail: '已经归档过了。' }
  }
  if (record.phase === 'staged') {
    return { canArchive: false, blockedBy: 'staged', blockedDetail: '它还停在计划审阅：先决定那份计划批不批。' }
  }
  // 路由层只把"真任务"算进来（对话不算活），这里同口径：看它给的 `openTaskCount`。
  const open = Number.isFinite(record.openTaskCount) ? record.openTaskCount : 0
  if (open > 0) {
    return { canArchive: false, blockedBy: 'open-tasks', blockedDetail: `还有 ${open} 条没完成的任务。` }
  }
  return { canArchive: true, blockedBy: null, blockedDetail: '' }
}

/**
 * 把团队列表切成"在用的"与"历史"。
 *
 * **顺序保持服务端给的顺序**（按 `createdAt` 升序）—— 归档不该打乱用户对位置的习惯；
 * 历史那一栏反过来（最近的在前），因为用户找历史时总是找"上一个"。
 *
 * @param {Array<object>} teams - `list-teams` 的 `teams`。
 * @returns {{ active: Array<object>, archived: Array<object> }}
 */
export function splitTeams(teams) {
  const list = Array.isArray(teams) ? teams.filter(isRecord) : []
  const active = []
  const archived = []
  for (const team of list) {
    if (Number.isFinite(team.archivedAt) && team.archivedAt !== null) archived.push(team)
    else active.push(team)
  }
  // 历史：最近的在前。
  archived.sort((left, right) => (right.archivedAt ?? 0) - (left.archivedAt ?? 0))
  return { active, archived }
}

/**
 * 历史那一栏的视图模型。
 *
 * @param {Array<object>} teams
 * @param {object} options
 * @param {(key: string, vars?: object) => string} options.t
 * @returns {{ rows: Array<object>, empty: boolean, emptyText: string }}
 */
export function archiveView(teams, { t } = {}) {
  const translate = typeof t === 'function' ? t : (key) => key
  const { archived } = splitTeams(teams)
  return {
    title: translate('archive.title'),
    hint: translate('archive.hint'),
    rows: archived.map((team) => ({
      id: String(team.id ?? ''),
      name: String(team.name ?? team.id ?? ''),
      // "什么时候归档的"是用户唯一需要的那条信息（其余都在团队详情里）。
      when: Number.isFinite(team.archivedAt) ? String(team.archivedAt) : '',
      whenText: Number.isFinite(team.archivedAt)
        ? translate('archive.archivedAt', { when: new Date(team.archivedAt).toLocaleDateString() })
        : '',
      phase: typeof team.phase === 'string' ? team.phase : '',
      // 历史团队一律可"拉回主列表"。
      canRestore: true,
      restoreLabel: translate('archive.restore'),
    })),
    empty: archived.length === 0,
    emptyText: translate('archive.empty'),
  }
}
