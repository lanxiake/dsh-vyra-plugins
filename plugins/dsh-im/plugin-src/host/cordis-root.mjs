// Cordis 4.3 (DSH 0.4) exposes the root Context through `ctx[Context.root]`;
// plain `ctx.root` is now a service access and throws without an inject.
// Keep the old property as a fallback for hosts on earlier Cordis releases.
const CORDIS_ROOT = Symbol.for('cordis.root');

/** Return the shared Cordis Host root for a plugin context. */
export function cordisRoot(ctx) {
  return ctx?.[CORDIS_ROOT] ?? ctx?.root ?? ctx;
}
