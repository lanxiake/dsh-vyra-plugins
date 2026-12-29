// Verify the DSH 0.4 Desktop update runtime adapter.
//
// DSH 0.4 removed the legacy desktopPnpm/desktopProfiles services. The profile
// launcher now exposes ProfileContext.packageManager, which the updater must run
// through the Host subprocess service without shell interpretation.

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { realpath } from 'node:fs/promises';

import { createUpdateRuntime } from '../plugin-src/host/update-runtime.mjs';

const tempRoot = mkdtempSync(join(tmpdir(), 'dsh-im-update-runtime-'));
const packageName = '@lanxiake/dsh-im';

function writePackage(directory, manifest) {
  mkdirSync(join(directory, 'lib'), { recursive: true });
  writeFileSync(join(directory, 'package.json'), JSON.stringify(manifest));
  writeFileSync(join(directory, 'lib', 'index.js'), 'export {}\n');
  writeFileSync(join(directory, 'lib', 'client.js'), 'export {}\n');
  writeFileSync(join(directory, 'cordis.patch.yml'), '[]\n');
}

function makeInstallation(home, { dependency = '^6.1.0' } = {}) {
  const profileDir = join(home, 'profiles', 'desktop');
  const installedDir = join(profileDir, 'node_modules', '@lanxiake', 'dsh-im');
  mkdirSync(profileDir, { recursive: true });
  writeFileSync(join(profileDir, 'package.json'), JSON.stringify({
    name: 'dsh-profile-desktop',
    private: true,
    dependencies: { [packageName]: dependency },
    dsh: { profile: { bundles: [packageName] } },
  }));
  writeFileSync(join(profileDir, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n');
  writeFileSync(join(profileDir, 'pnpm-workspace.yaml'), 'packages: []\n');
  writePackage(installedDir, {
    name: packageName,
    version: '6.1.0',
    main: './lib/index.js',
    exports: {
      '.': './lib/index.js',
      './client': './lib/client.js',
      './package.json': './package.json',
    },
    dsh: { bundle: { patch: './cordis.patch.yml' } },
  });
  return { profileDir, installedDir };
}

function fakeSubprocess(calls, configOutput = '') {
  return {
    spawn(spec) {
      calls.push(spec);
      const isConfig = spec.argv.includes('config') && spec.argv.includes('get');
      const stdout = new PassThrough();
      const stderr = new PassThrough();
      const done = new Promise((resolve) => {
        setImmediate(() => {
          stdout.end(isConfig ? configOutput : '');
          stderr.end();
          setImmediate(() => resolve({ exitCode: 0, signal: null }));
        });
      });
      return {
        stdout,
        stderr,
        done,
        terminate() {},
        async waitForExit() {},
      };
    },
  };
}

function runtimeFor(home, installedDir, packageManager, calls) {
  const profileDir = join(home, 'profiles', 'desktop');
  const services = new Map([
    ['profileContext', {
      name: 'desktop',
      dir: profileDir,
      home,
      ...(packageManager === undefined ? {} : { packageManager }),
    }],
    ['subprocess', fakeSubprocess(calls)],
  ]);
  return createUpdateRuntime({
    ctx: { get: (name) => services.get(name) },
    electron: '39.0.0',
    env: { DSH_HOME: home },
    argv: ['node', 'dsh-desktop-host'],
    execPath: process.execPath,
    platform: process.platform,
    osHome: tempRoot,
    moduleUrl: pathToFileURL(join(installedDir, 'lib', 'index.js')).href,
  });
}

try {
  // 1. ProfileContext.packageManager supplies the DSH 0.4 Desktop pnpm executor.
  {
    const home = join(tempRoot, 'install-home');
    const { profileDir, installedDir } = makeInstallation(home);
    const calls = [];
    const packageManager = {
      command: process.execPath,
      args: ['--expose-internals', join(tempRoot, 'pnpm', 'bin', 'pnpm.mjs')],
      env: { ELECTRON_RUN_AS_NODE: '1', DSH_DESKTOP_NODE_EXECUTABLE: process.execPath },
    };
    const runtime = runtimeFor(home, installedDir, packageManager, calls);
    const inspected = await runtime.inspect();
    assert.equal(inspected.environmentKind, 'desktop');
    assert.equal(inspected.profileName, 'desktop');
    assert.equal(inspected.homeDir, await realpath(home));
    assert.equal(inspected.profileDir, await realpath(profileDir));
    assert.equal(inspected.sourceInstall, false);
    assert.equal(inspected.installedVersion, '6.1.0');
    assert.equal(inspected.packageValid, true);
    assert.equal(inspected.blockedReason, null);
    assert.equal(inspected.eligible, true);
    assert.equal(calls.length, 0, 'inspect must not run pnpm');

    await runtime.install('6.1.1', { signal: new AbortController().signal });
    assert.equal(calls.length, 2, 'install runs the registry check and the add command');
    assert.deepEqual(calls[0].argv, [
      packageManager.command,
      ...packageManager.args,
      'config', 'get', '@xmanrui:registry', '--json',
    ]);
    assert.equal(calls[0].cwd, await realpath(profileDir));
    assert.equal(calls[0].env.ELECTRON_RUN_AS_NODE, '1');
    assert.equal(calls[0].env.DSH_HOME, await realpath(home));
    assert.equal(calls[0].env.CI, 'true');
    assert.deepEqual(calls[0].stdio, { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' });
    assert.deepEqual(calls[1].argv, [
      packageManager.command,
      ...packageManager.args,
      'add', '-w', '--save-exact', `${packageName}@6.1.1`,
      '--registry=https://registry.npmjs.org/',
    ]);
    assert.equal(calls[1].cwd, await realpath(profileDir));
  }

  // 2. A link dependency stays protected from overwrite, just like the old runtime.
  {
    const home = join(tempRoot, 'source-home');
    const { installedDir } = makeInstallation(home, { dependency: 'link:../local-dsh-im' });
    const runtime = runtimeFor(home, installedDir, {
      command: process.execPath, args: ['fake-pnpm.mjs'], env: {},
    }, []);
    const inspected = await runtime.inspect();
    assert.equal(inspected.profileName, 'desktop');
    assert.equal(inspected.sourceInstall, true);
    assert.equal(inspected.blockedReason, 'source-install');
    assert.equal(inspected.eligible, false);
  }

  // 3. Without a launcher-provided package manager the profile is known but the
  //    executor is unavailable, instead of misreporting an unknown profile.
  {
    const home = join(tempRoot, 'no-executor-home');
    const { installedDir } = makeInstallation(home);
    const runtime = runtimeFor(home, installedDir, undefined, []);
    const inspected = await runtime.inspect();
    assert.equal(inspected.profileName, 'desktop');
    assert.equal(inspected.environmentKind, 'desktop');
    assert.equal(inspected.blockedReason, 'executor-unavailable');
    assert.equal(inspected.eligible, false);
  }

  console.log('verify-update-runtime: ok');
} finally {
  rmSync(tempRoot, { recursive: true, force: true });
}
