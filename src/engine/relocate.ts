import { statfs } from 'node:fs/promises';
import type { Pair, SyncDB } from '../state/syncDb';
import { assertSourceAvailable } from './safety';
import { walkLocalTree } from './walk';

/** How well a candidate folder lines up with what sync.db last recorded. */
export type RelocateVerdict =
    /** Every tracked item is present: safe to just re-point the pair. */
    | 'match'
    /** Some tracked items are missing: the user decides. */
    | 'partial'
    /** (Almost) nothing is there: an incremental sync would read this as "the
     *  user deleted everything", so the only safe option is a re-sync from Drive. */
    | 'empty';

export interface RelocateReport {
    verdict: RelocateVerdict;
    newDir: string;
    /** Tracked items (files + folders) in sync.db for this pair. */
    tracked: number;
    trackedFiles: number;
    /** Sum of the recorded local sizes of the tracked files. */
    trackedBytes: number;
    /** Present at the new path with the same kind and (for files) size + mtime. */
    matched: number;
    /** Present, same size, different mtime (typical after a copy that did not keep mtimes). */
    mtimeDiffers: number;
    /** Present, but a different kind or size. */
    changed: number;
    /** Tracked, but not found at the new path. */
    missing: number;
    /** Found at the new path but not tracked (new local files). */
    extra: number;
    /** Percent of tracked items missing (0-100). */
    missingPct: number;
    /** Up to 10 missing relative paths, for the confirmation dialog. */
    missingSample: string[];
    /** Free bytes on the volume holding the new path (null if unreadable). */
    freeBytes: number | null;
}

/** Below this share of tracked items present, treat the folder as "empty". */
export const EMPTY_PRESENT_RATIO = 0.05;
/** Above this share missing, the UI asks for an extra confirmation. */
export const EXTRA_CONFIRM_MISSING_PCT = 25;

/**
 * Read-only comparison of `newDir` against the pair's stored baseline. Never
 * touches Drive and never writes: it stat-scans the folder (same rules as the
 * sync's own walk) and diffs it against sync.db.
 */
export async function verifyRelocation(db: SyncDB, pair: Pair, newDir: string): Promise<RelocateReport> {
    await assertSourceAvailable(newDir);
    const stored = await db.allNodesAsync(pair.id);
    const local = await walkLocalTree(newDir);
    const localByRel = new Map(local.map((e) => [e.relPath, e]));

    let matched = 0;
    let mtimeDiffers = 0;
    let changed = 0;
    let missing = 0;
    let trackedFiles = 0;
    let trackedBytes = 0;
    const missingSample: string[] = [];
    for (const s of stored) {
        if (s.kind === 'file') {
            trackedFiles++;
            trackedBytes += s.localSize ?? 0;
        }
        const e = localByRel.get(s.relPath);
        if (!e) {
            missing++;
            if (missingSample.length < 10) missingSample.push(s.relPath);
        } else if (e.kind !== s.kind) {
            changed++;
        } else if (s.kind === 'file') {
            if (e.size !== s.localSize) changed++;
            else if (e.mtimeMs !== s.localMtime) mtimeDiffers++;
            else matched++;
        } else {
            matched++;
        }
    }
    const storedRels = new Set(stored.map((s) => s.relPath));
    let extra = 0;
    for (const e of local) if (!storedRels.has(e.relPath)) extra++;

    const tracked = stored.length;
    const present = tracked - missing;
    let verdict: RelocateVerdict;
    if (tracked > 0 && present / tracked < EMPTY_PRESENT_RATIO) verdict = 'empty';
    else if (missing > 0) verdict = 'partial';
    else verdict = 'match';

    let freeBytes: number | null = null;
    try {
        const st = await statfs(newDir);
        freeBytes = Number(st.bavail) * Number(st.bsize);
    } catch {
        /* non-critical */
    }

    return {
        verdict,
        newDir,
        tracked,
        trackedFiles,
        trackedBytes,
        matched,
        mtimeDiffers,
        changed,
        missing,
        extra,
        missingPct: tracked > 0 ? (missing / tracked) * 100 : 0,
        missingSample,
        freeBytes,
    };
}
