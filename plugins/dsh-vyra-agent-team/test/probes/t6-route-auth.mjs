// T-6 — is there a raw-route authentication fence on the connection service
// (`ctx.get('connection')?.requestRejection`), and does it reject anonymous
// requests?
//
// Measured on a real boot of the Host's own `connection` service
// (dsh-client-connection), with a minimal in-memory `credentials` store, then
// one anonymous HTTP request is handed to `requestRejection`.
import { test } from 'node:test';

if (!process.env.DSH_PROBE) process.exit(0);

const { runProbe } = await import('./harness.mjs');

/** In-memory credentials store with the one method the connection service needs. */
function memoryCredentials() {
  const records = new Map();
  return {
    async modifyRecord(key, update) {
      const next = await update(records.get(key));
      if (next === undefined) return records.get(key);
      records.set(key, next);
      return next;
    },
    async get(key) { return records.get(key); },
    async set(key, value) { records.set(key, value); },
    async remove(key) { records.delete(key); },
    async list() { return Object.fromEntries(records); },
  };
}

const anonymousRequest = () => ({
  method: 'GET',
  url: '/api/probe',
  headers: { host: '127.0.0.1:1', origin: 'http://127.0.0.1:1', 'sec-fetch-site': 'same-origin' },
});

await test('t6 route auth', async () => {
  return runProbe('t6', async ({ host }) => {
    const mod = host.modules['dsh-client-connection'];
    if (!mod) {
      return { unavailable: 'dsh-client-connection is not loaded in this boot' };
    }
    const { Context } = host.modules.cordis;
    const ctx = new Context();
    ctx.provide('credentials', memoryCredentials());
    ctx.provide('typertGateway', { stream() {} });
    ctx.provide('webServer', { protocol: 'http:' });
    const fiber = ctx.plugin({ name: 'probe-connection', inject: mod.inject ?? [], apply: mod.apply }, {});
    await fiber.await();
    try {
      const gate = ctx.get('connection');
      const has = typeof gate?.requestRejection === 'function';
      let rejectsAnon = null;
      let rejection = null;
      if (has) {
        try {
          rejection = gate.requestRejection(anonymousRequest());
          // The method returns an HTTP status code (or undefined); only an
          // actual 4xx/5xx counts as "rejected".
          rejectsAnon = typeof rejection === 'number' && rejection >= 400;
        } catch (error) {
          rejection = { threw: String(error?.message ?? error).slice(0, 200) };
          rejectsAnon = null;
        }
      }
      return { hasRequestRejection: has, rejectsAnon, rejection };
    } finally {
      await fiber.dispose();
    }
    // T-6 mounts no Host service: it boots dsh-client-connection alone, so no
    // service in the main boot is required for its result to be meaningful.
  }, []);
});
