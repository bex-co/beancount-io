import { useEffect, useRef, useState } from "react";
import {
  isNotFound,
  isRedirect,
  useRouter,
  type AnyRouter,
} from "@tanstack/react-router";

const ASK_AGAIN_MS = 30_000;

/**
 * Whether what could not be loaded has an answer now: itself, "not found" or
 * another address. This asks beside the router, which would put up its error
 * page anew after each attempt that fails, and take focus and the open details
 * from the reader.
 */
async function hasAnswer(router: AnyRouter) {
  const { matches, location } = router.state;
  const match = matches.find(({ status }) => status === "error");
  // An address that the page cannot read stays as it is.
  if (!match || match.paramsError || match.searchError) return false;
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
      if ((await hasAnswer(router)) && !left) await router.invalidate();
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

/** Where Try Again was last pressed, until a page has given its focus back. */
let pressedAt: string | undefined;

/**
 * The button Try Again of such a page, locked during an attempt. One that fails
 * puts up the page anew, and its button gets the focus that the old one had,
 * unless the reader has moved it (w4/1046).
 */
export function useTryAgain() {
  const router = useRouter();
  const button = useRef<HTMLButtonElement>(null);
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    if (pressedAt !== router.state.location.href) return;
    pressedAt = undefined;
    const active = document.activeElement;
    if (!active || active === document.body) button.current?.focus();
  }, [router]);

  const tryAgain = () => {
    pressedAt = router.state.location.href;
    setRetrying(true);
    void router
      .invalidate()
      .catch(() => undefined)
      .finally(() => setRetrying(false));
  };
  return { ref: button, loading: retrying, onClick: tryAgain };
}
