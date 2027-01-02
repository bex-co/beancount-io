// @vitest-environment node
/**
 * A page that the server could not load says so from the first byte, in the
 * reader's language, with a title and a way to try again. The router's default
 * sees to it, so that a new route has it too (w31-routine/739). The app's own
 * router and routes run here; only the network answers are scripted.
 */
import { ApolloClient, type ApolloLink, InMemoryCache } from "@apollo/client";
import { CombinedGraphQLErrors, ServerError } from "@apollo/client/errors";
import {
  createRequestHandler,
  defaultRenderHandler,
} from "@tanstack/react-router/ssr/server";
import { JSDOM } from "jsdom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SUPPORTED_LANGUAGES, type SupportedLanguage } from "@/i18n/config";
import { createLocalization } from "@/i18n/init";
import { getRouter } from "@/router";
import { createLedgerServer, type LedgerServer } from "@/test/ledger-server";

const boundary = vi.hoisted(() => ({
  getClient: vi.fn(),
  detectLanguage: vi.fn(() => "en"),
}));

vi.unmock("@/common/hooks/use-translations");
vi.unmock("react-i18next");
vi.mock("@/style.css?url", () => ({ default: "/style.css" }));
vi.mock("@/common/apollo/client", () => ({ getClient: boundary.getClient }));
vi.mock("@/common/lib/http/request-nonce", () => ({
  getRequestNonce: () => undefined,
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
vi.mock("@/i18n/detect-language", () => ({
  detectLanguage: boundary.detectLanguage,
}));

let server: LedgerServer;
let link: ApolloLink;
/** The router of the last request. */
let router: ReturnType<typeof getRouter>;

beforeEach(() => {
  ({ server, link } = createLedgerServer());
});

async function serve(path: string) {
  const client = new ApolloClient({
    ssrMode: true,
    cache: new InMemoryCache(),
    link,
  });
  boundary.getClient.mockReturnValue(client);
  router = getRouter();
  router.update({ isServer: true });
  const response = await createRequestHandler({
    request: new Request(`https://beancount.io${path}`),
    createRouter: () => router,
  })(defaultRenderHandler);
  client.stop();
  const { document } = new JSDOM(await response.text()).window;
  const all = (selector: string) => [...document.querySelectorAll(selector)];
  // The router's own data, which carries the time of each load.
  all("script").forEach((script) => script.remove());
  return {
    status: response.status,
    to: response.headers.get("Location"),
    titles: all("title").map((title) => title.textContent),
    robots: [
      ...new Set(
        all("meta[name=robots]").map((meta) => meta.getAttribute("content")),
      ),
    ],
    canonical: all("link[rel=canonical]").length,
    text: document.body.textContent,
    inLedger: all("[data-ledger-layout] h1").length === 1,
    badge: document.querySelector("main span")?.textContent,
  };
}

const NO_ANSWER =
  "Connection problem. Please check your internet connection and try again.";
const FAILED = {
  status: 500,
  to: null,
  titles: ["Error"],
  robots: ["noindex, follow"],
  canonical: 0,
};

const LEDGER = "/ledger/alice/books";
const LINKS = [
  ["GetLedgerAccounts", `${LEDGER}/account/Assets:Cash`],
  ["GetLedgerEntryContext", `${LEDGER}/entry/hash`],
  ["GetCommitDetails", `${LEDGER}/commit/one`],
  ["GetPullRequestDetails", `${LEDGER}/pull/7`],
  ["GetLedgerFile", `${LEDGER}/files/blob/main/main.bean`],
  ["GetLedgerAssetDownloadUrl", "/ledger_assets/1/static/receipt.pdf"],
];

describe.each(LINKS)("while %s is not answered", (operation, path) => {
  beforeEach(() => {
    server.lost = [operation];
  });

  it(`${path} says so, within the ledger that could be read`, async () => {
    const page = await serve(path);
    expect(page).toMatchObject(FAILED);
    expect(page.inLedger).toBe(path.startsWith(LEDGER));
    expect(page.text).toContain(NO_ANSWER);
    expect(page.text).toContain("Try Again");
  });

  it("gives the browser the words as well", async () => {
    await serve(path);
    expect(await router.options.dehydrate!()).toMatchObject({
      errorKey: "common.errors.network",
    });
  });
});

it("says so in the reader's language", async () => {
  boundary.detectLanguage.mockReturnValueOnce("de");
  server.lost = ["GetLedgerEntryContext"];
  const page = await serve(`${LEDGER}/entry/hash`);
  expect(page).toMatchObject({ status: 500, titles: ["Fehler"] });
  expect(page.text).toContain("Erneut versuchen");
});

it("tells a reader without access nothing more than in quieter times", async () => {
  Object.assign(server, { public: false, session: null });
  server.lost = ["GetLedgerEntryContext"];
  expect(await serve(`${LEDGER}/entry/hash`)).toMatchObject({
    status: 307,
    to: `/auth/login?next=${encodeURIComponent(`${LEDGER}/entry/hash`)}`,
  });
});

describe("while the ledger itself cannot be read (w31-routine/749)", () => {
  const refusal = (code: string) =>
    new CombinedGraphQLErrors({
      errors: [{ message: "Synthetic refusal", extensions: { code } }],
    });
  const badGateway = () =>
    new ServerError("Response not successful: Received status code 502", {
      response: new Response(null, { status: 502 }),
      bodyText: "Bad gateway",
    });
  beforeEach(() => {
    server.lost = ["GetLedger"];
  });

  it.each([
    ["the ledger service is down", () => refusal("SERVICE_UNAVAILABLE")],
    ["a proxy answers for the API", badGateway],
    ["the API cannot be reached", () => new TypeError("fetch failed")],
  ])("says that the service is unavailable when %s", async (_, failure) => {
    server.failure = failure;
    const page = await serve(LEDGER);
    expect(page).toMatchObject({ ...FAILED, badge: "Error", inLedger: false });
    expect(page.text).toContain(
      "The service is temporarily unavailable. Please try again shortly.",
    );
    expect(page.text).toContain("Try Again");
    expect(page.text).not.toMatch(/unexpected|internet connection/);
    expect(await router.options.dehydrate!()).toMatchObject({
      errorKey: "common.errors.serviceUnavailable",
    });
  });

  it.each<SupportedLanguage>([...SUPPORTED_LANGUAGES])(
    "says so in %s",
    async (language) => {
      const localization = createLocalization();
      await localization.changeLanguage(language);
      const { t } = localization.i18n;
      boundary.detectLanguage.mockReturnValueOnce(language);
      server.failure = badGateway;
      const page = await serve(LEDGER);
      expect(page).toMatchObject({
        status: 500,
        titles: [t("seo.error.title")],
        badge: t("common.error"),
      });
      expect(page.text).toContain(t("common.errors.serviceUnavailable"));
      expect(page.text).toContain(t("common.tryAgain"));
    },
  );

  it("answers for a ledger that the reader may not see as for none", async () => {
    server.failure = () => refusal("NOT_FOUND");
    const missing = await serve(LEDGER);
    expect(missing).toMatchObject({ status: 404, robots: ["noindex, follow"] });
    expect(missing.text).not.toMatch(/unavailable/);
    server.failure = () => refusal("FORBIDDEN");
    expect(await serve(LEDGER)).toEqual(missing);
  });
});

describe("a route without an error page of its own", () => {
  const params: Record<string, string> = {
    $ledgerOwner: "alice",
    $ledgerName: "books",
    $username: "alice",
    $branch: "main",
  };
  boundary.getClient.mockReturnValue({});
  // The server leaves a route with `ssr: false` to the browser, and answers
  // one without a page itself.
  const routes = Object.values(getRouter().routesById).filter(
    ({ options }) =>
      !options.errorComponent &&
      options.ssr !== false &&
      (options.component || options.beforeLoad || options.loader),
  );

  it.each(routes.map((route) => [route.id, route] as const))(
    "%s",
    async (_id, { fullPath, options }) => {
      const { beforeLoad } = options;
      options.beforeLoad = () => {
        throw new Error("Synthetic failure");
      };
      try {
        const path = fullPath
          .split("/")
          .map((part) => params[part] ?? part.replace(/^\$.*/, "x"))
          .join("/")
          .replace(/(?<=.)\/$/, "");
        let page = await serve(path);
        // To the same page, with its search written out.
        if (page.to?.startsWith(`${path}?`)) page = await serve(page.to);
        expect(page).toMatchObject(FAILED);
        expect(page.text).toContain("We encountered an unexpected error.");
        expect(page.text).toContain("Try Again");
      } finally {
        options.beforeLoad = beforeLoad;
      }
    },
  );
});
