import { useEffect, useRef, useState } from "react";

/**
 * Brings the notice to sign in again into view, once for each press whose
 * request found the session ended: these pages are longer than the screen
 * (w31-routine/724, 736). `noticeRef` goes on the element around the notice.
 */
export function useRevealedNotice() {
  const noticeRef = useRef<HTMLDivElement>(null);
  const [asked, setAsked] = useState<{ around?: Element | null } | null>(null);
  useEffect(() => {
    if (!asked) return;
    const { around } = asked;
    const focus = document.activeElement;
    if (!around || around.contains(focus) || focus?.contains(around))
      noticeRef.current?.scrollIntoView({ block: "nearest" });
  }, [asked]);

  return {
    noticeRef,
    asked: asked !== null,
    /** The page stays where it is when the reader has gone on to something
     * outside `around`. */
    reveal: (around?: Element | null) => setAsked({ around }),
  };
}
