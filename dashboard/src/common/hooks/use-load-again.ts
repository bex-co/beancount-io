import { useEffect, useRef } from "react";
import {
  isNotFound,
  isRedirect,
  useRouter,
  useRouterState,
  type AnyRouteMatch,
  type AnyRouter,
} from "@tanstack/react-router";

const ASK_AGAIN_MS = 30_000;

/**
 * The failure that has had its answer. Its page stays only where that answer
 * is a file, which the browser has saved by now.
 */
let answered: unknown;

/** What could not be loaded, unless asking again can change nothing. */
function unansweredMatch({ state }: AnyRouter) {
  const match = state.matches.find(({ status }) => status === "error");
  // An address that the page cannot read stays as it is.
  if (!match || match.paramsError || match.searchError) return;
  return match.error === answered ? undefined : match;
}

/**
 * Whether what could not be loaded has an answer now: itself, "not found" or
 * another address. This asks beside the router, which would put up its error
 * page anew after each attempt that fails, and take focus and the open details
 * from the reader.
 */
async function hasAnswer(router: AnyRouter, match: AnyRouteMatch) {
  const { matches, location } = router.state;
  const { beforeLoad, loader } = router.routesById[match.routeId].options;
  const args = { ...match, matches, location, deps: match.loaderDeps };
  try {
    await beforeLoad?.(args);
    await loader?.(args);
    return true;
  } catch (failure) {
    return isRedirect(failure) || isNotFound(failure);
  }
}

/**
 * For the page shown in place of one that could not be loaded: goes on to it
 * once the server answers, without a click. One that waits for who is signed
 * in goes on with `SignedInUserCheck`.
 */
export function useGoOnWhenAnswered() {
  const router = useRouter();
  useEffect(() => {
    let left = false;
    const goOn = async () => {
      const match = unansweredMatch(router);
      if (!match || !(await hasAnswer(router, match)) || left) return;
      answered = match.error;
      await router.invalidate();
    };
    const timer = setInterval(
      () => void goOn().catch(() => undefined),
      ASK_AGAIN_MS,
    );
    return () => {
      left = true;
      clearInterval(timer);
    };
  }, [router]);
}

/** Where Try Again was last pressed, until that attempt has ended. */
let pressedAt: string | undefined;

/**
 * The button Try Again of such a page, locked during an attempt. The router
 * puts up the page anew when an attempt begins and when it fails. Each time its
 * button gets the focus that the old one had, unless the reader has moved it
 * (w4/1046).
 */
export function useTryAgain() {
  const router = useRouter();
  const button = useRef<HTMLButtonElement>(null);
  const loading = useRouterState({
    select: ({ isLoading, location }) =>
      isLoading && location.href === pressedAt,
  });

  useEffect(() => {
    if (pressedAt !== router.state.location.href) return;
    if (!loading) pressedAt = undefined;
    const active = document.activeElement;
    if (!active || active === document.body) button.current?.focus();
  }, [router, loading]);

  const tryAgain = () => {
    pressedAt = router.state.location.href;
    void router.invalidate().catch(() => undefined);
  };
  return { ref: button, loading, onClick: tryAgain };
}
