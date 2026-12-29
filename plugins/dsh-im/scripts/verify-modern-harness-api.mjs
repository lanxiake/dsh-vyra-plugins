// Verify the Host adapter against the DSH 0.4.0 Typert gateway contracts.
//
// The real gateway validates the exact wire argument names of every endpoint
// before dispatch. This suite records what the adapter sends, so a rename such
// as session.page -> session.events or session.modelCatalog -> models.catalog
// cannot silently regress.

import assert from 'node:assert/strict';

import { cordisRoot } from '../plugin-src/host/cordis-root.mjs';
import { harnessConnection } from '../plugin-src/host/harness-connection.mjs';
import { createHarnessCommandExecutor } from '../plugin-src/host/harness-command-executor.mjs';
import { modernHarnessApi } from '../plugin-src/host/modern-harness-api.mjs';

async function* frames(...items) {
  yield* items;
}

function createHarness(handlers) {
  const calls = [];
  const disposers = [];
  const peer = { kind: 'fake-peer' };
  const ctx = {
    typertGateway: {
      async invoke(request) {
        calls.push({ kind: 'invoke', request });
        const handler = handlers.get(`${request.namespace}/${request.method}`);
        if (!handler) throw new Error(`unexpected invoke ${request.namespace}/${request.method}`);
        return handler(request);
      },
      async stream(request) {
        calls.push({ kind: 'stream', request });
        const handler = handlers.get(`${request.namespace}/${request.method}`);
        if (!handler) throw new Error(`unexpected stream ${request.namespace}/${request.method}`);
        return handler(request);
      },
    },
    connection: {
      createPeer(options) {
        return {
          ...peer,
          principal: options.principal,
          interactions: options.interactions,
          dispose: async () => {},
        };
      },
    },
    effect(callback) {
      const disposer = callback();
      if (typeof disposer === 'function') disposers.push(disposer);
      return () => {};
    },
    on() {
      return () => {};
    },
    get() {
      return undefined;
    },
    async dispose() {
      for (const dispose of disposers.splice(0).reverse()) await dispose();
    },
  };
  // DSH 0.4 / Cordis 4.3 exposes the root through a symbol and rejects a
  // plain `ctx.root` read without an inject. Every adapter must use the symbol.
  Object.defineProperty(ctx, Symbol.for('cordis.root'), { value: ctx });
  Object.defineProperty(ctx, 'root', {
    get() { throw new Error('cannot get property "root" without inject'); },
  });
  return { ctx, calls };
}

const catalog = {
  default: { provider: 'p1', model: 'm-default' },
  routableProviders: ['p1'],
  groups: [{ id: 'p1', name: 'Provider 1', models: [{ id: 'm-default', name: 'Default' }, { id: 'm-next', name: 'Next' }] }],
  failures: [],
};
const signal = new AbortController().signal;

// 1. The model catalog lives on the models namespace in DSH 0.4.0.
{
  const handlers = new Map([
    ['models/catalog', () => catalog],
    ['session/list', () => ({
      items: [{
        sessionId: 's1',
        projections: {
          kind: 'sequenced',
          asOfSeq: 4,
          values: {
            modelSelection: {
              lastUsed: { provider: 'p1', model: 'm-default' },
              next: { provider: 'p1', model: 'm-next' },
            },
          },
        },
      }],
    })],
  ]);
  const { ctx, calls } = createHarness(handlers);
  const api = modernHarnessApi(ctx);

  const listed = await api.llm.models({ rpcId: 'catalog', payload: {} }, signal);
  assert.deepEqual(listed.result, { ok: true, value: { groups: catalog.groups, failures: catalog.failures } });
  const catalogCall = calls.find(call => call.request.namespace === 'models' && call.request.method === 'catalog');
  assert.ok(catalogCall, 'models/catalog must be invoked');
  assert.deepEqual(catalogCall.request.args, {});

  const sessionModels = await api.sessions.models({ rpcId: 'models', payload: { sessionId: 's1' } }, signal);
  assert.deepEqual(sessionModels.result, {
    ok: true,
    value: {
      current: { provider: 'p1', model: 'm-next' },
      routable: true,
      groups: catalog.groups,
      failures: [],
    },
  });
  await ctx.dispose();
}

// 2. History pages come from session.events, not the removed session.page.
{
  const handlers = new Map([
    ['session/follow', () => frames({
      type: 'snapshot',
      cursor: 7,
      records: [],
      hasMore: true,
      header: { id: 's1', cwd: '/tmp/work' },
      projections: { asOfSeq: 7, values: {} },
    })],
    ['session/events', () => ({
      cursor: 7,
      records: [{ type: 'event', event: { type: 'user/message', seq: 2, time: 2, data: { role: 'user' } } }],
      hasMore: false,
    })],
  ]);
  const { ctx, calls } = createHarness(handlers);
  const api = modernHarnessApi(ctx);

  const page = await api.sessions.history({
    rpcId: 'history', payload: { sessionId: 's1', maxMessages: 10, beforeSeq: 3 },
  }, signal);
  assert.deepEqual(page.result, {
    ok: true,
    value: {
      events: [{ event: { type: 'user/message', seq: 2, time: 2, data: { role: 'user' } } }],
      hasMore: false,
    },
  });
  const follow = calls.find(call => call.request.namespace === 'session' && call.request.method === 'follow');
  assert.deepEqual(follow.request.args, { request: { address: { kind: 'session', sessionId: 's1' }, maxMessages: 10 } });
  const events = calls.find(call => call.request.namespace === 'session' && call.request.method === 'events');
  assert.ok(events, 'session/events must be invoked instead of session/page');
  assert.deepEqual(events.request.args, {
    request: {
      address: { kind: 'session', sessionId: 's1' },
      throughSeq: 7,
      maxMessages: 10,
      beforeSeq: 3,
    },
  });
  assert.equal(calls.some(call => call.request.method === 'page'), false);
  await ctx.dispose();
}

// 3. Permission presets still use permissionPresets.catalog and session.projections.
{
  const handlers = new Map([
    ['permissionPresets/catalog', () => ({
      options: [{ value: 'workspace-write', name: 'workspace-write' }],
      defaultOptions: [{ value: 'workspace-write', name: 'workspace-write' }],
      defaultPreset: 'workspace-write',
    })],
    ['session/projections', () => ({
      kind: 'sequenced',
      asOfSeq: 9,
      values: { permissions: { currentValue: 'workspace-write' } },
    })],
  ]);
  const { ctx, calls } = createHarness(handlers);
  const api = modernHarnessApi(ctx);

  const permissions = await api.sessions.permissions({ rpcId: 'permissions', payload: { sessionId: 's1' } }, signal);
  assert.deepEqual(permissions.result, {
    ok: true,
    value: { currentValue: 'workspace-write', options: [{ value: 'workspace-write', name: 'workspace-write' }] },
  });
  const projectionCall = calls.find(call => call.request.method === 'projections');
  assert.deepEqual(projectionCall.request.args, { request: { sessionId: 's1' } });
  await ctx.dispose();
}

// 4. DSH 0.4.0 commands/execute takes submittedAttachments instead of images.
{
  const handlers = new Map([
    ['commands/execute', () => ({ commandId: 'cmd-1', result: { kind: 'success', text: 'ok' } })],
  ]);
  const { ctx, calls } = createHarness(handlers);
  const execute = createHarnessCommandExecutor(ctx);
  const value = await execute('s1', '/compact');
  assert.deepEqual(value, { commandId: 'cmd-1', result: { kind: 'success', text: 'ok' } });
  assert.deepEqual(calls[0].request.args, {
    agentId: 's1', line: '/compact', submittedAttachments: [],
  });
  await ctx.dispose();
}

// 5. Older Host argument sets are adapted only after the exact descriptor rejection.
{
  const legacyMessage = 'typert gateway: commands/execute: args fields do not match the descriptor: '
    + 'missing "images"; unexpected "submittedAttachments"';
  const handlers = new Map([
    ['commands/execute', (request) => {
      if (Object.hasOwn(request.args, 'submittedAttachments')) {
        throw Object.assign(new Error(legacyMessage), {
          name: 'TypertGatewayError', code: 'gateway/arguments-invalid', endpoint: 'commands/execute',
        });
      }
      return { commandId: 'cmd-legacy', result: { kind: 'success' } };
    }],
  ]);
  const { ctx, calls } = createHarness(handlers);
  const execute = createHarnessCommandExecutor(ctx);
  const value = await execute('s2', '/clear');
  assert.deepEqual(value, { commandId: 'cmd-legacy', result: { kind: 'success' } });
  assert.deepEqual(calls.map(call => call.request.args), [
    { agentId: 's2', line: '/clear', submittedAttachments: [] },
    { agentId: 's2', line: '/clear', images: [] },
  ]);
  await ctx.dispose();
}

// 6. Cordis 4.3 root lookup prefers the symbol and never reads `ctx.root` when present.
{
  const root = { name: 'root' };
  const strict = {
    [Symbol.for('cordis.root')]: root,
    get root() { throw new Error('cannot get property "root" without inject'); },
  };
  assert.equal(cordisRoot(strict), root);
  const legacy = { root };
  assert.equal(cordisRoot(legacy), root);
  const { ctx } = createHarness(new Map());
  assert.equal(harnessConnection(ctx).interactionScope, ctx);
  await ctx.dispose();
}

console.log('verify-modern-harness-api: ok');
