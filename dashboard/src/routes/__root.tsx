import { createRootRouteWithContext } from "@tanstack/react-router";
import type { RouterContext } from "@/router";
import NotFoundPage from "@/common/root-route/not-found-page";
import ErrorPage from "@/common/root-route/error-page";
import { ShellComponent } from "@/common/root-route/shell-component";
import { RootComponent } from "@/common/root-route/root-component";
import { mustAskForUser } from "@/common/apollo/signed-in-user";
import {
  draftGoesTo,
  getDraftSignInRequired,
  notifySignedOutDraft,
} from "@/common/lib/auth/draft-session";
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

declare module "@tanstack/router-core" {
  interface StaticDataRouteOption {
    /** The page renders its title through PageSEO. */
    pageOwnsTitle?: boolean;
  }
}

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
      staticData?: { pageOwnsTitle?: boolean };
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
      // Error pages, ledger routes and consent steps supply their own title.
      // The original matches snapshot can predate a ledger's 404 boundary.
      ...(match.globalNotFound ||
      match.status === "notFound" ||
      match.status === "error" ||
      matches.some(
        (item) =>
          item.globalNotFound ||
          item.status === "notFound" ||
          item.status === "error" ||
          item.staticData?.pageOwnsTitle ||
          CONSENT_TITLE_ROUTES.has(item.routeId) ||
          item.routeId === "/ledger/$ledgerOwner/$ledgerName",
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
  beforeLoad: async ({ context, cause, location, matches }) => {
    // While a draft waits for its user to sign in again, its page stays theirs
    // until they leave it. A tab of New Entry is in the address too, and must
    // not take the draft away. A file's draft goes along through Files.
    const { userProfile, authStatus, authErrorKey } = matches[0]
      .context as ReturnType<typeof toAuthContext>;
    const theirs = { userProfile, authStatus, authErrorKey };
    const stays =
      matches.at(-1)?.cause === "stay" || draftGoesTo(location.pathname);
    if (stays && getDraftSignInRequired()) return theirs;
    // The router owns this instance. Complete translations before route heads
    // and SSR render; hydration awaits the same locale before rendering.
    // Reuse the Apollo profile for client navigation and preloads, unless its
    // last read failed or its session may be over. A cache miss still retries
    // a profile read that failed on the previous load.
    const mustAsk =
      import.meta.env.SSR ||
      cause === "enter" ||
      mustAskForUser(context.client);
    const profileResult = fetchUserProfile(
      context.client,
      mustAsk ? "network-only" : "cache-first",
    );
    if (import.meta.env.SSR) {
      await context.localization.changeLanguage(detectLanguage());
    }

    const result = await profileResult;
    // This may be the first to find that the session has ended.
    const ended = result.status === "signed-out" && userProfile;
    if (stays && ended && notifySignedOutDraft()) return theirs;
    return toAuthContext(result);
  },
  loader: ({ context }) => {
    return {
      userProfile: context.userProfile,
    };
  },
});
