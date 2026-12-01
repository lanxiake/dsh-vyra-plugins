// T-1 — does `agent.followup` support an idempotency key?
//
// What the Host actually does (verified against the sources below, see
// README "What T-1 established"):
//   • `followup(message: UserMessage): void`
//       dsh-agent/src/runtime-types.ts:252
//   • `followup(input) { this.send(input, 'next-turn', true) }`
//       dsh-agent-loop/lib/index.js:579 — a second argument is DISCARDED
//   • de-duplication happens only in the inbox and keys on `message.id`:
//       `if (ids.has(message.id)) throw new Error(...)`  lib/index.js:43
//     and `createUserMessage` mints a fresh uuid per call.
//
// So the probe reports the CONTRACT, then sends the same key twice with two
// DIFFERENT ids and reports what the Host did with them. Nothing here is a
// pass/fail judgement: `idempotencySupported: false` is the correct answer.
import { test } from 'node:test';

if (!process.env.DSH_PROBE) process.exit(0);

const { runProbe } = await import('./harness.mjs');
const boot = await import('./_tooling/host-boot.mjs');

const KEY = 'probe-t1-key';

/** Instrumented run: same key twice. `adapterFrom` lets the caller pass the
 * adapter whose call count should be read (one adapter = one Provider route). */
async function sameKeyFreshIds(host) {
  const adapter = boot.registerFakeAdapter(host, { provider: 'probe-t1a' });
  const handle = await boot.createAgent(host, { agentOptions: { provider: adapter.provider, model: adapter.model } });
  const events = [];
  const off = host.ctx.on('agent/inbox/spliced', (payload) => events.push(payload));
  const message = () => boot.userMessage(host, 'ping', { kind: 'probe', idempotencyKey: KEY });

  const first = message();
  const second = message();
  handle.agent.followup(first, { idempotencyKey: KEY });
  handle.agent.followup(second, { idempotencyKey: KEY });
  await handle.agent.whenIdle();
  await boot.settle();
  off?.();

  const recorded = handle.agent.session.snapshotEvents();
  const withKey = recorded.filter((event) => event.type === 'user/message'
    && event.data?.source?.idempotencyKey === KEY);
  return {
    run: 'same key, fresh id per send',
    idsDistinct: first.id !== second.id,
    userMessages: withKey.length,
    adapterCalls: adapter.requests.length,
    eventTypes: recorded.map((event) => event.type),
    turnStarts: recorded.filter((event) => event.type === 'turn/start').length,
    inboxInserted: events.map((payload) => payload?.inserted?.length ?? null),
    inboxIds: events.flatMap((payload) => (payload?.inserted ?? []).map((entry) => entry?.id)),
  };
}

/** Control: the same key with the SAME id twice, to show what actually dedups. */
async function sameKeySameId(host) {
  const adapter = boot.registerFakeAdapter(host, { provider: 'probe-t1b' });
  const handle = await boot.createAgent(host, { agentOptions: { provider: adapter.provider, model: adapter.model } });
  const message = (id) => boot.userMessage(host, 'ping', { kind: 'probe', idempotencyKey: KEY }, id);
  handle.agent.followup(message('probe-t1-fixed-id'));
  let replay;
  try {
    handle.agent.followup(message('probe-t1-fixed-id'));
    replay = { threw: false };
  } catch (error) {
    replay = { threw: true, message: String(error?.message ?? error) };
  }
  await handle.agent.whenIdle();
  await boot.settle();
  const recorded = handle.agent.session.snapshotEvents();
  return {
    run: 'same key, same id',
    replay,
    userMessages: recorded.filter((event) => event.type === 'user/message'
      && event.data?.source?.idempotencyKey === KEY).length,
    adapterCalls: adapter.requests.length,
  };
}

await test('t1 followup idempotency', async () => {
  return runProbe('t1', async ({ host }) => {
    // The first Agent exists to read the live `followup` arity; the traced run
    // then creates its own Agent so its event trace and adapter calls are its own.
    const probeAdapter = boot.registerFakeAdapter(host, { provider: 'probe-t1meta' });
    const handle = await boot.createAgent(host, {
      agentOptions: { provider: probeAdapter.provider, model: probeAdapter.model },
    });
    const followupArity = handle.agent.followup.length;
    const signature = 'followup(message: UserMessage)';

    const delivered = await sameKeyFreshIds(host);
    const control = await sameKeySameId(host);

    return {
      idempotencySupported: false,
      followupArity,
      signature,
      evidence: { delivered, control },
    };
  }, ['agents', 'sessions', 'llm']);
});
