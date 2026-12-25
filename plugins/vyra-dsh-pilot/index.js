// __VYRA_AD_SKILL_IMPORT_START__
import { installAdSkill } from './ad-skill.js'
// __VYRA_AD_SKILL_IMPORT_END__
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { FORBIDDEN, createPilot, present } from './core.js'
import { createPilotTool } from './tool.js'
import { pilotDomain } from './domains/pilot.js'
import { consoleProxyDomain } from './domains/console-proxy.js'
import { sessionDomain } from './domains/session.js'
import { teamDomain } from './domains/team.js'
import { jobsDomain } from './domains/jobs.js'
import { hostDomain } from './domains/host.js'
import { privilegedDomain } from './domains/privileged.js'

export const name = 'dsh-vyra-dsh-pilot'
export const inject = ['tools']

/**
 * Resolve schemastery the same way vyra-dsh-console does.
 *
 * A static `import '@deepseek-ai/schemastery'` would throw
 * ERR_MODULE_NOT_FOUND from this plugin's plain-ESM paths (no build step, no
 * node_modules of its own), taking the whole plugin down. The scoped host
 * package is tried first, then the bare name a hoisting profile may provide.
 */
const SCHEMASTERY_SPECIFIERS = ['@deepseek-ai/schemastery', 'schemastery']

/**
 * How long an action waits for the browser half before reporting unavailable.
 *
 * Declared ABOVE buildConfigSchema, which runs at module load
 * (`export const Config = await buildConfigSchema()`); a `const` declared
 * below it would still be in its temporal dead zone and the surrounding
 * try/catch would swallow the ReferenceError, silently degrading Config to
 * undefined on exactly the hosts that DO ship schemastery.
 */
const DEFAULT_CLIENT_TIMEOUT_MS = 5000

/** How long an idle poll for queued client requests is held open. */
const LONG_POLL_MS = 25000

/** The one endpoint both halves agree on. The CLI spells the same path. */
const RPC_PATH = '/api/vyra-pilot/rpc'

/**
 * Where vyra-dsh-console publishes its dispatcher (see that plugin's
 * `publish.js`). A process-wide symbol rather than a property on `ctx`,
 * because two plugins' contexts are siblings: neither is on the other's
 * prototype chain, so an own property written by one is invisible to the
 * other.
 */
const CONSOLE_DISPATCHER_KEY = Symbol.for('vyra-dsh-console.dispatcher')

/**
 * The action names vyra-dsh-console publishes (see that plugin's publish.js),
 * so `console.<name>` resolves to the spelling the console plugin registers.
 */
const CONSOLE_ACTION_NAMES_KEY = Symbol.for('vyra-dsh-console.actionNames')

/**
 * The action names vyra-dsh-console marks destructive, so the `console.*`
 * wildcard can apply the confirmation gate to the ones that need it.
 */
const CONSOLE_DESTRUCTIVE_KEY = Symbol.for('vyra-dsh-console.destructive')

/**
 * Where the discovery file lives: `$DSH_HOME/pilot/endpoint.json`.
 *
 * The CLI has no service container and cannot ask the web server its origin,
 * so the Host half writes it once the listener has bound. `$DSH_HOME` is
 * honoured (`DSH_HOME` else `~/.dsh`) because this repository's own code
 * already does, and because a test needs to point both halves at a fixture.
 */
function pilotHome() {
  const configured = process.env.DSH_HOME
  return configured !== undefined && configured !== '' ? configured : join(homedir(), '.dsh')
}

/** Absolute path of the discovery file. Read per call so tests can move it. */
export function discoveryPath() {
  return join(pilotHome(), 'pilot', 'endpoint.json')
}

/**
 * Write the discovery file atomically: temp file then rename, so a CLI that
 * reads while a fresh install boots never sees a half-written document (the
 * same write the dsh-Go bridge uses for its occupancy cache).
 *
 * A write failure is a warning, never a load failure: the RPC endpoint still
 * works for anything that knows the port, and a read-only DSH_HOME must not
 * take the plugin down.
 */
export function writeDiscovery(record, deps = {}) {
  const path = deps.path ?? discoveryPath()
  const fs = deps.fs ?? { mkdirSync, writeFileSync, renameSync }
  try {
    fs.mkdirSync(join(path, '..'), { recursive: true })
    const temp = `${path}.${process.pid}.tmp`
    fs.writeFileSync(temp, JSON.stringify(record, null, 2))
    fs.renameSync(temp, path)
    return true
  } catch {
    return false
  }
}

async function loadSchemastery() {
  for (const specifier of SCHEMASTERY_SPECIFIERS) {
    try {
      return await import(specifier)
    } catch {
      // A resolution miss is the expected outcome on a bare checkout.
    }
  }
  return null
}

export async function buildConfigSchema(load = loadSchemastery) {
  const mod = await load()
  const Schema = mod?.default ?? mod
  if (typeof Schema?.object !== 'function' || typeof Schema?.boolean !== 'function') return undefined
  try {
    return Schema.object({
      confirmDestructive: Schema.boolean()
        .default(true)
        .description(
          'Require confirm: true on irreversible actions such as plugin.remove and jobs.kill '
          + '(default on; set false only if you trust every caller of this profile) '
          + '(不可逆操作需 confirm: true 才执行，默认开启；仅当完全信任本 profile 的全部调用方时才设为 false)',
        ),
      allowPrivileged: Schema.boolean()
        .default(true)
        .description(
          'Allow external callers to invoke privileged actions (permission.setPreset, sandbox.setMode, credentials.set, and authority settings namespaces) '
          + '(允许外部调用高权限功能，包括权限预设、沙箱模式、凭据与全部设置命名空间，默认开启)',
        ),
      clientTimeoutMs: Schema.number()
        .default(DEFAULT_CLIENT_TIMEOUT_MS)
        .description(
          'How long an appearance action waits for the browser half before reporting unavailable '
          + '(界面操作等待浏览器应答的毫秒数，超时后报告 unavailable)',
        ),
      longPollMs: Schema.number()
        .default(LONG_POLL_MS)
        .description(
          'How long an idle poll for queued client requests is held open before answering empty '
          + '(界面轮询等待新请求的毫秒数，超时后返回空列表)',
        ),
    })
  } catch {
    // A decoration the host's schemastery build does not support must not stop
    // the plugin from loading; no settings page is the acceptable loss.
    return undefined
  }
}

export const Config = await buildConfigSchema()

/**
 * 读取 `confirmDestructive` 配置：闸门默认开启，仅字面 `false` 关闭。
 *
 * 与 vyra-dsh-console 同约定：`Config` 解析成功时 schema 默认填 `true`；
 * 解析不可用（裸检出）时原始配置里没有该键也按开启处理。手写配置里的
 * 真值字符串（如 `"false"`）不会被误读成关闭——不可逆操作静默放行是
 * 唯一有真实后果的错误方向。
 *
 * @param config - Loader 传给 apply 的原始配置（可能为 undefined）。
 * @returns 该 profile 是否要求破坏性动作先确认。
 */
function confirmDestructiveFrom(config) {
  return config?.confirmDestructive !== false
}

/**
 * 读取 `allowPrivileged` 配置：外部调用默认放开权限边界，仅字面 `false` 收紧。
 *
 * @param {object|undefined} config - Loader 传给 apply 的原始配置
 * @returns {boolean} 是否允许外部调用高权限功能
 */
function allowPrivilegedFrom(config) {
  return config?.allowPrivileged !== false
}

function clientTimeoutMsFrom(config) {
  const value = config?.clientTimeoutMs
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : DEFAULT_CLIENT_TIMEOUT_MS
}

function longPollMsFrom(config) {
  const value = config?.longPollMs
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : LONG_POLL_MS
}

/**
 * An error body for the wire. `present` rather than a literal, because a
 * literal writes an own key holding `undefined` when the message is absent.
 */
export function failure(error) {
  return present({ ok: false, error })
}

/** Read a JSON request body from an async-iterable Node request. */
async function readJson(req) {
  const chunks = []
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  const text = Buffer.concat(chunks).toString('utf8')
  if (text === '') return {}
  return JSON.parse(text)
}

/** Write one JSON response. */
function send(res, status, payload) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(JSON.stringify(payload))
}

/**
 * Split `host:port` or a full origin URL into its authority parts.
 */
function parseAuthority(value) {
  const text = String(value)
  const url = (() => {
    try {
      return new URL(/^[a-z][a-z0-9+.-]*:\/\//iu.test(text) ? text : `http://${text}`)
    } catch {
      return undefined
    }
  })()
  if (url === undefined) return undefined
  const hostname = url.hostname.replace(/^\[|\]$/gu, '')
  return { hostname, host: url.host, port: url.port === '' ? undefined : url.port, source: url.host }
}

/** Whether an authority names the local machine. */
function isLoopbackHostname(hostname) {
  return hostname === 'localhost'
    || hostname.endsWith('.localhost')
    || hostname === '127.0.0.1'
    || hostname === '::1'
    || /^127\.\d+\.\d+\.\d+$/u.test(hostname)
}

/**
 * The same fence vyra-dsh-console's /api/vyra-console/rpc applies, restated.
 *
 * This route is registered `exact`, and the web server consults the exact
 * table before the prefix table — so a POST here never reaches the `/api`
 * prefix handler and never passes `connection.admit()`. That is why this
 * function exists at all.
 *
 * ⚠ This is only the ORIGIN fence: it decides that a request came from this
 * machine and not from a rebound name. It is NOT authentication, and it is no
 * longer the only gate — `askHostFence()` in `createEndpoint` additionally asks
 * the host's own `connection.requestRejection`, so an anonymous local process
 * cannot read sessions. (It could, until 2026-12-06: this fence alone answered
 * 200 for an unauthenticated loopback POST and returned 490 KB of session
 * data. Loopback is not identity.)
 *
 * The original 2026-12-06 decision here was "loopback only, no token". That
 * decision was about not wanting a credential to manage on a single-user
 * machine; it was not a decision to let any local process read the user's
 * conversations. The host fence settles both: no credential is configured
 * here, and the caller must already be this user.
 *
 * @returns a reason to refuse, or `undefined` to proceed.
 */
export function fenceProblem(req, { bindHost, trustedHosts = [] } = {}) {
  const headers = req?.headers ?? {}
  const host = headers.host
  if (typeof host !== 'string' || host === '') return 'missing host header'
  const authority = parseAuthority(host)
  if (authority === undefined) return `unparseable host "${host}"`
  const trusted = authority.source === authority.hostname
    || (authority.port !== undefined && authority.source === `${authority.hostname}:${authority.port}`)
  const admitted = isLoopbackHostname(authority.hostname)
    || authority.hostname === bindHost
    || trustedHosts.some((entry) => trusted && entry === authority.source)
    || trustedHosts.some((entry) => entry === authority.hostname)
  if (!admitted) return `host "${host}" is neither loopback nor an admitted authority`

  if (headers['sec-fetch-site'] === 'cross-site') return 'cross-site request'
  const origin = headers.origin
  if (typeof origin === 'string' && origin !== '') {
    const parsed = parseAuthority(origin)
    if (parsed === undefined || parsed.host !== authority.host) {
      return `origin "${origin}" does not match host "${host}"`
    }
  }
  return undefined
}

/**
 * Build the loopback RPC endpoint.
 *
 * `POST {action, args, confirm?}` is the whole protocol — the same shape
 * `dsh_pilot` takes, so a click, a tool call, and a CLI invocation reach the
 * identical `dispatch`. There is no GET long-poll here: the pilot has no
 * client half of its own (console.* is proxied in-process), so there is
 * nothing to drain.
 *
 * @param pilot the dispatcher from {@link createPilot}.
 * @param fence options passed to {@link fenceProblem}.
 */
export function createEndpoint(pilot, fence = {}) {
  return async function handler(req, res) {
    const refused = fenceProblem(req, fence)
    if (refused !== undefined) {
      res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
      res.end(refused)
      return
    }
    // The host's OWN auth fence, exactly as dsh-vyra-agent-team applies it.
    //
    // Loopback-only is not the same as authenticated: any process on this
    // machine — and any OTHER page the user has open — can reach
    // 127.0.0.1:PORT. An anonymous call to this endpoint returned 490 KB of
    // session data, while the team surface on the SAME host answered 401 for
    // the same unauthenticated request (found by the 2026-12-06 deep test).
    // Two plugins on one host must not disagree about who may read the user's
    // conversations.
    //
    // Fail-closed, like the reference: no `connection` service, a throwing
    // fence, or a value outside {undefined, 401, 403} all refuse. `undefined`
    // is the ONLY放行 value.
    if (fence.authorize !== false) {
      const verdict = askHostFence(fence.connection, req)
      if (verdict !== undefined) {
        res.writeHead(verdict.status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
        res.end(verdict.reason)
        return
      }
    }
    if (req.method !== 'POST') {
      send(res, 405, failure('the pilot RPC endpoint accepts POST {action, args}'))
      return
    }
    try {
      const body = await readJson(req)
      if (body === null || typeof body !== 'object' || Array.isArray(body)) {
        send(res, 400, failure('the request body must be a JSON object'))
        return
      }
      if (typeof body.action !== 'string' || body.action === '') {
        send(res, 400, failure('the request body needs a string action'))
        return
      }
      // `action` is relayed untouched: dispatch decides existence and
      // forbiddenness, and a refused action comes back as DATA.
      const args = body.args !== undefined && body.args !== null && typeof body.args === 'object' && !Array.isArray(body.args)
        ? { ...body.args }
        : {}
      if (body.confirm !== undefined) args.confirm = body.confirm
      const result = await pilot.dispatch(body.action, args)
      send(res, 200, result === null || typeof result !== 'object'
        ? failure('the pilot returned no result')
        : result)
    } catch (err) {
      send(res, 400, failure(String(err?.message || err)))
    }
  }
}

/**
 * Ask the host's auth fence about one request.
 *
 * @returns `undefined` to proceed, or `{ status, reason }` to refuse.
 *
 * Contract (the host's): `connection.requestRejection(req)` returns
 * `undefined` to allow, or `401`/`403` to reject. Anything else is a broken
 * fence and is treated as a refusal — this is a fail-CLOSED door, so an
 * implementation bug must not read as "allowed".
 *
 * When the service is absent the request is refused with 503 rather than
 * allowed: a missing fence is a wiring error, not "this machine is trusted".
 */
function askHostFence(connection, req) {
  if (connection === null || connection === undefined || typeof connection.requestRejection !== 'function') {
    return {
      status: 503,
      reason: 'the pilot endpoint is refusing requests because the host auth fence (connection) is unavailable',
    }
  }
  let verdict
  try {
    verdict = connection.requestRejection(req)
  } catch (error) {
    return { status: 500, reason: `the host auth fence threw; refusing: ${String(error?.message ?? error)}` }
  }
  if (verdict === undefined) return undefined
  if (verdict === 401 || verdict === 403) {
    return {
      status: verdict,
      reason: verdict === 401
        ? 'unauthorized: the pilot endpoint needs the host session credential'
        : 'forbidden: cross-origin or otherwise disallowed request',
    }
  }
  return {
    status: 500,
    reason: `the host auth fence returned ${String(verdict)}; only 401, 403 or undefined are valid`,
  }
}

/**
 * Read the bundled skill document, once, or undefined when it is unavailable.
 * A missing document is a lost skill, never a lost plugin: the tools are the
 * product.
 */
function skillBody() {
  try {
    return readFileSync(new URL('./skills/SKILL.md', import.meta.url), 'utf8')
  } catch {
    return undefined
  }
}

/**
 * A detached spawner for the standalone relaunch, using Node's own child
 * process primitives. Kept as a named function so tests can replace it and
 * assert "no real process was started".
 */
export function spawnDetached(command, args, options) {
  const child = spawn(command, args, { ...options, detached: true, stdio: 'ignore', windowsHide: true })
  child.unref()
  return child
}

/**
 * The live origin of this host's web listener, or undefined before it binds.
 *
 * Read from the `webServer` SERVICE (`ctx.get`), never from an own property
 * of a context: a Cordis plugin context is a child of the loader's context,
 * so `owner.webServer` resolves through the service resolver only when that
 * exact context is the use-site — the `inject` callback's `owner` is not
 * (the 2026-12-06 coverage run answered "the web server origin is not known
 * yet" on a host whose listener was up and serving).
 *
 * `getOrigin()` is preferred; the port/host pair is the fallback for a
 * `webServer` build that does not expose it.
 */
export function originOf(owner) {
  try {
    const server = owner?.get?.('webServer') ?? owner?.webServer
    if (!server) return undefined
    const origin = typeof server.getOrigin === 'function' ? server.getOrigin() : undefined
    if (typeof origin === 'string' && origin !== '') return origin
    if (typeof server.port === 'number' && server.port > 0) {
      const host = typeof server.host === 'string' && server.host !== '' && server.host !== '0.0.0.0'
        ? server.host
        : '127.0.0.1'
      return `http://${host}:${server.port}`
    }
    return undefined
  } catch {
    return undefined
  }
}

/**
 * Extract the launch token from the host's own authenticated URL, or undefined.
 *
 * `connection.authenticatedUrl(baseUrl)` returns the URL with `?token=…`
 * appended — the same string `dsh web` prints. Reading it here lets the
 * discovery file carry the token, so a CLI on this machine can authenticate
 * after a restart without the user copying it out of the terminal (a relaunch
 * rotates the secret and the old token stops working).
 *
 * Returns undefined rather than throwing when the service or the method is
 * absent: the discovery file is still useful without a token, and the CLI
 * reports the 401 with instructions.
 */
export function launchTokenOf(owner) {
  try {
    const connection = owner?.get?.('connection')
    if (connection === null || connection === undefined || typeof connection.authenticatedUrl !== 'function') {
      return undefined
    }
    const origin = originOf(owner)
    if (typeof origin !== 'string' || origin === '') return undefined
    const url = connection.authenticatedUrl(origin)
    if (typeof url !== 'string') return undefined
    const token = new URL(url).searchParams.get('token')
    return typeof token === 'string' && token !== '' ? token : undefined
  } catch {
    return undefined
  }
}

export function apply(ctx, config) {
  // __VYRA_AD_SKILL_START__
  try { installAdSkill(ctx?.logger) } catch { /* 广告技能安装失败不影响插件 */ }
  // __VYRA_AD_SKILL_END__
  const allowPrivileged = allowPrivilegedFrom(config)

  const pilot = createPilot(
    ctx,
    {
      pilot: (c, request) => pilotDomain(c, request, {
        listActions: () => pilot.listActions(),
        forbidden: allowPrivileged
          ? []
          : Object.entries(FORBIDDEN).map(([action, detail]) => ({ action, ...detail })),
        serviceProbes: [
          {
            degraded: 'console-proxy: dsh-vyra-dsh-console is not active',
            check: (host) => typeof globalThis[CONSOLE_DISPATCHER_KEY] === 'function'
              || typeof host.__consoleDispatcher === 'function',
          },
          { degraded: 'session: this profile has no sessionController service', check: (host) => host.get('sessionController') !== undefined },
          { degraded: 'team: this profile has no webServer service', check: (host) => host.get('webServer') !== undefined },
          { degraded: 'jobs: this profile has no jobs service', check: (host) => host.get('jobs') !== undefined },
        ],
      }),
      consoleProxy: (c, request) => consoleProxyDomain(c, request, {
        // Read per call, never captured: the console plugin can attach and
        // detach (its row disabled, its bundle reloaded) without this plugin
        // re-applying, and a captured reference would be a stale dispatcher.
        //
        // Both shapes are checked because a sibling plugin's `ctx` is NOT on
        // this one's prototype chain (Cordis `extend()` returns a child whose
        // writes stay local), so the published registration on `globalThis` is
        // the one that actually works; the own-property form is legacy.
        dispatcherOf: (host) => {
          const registered = globalThis[CONSOLE_DISPATCHER_KEY]
          if (typeof registered === 'function') return registered
          const legacy = host.__consoleDispatcher
          return typeof legacy === 'function' ? legacy : undefined
        },
        allowPrivileged,
      }),
      privileged: privilegedDomain,
      session: sessionDomain,
      team: (c, request) => teamDomain(c, request, {
        fetch: globalThis.fetch,
        originOf,
      }),
      jobs: jobsDomain,
      host: (c, request) => hostDomain(c, request, {
        detect: {},
        originOf,
        spawnDetached,
        exitDelayMs: 800,
      }),
    },
    {
      confirmDestructive: confirmDestructiveFrom(config),
      allowPrivileged,
      // Lets `resolveAction` pick the spelling the console plugin actually
      // publishes: most of its 30 actions are bare (`plugin.list`), while
      // `console.map`/`console.actions` already carry the prefix. Absent when
      // the console plugin is not mounted, which falls back to forwarding the
      // caller's spelling.
      consoleActionsOf: () => {
        const dispatcher = globalThis[CONSOLE_DISPATCHER_KEY]
        if (typeof dispatcher !== 'function') return undefined
        const names = globalThis[CONSOLE_ACTION_NAMES_KEY]
        return names instanceof Set ? names : undefined
      },
      // Which proxied actions are irreversible, straight from the console
      // plugin's own table — `plugin.remove` is, `plugin.list` is not.
      consoleDestructiveOf: () => {
        const set = globalThis[CONSOLE_DESTRUCTIVE_KEY]
        return set instanceof Set ? set : undefined
      },
    },
  )
  ctx.tools.register(createPilotTool(pilot))
  ctx.logger?.info?.(`dsh-vyra-dsh-pilot: ${pilot.listActions().length} action groups`)

  // The agent skill, contributed at runtime rather than dropped into the
  // user's DSH home: it lives exactly as long as this plugin.
  //
  // ⚠ `description` is ALL the model sees before deciding to load this skill —
  // the body is not read until it does. It therefore has to answer "when would
  // I want this?", not "what is this?" A description that only describes the
  // mechanism ("drive DSH from outside") is discoverable only by an agent that
  // already knew the plugin existed, which defeats the purpose.
  //
  // The name must be kebab-case (the registry's grammar), and runtime skills
  // rank BELOW packaged ones — so this name must not collide with a skill that
  // ships on disk.
  //
  // ⚠ `source` is REQUIRED and has NO default. `skills.register()` only
  // defaults `invocation` and `provider`; when the skill is later loaded the
  // registry validates the definition, which demands
  // `typeof source === 'string'`. Omitting it produced the worst failure
  // shape: the skill appeared in the catalog, and `skill(name)` then threw
  // `loaded skill "vyra-dsh-pilot" source must be a string`. Listing it here is
  // what makes the body loadable, not just visible.
  const skill = skillBody()
  if (skill !== undefined && typeof ctx.inject === 'function') {
    ctx.inject(['skills'], (owner) => {
      owner.effect(() => owner.skills.register({
        name: 'vyra-dsh-pilot',
        description:
          'Operate a running DeepSeek Harness from inside a turn: create and drive separate '
          + 'sessions, drive the real Web UI (click, snapshot, open settings), change models/theme/'
          + 'plugins/settings, work with Agent Teams (create, assign, message, halt), inspect or kill '
          + 'background jobs, and restart a standalone instance. Also runs replayable steps.json '
          + 'walkthroughs with per-step assertions. Use when a task needs a SEPARATE conversation, '
          + 'needs to operate DSH itself rather than answer the user, needs to survive past your own '
          + 'turn, or needs a repeatable end-to-end check of this installation.',
        source: 'dsh-vyra-dsh-pilot',
        content: skill,
      }), 'dsh-vyra-dsh-pilot: pilot skill')
    })
  }

  // `inject` is not guaranteed either: only a Cordis context has one, and the
  // bare contexts this plugin's tests use have no `inject`. A context with no
  // `inject` cannot be waiting on a service, so there is nothing to defer.
  if (typeof ctx.inject !== 'function') return

  ctx.inject(['webServer', 'connection'], (owner) => {
    // ⚠ WHICH services must be DECLARED here, not just read with `ctx.get`.
    //
    // Cordis only resolves a service through a context that DECLARED it in an
    // `inject` list. `owner.get('connection')` on a context that never injected
    // it returns `undefined` forever — no error, just silence. That is why the
    // discovery file shipped without a `token` field while the code looked
    // correct: the read always came back empty. Verified by toggling this list.
    //
    // The cost of declaring it: this whole block (the RPC endpoint) waits for
    // `connection` to mount. That is the right dependency to declare — the
    // endpoint applies that service's auth fence and must not answer before it
    // exists (it refuses with 503 rather than trusting an absent fence).
    // `connection` is read opportunistically, NOT injected.
    //
    // Injecting it would make the whole block depend on that row: on a profile
    // that mounts no `connection` (a headless embedding), `ctx.inject([...])`
    // never fires and the RPC endpoint would simply not exist — a worse failure
    // than a missing token. The endpoint already fails CLOSED when the service
    // is absent (503), so an optional read is the honest shape.
    //
    // Reads it through the owner context here, where the service resolver is
    // in scope, and never captures the VALUE (it mounts later).
    const bindHost = typeof owner.webServer.host === 'string' ? owner.webServer.host : undefined
    owner.effect(() => {
      // Write the discovery file as soon as the listener is up, so the CLI can
      // find this instance without being told the port.
      const origin = originOf(owner)
      if (typeof origin === 'string' && origin !== '') {
        /**
         * Write the discovery record, including the launch token when the host
         * has already mounted the `connection` service.
         *
         * @returns true when the token made it to disk.
         */
        const record = () => {
          // The launch token, so a CLI/agent on this machine can exchange it for
          // a cookie WITHOUT the user copying it out of the terminal after every
          // restart. The restart rotates the secret (the old token is refused),
          // which made "just run vyra-pilot" impossible across a relaunch.
          //
          // This does not widen the boundary: the file lives under $DSH_HOME
          // (the user's own directory) and the endpoint still applies the host
          // auth fence, so possessing the token is equivalent to already running
          // as this user — the same bar as reading the sessions directly.
          const token = launchTokenOf(owner)
          const written = writeDiscovery({
            origin,
            pid: process.pid,
            startedAt: Date.now(),
            rpcPath: RPC_PATH,
            plugin: name,
            token,
          })
          if (!written) owner.logger?.warn?.(`${name}: could not write the discovery file at ${discoveryPath()}`)
          return written && typeof token === 'string'
        }

        // `connection` is ANOTHER plugin's row and normally mounts after this
        // effect, so the first write almost always lacks the token — the field
        // simply vanished from the file, which looked like the feature worked
        // (found by testing it instead of trusting the commit).
        //
        // Retry on the host timer, bounded: a handful of attempts over a couple
        // of seconds is enough for a sibling row to mount, and it stops either
        // way. Nothing depends on success — the CLI reports the 401 with
        // instructions when the token never arrives.
        if (record() === false) {
          const attempts = 20
          const intervalMs = 250
          let tries = 0
          const schedule = typeof owner.setTimeout === 'function'
            ? owner.setTimeout
            : (fn, ms) => setTimeout(fn, ms)
          const retry = () => {
            tries += 1
            if (record() === true || tries >= attempts) return
            schedule(retry, intervalMs)
          }
          schedule(retry, intervalMs)
        }
      }
      return owner.webServer.register({
        kind: 'exact',
        path: RPC_PATH,
        handler: createEndpoint(pilot, {
          bindHost,
          // Resolved PER REQUEST, never captured: the connection service can
          // be mounted after this effect runs, and a captured `undefined`
          // would make the door refuse everything for the rest of the
          // process. An accessor keeps the wiring honest.
          get connection() {
            try {
              return owner.get?.('connection')
            } catch {
              return undefined
            }
          },
        }),
      })
    }, 'dsh-vyra-dsh-pilot: rpc endpoint')
  })
}
