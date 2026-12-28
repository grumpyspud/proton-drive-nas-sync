import { useEffect, useRef, useState } from 'react';
import { relocatePair, verifyRelocate } from '../api';
import { formatBytes } from '../format';
import type { LocalVolume, Pair, RelocateReport } from '../types';
import { FolderBrowser } from './FolderBrowser';

interface Props {
    pair: Pair;
    volumes: LocalVolume[];
    onDone: () => Promise<void> | void;
    onClose: () => void;
}

/**
 * Re-point a pair at a different local folder (e.g. the mount moved from /data
 * to /Backups). The chosen folder is verified read-only against what sync.db
 * recorded BEFORE anything changes. A folder that is empty or missing most of
 * the files can only be applied as "Re-sync from Drive" (never as a plain
 * path change, which would read as "everything was deleted").
 */
export function RelocatePairModal({ pair, volumes, onDone, onClose }: Props) {
    const [dir, setDir] = useState('');
    const [report, setReport] = useState<RelocateReport | null>(null);
    const [checking, setChecking] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [ack, setAck] = useState(false);
    const seq = useRef(0);

    // Verify automatically whenever a different folder is chosen.
    useEffect(() => {
        setReport(null);
        setError(null);
        setAck(false);
        const target = dir.trim();
        if (!target || target === pair.localDir) return;
        const mine = ++seq.current;
        setChecking(true);
        verifyRelocate(pair.id, target)
            .then((r) => {
                if (mine === seq.current) setReport(r.report);
            })
            .catch((e: Error) => {
                if (mine === seq.current) setError(e.message);
            })
            .finally(() => {
                if (mine === seq.current) setChecking(false);
            });
    }, [dir, pair.id, pair.localDir]);

    async function apply(mode: 'keep' | 'resync') {
        setBusy(true);
        setError(null);
        try {
            await relocatePair(pair.id, dir.trim(), mode, ack);
            await onDone();
            onClose();
        } catch (e) {
            setError((e as Error).message);
            setBusy(false);
        }
    }

    const needsAck = report !== null && report.verdict === 'partial' && report.missingPct > 25;
    const lowSpace = report !== null && report.freeBytes !== null && report.trackedBytes > report.freeBytes;

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
                <div className="modal-head">
                    <h2>Fix local folder</h2>
                    <button className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close">
                        ✕
                    </button>
                </div>

                <div className="field">
                    <span>Current folder</span>
                    <div className="pair-dir">{pair.localDir}</div>
                </div>
                <div className="field">
                    <span>New folder</span>
                    <FolderBrowser mode="local" value={dir} onChange={setDir} placeholder="Choose the folder that now holds these files" volumes={volumes.map((v) => v.path)} />
                </div>

                {checking && <div className="muted">Checking that folder against what was synced…</div>}

                {report && report.verdict === 'match' && (
                    <div className="hv-box">
                        All {report.tracked.toLocaleString()} synced items were found in that folder
                        {report.mtimeDiffers > 0 ? ` (${report.mtimeDiffers.toLocaleString()} have a different modified time and will simply be re-checked)` : ''}.
                        {report.extra > 0 && ` ${report.extra.toLocaleString()} extra local item${report.extra === 1 ? '' : 's'} will sync up on the next run.`} Nothing is deleted or
                        re-downloaded.
                    </div>
                )}

                {report && report.verdict === 'partial' && (
                    <div className="alert-warn">
                        ⚠ {report.missing.toLocaleString()} of {report.tracked.toLocaleString()} synced items ({Math.round(report.missingPct)}%) are missing from that folder. Syncing will
                        treat them as deleted locally, which the deletion safety check may hold for your review.
                        {report.missingSample.length > 0 && (
                            <ul className="relocate-sample">
                                {report.missingSample.map((m) => (
                                    <li key={m}>{m}</li>
                                ))}
                                {report.missing > report.missingSample.length && <li>…and {(report.missing - report.missingSample.length).toLocaleString()} more</li>}
                            </ul>
                        )}
                        {needsAck && (
                            <label className="relocate-ack">
                                <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> I understand and want to use this folder anyway
                            </label>
                        )}
                    </div>
                )}

                {report && report.verdict === 'empty' && (
                    <div className="alert-warn">
                        ⚠ That folder is empty, or is missing almost everything that was synced ({report.missing.toLocaleString()} of {report.tracked.toLocaleString()} items). Pointing the pair
                        at it normally would look like you deleted everything. You can instead <strong>re-sync from Drive</strong>: the sync history for this pair is reset and every
                        file is downloaded into the new folder. Nothing is removed from Proton Drive.
                        <div className="muted" style={{ marginTop: 6 }}>
                            About {formatBytes(report.trackedBytes)} was previously synced
                            {report.freeBytes !== null ? `; ${formatBytes(report.freeBytes)} free on that volume` : ''}.
                            {lowSpace && ' There may not be enough free space.'}
                        </div>
                    </div>
                )}

                {error && <div className="alert">{error}</div>}

                <div className="modal-actions">
                    <button className="btn btn-primary" onClick={onClose} disabled={busy} autoFocus>
                        Cancel
                    </button>
                    {report && report.verdict === 'empty' ? (
                        <button className="btn btn-danger" onClick={() => void apply('resync')} disabled={busy || checking}>
                            Re-sync from Drive
                        </button>
                    ) : (
                        <button className="btn btn-ghost" onClick={() => void apply('keep')} disabled={busy || checking || !report || (needsAck && !ack)}>
                            Use this folder
                        </button>
                    )}
                </div>
            </div>
        </div>
    );
}
