// First: schemas built by any module below must see this setting.
import "./common/lib/zod-jitless";
import { createRouter as createTanStackRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";
import { getClient } from "./common/apollo/client";
import { noteUserOfPage } from "./common/apollo/signed-in-user";
import { createLocalization } from "./i18n/init";
import { LocalizationProvider } from "./i18n/provider";
import { ApolloProvider } from "@apollo/client/react";
import { respectPreHydrationScroll } from "./common/lib/respect-pre-hydration-scroll";
import { getRequestNonce } from "./common/lib/http/request-nonce";
import { getScrollRestorationKey } from "./common/lib/navigation/list-scroll-restoration";
import { createAppHistory } from "./common/lib/router/app-history";
import type { RouterContext } from "./common/types/router-context";
import {
  parseRouterSearch,
  rewriteSearchInput,
} from "./common/lib/search-params/router-search";

export type { RouterContext } from "@/common/types/router-context";

/** The ledger shell's own scroll pane, restored and reset like the window. */
const SCROLL_CONTAINERS = ['[data-scroll-restoration-id="ledger-content"]'];

export function getRouter() {
  const client = getClient();
  const localization = createLocalization();
  const context: RouterContext = { client, localization };
  const router = createTanStackRouter({
    routeTree,
    history: createAppHistory(),
    parseSearch: parseRouterSearch,
    // Route canonicalization must serialize through URL so encoded < > " { }
    // and backticks cannot become raw characters in a repeating redirect.
    // The input rewrite preserves literal search terms and Ask questions.
    rewrite: { input: rewriteSearchInput },
    scrollRestoration: respectPreHydrationScroll(SCROLL_CONTAINERS),
    getScrollRestorationKey,
    scrollToTopSelectors: SCROLL_CONTAINERS,
    defaultPreload: "intent",
    defaultPreloadStaleTime: 0,
    context,
    // Every script the router writes into the page carries the request's
    // nonce, which the Content-Security-Policy names (src/server.ts).
    ssr: { nonce: getRequestNonce() },
    dehydrate: () => {
      return {
        language: localization.i18n.language,
        translation:
          localization.i18n.language === "en"
            ? undefined
            : (localization.i18n.getResourceBundle(
                localization.i18n.language,
                "translation",
              ) as Record<string, string>),
        apolloState: client.cache.extract() as Record<string, string>,
      };
    },
    hydrate: async (data) => {
      if (data.translation)
        localization.i18n.addResourceBundle(
          data.language,
          "translation",
          data.translation,
        );
      await localization.changeLanguage(data.language);
      client.cache.restore(data.apolloState as Record<string, string>);
      noteUserOfPage(client);
    },
    Wrap(props) {
      return (
        <LocalizationProvider localization={localization}>
          <ApolloProvider client={client}>{props.children}</ApolloProvider>
        </LocalizationProvider>
      );
    },
  });

  context.getRouteMatch = router.getMatch;
  return router;
}
declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
