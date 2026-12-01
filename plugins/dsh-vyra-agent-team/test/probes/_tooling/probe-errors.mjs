/**
 * The Host could not provide what the probe needs. `runProbe` prints
 * `{ "tN": { "unavailable": "<reason>" } }` — never a fabricated pass.
 */
export class ProbeUnavailable extends Error {
  constructor(reason) {
    super(reason);
    this.name = 'ProbeUnavailable';
  }
}
