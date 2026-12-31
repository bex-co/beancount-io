// @vitest-environment node
/**
 * A page rendered on the server while it could not ask who is signed in says
 * neither "Log In" nor who was signed in on a page before it. Only an answer
 * says either (w31-routine/710). The real routes run here.
 */
import { ApolloClient, InMemoryCache } from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { createRouter } from "@tanstack/react-router";
import {
  createRequestHandler,
  defaultRenderHandler,
} from "@tanstack/react-router/ssr/server";
import { JSDOM } from "jsdom";
import { expect, it, vi } from "vitest";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import { routeTree } from "@/routeTree.gen";
import { createLedgerServer, type LedgerServer } from "@/test/ledger-server";

vi.unmock("@/common/hooks/use-translations");
vi.unmock("react-i18next");
vi.mock("@/common/root-route/shell-component", () => ({
  ShellComponent: ({ children }: { children: React.ReactNode }) => (
    <html>
      <head />
      <body>{children}</body>
    </html>
  ),
}));
vi.mock("@tanstack/react-devtools", () => ({ TanStackDevtools: () => null }));
vi.mock("@tanstack/react-router-devtools", () => ({
  TanStackRouterDevtoolsPanel: () => null,
}));
vi.mock("@/i18n/detect-language", () => ({ detectLanguage: () => "en" }));

/** Serves Journal to a caller, with a client of its own as in production. */
async function serve(state: Partial<LedgerServer>) {
  const { server, link } = createLedgerServer();
  Object.assign(server, state);
  const client = new ApolloClient({
    ssrMode: true,
    cache: new InMemoryCache(),
    link,
  });
  const localization = createLocalization();
  const router = createRouter({
    routeTree,
    context: { client, localization },
    isServer: true,
    Wrap: ({ children }) => (
      <LocalizationProvider localization={localization}>
        <ApolloProvider client={client}>{children}</ApolloProvider>
      </LocalizationProvider>
    ),
  });
  const response = await createRequestHandler({
    request: new Request("https://beancount.io/ledger/alice/books/journal"),
    createRouter: () => router,
  })(defaultRenderHandler);
  client.stop();
  const { document } = new JSDOM(await response.text()).window;
  const names = [...document.querySelectorAll("a, button")].map(
    (element) => element.getAttribute("aria-label") ?? element.textContent,
  );
  const { authStatus, userProfile } = router.state.matches[0].context;
  return {
    status: response.status,
    // What the browser goes on with.
    user: userProfile?.username ?? authStatus,
    shows: ["User menu", "Add new journal entry", "Log In / Sign Up"].filter(
      (name) => names.includes(name),
    ),
  };
}

it("tells signed in, not known and nobody apart", async () => {
  expect(await serve({ session: "alice" })).toEqual({
    status: 200,
    user: "alice",
    shows: ["User menu", "Add new journal entry"],
  });
  // The next caller, whose session cannot be read, is not taken for Alice.
  expect(await serve({ userDown: true })).toEqual({
    status: 200,
    user: "unavailable",
    shows: [],
  });
  expect(await serve({ session: null })).toEqual({
    status: 200,
    user: "signed-out",
    shows: ["Log In / Sign Up"],
  });
});
