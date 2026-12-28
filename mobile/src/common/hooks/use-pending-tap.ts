import { useEffect, useRef, useState } from "react";
import { useNavigation } from "expo-router";
import { sessionVar } from "@/common/vars";
import { onOverlayOrLink } from "@/common/hooks/use-close-on-link";

/**
 * Keeps a tap that is carried out only once the server has answered, for as
 * long as the user waits for it. By then they may have gone elsewhere: a Latest
 * Updates row opened its page over a form (w23-routine/525), and Browse ledgers
 * closed the page of a link and selected its own ledger (w23-routine/528).
 *
 * Leaving the screen, an overlay, a link that is followed and another account
 * drop the tap for good: coming back to the screen does not bring it back.
 */
export function usePendingTap() {
  const navigation = useNavigation();
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const pending = useRef<{ key: string; drop: () => void } | null>(null);
  useEffect(() => () => pending.current?.drop(), []);

  /**
   * Waits for `key`, in place of what was waited for before. `alsoDropOn`
   * starts what else drops it on this screen, and returns what stops that.
   */
  const begin = (
    key: string,
    alsoDropOn?: (drop: () => void) => (() => void)[],
  ) => {
    pending.current?.drop();
    const account = sessionVar();
    const drop = () => {
      pending.current = null;
      setPendingKey(null);
      for (const stop of stops) stop();
    };
    const stops = [
      // Another tab, a page over this one, or Back.
      navigation.addListener("blur", drop),
      onOverlayOrLink(drop),
      ...(alsoDropOn?.(drop) ?? []),
    ];
    const tap = { key, drop };
    pending.current = tap;
    setPendingKey(key);

    /** Whether the user still waits for it. */
    const isCurrent = () => {
      const latest = sessionVar();
      return (
        pending.current === tap &&
        // A page just opened is showing before "blur" says so.
        navigation.isFocused() &&
        // By user and server: a token refresh replaces the session object.
        !!account &&
        latest?.userId === account.userId &&
        latest.serverUrl === account.serverUrl
      );
    };
    return {
      isCurrent,
      /** Ends the wait. Whether the user was still waiting. */
      finish: () => {
        const wanted = isCurrent();
        if (pending.current === tap) drop();
        return wanted;
      },
    };
  };

  return {
    /** What was tapped and is not answered yet, for drawing it. */
    pendingKey,
    /** The same, up to date between two renders: for a second tap. */
    getPendingKey: () => pending.current?.key ?? null,
    begin,
    drop: () => pending.current?.drop(),
  };
}
