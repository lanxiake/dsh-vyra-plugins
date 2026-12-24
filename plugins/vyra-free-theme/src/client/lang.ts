/**
 * UI copy helper. Since v0.4 the interface is Chinese-only: `L(cn, en)` keeps
 * its two-argument shape so every call site stays greppable, but always
 * returns the Chinese string. Re-localising later only touches this file.
 */
export const L = (cn: string, _en?: string): string => cn
export const zh = true