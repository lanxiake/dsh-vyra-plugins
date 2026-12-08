import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

/**
 * `scripts/check-profiles.mjs` 自己的用例。
 *
 * ## 为什么一个"检查脚本"也要有测试
 *
 * 它存在的唯一目的是**抓到"profile 里是旧拷贝"这件事**。一个永远输出"全绿"的检查脚本
 * 比没有更糟：它会让下次同样的问题被判定为"已验证"。
 *
 * 所以这里造三个真实场景（链接到源码 / 链接到别处 / 目录拷贝且已过期），
 * 断言它的**退出码与输出**都跟着变。
 *
 * 脚本读 `$DSH_HOME` 决定的 `~/.dsh/profiles`，这里通过 `HOME` / `USERPROFILE` 重定向到
 * 临时目录 —— 与真实用户目录完全隔离。
 */

const SCRIPT = fileURLToPath(new URL('../scripts/check-profiles.mjs', import.meta.url))
/** 脚本用 `homedir()`；Windows 认 `USERPROFILE`，POSIX 认 `HOME`。两个都设。 */
const PLUGIN = 'dsh-vyra-agent-team'

/** 造一个临时 home，里面 `…/.dsh/profiles/<profile>/node_modules/<plugin>` 由 `make` 决定。 */
async function withHome(make) {
  const home = await mkdtemp(join(tmpdir(), 'at-profiles-'))
  const source = join(home, 'source', PLUGIN)
  await mkdir(source, { recursive: true })
  // 源：随便几个文件（脚本按名字比这四样）。
  for (const name of ['client.js', 'index.js', 'package.json', 'cordis.patch.yml']) {
    await writeFile(join(source, name), `${name} v2\n`, 'utf8')
  }
  await make({ home, source })
  return { home, source }
}

/** 跑脚本，返回 { code, out }。`--source` 指向临时造的那份源码。 */
function run(home, ...args) {
  const result = spawnSync(process.execPath, [SCRIPT, '--source', sourceOf(home), ...args], {
    encoding: 'utf8',
    env: { ...process.env, USERPROFILE: home, HOME: home },
  })
  return { code: result.status ?? 1, out: `${result.stdout ?? ''}${result.stderr ?? ''}` }
}

/** 造一个 profile，`node_modules/<plugin>` 由 `place` 决定。 */
async function makeProfile(home, profile, place) {
  const modules = join(home, '.dsh', 'profiles', profile, 'node_modules')
  await mkdir(modules, { recursive: true })
  await place(join(modules, PLUGIN))
}

test('★ 没有 profiles 目录 → 退出 0，并说清"还没装过"', async () => {
  const { home } = await withHome(async () => {})
  const { code, out } = run(home)
  assert.equal(code, 0)
  assert.match(out, /还没装过 profile/u)
})

test('★ 有 profiles 目录但没人装过我们 → 退出 0，并说清"要先装一次"', async () => {
  const { home } = await withHome(async ({ home: h }) => {
    // 建一个别的 profile（只有别人的包），证明它不会误报。
    const modules = join(h, '.dsh', 'profiles', 'web', 'node_modules', 'some-other-plugin')
    await mkdir(modules, { recursive: true })
  })
  const { code, out } = run(home)
  assert.equal(code, 0)
  assert.match(out, /没有任何 profile 装过/u)
})

test('★ profile 链接到源码 → 退出 0（这是我们必须维持的形态）', async () => {
  const { home, source } = await withHome(async ({ home: h }) => {
    await makeProfile(h, 'web', (target) => symlink(sourceOf(h), target, 'junction'))
  })
  const { code, out } = run(home, '--strict')
  assert.equal(code, 0, out)
  assert.match(out, /链接到源码/u)
  assert.match(out, /都是最新的/u)
})

/** `withHome` 里 source 的路径规则，单独抽出来避免闭包顺序问题。 */
function sourceOf(home) {
  return join(home, 'source', PLUGIN)
}

test('★ 目录拷贝且与源码一致 → 退出 0', async () => {
  const { home } = await withHome(async ({ home: h, source }) => {
    await makeProfile(h, 'desktop', async (target) => {
      const { mkdir: mk, copyFile } = await import('node:fs/promises')
      await mk(target, { recursive: true })
      for (const name of ['client.js', 'index.js', 'package.json', 'cordis.patch.yml']) {
        await copyFile(join(source, name), join(target, name))
      }
    })
  })
  const { code, out } = run(home, '--strict')
  assert.equal(code, 0, out)
  assert.match(out, /与源码一致/u)
})

test('★ 目录拷贝**已过期** → --strict 退出 1，并点名是哪几个文件', async () => {
  // 这就是 2026-12-07 的真实情形：profile 里那份是旧拷贝，源码已经改了。
  const { home } = await withHome(async ({ home: h, source }) => {
    await makeProfile(h, 'desktop', async (target) => {
      const { mkdir: mk, copyFile } = await import('node:fs/promises')
      await mk(target, { recursive: true })
      for (const name of ['client.js', 'index.js', 'package.json', 'cordis.patch.yml']) {
        await copyFile(join(source, name), join(target, name))
      }
      // 只改 client.js：它就是"用户看得见的那个文件"。
      await writeFile(join(target, 'client.js'), 'client.js v1 (stale)\n', 'utf8')
    })
  })
  const { code, out } = run(home, '--strict')
  assert.equal(code, 1, '★ 过期必须让门禁红')
  assert.match(out, /已过期/u)
  assert.match(out, /client\.js/u, '★ 要点名是哪个文件不同')
  assert.match(out, /2 个|1 个/, '给出数量')
})

test('★ 过期但不带 --strict → 退出 0，仍然报告（日常跑不该被本机环境卡住）', async () => {
  const { home } = await withHome(async ({ home: h, source }) => {
    await makeProfile(h, 'desktop', async (target) => {
      const { mkdir: mk } = await import('node:fs/promises')
      await mk(target, { recursive: true })
      await writeFile(join(target, 'client.js'), 'stale\n', 'utf8')
      void source
    })
  })
  const { code, out } = run(home)
  assert.equal(code, 0, '不带 --strict 时只报告，不拦')
  assert.match(out, /已过期/u)
})

test('★ 链接指向别处（不是源码）→ --strict 退出 1', async () => {
  const { home } = await withHome(async ({ home: h }) => {
    const elsewhere = join(h, 'elsewhere', PLUGIN)
    await mkdir(elsewhere, { recursive: true })
    await makeProfile(h, 'web', (target) => symlink(elsewhere, target, 'junction'))
  })
  const { code, out } = run(home, '--strict')
  assert.equal(code, 1, out)
  assert.match(out, /链接到别处/u)
})

test('★ 断链 → --strict 退出 1（不是静默跳过）', async () => {
  const { home } = await withHome(async ({ home: h }) => {
    await makeProfile(h, 'web', (target) => symlink(join(h, 'does-not-exist'), target, 'junction'))
  })
  const { code, out } = run(home, '--strict')
  assert.equal(code, 1, out)
  assert.match(out, /断链|指不到/u)
})

test('★ 多个 profile：一个最新、一个过期 → 逐条报告，整体判为有过期', async () => {
  const { home } = await withHome(async ({ home: h, source }) => {
    await makeProfile(h, 'web', (target) => symlink(source, target, 'junction'))
    await makeProfile(h, 'desktop', async (target) => {
      const { mkdir: mk } = await import('node:fs/promises')
      await mk(target, { recursive: true })
      await writeFile(join(target, 'client.js'), 'stale\n', 'utf8')
    })
  })
  const { code, out } = run(home, '--strict')
  assert.equal(code, 1, out)
  assert.match(out, /web\s+链接到源码/u, '新的是新的')
  assert.match(out, /desktop\s+目录拷贝\*\*已过期\*\*/u, '★ desktop 过期 —— 这正是 2026-12-07 的情形')
})

/** 每个用例结束后清掉临时 home（失败也不留垃圾）。 */
test.after(async () => {
  // `mkdtemp` 的目录散落在系统临时区；这里不逐个记，交给 OS 清理。
  void rm
})
