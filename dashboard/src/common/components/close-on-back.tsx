import { useRouter } from "@tanstack/react-router";
import { useEffect, useEffectEvent } from "react";
import { closeOnBack } from "@/common/lib/router/sheet-back";

/**
 * Rendered by a sheet, or by the entry panel, while it is open: Back closes it
 * and keeps the page, and a page that changes by Forward or a longer jump takes
 * it along (w31-routine/731, 738). It has no history entry of its own, so
 * Forward cannot open it again, a link in it needs one Back to return, and a
 * reload leaves nothing behind.
 */
export function CloseOnBack({
  onClose,
  hasDraft = () => false,
}: {
  onClose: () => void;
  /**
   * While this holds, Back is left to the caller's own blocker, which asks.
   * Once the page has changed, the caller is closed like any other.
   */
  hasDraft?: () => boolean;
}) {
  const history = useRouter({ warn: false })?.history;
  const close = useEffectEvent(onClose);
  const holdsDraft = useEffectEvent(hasDraft);
  useEffect(() => {
    if (!history) return;
    const release = closeOnBack({
      history,
      close: () => close(),
      hasDraft: () => holdsDraft(),
    });
    let entry = history.location.state.__TSR_key;
    const unsubscribe = history.subscribe(({ location, action }) => {
      // A refused Back reports the entry that is still open.
      const moved = location.state.__TSR_key !== entry;
      entry = location.state.__TSR_key;
      // A filter chosen in the sheet opens a new entry, and the sheet stays.
      if (moved && action.type !== "PUSH" && action.type !== "REPLACE") close();
    });
    return () => {
      release();
      unsubscribe();
    };
  }, [history]);
  return null;
}
