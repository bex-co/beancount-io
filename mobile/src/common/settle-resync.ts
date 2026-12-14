/**
 * Re-sends an animated view's resting style until React has a copy of it.
 *
 * Reanimated 4.5.1 copies an animated style into React state once it has
 * rested for a second, from a 500 ms timer on the JS thread, and forgets any
 * value older than two seconds without copying it. A JS thread busy through
 * that window, as it is after a ledger switch, loses the resting value: React
 * keeps the one the view mounted with, or the last one it copied, and the next
 * commit that clones the view paints it again. The drawer then stayed drawn
 * open (w23-routine/435), and Home's headline read `$00,000.00` with the range
 * fill under the old pill (w23-routine/436).
 *
 * So once a settle reaches the JS thread, the style is sent again, and again
 * after every long task, until the thread has stayed responsive for longer
 * than Reanimated's two-second horizon. Each send is one identical style
 * update. `hooks/use-settle-resync.ts` wires this into a view.
 *
 * Reanimated 4.5.3 fixes the cause ("Prevent animated views from reverting to
 * stale values", software-mansion/react-native-reanimated#9987), but the app
 * pins 4.5.1 to match Expo Go's native build. Once it is on 4.5.3 or later,
 * delete this file, the hook, and every `resync` read and `onSettled` call.
 *
 * Import-free so the unit runner can load it.
 */

/** How often the JS thread is sampled while a settle is watched. */
export const RESYNC_TICK_MS = 100;
/** A gap between samples this long may have skipped Reanimated's copy. */
export const RESYNC_STALL_MS = 400;
/** Responsive this long after the last send, the copy has happened. */
export const RESYNC_QUIET_MS = 2500;

export type ResyncClock = {
  now: () => number;
  setInterval: (tick: () => void, ms: number) => unknown;
  clearInterval: (handle: unknown) => void;
};

const systemClock: ResyncClock = {
  now: () => Date.now(),
  setInterval: (tick, ms) => setInterval(tick, ms),
  clearInterval: (handle) =>
    clearInterval(handle as ReturnType<typeof setInterval>),
};

export type SettleResync = {
  /** Call on the JS thread each time the view comes to rest. */
  settled: () => void;
  /** Stops watching, e.g. on unmount. */
  stop: () => void;
};

export function createSettleResync(
  resend: () => void,
  clock: ResyncClock = systemClock,
): SettleResync {
  let handle: unknown;
  let watching = false;

  const stop = () => {
    if (watching) {
      clock.clearInterval(handle);
      watching = false;
    }
  };

  const settled = () => {
    stop();
    // The settle itself may have waited behind a long task.
    resend();
    let last = clock.now();
    let quietSince = last;
    watching = true;
    handle = clock.setInterval(() => {
      const now = clock.now();
      if (now - last >= RESYNC_STALL_MS) {
        resend();
        quietSince = now;
      } else if (now - quietSince >= RESYNC_QUIET_MS) {
        stop();
      }
      last = now;
    }, RESYNC_TICK_MS);
  };

  return { settled, stop };
}
