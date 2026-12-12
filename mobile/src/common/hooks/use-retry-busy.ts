import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo } from "react-native";

/**
 * The least time "Try again" shows its busy state: a retry that fails at once,
 * or a refetch whose new error equals the one on screen (which Apollo does not
 * render), otherwise looked like a tap that did nothing (w21/936).
 */
const MIN_BUSY_MS = 600;

/**
 * A "Try again" that shows the tap was taken. `busy` holds from the tap until
 * the retry settles, for at least `MIN_BUSY_MS`, and taps meanwhile are
 * ignored. Show it on the control (a spinner, `disabled`,
 * `accessibilityState.busy`).
 *
 * `announcement` is the failure the control sits under, or null once there is
 * none. Whatever it is when the retry settles is announced again: a failure
 * that is still there renders nothing new for a screen reader to notice
 * (w23-routine/366).
 */
export function useRetryBusy(
  /** May return the retry's promise: the busy state then lasts until it settles. */
  onRetry: (() => unknown) | undefined,
  announcement: string | null,
): { busy: boolean; retry: () => Promise<void> } {
  const [busy, setBusy] = useState(false);
  // A second tap can land before the busy render does.
  const inFlight = useRef(false);
  const latest = useRef(announcement);
  latest.current = announcement;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const retry = async () => {
    if (inFlight.current || !onRetry) return;
    inFlight.current = true;
    setBusy(true);
    try {
      await Promise.all([
        Promise.resolve()
          .then(() => onRetry())
          .catch(() => undefined),
        new Promise((resolve) => setTimeout(resolve, MIN_BUSY_MS)),
      ]);
    } finally {
      inFlight.current = false;
      if (mounted.current) {
        setBusy(false);
        if (latest.current) {
          AccessibilityInfo.announceForAccessibility(latest.current);
        }
      }
    }
  };
  return { busy, retry };
}
