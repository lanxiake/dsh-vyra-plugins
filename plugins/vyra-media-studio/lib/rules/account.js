/**
 * Account and asset rules: the checks that make a workspace trustworthy.
 *
 * These are pure functions over plain values. Routing, agent tools, and the UI
 * all call them, so an agent cannot write something the form would refuse.
 *
 * @module dsh-vyra-media-studio/lib/rules/account
 */

/** Generalisations that describe nobody; a pillar or audience using one is empty. */
export const VAGUE_AUDIENCE = [
  '所有人', '大家', '人们', '用户', '职场人', '年轻人', '上班族', '普通人', '大众', 'everyone', 'users',
]

/** Whether the audience names a category that fits anybody. */
export function generalisedAudience(text) {
  return VAGUE_AUDIENCE.includes(String(text ?? '').trim())
}

/**
 * Whether an audience description names someone specific.
 *
 * The course's test is the one we keep: send this to another audience and see
 * whether it still holds. A description shorter than six characters, or made
 * only of a generalisation, fails that test.
 *
 * @param {string} text - the audience description.
 * @returns {string | null} why it is too vague, or null when it is acceptable.
 */
export function vagueAudienceReason(text) {
  const value = String(text ?? '').trim()
  // The generalisation check runs first: "职场人" is exactly the mistake worth
  // naming, and telling the user it is "too short" would bury the real reason.
  if (VAGUE_AUDIENCE.includes(value)) return `「${value}」换谁都能套，写上他干什么、卡在什么时候`
  if (value.length < 6) return '写清是谁、在什么处境下，至少 6 个字'
  return null
}

/** Empty-phrase answers that are not a concrete task. */
export const VAGUE_PROBLEM = ['效率低', '效率不高', '不会用', '不会操作', '很难', '太麻烦', '不方便']

/**
 * Whether a problem statement names one concrete thing to do.
 * @param {string} text - the problem statement.
 * @returns {string | null} why it is too vague, or null when acceptable.
 */
export function vagueProblemReason(text) {
  const value = String(text ?? '').trim()
  if (VAGUE_PROBLEM.includes(value)) return `「${value}」不是一件事，写清楚他具体在干嘛`
  if (value.length < 6) return '要写一件具体的事，至少 6 个字'
  return null
}

/**
 * Check the positioning sentence, one part at a time so the UI can mark the
 * exact box that is missing.
 * @param {{ who?: string, situation?: string, step?: string }} value
 * @returns {{ ok: boolean, errors: Record<string, string> }}
 */
export function validatePositioning(value) {
  const errors = {}
  const who = String(value?.who ?? '').trim()
  const situation = String(value?.situation ?? '').trim()
  const step = String(value?.step ?? '').trim()

  if (!who) errors.who = '写清是谁'
  else {
    // A named role is legitimately short ("行政岗"), so this box is judged only
    // on generalisation — the length floor is a prose test, not a title test.
    if (generalisedAudience(who)) errors.who = `「${who}」换谁都能套，写上他的岗位或处境`
  }

  if (!situation) errors.situation = '写清他在什么处境下'
  else if (VAGUE_PROBLEM.includes(situation)) errors.situation = `「${situation}」不是一件事，写他具体要干嘛`

  if (!step) errors.step = '写清你帮他把哪一步解决掉'
  else if (VAGUE_PROBLEM.includes(step)) errors.step = `「${step}」不是一件事，写他具体要干嘛`

  return { ok: Object.keys(errors).length === 0, errors }
}

/**
 * Check the account's pillars.
 *
 * A pillar that names only a topic degenerates into a column heading: it no
 * longer says who it serves. Each pillar must name at least one audience.
 *
 * @param {Array<{ name?: string, personaIds?: string[] }>} pillars
 * @param {Set<string>} knownPersonaIds - the audiences that exist today.
 */
export function validatePillars(pillars, knownPersonaIds) {
  const list = Array.isArray(pillars) ? pillars : []
  if (list.length === 0) return { ok: false, errors: ['至少要有一条内容支柱'] }
  const errors = []
  list.forEach((pillar, index) => {
    const label = `第 ${index + 1} 条支柱`
    if (!String(pillar?.name ?? '').trim()) errors.push(`${label}缺少名字`)
    const ids = Array.isArray(pillar?.personaIds) ? pillar.personaIds : []
    if (ids.length === 0) errors.push(`${label}没有挂受众，会退化成栏目名`)
    for (const id of ids) if (!knownPersonaIds.has(id)) errors.push(`${label}挂了一个不存在的受众`)
  })
  return { ok: errors.length === 0, errors }
}

/**
 * Check the red lines: at least one, so the account states what it will not do.
 * @param {string[]} redLines
 */
export function validateRedLines(redLines) {
  const list = (Array.isArray(redLines) ? redLines : []).map((line) => String(line).trim()).filter(Boolean)
  if (list.length === 0) return { ok: false, errors: ['至少写一条红线，例如「不写夸大承诺」'] }
  return { ok: true, errors: [] }
}

/**
 * Check a person (audience) record.
 * @param {{ name?: string, role?: string }} value
 */
export function validatePersona(value) {
  const errors = {}
  if (!String(value?.name ?? '').trim()) errors.name = '给这一类人一个短名字'
  if (!String(value?.role ?? '').trim()) errors.role = '写清他们的身份或岗位'
  return { ok: Object.keys(errors).length === 0, errors }
}

/**
 * Check an angle record.
 * @param {{ name?: string, type?: string }} value
 */
export function validateAngle(value) {
  const errors = {}
  if (!String(value?.name ?? '').trim()) errors.name = '给这个角度一个名字'
  if (!['scene', 'compare', 'demo'].includes(value?.type)) errors.type = '角度类型只能是场景 / 对比 / 演示'
  return { ok: Object.keys(errors).length === 0, errors }
}

/** How long a hook may be. A longer one stops being a hook and becomes a paragraph. */
export const HOOK_MAX_LENGTH = 25

/**
 * Check a hook record.
 * @param {{ text?: string, attention?: string }} value
 */
export function validateHook(value) {
  const errors = {}
  const text = String(value?.text ?? '').trim()
  if (!text) errors.text = '写一句钩子'
  else if (text.length > HOOK_MAX_LENGTH) errors.text = `${text.length} 字，超过 ${HOOK_MAX_LENGTH} 字`
  if (!['situation', 'gap', 'verdict'].includes(value?.attention)) errors.attention = '选一个它押的东西'
  return { ok: Object.keys(errors).length === 0, errors }
}

/**
 * Check a series record.
 * @param {{ name?: string }} value
 */
export function validateSeries(value) {
  const errors = {}
  if (!String(value?.name ?? '').trim()) errors.name = '给这个系列起个名字'
  return { ok: Object.keys(errors).length === 0, errors }
}

/**
 * The checks a save must pass before it is written.
 * @param {'persona'|'angle'|'hook'|'series'} kind
 * @param {object} value
 */
export function validateAsset(kind, value) {
  switch (kind) {
    case 'persona': return validatePersona(value)
    case 'angle': return validateAngle(value)
    case 'hook': return validateHook(value)
    case 'series': return validateSeries(value)
    default: return { ok: false, errors: { kind: `未知资产类型 ${kind}` } }
  }
}