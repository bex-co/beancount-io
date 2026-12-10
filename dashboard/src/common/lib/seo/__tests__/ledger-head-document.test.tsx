import { act, waitFor } from "@testing-library/react";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { renderToString } from "react-dom/server";
import { hydrateRoot } from "react-dom/client";
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  HeadContent,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { hydrate } from "@tanstack/react-router/ssr/client";
import { describe, expect, it, vi } from "vitest";
import { createLocalization } from "@/i18n/init";
import type { RouterContext } from "@/common/types/router-context";
import NotFoundPage from "@/common/root-route/not-found-page";
import { Route as RootRoute } from "@/routes/__root";
import { Route as CatchAllRoute } from "@/routes/$";
import { Route as LedgerRoute } from "@/routes/ledger.$ledgerOwner.$ledgerName";
import { Route as UnknownLedgerRoute } from "@/routes/ledger.$ledgerOwner.$ledgerName.$";
import { Route as QueryRoute } from "@/routes/ledger.$ledgerOwner.$ledgerName.query";
import { Route as FilesTreeRoute } from "@/routes/ledger.$ledgerOwner.$ledgerName.files.tree.$branch.$";
import { createLedgerHead } from "../ledger-head";

vi.mock("@/common/root-route/error-page", () => ({ default: () => null }));
vi.mock("@/common/root-route/shell-component", () => ({
  ShellComponent: () => null,
}));
vi.mock("@/common/root-route/root-component", () => ({
  RootComponent: () => null,
}));
vi.mock("@/common/server-fn", () => ({
  fetchUserProfile: vi.fn(async () => ({ status: "signed-out" as const })),
  toAuthContext: () => ({
    userProfile: null,
    authStatus: "signed-out" as const,
  }),
}));
vi.mock("@/i18n/detect-language", () => ({ detectLanguage: () => "en" }));
vi.mock("@/common/components/ledger-layout", () => ({ LedgerLayout: Outlet }));
vi.mock("@/features/bql/pages", () => ({
  default: () => <main>Query fixture</main>,
}));

function testRouter(
  missingLedger = false,
  isServer = false,
  initialEntry = "/ledger/open_ledger/stock-example?time=2026",
) {
  const context: RouterContext = {
    localization: createLocalization(),
    client: {
      query: async ({ variables }: { variables: { ledgerId: string } }) => {
        if (missingLedger || variables.ledgerId.endsWith("/zz-missing-qa")) {
          throw new CombinedGraphQLErrors({
            errors: [
              {
                message: "Ledger not found",
                extensions: { code: "NOT_FOUND" },
              },
            ],
          });
        }
        return { data: { getLedger: { fullName: variables.ledgerId } } };
      },
      readQuery: ({ variables }: { variables: { ledgerId: string } }) => ({
        getLedger: {
          name: variables.ledgerId.split("/")[1],
          private: false,
          description: "An authored portfolio example.",
          options: { title: "Stock & ETF Example" },
        },
      }),
    } as unknown as RouterContext["client"],
  };
  const root = createRootRouteWithContext<RouterContext>()({
    head: RootRoute.options.head,
    notFoundComponent: NotFoundPage,
    shellComponent: ({ children }) => (
      <html lang="en">
        <head>
          <HeadContent />
        </head>
        <body>{children}</body>
      </html>
    ),
    component: Outlet,
  });
  const ledger = createRoute({
    ...LedgerRoute.options,
    getParentRoute: () => root,
    path: "/ledger/$ledgerOwner/$ledgerName",
  });
  const overview = createRoute({
    getParentRoute: () => ledger,
    path: "/",
    head: (args) => createLedgerHead(args, "ledgerOverview"),
    component: () => <main>Overview</main>,
  });
  const holdings = createRoute({
    getParentRoute: () => ledger,
    path: "holdings",
    head: (args) => createLedgerHead(args, "ledgerHoldings"),
    component: () => <main>Holdings</main>,
  });
  const query = createRoute({
    ...QueryRoute.options,
    getParentRoute: () => ledger,
    path: "query",
  });
  const files = createRoute({
    getParentRoute: () => ledger,
    path: "files/tree/$branch/$",
    head: FilesTreeRoute.options.head,
    component: () => <main>Directory fixture</main>,
  });
  const unknownLedgerPage = createRoute({
    ...UnknownLedgerRoute.options,
    getParentRoute: () => ledger,
    path: "$",
  });
  const catchAll = createRoute({
    getParentRoute: () => root,
    path: "$",
    loader: CatchAllRoute.options.loader,
    head: CatchAllRoute.options.head,
    component: NotFoundPage,
  });
  const router = createRouter({
    routeTree: root.addChildren([
      ledger.addChildren([overview, holdings, files, query, unknownLedgerPage]),
      catchAll,
    ]),
    context,
    isServer,
    history: createMemoryHistory({
      initialEntries: [initialEntry],
    }),
  });
  // Start sets this on both server and hydrated client, keeping the outer
  // document outside the client-only root Suspense boundary.
  context.getRouteMatch = router.getMatch;
  router.ssr = { manifest: undefined };
  return router;
}

function assertHead(
  doc: Document,
  title: string,
  pathname = "/ledger/open_ledger/stock-example",
) {
  expect(
    [...doc.querySelectorAll("title")].map((node) => node.textContent),
  ).toEqual([title]);
  expect(doc.querySelectorAll('meta[name="description"]')).toHaveLength(1);
  expect(doc.querySelectorAll('meta[property="og:title"]')).toHaveLength(1);
  expect(doc.querySelectorAll('link[rel="canonical"]')).toHaveLength(1);
  expect(doc.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe(
    `https://beancount.io${pathname}`,
  );
  const alternates = [...doc.querySelectorAll('link[rel="alternate"]')];
  expect(alternates.length).toBeGreaterThan(0);
  for (const alternate of alternates) {
    expect(new URL(alternate.getAttribute("href")!).pathname).toBe(pathname);
  }
}

function assertNotFound(doc: Document, pathname: string) {
  expect(
    [...doc.querySelectorAll("title")].map((node) => node.textContent),
  ).toEqual([`Page Not Found — ${pathname}`]);
  expect(doc.querySelectorAll('meta[name="description"]')).toHaveLength(1);
  expect(
    [...doc.querySelectorAll('meta[name="robots"]')].map((node) =>
      node.getAttribute("content"),
    ),
  ).toEqual(["noindex, follow"]);
  expect(
    doc.querySelectorAll('link[rel="canonical"], link[rel="alternate"]'),
  ).toHaveLength(0);
  expect(
    [...doc.querySelectorAll("h1")].map((node) => node.textContent),
  ).toEqual(["404"]);
}

describe("ledger document head ownership", () => {
  it.each(["", "帳簿/給与 明細"])(
    "renders the actual Files tree route head for path %s in the SSR document",
    async (path) => {
      const pathname = `/ledger/open_ledger/stock-example/files/tree/main${path ? `/${path.split("/").map(encodeURIComponent).join("/")}` : ""}`;
      const router = testRouter(false, true, pathname);
      await router.load();
      expect(router.state.matches.at(-1)?.routeId).toBe(
        "/ledger/$ledgerOwner/$ledgerName/files/tree/$branch/$",
      );
      const html = renderToString(<RouterProvider router={router} />);
      const doc = new DOMParser().parseFromString(html, "text/html");
      const title = path
        ? `${path} · Files - stock-example`
        : "Files - stock-example";
      expect(
        Array.from(doc.querySelectorAll("title"), (node) => node.textContent),
      ).toEqual([title]);
      expect(
        doc.querySelector('meta[property="og:title"]')?.getAttribute("content"),
      ).toBe(title);
      expect(
        doc
          .querySelector('meta[name="twitter:title"]')
          ?.getAttribute("content"),
      ).toBe(title);
      expect(
        doc.querySelector('meta[name="robots"]')?.getAttribute("content"),
      ).toBe("noindex, follow");
      expect(
        doc.querySelectorAll('link[rel="canonical"], link[rel="alternate"]'),
      ).toHaveLength(0);
    },
  );

  it("keeps one title and description through SSR, hydration and report/back navigation", async () => {
    const server = testRouter(false, true);
    await server.load();
    expect(server.state.matches.at(-1)?.pathname).toBe(
      "/ledger/open_ledger/stock-example/",
    );
    const html = renderToString(<RouterProvider router={server} />);
    const parsed = new DOMParser().parseFromString(html, "text/html");
    assertHead(parsed, "Stock & ETF Example");
    const original = document.documentElement.innerHTML;
    const originalLang = document.documentElement.lang;
    document.documentElement.lang = "en";
    document.documentElement.innerHTML = parsed.documentElement.innerHTML;
    const client = testRouter();
    await client.load();
    const recoverable = vi.fn();
    let root: ReturnType<typeof hydrateRoot> | undefined;
    try {
      await act(async () => {
        root = hydrateRoot(document, <RouterProvider router={client} />, {
          onRecoverableError: recoverable,
        });
      });
      assertHead(document, "Stock & ETF Example");
      await act(async () => {
        await client.navigate({
          to: "/ledger/$ledgerOwner/$ledgerName/holdings",
          params: { ledgerOwner: "open_ledger", ledgerName: "stock-example" },
        });
      });
      assertHead(
        document,
        "Holdings - stock-example",
        "/ledger/open_ledger/stock-example/holdings",
      );
      await act(async () => {
        client.history.back();
        await client.load();
      });
      assertHead(document, "Stock & ETF Example");
      expect(recoverable).not.toHaveBeenCalled();
    } finally {
      await act(async () => root?.unmount());
      document.documentElement.innerHTML = original;
      document.documentElement.lang = originalLang;
    }
  });

  it.each([
    [true, "/ledger/open_ledger/stock-example?time=2026"],
    [false, "/missing/%E5%B8%B3%20book/%3F%23?lang=en#section"],
  ] as const)(
    "keeps the exact 404 path in one title through SSR, hydration and navigation (%s, %s)",
    async (missingLedger, initialEntry) => {
      const pathname = initialEntry.split(/[?#]/, 1)[0];
      const server = testRouter(missingLedger, true, initialEntry);
      await server.load();
      expect(server.state.statusCode).toBe(404);
      const html = renderToString(<RouterProvider router={server} />);
      const parsed = new DOMParser().parseFromString(html, "text/html");
      assertNotFound(parsed, pathname);
      const original = document.documentElement.innerHTML;
      const originalLang = document.documentElement.lang;
      document.documentElement.lang = "en";
      document.documentElement.innerHTML = parsed.documentElement.innerHTML;
      const client = testRouter(missingLedger, false, initialEntry);
      await client.load();
      const recoverable = vi.fn();
      let root: ReturnType<typeof hydrateRoot> | undefined;
      try {
        await act(async () => {
          root = hydrateRoot(document, <RouterProvider router={client} />, {
            onRecoverableError: recoverable,
          });
        });
        assertNotFound(document, pathname);
        await act(async () => {
          await client.navigate({
            to: "/missing/another%20page?lang=en#section",
          });
        });
        assertNotFound(document, "/missing/another%20page");
        expect(recoverable).not.toHaveBeenCalled();
      } finally {
        await act(async () => root?.unmount());
        document.documentElement.innerHTML = original;
        document.documentElement.lang = originalLang;
      }
    },
  );

  it("keeps a missing ledger Overview at 404 after in-app navigation and route reload", async () => {
    const router = testRouter();
    await router.load();
    const original = document.documentElement.innerHTML;
    const originalLang = document.documentElement.lang;
    let root: ReturnType<typeof hydrateRoot> | undefined;
    try {
      document.documentElement.innerHTML = new DOMParser().parseFromString(
        renderToString(<RouterProvider router={router} />),
        "text/html",
      ).documentElement.innerHTML;
      document.documentElement.lang = "en";
      await act(async () => {
        root = hydrateRoot(document, <RouterProvider router={router} />);
      });
      assertHead(document, "Stock & ETF Example");
      await act(async () => {
        await router.navigate({
          to: "/ledger/$ledgerOwner/$ledgerName",
          params: { ledgerOwner: "open_ledger", ledgerName: "zz-missing-qa" },
        });
        await router.load();
      });
      assertNotFound(document, "/ledger/open_ledger/zz-missing-qa");
    } finally {
      await act(async () => root?.unmount());
      document.documentElement.innerHTML = original;
      document.documentElement.lang = originalLang;
    }
  });

  it("restores the same ledger's metadata after going back from an unknown subpage", async () => {
    const router = testRouter();
    await router.load();
    const original = document.documentElement.innerHTML;
    const originalLang = document.documentElement.lang;
    let root: ReturnType<typeof hydrateRoot> | undefined;
    try {
      document.documentElement.innerHTML = new DOMParser().parseFromString(
        renderToString(<RouterProvider router={router} />),
        "text/html",
      ).documentElement.innerHTML;
      document.documentElement.lang = "en";
      await act(async () => {
        root = hydrateRoot(document, <RouterProvider router={router} />);
      });
      assertHead(document, "Stock & ETF Example");
      const missing = "/ledger/open_ledger/stock-example/zz-nope";
      await act(async () => {
        await router.navigate({ href: missing });
      });
      assertNotFound(document, missing);
      await act(async () => {
        router.history.back();
        await router.load();
      });
      assertHead(document, "Stock & ETF Example");
      expect(document.querySelector('meta[name="robots"]')).toBeNull();
    } finally {
      await act(async () => root?.unmount());
      document.documentElement.innerHTML = original;
      document.documentElement.lang = originalLang;
    }
  });

  it("hydrates a direct request to Query under a missing ledger without replacing the 404", async () => {
    const pathname = "/ledger/open_ledger/zz-missing-qa/query";
    const entry = `${pathname}?query=SELECT+1`;
    const server = testRouter(false, true, entry);
    await server.load();
    expect(server.state.statusCode).toBe(404);
    const parsed = new DOMParser().parseFromString(
      renderToString(<RouterProvider router={server} />),
      "text/html",
    );
    assertNotFound(parsed, pathname);

    const original = document.documentElement.innerHTML;
    const originalLang = document.documentElement.lang;
    const client = testRouter(false, false, entry);
    const recoverable = vi.fn();
    let root: ReturnType<typeof hydrateRoot> | undefined;
    try {
      document.documentElement.lang = "en";
      document.documentElement.innerHTML = parsed.documentElement.innerHTML;
      // Exercise the router's real hydration and its follow-up load for the
      // client-only Query match, with the same fields as Start's bootstrap.
      vi.stubGlobal("$_TSR", {
        router: {
          lastMatchId: server.state.matches.at(-1)?.id,
          matches: server.state.matches.map((match) => ({
            i: match.id,
            s: match.status,
            u: match.updatedAt,
            e: match.error,
            g: match.globalNotFound || undefined,
            ssr: match.ssr,
          })),
        },
      });
      const load = vi.spyOn(client, "load");
      await act(async () => {
        await hydrate(client);
        root = hydrateRoot(document, <RouterProvider router={client} />, {
          onRecoverableError: recoverable,
        });
      });
      await waitFor(() => expect(load).toHaveBeenCalled());
      await act(async () => {
        await load.mock.results[0]?.value;
      });
      assertNotFound(document, pathname);
      expect(recoverable).not.toHaveBeenCalled();
    } finally {
      await act(async () => root?.unmount());
      vi.unstubAllGlobals();
      document.documentElement.innerHTML = original;
      document.documentElement.lang = originalLang;
    }
  });
});
