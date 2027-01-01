import { useRouter } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useRef, type RefObject } from "react";
import { holdForDialog } from "@/common/lib/router/dialog-drafts";

/**
 * Asks before Back, a link or a reload leaves the page of an open dialog that
 * holds a draft, and holds the page without asking while its write is in
 * flight. `onLeft` closes a dialog that would stay open when only the page
 * behind it changes.
 */
export function DraftNavigationGuard({
  dirty,
  writing,
  releasedRef,
  confirm,
  onLeft,
}: {
  dirty: boolean;
  writing: boolean;
  /** Set once the dialog is done: from then on nothing is held. */
  releasedRef: RefObject<boolean>;
  confirm: () => boolean | Promise<boolean>;
  onLeft?: () => void;
}) {
  const router = useRouter({ warn: false });
  const holding = dirty || writing;
  const agreedRef = useRef(false);

  // Mounted anew each time the dialog opens.
  useEffect(() => {
    releasedRef.current = false;
  }, [releasedRef]);

  useEffect(() => {
    if (!router || !holding) return;
    const isHeld = () => !releasedRef.current;
    const letPageAsk = holdForDialog(isHeld);
    const unblock = router.history.block({
      // The browser owns the warning for reloads and document exits. A write
      // with nothing typed may find the session ended and go to sign in.
      enableBeforeUnload: () => dirty && isHeld(),
      blockerFn: async () => {
        agreedRef.current = false;
        if (!isHeld()) return false;
        // Keep the draft in place while its write is in flight.
        const blocked = writing || (await confirm());
        agreedRef.current = !blocked;
        return blocked;
      },
    });
    return () => {
      unblock();
      letPageAsk();
    };
  }, [router, holding, dirty, writing, confirm, releasedRef]);

  // A page that only rewrites its own address leaves the dialog alone, and so
  // does a move that asked nobody while something is typed.
  const follow = useEffectEvent((replaced: boolean) => {
    if (!agreedRef.current && (holding || replaced)) return;
    releasedRef.current = true;
    onLeft?.();
  });
  const closes = onLeft !== undefined;
  useEffect(() => {
    if (!router || !closes) return;
    let entry = router.history.location.state.__TSR_key;
    return router.history.subscribe(({ location, action }) => {
      const next = location.state.__TSR_key;
      // A change of language reports the entry that is still open.
      if (next === entry) return;
      entry = next;
      follow(action.type === "REPLACE");
    });
  }, [router, closes]);
  return null;
}
