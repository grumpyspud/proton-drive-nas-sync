import { readFileSync } from 'node:fs';
import path from 'node:path';
import { checkBaseUrl } from './proton/urlGuard';

export const APP_VERSION = process.env.PDN_APP_VERSION ?? 'external-drive@0.1.0';
export const BASE_URL = process.env.PROTON_DRIVE_BASE_URL ?? 'drive-api.proton.me';

/**
 * The app's own release version, read from package.json at startup. Distinct
 * from APP_VERSION (the Proton SDK client string): this is what the dashboard
 * displays and what the update check compares against GitHub releases.
 */
let releaseVersion = '';
try {
    releaseVersion = (JSON.parse(readFileSync(path.join(process.cwd(), 'package.json'), 'utf8')) as { version?: string }).version ?? '';
} catch {
    releaseVersion = '';
}
export const APP_RELEASE_VERSION = releaseVersion || 'unknown';

// Fail fast on an unsafe base URL: the session token and SRP credentials must
// only ever be sent to Proton hosts.
const baseUrlError = checkBaseUrl(BASE_URL);
if (baseUrlError) {
    throw new Error(`PROTON_DRIVE_BASE_URL "${BASE_URL}" is not a safe Proton endpoint (${baseUrlError}). Refusing to start.`);
}

export const SDK_VERSION = 'js@0.23.0';

/**
 * Client ID sent in the browser sign-in ("session fork") link. Mirrors Proton's
 * reference Drive CLI: third-party apps built on the SDK identify as
 * `external-drive`, matching the `external-drive@...` APP_VERSION above.
 */
export const AUTH_CLIENT_ID = APP_VERSION.startsWith('cli-drive') ? 'cli-drive' : 'external-drive';

/**
 * Proton account host the browser sign-in link points at, derived from the API
 * base URL the same way the reference CLI does (`drive-api.X` -> `account.X`).
 * BASE_URL has already been validated as a Proton host above, so this is too.
 */
export const ACCOUNT_URL = accountUrlFromBaseUrl(BASE_URL);

function accountUrlFromBaseUrl(baseUrl: string): string {
    const host = baseUrl.replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
    if (host.startsWith('drive-api.')) {
        return host.replace(/^drive-api\./, 'account.');
    }
    return host.endsWith('.black') ? 'account.proton.black' : 'account.proton.me';
}

/**
 * Which sign-in method the app offers:
 *   `browser` (default) - sign in on account.proton.me ("session fork"); the
 *                         password/2FA/mailbox password never reach this app.
 *   `srp`      - the original in-app username/password form (SRP). Credentials
 *                transit the app's memory and the CAPTCHA needs a
 *                devtools-console step.
 */
export type AuthMethod = 'browser' | 'srp';
export const AUTH_METHOD: AuthMethod = (process.env.PDN_AUTH_METHOD ?? 'browser').trim().toLowerCase() === 'srp' ? 'srp' : 'browser';

/**
 * Which cache backend the Drive SDK uses for its entity cache:
 *   `disk` (default) - persistent disk-backed cache (see CACHE_DIR), with an
 *                      in-memory LRU front sized by CACHE_LRU_MAX (0 = none).
 *   `memory`         - unbounded in-memory cache,
 *   `lru`            - bounded least-recently-used cache (see CACHE_LRU_MAX),
 *   `null`           - cache disabled (every scan is cold).
 * The crypto cache stays in-memory in every mode except `null` (its values are
 * opaque crypto objects and it is small), so `disk` only persists entities.
 */
export const CACHE_MODE = (process.env.PDN_CACHE ?? 'disk').trim().toLowerCase();

/**
 * Max number of entries the LRU backend keeps (only used when CACHE_MODE is
 * `lru`), or the size of the in-memory LRU front when CACHE_MODE is `disk`
 * (0 = skip the front and read every entry straight from disk). Keep this
 * modest to bound RAM; raise it on big-RAM hosts, lower it on constrained ones.
 */
export const CACHE_LRU_MAX = Number.parseInt(process.env.PDN_CACHE_LRU_MAX ?? '2000', 10);

/**
 * Directory for the disk-backed cache (only used when CACHE_MODE is `disk`).
 * Defaults to `<configDir>/cache` when unset. Mount fast storage (NVMe) here.
 */
export const CACHE_DIR = (process.env.PDN_CACHE_DIR ?? '').trim();

/**
 * Real-time (check-then-sync) poll interval in seconds: how often the server
 * polls the Drive event feed and stat-scans local dirs to decide whether to
 * sync. Default 30; clamped to [10, 60]. Values below 10 become 10 (Proton
 * rate-limit + NAS I/O guard), values above 60 become 60 (past that it is no
 * longer "real-time", it is the scheduled auto-sync).
 */
const REALTIME_INTERVAL_RAW = Number.parseInt(process.env.PDN_REALTIME_INTERVAL ?? '30', 10);
export const REALTIME_INTERVAL_SECONDS = Number.isFinite(REALTIME_INTERVAL_RAW)
    ? Math.min(60, Math.max(10, REALTIME_INTERVAL_RAW))
    : 30;

/**
 * Feature flag for the event-driven delta sync (Phase 2+3). When 'off', the
 * scheduler falls back to today's behavior: any Drive change full-walks every
 * real-time pair. Default ON: map events to their pairs and full-walk only the
 * affected pairs (targeted per-node ops come in a later milestone). `off` is
 * the instant-rollback switch.
 */
export const DELTA_ENABLED = (process.env.PDN_DELTA ?? 'on').trim().toLowerCase() !== 'off';

/**
 * Whether to write per-file `[skip]` lines (unchanged files) to sync.log.
 * Default OFF: skipping them keeps sync.log small and speeds up reconciles on
 * large trees. Set to 'on' for full logging when troubleshooting.
 */
export const LOG_SKIPS = (process.env.PDN_LOG_SKIPS ?? 'off').trim().toLowerCase() === 'on';

/**
 * Whether to prune the local stat-scan with directory mtimes. When 'on'
 * (default), each tick stats only the directories and descends into the ones
 * whose mtime changed, catching add/remove/rename without stat-ing every file.
 * In-place content edits do NOT bump a directory's mtime, so a full file scan
 * still runs every FULL_SCAN_INTERVAL seconds to catch those. 'off' restores
 * the always-full scan (status-quo behavior).
 */
export const LOCAL_PRUNE = (process.env.PDN_LOCAL_PRUNE ?? 'on').trim().toLowerCase() !== 'off';

/**
 * Seconds between full local file scans while LOCAL_PRUNE is on. A full scan
 * re-stats every file, so it is the only thing that catches in-place content
 * edits (which directory mtimes miss). Default 300 (5 min); 0 disables the
 * periodic scan entirely (only add/remove/rename are detected).
 */
export const FULL_SCAN_INTERVAL = Math.max(0, Number.parseInt(process.env.PDN_FULL_SCAN_INTERVAL ?? '300', 10) || 0);

/**
 * Settle window (ms): a local file whose mtime OR ctime is newer than this is
 * treated as "still being written" and deferred to a later tick instead of
 * being hashed/uploaded (a growing file can never match its own hash/size).
 * ctime is included because copies that preserve mtime (Explorer, cp -p,
 * rsync -t) still bump ctime on every write. Default = realtime interval - 5s
 * (25s at the default 30s), so it follows PDN_REALTIME_INTERVAL. Override with
 * PDN_SETTLE_SECONDS (0 disables the age check; the stat-before/after-hash
 * stability check always runs).
 */
const SETTLE_RAW = process.env.PDN_SETTLE_SECONDS;
const SETTLE_PARSED = SETTLE_RAW === undefined || SETTLE_RAW.trim() === '' ? NaN : Number.parseInt(SETTLE_RAW, 10);
export const SETTLE_SECONDS = Number.isFinite(SETTLE_PARSED) && SETTLE_PARSED >= 0
    ? SETTLE_PARSED
    : Math.max(0, REALTIME_INTERVAL_SECONDS - 5);
export const SETTLE_MS = SETTLE_SECONDS * 1000;
