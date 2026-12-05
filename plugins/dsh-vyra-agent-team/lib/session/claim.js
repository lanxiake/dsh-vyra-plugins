/**
 * 会话认领：让**普通会话**成为某支团队的 Lead（P1「普通会话 = 团队 Lead」）。
 *
 * ## 为什么需要这一层
 *
 * `team_*` 七个工具原先只在 `materialize.js:778` 注册 —— 那是宿主
 * `agents.create({ setup })` 交给团队成员的 ctx。用户直接开的普通会话**没有**这条回调，
 * 所以它一个 `team_*` 都看不到；同时 `create-team` 建出来的 Lead 记录 `sessionId` 恒为
 * `null`，`rt.locate` 也答不出"我是谁"。
 *
 * 认领把这两件事一起解决：**把当前会话 id 写进名册里那条 Lead 记录的 `sessionId`**。
 * 于是 `rt.locate`（它本来就按这个字段建索引）立刻答得出，工具层不需要第二套身份判据。
 *
 * ## 三条不变量
 *
 * 1. **名册是唯一真相**。`claimedSessions` 只是"谁在什么时候认领的"这条历史，不是判据；
 *    判据永远是 `agents[leadId].sessionId`。所以 `findClaim` 读的也是它。
 * 2. **一条会话同一时刻只驱动一支团队**（用户裁定"不能跨团队"）。已认领 A 再认领 B →
 *    `session-busy`，**两边的名册都不动**。要换团队，先 `releaseSession`。
 * 3. **不抢别人正在用的 Lead 位置**。Lead 会话已经绑在另一条会话上时，改绑会让那条会话
 *    凭空失去身份 —— 必须显式 `takeover: true`。
 *
 * ## 为什么认领不走 `materialize`
 *
 * 物化会 `agents.create` 出一条**新的**会话；认领的语义恰好相反 —— **借用已有的这一条**。
 * 走 `materialize` 会让用户在面板里看到"Lead 又多了一条会话"，而他正对话的就是原来那条。
 *
 * @module dsh-vyra-agent-team/session/claim
 */

/** 认领/解绑的拒绝原因（稳定字符串，测试与 UI 都按它判）。 */
export const CLAIM_REASON = Object.freeze({
  OK: 'ok',
  INVALID: 'invalid',
  TEAM_NOT_FOUND: 'team-not-found',
  READ_ONLY: 'read-only',
  SESSION_BUSY: 'session-busy',
  SESSION_TAKEN: 'session-taken',
  LEAD_MISSING: 'lead-missing',
  WRITE_FAILED: 'write-failed',
})

/** 名册里记那一笔时的来源标记（`claimedSessions[sessionId].by`）。 */
const CLAIMED_BY = 'user-session'

/** 一个非空字符串。 */
const filled = (value) => typeof value === 'string' && value.trim() !== ''

/** 普通对象（不是数组、不是 null）。 */
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/**
 * 拒绝结果的统一形状。与工具层的 `refusal` 同构（`{ ok:false, code, message, ...extra }`），
 * 这样工具层可以直接把它交回给模型，不必再翻译一次。
 * @param {string} code
 * @param {string} message
 * @param {object} [extra]
 * @returns {{ ok: false, code: string, message: string }}
 */
function refusal(code, message, extra = {}) {
  return { ok: false, code, message, ...extra }
}

/**
 * 名词册（不抛：读失败归成判别式结果）。
 * @returns {Promise<{ team: object | null, error: object | null }>}
 */
async function readTeamSafe(rt, teamId) {
  try {
    return { team: await rt.readTeam(teamId), error: null }
  } catch (error) {
    return { team: null, error }
  }
}


/**
 * 认领 / 解绑之后同步 **Lead 会话镜像**（`rt.leadSessions`）。
 *
 * ★ 为什么这里也要写：执行层守卫（`tools.guard`）是**同步**调用的，只能读这份内存镜像。
 * 名册改了而镜像没改，用户就会看到"我刚认领成 Lead，`team_list` 却说我不是 Lead"
 * —— 真机症状正是 Lead 回答"我这边看不到任何成员"。
 *
 * 镜像形状是 `Map<sessionId, teamId>`；老装配可能给的是 `Set` / 函数，这里只处理 Map
 * 和 Set（函数形态由装配层自己维护，不在这里覆盖）。
 *
 * @param {object} rt
 * @param {{ sessionId: string, teamId: string, add: boolean }} input
 */
function syncLeadMirror(rt, { sessionId, teamId, add }) {
  if (typeof sessionId !== 'string' || sessionId === '') return
  const mirror = rt?.leadSessions
  try {
    if (mirror instanceof Map) {
      if (add) mirror.set(sessionId, teamId)
      else mirror.delete(sessionId)
      return
    }
    if (mirror instanceof Set) {
      if (add) mirror.add(sessionId)
      else mirror.delete(sessionId)
    }
  } catch {
    // 镜像只是缓存；写不进去不影响名册（下一次重建索引会重算）。
  }
}

/**
 * 这条会话现在属于哪支团队 —— **只读，不写盘**。
 *
 * 判据是"某支团队的 Lead 记录里 `sessionId === 目标会话`"。成员记录里的 `sessionId`
 * 也算（物化出来的成员会话属于它那支团队），因为"不跨团队"这条约束对成员同样成立。
 *
 * @param {object} rt
 * @param {unknown} sessionId
 * @returns {Promise<{ teamId: string, leadId: string, agentId: string, isLead: boolean } | null>}
 */
export async function findClaim(rt, sessionId) {
  if (typeof sessionId !== 'string' || sessionId === '') return null
  let listed
  try {
    listed = typeof rt.teams === 'function' ? await rt.teams() : null
  } catch {
    return null
  }
  const ids = (Array.isArray(listed) ? listed : []).map((summary) => summary?.id).filter((id) => typeof id === 'string' && id !== '')
  for (const teamId of ids) {
    const { team } = await readTeamSafe(rt, teamId)
    if (team === null) continue
    for (const record of Object.values(isRecord(team.agents) ? team.agents : {})) {
      if (!isRecord(record) || record.sessionId !== sessionId) continue
      return {
        teamId: team.id,
        leadId: typeof team.leadId === 'string' ? team.leadId : '',
        agentId: record.id,
        isLead: record.id === team.leadId,
      }
    }
  }
  return null
}

/**
 * 认领：把 `sessionId` 变成团队 `teamId` 的 Lead 会话。
 *
 * 顺序是刻意的 —— **先判只读、再判 busy、最后才写**：
 *
 * 1. 参数；
 * 2. 只读窗口：一次 `mutateTeam` 会在 `writeTeam` 里被 `isHeld` 拒掉，但那时事务已经把
 *    整个团队读进内存了。先在门外问一次 `rt.isHeld`，拒绝更快、也更清楚；
 * 3. `findClaim`：这条会话已经在某支团队里 → **它就是那支团队**（同队 → `reused`；异队 →
 *    `session-busy`，两边名册一个字节都不动）；
 * 4. Lead 位置被别的会话占着 → `session-taken`（除非 `takeover: true`）；
 * 5. 一次 `mutateTeam` 写 `agents[leadId].sessionId` + `claimedSessions`。
 *
 * @param {object} rt
 * @param {{ sessionId: string, teamId?: string, takeover?: boolean, now?: number }} request
 * @returns {Promise<object>} `{ ok: true, teamId, leadId, reused, previousSessionId }` 或拒绝
 */
export async function claimSession(rt, request) {
  const sessionId = typeof request?.sessionId === 'string' ? request.sessionId.trim() : ''
  if (sessionId === '') return refusal(CLAIM_REASON.INVALID, '认领需要会话 id（sessionId）')
  const teamId = typeof request?.teamId === 'string' ? request.teamId.trim() : ''
  if (teamId === '') return refusal(CLAIM_REASON.INVALID, '认领需要团队 id（teamId）')

  // ① 只读窗口早退（理由见函数注释）。
  if (typeof rt.isHeld === 'function') {
    let readonly = false
    try {
      readonly = (await rt.isHeld()) !== true
    } catch {
      readonly = false // 问不成就不在这里挡：`writeTeam` 的门禁仍然会拦。
    }
    if (readonly) {
      return refusal(CLAIM_REASON.READ_ONLY, '本窗口没有写权（另一个 DSH 窗口正在写），认领没有发生')
    }
  }

  // ② 这条会话已经在哪支团队里？
  const current = await findClaim(rt, sessionId)
  if (current !== null) {
    if (current.teamId === teamId) {
      return {
        ok: true,
        code: CLAIM_REASON.OK,
        teamId,
        leadId: current.leadId,
        reused: true,
        previousSessionId: null,
      }
    }
    return refusal(
      CLAIM_REASON.SESSION_BUSY,
      `这个会话已经在驱动团队「${current.teamId}」了（一个会话只能驱动一支团队）：`
        + '要换团队，先 team_lead 带 release: true 释放，或者直接在原来那支团队里干活。',
      { teamId: current.teamId },
    )
  }

  // ③ 写出：判重、改绑、记账，都在同一个团队事务里。
  const now = typeof request?.now === 'number' ? request.now : (typeof rt.now === 'function' ? rt.now() : Date.now())
  const takeover = request?.takeover === true
  let outcome = null
  try {
    await rt.mutateTeam(teamId, (team) => {
      const leadId = isRecord(team) && typeof team.leadId === 'string' ? team.leadId : ''
      const lead = isRecord(team?.agents) ? team.agents[leadId] : undefined
      if (!isRecord(lead)) {
        outcome = refusal(CLAIM_REASON.LEAD_MISSING, `团队 ${teamId} 的 Lead 记录不在名册里（leadId=${JSON.stringify(leadId)}）`)
        throw Object.assign(new Error('lead-missing'), { __claimRefusal: outcome })
      }
      const holder = filled(lead.sessionId) ? lead.sessionId : null
      if (holder !== null && holder !== sessionId && !takeover) {
        outcome = refusal(
          CLAIM_REASON.SESSION_TAKEN,
          `团队「${team?.name ?? teamId}」的 Lead 位置已经被另一个会话（${holder}）占着：`
            + '如果你确认要接管，请带 takeover: true 再来一次。',
          { holder, teamId },
        )
        throw Object.assign(new Error('session-taken'), { __claimRefusal: outcome })
      }
      if (holder === sessionId) {
        outcome = { ok: true, code: CLAIM_REASON.OK, teamId, leadId, reused: true, previousSessionId: null }
        return
      }
      lead.sessionId = sessionId
      // 执行层守卫读的同步镜像也要跟上（否则认领完 Lead 仍然被拒）。
      syncLeadMirror(rt, { sessionId, teamId, add: true })
      // 账本：**不是判据**（判据是 `lead.sessionId`），只记"谁在什么时候认领的"。
      if (!isRecord(team.claimedSessions)) team.claimedSessions = {}
      team.claimedSessions[sessionId] = { at: now, by: CLAIMED_BY }
      // 被接管的那条会话不再挂在名册上：不清理的话 `findClaim` 会把两条会话都答成同一支团队。
      if (holder !== null && isRecord(team.claimedSessions) && Object.hasOwn(team.claimedSessions, holder)) {
        delete team.claimedSessions[holder]
      }
      // 被接管（或换绑前）的那条旧会话不再是 Lead：镜像里要摘掉。
      if (holder !== null && holder !== sessionId) syncLeadMirror(rt, { sessionId: holder, teamId, add: false })
      outcome = { ok: true, code: CLAIM_REASON.OK, teamId, leadId, reused: false, previousSessionId: holder }
    })
  } catch (error) {
    if (outcome !== null) return outcome
    // "团队不存在"不是写失败：`readTeam` 的 `team-not-found` 表示这个 id 根本没有同名团队，
    // 那是调用方该换一个参数，不是磁盘出了问题。
    if (error?.code === 'team-not-found') {
      return refusal(CLAIM_REASON.TEAM_NOT_FOUND, `没有团队 ${JSON.stringify(teamId)}`, { teamId })
    }
    return refusal(CLAIM_REASON.WRITE_FAILED, `认领时写名册失败：${String(error?.message ?? error)}`, { teamId })
  }
  return outcome ?? refusal(CLAIM_REASON.WRITE_FAILED, '认领没有结果（写名册的返回值丢了）', { teamId })
}

/**
 * 解绑：把这条会话从它所属团队里摘掉。
 *
 * 只摘**它自己**：如果名册上那条 Lead 记录的 `sessionId` 已经换成别人（被 `takeover` 过），
 * 这里什么都不写，直接答 `wasClaimed: false` —— 解绑一条已经失去身份的旧会话，不该把
 * 新会话踢掉。
 *
 * @param {object} rt
 * @param {{ sessionId: string, now?: number }} request
 * @returns {Promise<object>}
 */
export async function releaseSession(rt, request) {
  const sessionId = typeof request?.sessionId === 'string' ? request.sessionId.trim() : ''
  if (sessionId === '') return refusal(CLAIM_REASON.INVALID, '解绑需要会话 id（sessionId）')

  if (typeof rt.isHeld === 'function') {
    let readonly = false
    try {
      readonly = (await rt.isHeld()) !== true
    } catch {
      readonly = false
    }
    if (readonly) return refusal(CLAIM_REASON.READ_ONLY, '本窗口没有写权（另一个 DSH 窗口正在写），解绑没有发生')
  }

  const { team } = await (async () => {
    const listed = await (typeof rt.teams === 'function' ? rt.teams() : Promise.resolve([])).catch(() => [])
    for (const summary of Array.isArray(listed) ? listed : []) {
      const found = await readTeamSafe(rt, summary?.id)
      if (found.team === null) continue
      for (const record of Object.values(isRecord(found.team.agents) ? found.team.agents : {})) {
        if (isRecord(record) && record.sessionId === sessionId) return { team: found.team }
      }
    }
    return { team: null }
  })()
  if (team === null) return { ok: true, code: CLAIM_REASON.OK, teamId: null, wasClaimed: false }

  let wasClaimed = false
  try {
    await rt.mutateTeam(team.id, (fresh) => {
      for (const record of Object.values(isRecord(fresh.agents) ? fresh.agents : {})) {
        if (!isRecord(record) || record.sessionId !== sessionId) continue
        record.sessionId = null
        // 解绑之后这条会话不再是任何团队的 Lead：从同步镜像里摘掉。
        syncLeadMirror(rt, { sessionId, teamId: fresh?.id ?? team.id ?? '', add: false })
        wasClaimed = true
      }
      if (isRecord(fresh.claimedSessions) && Object.hasOwn(fresh.claimedSessions, sessionId)) {
        delete fresh.claimedSessions[sessionId]
      }
    })
  } catch (error) {
    return refusal(CLAIM_REASON.WRITE_FAILED, `解绑时写名册失败：${String(error?.message ?? error)}`, { teamId: team.id })
  }
  return { ok: true, code: CLAIM_REASON.OK, teamId: team.id, wasClaimed }
}
