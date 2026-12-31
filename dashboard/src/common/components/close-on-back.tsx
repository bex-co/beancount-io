import { useRouter } from "@tanstack/react-router";
import { useEffect, useEffectEvent } from "react";
import { closeOnBack } from "@/common/lib/router/sheet-back";

/**
 * Rendered by a sheet while it is open: Back closes the sheet and keeps the
 * page, and a page that changes by Forward or a longer jump takes the sheet
 * with it (w31-routine/731). The sheet has no history entry of its own, so
 * Forward cannot open it again, a link in it needs one Back to return, and a
 * reload leaves nothing behind.
 */
export function CloseOnBack({ onClose }: { onClose: () => void }) {
  const router = useRouter({ warn: false });
  const close = useEffectEvent(onClose);
  useEffect(() => {
    if (!router) return;
    const { history } = router;
    const release = closeOnBack({ history, close: () => close() });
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
  }, [router]);
  return null;
}
