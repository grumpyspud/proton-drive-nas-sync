import { useEffect, useState } from 'react';
import { addPair } from '../api';
import type { LocalVolume, Pair } from '../types';
import { FolderBrowser } from './FolderBrowser';

function normalizeAbs(p: string): string {
    const stack: string[] = [];
    for (const part of p.split('/')) {
        if (!part || part === '.') continue;
        if (part === '..') { stack.pop(); continue; }
        stack.push(part);
    }
    return '/' + stack.join('/');
}

function isSafeLocalDir(localDir: string, volumes: LocalVolume[]): boolean {
    const raw = localDir.trim();
    if (!raw) return true;                  // nothing chosen yet
    if (!raw.startsWith('/')) return false; // relative path -> not a mounted volume
    if (volumes.length === 0) return true;  // volumes unknown -> let the server decide
    const abs = normalizeAbs(raw);
    return volumes.some((v) => {
        const vol = normalizeAbs(v.path);
        return abs === vol || abs.startsWith(`${vol}/`);
    });
}

interface Props {
    volumes: LocalVolume[];
    pairs: Pair[];
    onCreated: () => Promise<void> | void;
    onClose: () => void;
}

export function CreatePairModal({ volumes, pairs, onCreated, onClose }: Props) {
    const [localDir, setLocalDir] = useState('');
    const [folder, setFolder] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const safe = isSafeLocalDir(localDir, volumes);

    // Overlap detection against existing pairs (informational, non-blocking).
    const normLocal = localDir.trim() ? normalizeAbs(localDir.trim()) : '';
    const driveName = folder.trim();
    const overlapReady = normLocal !== '';
    const sameLocal = overlapReady
        ? pairs.filter((p) => normalizeAbs(p.localDir) === normLocal && p.driveFolderName !== driveName)
        : [];
    const sameDrive = overlapReady
        ? pairs.filter((p) => p.driveFolderName === driveName && normalizeAbs(p.localDir) !== normLocal)
        : [];

    // Default to the single bind mount; with multiple mounts the drop-down
    // still preselects the first and the user can switch.
    useEffect(() => {
        const first = volumes[0];
        if (localDir === '' && first) setLocalDir(first.path);
    }, [volumes, localDir]);

    async function submit() {
        if (!localDir.trim()) {
            setError('Choose a NAS folder first.');
            return;
        }
        if (!safe) {
            setError('Local folder must be inside a mounted volume.');
            return;
        }
        setBusy(true);
        setError(null);
        try {
            await addPair(localDir.trim(), folder.trim());
            await onCreated();
            onClose();
        } catch (err) {
            setError((err as Error).message);
        } finally {
            setBusy(false);
        }
    }

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
                <div className="modal-head">
                    <h2>Create sync pair</h2>
                    <button className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close">
                        ✕
                    </button>
                </div>

                <div className="create-grid">
                    <div className="field">
                        <span>NAS / local folder</span>
                        <FolderBrowser mode="local" value={localDir} onChange={setLocalDir} placeholder="Choose a folder" volumes={volumes.map((v) => v.path)} />
                    </div>
                    <div className="field">
                        <span>Proton Drive folder</span>
                        <FolderBrowser mode="drive" value={folder} onChange={setFolder} placeholder="My Files" />
                    </div>
                </div>

                {sameDrive.length > 0 && (
                    <div className="alert">
                        ⚠ This Drive folder is already synced by {sameDrive.length > 1 ? `${sameDrive.length} other pairs` : 'another pair'} from a different local folder. Two local folders writing to one Drive folder will merge and conflict over the same files.
                    </div>
                )}
                {sameLocal.length > 0 && (
                    <div className="alert-warn">
                        ⚠ This local folder is already synced by {sameLocal.length > 1 ? `${sameLocal.length} other pairs` : 'another pair'} to a different Drive folder. Local changes will mirror to all of them.
                    </div>
                )}
                {volumes.length === 0 && (
                    <div className="alert-warn">
                        ⚠ No storage is mounted into the container. Bind-mount a host folder (for example
                        ./data:/data) and restart before creating a pair.
                    </div>
                )}
                {!safe && (
                    <div className="alert-warn">
                        ⚠ This folder is not on a mounted volume. Files would be written inside the
                        container and lost on rebuild/update: not to your NAS. Choose a folder under a
                        mounted volume{volumes.length > 0 ? ` (${volumes.map((v) => v.path).join(', ')})` : ''}.
                    </div>
                )}

                {error && <div className="alert">{error}</div>}

                <div className="modal-actions">
                    <button className="btn btn-ghost" onClick={onClose} disabled={busy}>
                        Cancel
                    </button>
                    <button className="btn btn-primary" onClick={() => void submit()} disabled={busy || !localDir.trim() || !safe}>
                        Create pair
                    </button>
                </div>
            </div>
        </div>
    );
}