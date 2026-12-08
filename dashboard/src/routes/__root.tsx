import { createRootRouteWithContext } from "@tanstack/react-router";
import type { RouterContext } from "@/router";
import NotFoundPage from "@/common/root-route/not-found-page";
import ErrorPage from "@/common/root-route/error-page";
import { ShellComponent } from "@/common/root-route/shell-component";
import { RootComponent } from "@/common/root-route/root-component";
import { fetchUserProfile, toAuthContext } from "@/common/server-fn";
import { detectLanguage } from "@/i18n/detect-language";

// The whole app stylesheet (src/style.css @imports the rest, statement print
// rules included) as one hashed, immutable /lgassets/*.css file, linked rather
// than inlined: the HTML is no-cache, so an inline copy was downloaded again
// on every full load (w3-routine/681). A stylesheet link in <head> blocks first paint,
// so server-rendered HTML never shows unstyled. The server build names this
// file from its own compile, so both builds must compile the same CSS
// (style.css pins Tailwind's sources; yarn build checks the file exists, w5/1467).
import appCss from "../style.css?url";

const CONSENT_TITLE_ROUTES = new Set([
  "/oauth/consent",
  "/oauth/identity-consent",
  "/oauth/mobile-consent",
  "/oauth/request-failed",
]);

export const Route = createRootRouteWithContext<RouterContext>()({
  head: ({
    match,
    matches,
  }: {
    match: { status: string; globalNotFound?: boolean };
    matches: ReadonlyArray<{
      routeId: string;
      status: string;
      globalNotFound?: boolean;
    }>;
  }) => ({
    meta: [
      {
        charSet: "utf-8",
      },
      {
        name: "viewport",
        content: "width=device-width, initial-scale=1",
      },
      // Root 404/error pages and consent steps supply their own title. The
      // ledger loader error shell only supplies robots and keeps this fallback.
      // `matches` is the load's original snapshot; `match` includes a loader's
      // notFound result after it bubbles to the root boundary.
      ...(match.globalNotFound ||
      match.status === "notFound" ||
      match.status === "error" ||
      matches.some(
        (item) =>
          item.globalNotFound ||
          item.status === "notFound" ||
          CONSENT_TITLE_ROUTES.has(item.routeId) ||
          (item.status === "error" &&
            item.routeId !== "/ledger/$ledgerOwner/$ledgerName"),
      )
        ? []
        : [{ title: "Beancount.io" }]),
    ],
    links: [
      {
        rel: "stylesheet",
        href: appCss,
      },
      {
        rel: "icon",
        href: "/lgasset/favicon.ico",
      },
    ],
  }),
  notFoundComponent: NotFoundPage,
  errorComponent: ErrorPage,
  shellComponent: ShellComponent,
  component: RootComponent,
  beforeLoad: async ({ context, cause }) => {
    // The router owns this instance. Complete translations before route heads
    // and SSR render; hydration awaits the same locale before rendering.
    // Reuse the Apollo profile for client navigation and preloads. A cache
    // miss still retries a profile read that failed on the previous load.
    const profileResult = fetchUserProfile(
      context.client,
      import.meta.env.SSR || cause === "enter" ? "network-only" : "cache-first",
    );
    if (import.meta.env.SSR) {
      await context.localization.changeLanguage(detectLanguage());
    }

    return toAuthContext(await profileResult);
  },
  loader: ({ context }) => {
    return {
      userProfile: context.userProfile,
    };
  },
});
