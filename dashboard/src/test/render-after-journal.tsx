import type { ReactNode } from "react";
import { act, cleanup, render } from "@testing-library/react";
import {
  createBrowserHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { onTestFinished } from "vitest";

/**
 * Opens `url` one Back step after Journal, in a real router on the browser's
 * own history, so a test can press Back and raise `beforeunload` the way a
 * reader's browser does (w5/1166, w3-routine/675). Journal and the Files tree render
 * their names as headings, for a test to see where a departure landed.
 */
export async function renderAfterJournal(
  page: {
    path: string;
    component: () => ReactNode;
    validateSearch?: (search: Record<string, unknown>) => object;
  },
  url: string,
  wrap: (router: ReactNode) => ReactNode = (router) => router,
) {
  window.history.replaceState(null, "", "/ledger/alice/books/journal");
  const history = createBrowserHistory();
  const root = createRootRoute({ component: Outlet });
  const destinations = [
    { path: "/ledger/$ledgerOwner/$ledgerName/journal", name: "Journal" },
    {
      path: "/ledger/$ledgerOwner/$ledgerName/files/tree/$branch/$",
      name: "Files",
    },
  ].map(({ path, name }) =>
    createRoute({
      getParentRoute: () => root,
      path,
      component: () => <h1>{name}</h1>,
    }),
  );
  const router = createRouter({
    history,
    routeTree: root.addChildren([
      ...destinations,
      createRoute({ getParentRoute: () => root, ...page }),
    ]),
  });
  onTestFinished(() => {
    cleanup();
    history.destroy();
    window.history.replaceState(null, "", "/");
  });
  await router.load();
  render(wrap(<RouterProvider router={router} />));
  await act(async () => history.push(url));
  return router;
}

/** Whether the browser would ask before a reload or a document exit now. */
export function reloadIsWarned() {
  const unload = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(unload);
  return unload.defaultPrevented;
}

/** The browser's Back button. */
export function pressBack() {
  act(() => window.history.back());
}
