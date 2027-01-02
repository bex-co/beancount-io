// @vitest-environment node
/**
 * A page that is opened while the server cannot say who is signed in tells the
 * reader so from the first byte, and not that they are signed out. The home
 * page still answers the health checks of deploy/ and bex.yaml, which carry no
 * cookie, as if nothing had happened: restarting the dashboard does not help
 * the API (w31-routine/721). The real routes run here.
 */
import { ApolloClient, InMemoryCache } from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { createRouter } from "@tanstack/react-router";
import {
  createRequestHandler,
  defaultRenderHandler,
} from "@tanstack/react-router/ssr/server";
import { JSDOM } from "jsdom";
import { describe, expect, it, vi } from "vitest";
import { AUTH_SESSION_COOKIE } from "@/common/lib/auth/session-cookie";
import { getErrorMessageKey } from "@/common/lib/errors/error-message";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import { routeTree } from "@/routeTree.gen";
import { createLedgerServer, type LedgerServer } from "@/test/ledger-server";

const cookies = vi.hoisted(() => new Map<string, string>());
const headers = vi.hoisted(() => new Map<string, string>());

vi.unmock("@/common/hooks/use-translations");
vi.unmock("react-i18next");
// The Start compiler, which picks the server's side, does not run in tests.
vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createIsomorphicFn: () => ({
    client: () => ({ server: (server: unknown) => server }),
    server: (server: unknown) => ({ client: () => server }),
  }),
}));
vi.mock("@tanstack/react-start/server", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getCookie: (name: string) => cookies.get(name),
  getRequestHeader: (name: string) => headers.get(name),
}));
vi.mock("@/common/root-route/shell-component", async () => {
  const { HeadContent } = await import("@tanstack/react-router");
  return {
    ShellComponent: ({ children }: { children: React.ReactNode }) => (
      <html>
        <head>
          <HeadContent />
        </head>
        <body>{children}</body>
      </html>
    ),
  };
});
vi.mock("@tanstack/react-devtools", () => ({ TanStackDevtools: () => null }));
vi.mock("@tanstack/react-router-devtools", () => ({
  TanStackRouterDevtoolsPanel: () => null,
}));
vi.mock("@/i18n/detect-language", () => ({ detectLanguage: () => "en" }));

async function serve(
  path: string,
  {
    cookie = true,
    framed = false,
    ...state
  }: Partial<LedgerServer> & { cookie?: boolean; framed?: boolean },
) {
  headers.set("sec-fetch-dest", framed ? "iframe" : "document");
  cookies.clear();
  if (cookie) cookies.set(AUTH_SESSION_COOKIE, "session-token");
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
    request: new Request(`https://beancount.io${path}`),
    createRouter: () => router,
  })(defaultRenderHandler);
  client.stop();
  const { document } = new JSDOM(await response.text()).window;
  return {
    status: response.status,
    to: response.headers.get("Location"),
    frames: response.headers.get("X-Frame-Options"),
    document,
    error: router.state.matches.find(({ error }) => error)?.error,
  };
}

const UNAVAILABLE =
  "The service is temporarily unavailable. Please try again shortly.";

describe.each([
  "/",
  "/auth/welcome",
  "/auth/login/device",
  "/oauth/consent?uid=uid-1&scope=openid",
  "/oauth/identity-consent?uid=uid-1",
  "/oauth/mobile-consent?uid=uid-1&scope=openid",
])("%s, while the server cannot say who is signed in", (path) => {
  it("says so, and offers to try again", async () => {
    const { status, to, frames, document, error } = await serve(path, {
      userDown: true,
    });
    expect({ status, to }).toEqual({ status: 500, to: null });
    expect(document.body.textContent).toContain(UNAVAILABLE);
    expect(document.body.textContent).toContain("Try Again");
    expect(document.querySelector("input")).toBeNull();
    const titles = [...document.querySelectorAll("head title")];
    expect(titles.map((title) => title.textContent)).toEqual(["Error"]);
    if (path !== "/") expect(frames).toBe("DENY");

    // The browser gets no more of the error than this, and says the same.
    expect(getErrorMessageKey(new Error((error as Error).message))).toBe(
      "common.errors.serviceUnavailable",
    );
  });
});

describe.each([
  "/settings/general",
  "/settings/nowhere",
  "/ledger",
  "/ledger-gallery",
  "/ledger/0/income_statement",
])("%s, which only a user may see (w31-routine/732)", (path) => {
  it("says that the server cannot be asked, and offers to try again", async () => {
    const { status, to, document } = await serve(path, { userDown: true });
    expect({ status, to }).toEqual({ status: 500, to: null });
    expect(document.body.textContent).toContain(UNAVAILABLE);
    expect(document.body.textContent).toContain("Try Again");
    const titles = [...document.querySelectorAll("head title")];
    expect(titles.map((title) => title.textContent)).toEqual(["Error"]);
  });

  it("sends nobody to sign in, and back here", async () => {
    expect(await serve(path, { session: null })).toMatchObject({
      status: 307,
      to: `/auth/login?next=${encodeURIComponent(path)}`,
    });
  });
});

describe("the home page", () => {
  it("sends its user on, and anybody else to sign in", async () => {
    expect(await serve("/", {})).toMatchObject({
      status: 307,
      to: "/auth/welcome",
    });
    for (const cookie of [true, false]) {
      expect(await serve("/", { session: null, cookie })).toMatchObject({
        status: 307,
        to: "/auth/login",
      });
    }
  });

  it("answers a health check while the API is down", async () => {
    const check = { cookie: false, session: null, down: true };
    const { status, to } = await serve("/", check);
    expect({ status, to }).toEqual({ status: 307, to: "/auth/login" });
    // A check that follows the redirect.
    expect(await serve(to!, check)).toMatchObject({ status: 200, to: null });
  });

  it("has no user in a frame, whatever cookie the request carries", async () => {
    expect(
      await serve("/", { framed: true, session: null, down: true }),
    ).toMatchObject({ status: 307, to: "/auth/login" });
  });
});
