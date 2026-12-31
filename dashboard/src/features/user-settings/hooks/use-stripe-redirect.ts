import { useCallback, useEffect, useRef } from "react";
import { useRouter } from "@tanstack/react-router";
import { toast } from "sonner";
import { useErrorMessage } from "@/common/lib/errors/error-message";

interface StripeSession {
  success: boolean;
  sessionUrl?: string | null;
  message?: string | null;
}

/**
 * The way to a page on Stripe's site: a session is created, then the browser
 * loads the page. Both take a moment. A reader who changes their mind in it is
 * not taken away: `stay` drops the redirect, and stops a browser that has not
 * got there yet (w31-routine/708). Going to another page here does the same
 * (w31-routine/719).
 */
export function useStripeRedirect() {
  const formatError = useErrorMessage();
  const router = useRouter({ warn: false });
  const stage = useRef<"creating" | "leaving" | null>(null);
  /** The page the reader was on when they asked. */
  const askedOn = useRef<string>(undefined);

  const stay = useCallback(() => {
    if (stage.current === "leaving") window.stop();
    stage.current = null;
  }, []);
  // The page that asked can outlive the move: a layout's banner always does,
  // and any page does while the next one loads. The browser is stopped before
  // the next page asks for anything, since that would be stopped too. The
  // event's own `pathChanged` compares with the last page the router finished,
  // which is none on a page the server rendered and the one before while a page
  // settles: a filter would count as leaving, and Back as staying.
  useEffect(
    () =>
      router?.subscribe("onBeforeNavigate", ({ toLocation }) => {
        if (toLocation.pathname !== askedOn.current) stay();
      }),
    [router, stay],
  );
  useEffect(
    () => () => {
      stage.current = null;
    },
    [],
  );

  /** Resolves once the browser is on its way, or a failure was announced. */
  const redirect = async ({
    createSession,
    failure,
    onLeave,
  }: {
    createSession: () => Promise<StripeSession | null | undefined>;
    /** What to say when the session was refused without a reason. */
    failure: string;
    onLeave?: () => void;
  }) => {
    stage.current = "creating";
    askedOn.current = router?.latestLocation.pathname;
    try {
      const session = await createSession();
      if (!session?.success || !session.sessionUrl) {
        toast.error(session?.message || failure);
        return;
      }
      if (!stage.current) return;
      stage.current = "leaving";
      onLeave?.();
      window.location.href = session.sessionUrl;
    } catch (error) {
      toast.error(formatError(error));
    }
  };

  return { redirect, stay };
}
