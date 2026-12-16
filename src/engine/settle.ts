import { stat } from 'node:fs/promises';
import { SETTLE_MS } from '../config';

/** Fingerprint of a file's observable write state. */
export interface WriteSig {
    size: number;
    mtimeMs: number;
    ctimeMs: number;
}

export async function writeSig(absPath: string): Promise<WriteSig> {
    const st = await stat(absPath);
    return { size: st.size, mtimeMs: st.mtimeMs, ctimeMs: st.ctimeMs };
}

/**
 * Age check: true when the file was modified (mtime or ctime) within the
 * settle window, i.e. it may still be being written.
 */
export function isFresh(sig: WriteSig, now = Date.now(), settleMs = SETTLE_MS): boolean {
    if (settleMs <= 0) return false;
    return now - Math.max(sig.mtimeMs, sig.ctimeMs) < settleMs;
}

export function sameSig(a: WriteSig, b: WriteSig): boolean {
    return a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
}
