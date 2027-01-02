import { TanStackRouterDevtoolsPanel } from "@tanstack/react-router-devtools";
import { RootProvider } from "@/common/providers/root-provider";
import { TanStackDevtools } from "@tanstack/react-devtools";
import { Outlet } from "@tanstack/react-router";
import { useEffect } from "react";
import { useRootContext } from "@/common/hooks/use-root-context";
import { rememberShownUser } from "@/common/lib/auth/draft-session";
import { rememberReaderTimeZone } from "@/common/lib/reader-time-zone";
import { whenIdle } from "@/common/lib/when-idle";
import {
  isLocallyHandledChunkError,
  reloadOnceForStaleChunk,
} from "@/common/lib/errors/chunk-load-error";

/** Apart from the root, so that a new user does not render the whole page. */
function ShownUser() {
  const { userProfile, authStatus, authErrorKey } = useRootContext();
  useEffect(
    () => rememberShownUser({ userProfile, authStatus, authErrorKey }),
    [userProfile, authStatus, authErrorKey],
  );
  return null;
}

export const RootComponent = () => {
  // The next server render reads it and nothing on this page waits for it,
  // while the first Intl.DateTimeFormat cost a 4x-slowed CPU 20 ms in the
  // middle of hydration (w1/m51): save it once the page is idle.
  useEffect(() => whenIdle(rememberReaderTimeZone), []);

  // Leave Vite's rejection intact so optional imports can claim their own
  // errors. Check after promise reactions settle; unclaimed chunks still
  // reload once while online to adopt the current build, even if the error
  // unmounts root.
  useEffect(() => {
    const onPreloadError = (event: Event) => {
      const error = (event as Event & { payload?: unknown }).payload;
      window.setTimeout(() => {
        if (!isLocallyHandledChunkError(error)) reloadOnceForStaleChunk();
      }, 0);
    };
    window.addEventListener("vite:preloadError", onPreloadError);
    return () =>
      window.removeEventListener("vite:preloadError", onPreloadError);
  }, []);

  return (
    <RootProvider>
      <ShownUser />
      <Outlet />
      <TanStackDevtools
        config={{
          position: "bottom-right",
        }}
        plugins={[
          {
            name: "Tanstack Router",
            render: <TanStackRouterDevtoolsPanel />,
          },
        ]}
      />
    </RootProvider>
  );
};

export default RootComponent;
