import type { ReactNode } from "react";
import { render } from "@testing-library/react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  retainSearchParams,
  RouterContextProvider,
  RouterProvider,
} from "@tanstack/react-router";

function createLedgerNavigationRouter(
  content: ReactNode,
  source: string,
  search: string,
) {
  const root = createRootRoute({ component: Outlet });
  const ledger = createRoute({
    getParentRoute: () => root,
    path: "/ledger/$ledgerOwner/$ledgerName",
    search: {
      middlewares: [retainSearchParams(["account", "filter", "time"])],
    },
    component: Outlet,
  });
  const sourceRoute = createRoute({
    getParentRoute: () => ledger,
    path: source,
    component: () => content,
  });
  const destinations = [
    "journal",
    "errors",
    "account/$accountName",
    "entry/$entryHash",
    "files/tree/$branch/$",
    "files/blob/$branch/$",
  ]
    .filter((path) => path !== source)
    .map((path) => createRoute({ getParentRoute: () => ledger, path }));
  return createRouter({
    routeTree: root.addChildren([
      ledger.addChildren([sourceRoute, ...destinations]),
    ]),
    history: createMemoryHistory({
      initialEntries: [`/ledger/alice/books/${source}${search}`],
    }),
    isServer: false,
  });
}

/** Renders a navigation control inside a ledger with the real shared search middleware. */
export async function renderLedgerNavigation(
  content: ReactNode,
  source = "accounts",
  search = "",
) {
  const router = createLedgerNavigationRouter(content, source, search);
  await router.load();
  return { ...render(<RouterProvider router={router} />), router };
}

/** Supplies route context to component tests that exercise their own rerenders. */
export function renderWithLedgerNavigation(content: ReactNode) {
  const router = createLedgerNavigationRouter(null, "journal", "");
  return render(content, {
    wrapper: ({ children }) => (
      <RouterContextProvider router={router}>{children}</RouterContextProvider>
    ),
  });
}
