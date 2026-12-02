/**
 * Shared constants for the trigger ↔ refresh handoff. Defined here so a
 * rename in one place breaks the other at compile time, not at runtime.
 *
 * Time-window constants live here (not next to where they're used) so the
 * three policy windows — when to spawn, when to reclaim a stuck lock, when
 * to surface a staleness hint to the user — are visible side-by-side and
 * cannot drift apart by accident.
 */

/** CLI flag selecting incremental refresh mode in `refresh.ts main()`. */
export const INCREMENTAL_FLAG = "--incremental";

/** Env var carrying the lockfile path from refresh-trigger.ts to refresh.ts;
 *  refresh.ts clears the file in its main()'s `finally` block. */
export const LOCK_ENV_VAR = "JLC_REFRESH_LOCK";

/** Env var that disables auto-refresh entirely (CI / tests). */
export const NO_AUTO_REFRESH_ENV_VAR = "JLC_NO_AUTO_REFRESH";

/** Cache age beyond which the trigger spawns an incremental refresh. yaqwsx
 *  publishes daily; 6 h triggers roughly once per active workday without
 *  thrashing. */
export const STALE_AGE_MS = 6 * 60 * 60 * 1000;

/** Lockfile age beyond which we assume the holding refresh has crashed and
 *  reclaim the lock. Refresh wall-clock is ~30-60 s on full / 5-15 s on
 *  incremental, so 1 h is two orders of magnitude past the worst case. */
export const STALE_LOCK_MS = 60 * 60 * 1000;

/** Cache age beyond which `freshnessHint()` surfaces a one-line warning
 *  alongside tool output. Auto-refresh keeps `built_at` advancing every
 *  STALE_AGE_MS; if it doesn't, that's user-visible (trigger disabled,
 *  network outage, etc.) and the model should know. 14 days is well past
 *  any expected outage and does not flap on routine downtime. */
export const FRESHNESS_HINT_MS = 14 * 24 * 60 * 60 * 1000;
