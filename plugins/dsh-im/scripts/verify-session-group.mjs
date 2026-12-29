// The shared IM directory must become a sidebar group, and must stay one.
//
// Runs against a fake workspace port: no Host, no filesystem beyond a temp dir.

import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { installSessionGroup } from '../plugin-src/host/session-group.mjs';

function fakePort(existing = [], createResult = null) {
  const calls = [];
  return {
    calls,
    port: {
      async list() {
        calls.push({ op: 'list' });
        return existing;
      },
      async create(path) {
        calls.push({ op: 'create', path });
        return createResult ?? { workspaceId: 'w-new', path, title: null };
      },
    },
  };
}

const quiet = { warn() {} };
const home = await mkdtemp(join(tmpdir(), 'dsh-im-group-'));
const groupPath = join(home, 'im');

// 1. A first run creates the group and titles it.
const first = fakePort();
const renamed = [];
const created = await installSessionGroup(first.port, {
  dshHome: home,
  title: 'DSH-IM',
  logger: quiet,
  rename: async (workspaceId, title) => { renamed.push({ workspaceId, title }); },
});
assert.deepEqual(created, { registered: true, path: groupPath, reused: false, titled: true });
assert.deepEqual(first.calls.map((call) => call.op), ['list', 'create']);
assert.deepEqual(renamed, [{ workspaceId: 'w-new', title: 'DSH-IM' }]);

// 2. A second Host adopts the existing group and keeps the user's title.
const second = fakePort([{ workspaceId: 'w1', path: groupPath, title: '我自己改的名字' }]);
const renamedAgain = [];
const adopted = await installSessionGroup(second.port, {
  dshHome: home,
  title: 'DSH-IM',
  logger: quiet,
  rename: async (id, title) => { renamedAgain.push(title); },
});
assert.deepEqual(adopted, { registered: true, path: groupPath, reused: true });
assert.equal(second.calls.some((call) => call.op === 'create'), false, 'must not create a duplicate');
assert.deepEqual(renamedAgain, [], 'a title the user changed must never be overwritten');

// 3. `off` registers nothing and never talks to the Host.
const off = fakePort();
assert.deepEqual(await installSessionGroup(off.port, { dshHome: home, title: 'off', logger: quiet }), {
  registered: false, path: null, reused: false,
});
assert.equal(off.calls.length, 0);

// 4. One more wording of the same switch.
assert.equal((await installSessionGroup(fakePort().port, { dshHome: home, title: ' OFF ', logger: quiet })).registered, false);

// 5. A failing port is a soft failure, never an exception.
const broken = { list: async () => { throw new Error('host down'); }, create: async () => ({}) };
assert.equal((await installSessionGroup(broken, { dshHome: home, title: 'DSH-IM', logger: quiet })).registered, false);

// 6. A Host without the port keeps working, unregistered.
assert.equal((await installSessionGroup({}, { dshHome: home, title: 'DSH-IM', logger: quiet })).registered, false);

// 7. A custom title is used verbatim, trimmed.
const custom = fakePort();
const customRenamed = [];
await installSessionGroup(custom.port, {
  dshHome: home,
  title: ' 工作 IM ',
  logger: quiet,
  rename: async (id, title) => { customRenamed.push(title); },
});
assert.deepEqual(customRenamed, ['工作 IM']);

// 8. `create` reporting created:false means the directory is already
//    registered: adopt it and leave its title alone.
const adoptedByCreate = fakePort([], { workspaceId: 'w-old', path: groupPath, title: '旧名字', created: false });
const adoptedRenames = [];
const adoptedResult = await installSessionGroup(adoptedByCreate.port, {
  dshHome: home,
  title: 'DSH-IM',
  logger: quiet,
  rename: async (id, title) => { adoptedRenames.push(title); },
});
assert.equal(adoptedResult.reused, true, 'created:false is an adoption');
assert.deepEqual(adoptedRenames, [], 'an adopted group keeps its title');

// 9. A title collision must not lose the registration or throw.
const warnings = [];
const colliding = fakePort([], { workspaceId: 'w-new', path: groupPath, title: null });
const collided = await installSessionGroup(colliding.port, {
  dshHome: home,
  title: 'DSH-IM',
  logger: { warn: (line) => warnings.push(String(line)) },
  rename: async () => { throw Object.assign(new Error('name-conflict'), { code: 'workspace/name-conflict' }); },
});
assert.equal(collided.registered, true, 'the directory stays registered');
assert.equal(collided.titled, false);
assert.equal(warnings.length, 1, 'the user is told the title was not applied');
assert.match(warnings[0], /name-conflict/u);

// 10. DSH 0.4.0 returns the created Workspace inside { workspace, created }.
const wrappedCreated = fakePort([], {
  workspace: { workspaceId: 'w-wrapped', path: groupPath, title: null },
  created: true,
});
const wrappedRenames = [];
const wrappedResult = await installSessionGroup(wrappedCreated.port, {
  dshHome: home,
  title: 'DSH-IM',
  logger: quiet,
  rename: async (id, title) => { wrappedRenames.push({ id, title }); },
});
assert.deepEqual(wrappedResult, { registered: true, path: groupPath, reused: false, titled: true });
assert.deepEqual(wrappedRenames, [{ id: 'w-wrapped', title: 'DSH-IM' }]);

// 11. The wrapped created:false form is also an adoption.
const wrappedAdopted = fakePort([], {
  workspace: { workspaceId: 'w-wrapped-old', path: groupPath, title: '用户标题' },
  created: false,
});
const wrappedAdoptedRenames = [];
const wrappedAdoptedResult = await installSessionGroup(wrappedAdopted.port, {
  dshHome: home,
  title: 'DSH-IM',
  logger: quiet,
  rename: async (id, title) => { wrappedAdoptedRenames.push(title); },
});
assert.equal(wrappedAdoptedResult.reused, true, 'wrapped created:false is an adoption');
assert.deepEqual(wrappedAdoptedRenames, [], 'a wrapped adopted group keeps its title');

console.log('verify-session-group: ok');
