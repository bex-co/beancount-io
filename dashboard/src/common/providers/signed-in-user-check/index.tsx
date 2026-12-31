import { useApolloClient } from "@apollo/client/react";
import { useLocation, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { isSignInPage } from "@/common/apollo/links/auth-error-link";
import { askForUser, onUserAnswer } from "@/common/apollo/signed-in-user";
import { useAuthStatus } from "@/common/hooks/use-auth-status";
import { whenIdle } from "@/common/lib/when-idle";

const ASK_AGAIN_MS = 30_000;

/**
 * While it is not known who is signed in, the page leaves out what depends on
 * it, as after a server render that could not ask. This asks until there is an
 * answer. So does the session link, once the server answers another read, such
 * as one that Try Again repeats. The page then follows without a reload.
 *
 * Not on the sign-in page. It loads the next page anew for a user who turns
 * out to be signed in, and a server that still cannot ask sends them back.
 */
export function SignedInUserCheck() {
  const client = useApolloClient();
  const router = useRouter();
  const signingIn = useLocation({
    select: ({ pathname }) => isSignInPage(pathname),
  });
  const unknown = useAuthStatus() === "unavailable" && !signingIn;

  useEffect(() => {
    if (!unknown) return;
    const stop = onUserAnswer(() => {
      void router.invalidate().catch(() => undefined);
    });
    // The answer changes the page, which has to have hydrated by then.
    const cancel = whenIdle(() => void askForUser(client));
    const timer = setInterval(() => void askForUser(client), ASK_AGAIN_MS);
    return () => {
      cancel();
      clearInterval(timer);
      stop();
    };
  }, [client, router, unknown]);

  return null;
}
