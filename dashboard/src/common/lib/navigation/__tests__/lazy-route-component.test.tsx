import {
  Link,
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { lazyRouteComponent } from "../lazy-route-component";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

describe("route chunk failures", () => {
  it("uses the shared reload guard if an online route import fails before the root mounts", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const reload = vi.fn();
    vi.stubGlobal("location", { ...window.location, reload });
    const missingRoute = (name: string) =>
      lazyRouteComponent(async (): Promise<{ default: () => null }> => {
        throw new TypeError(
          `Failed to fetch dynamically imported module: https://example.test/${name}.js`,
        );
      });

    await missingRoute("budget").preload?.();
    expect(reload).toHaveBeenCalledOnce();
    await missingRoute("files").preload?.();
    expect(reload).toHaveBeenCalledOnce();
  });

  it("shows the connection error inside the layout when a preloaded route fails offline", async () => {
    const connection = vi
      .spyOn(navigator, "onLine", "get")
      .mockReturnValue(false);
    const reload = vi.fn();
    vi.stubGlobal("location", { ...window.location, reload });

    function RootLayout() {
      return (
        <>
          <nav aria-label="Ledger">
            <Link to="/budget">Budget</Link>
          </nav>
          <main>
            <Outlet />
          </main>
        </>
      );
    }
    const root = createRootRoute({ component: RootLayout });
    const journal = createRoute({
      getParentRoute: () => root,
      path: "/",
      component: () => <textarea aria-label="Query" />,
    });
    const budget = createRoute({
      getParentRoute: () => root,
      path: "/budget",
      component: lazyRouteComponent(async () => {
        // The split module would export this component if the import completed.
        if (!navigator.onLine) {
          throw new TypeError(
            "Failed to fetch dynamically imported module: https://example.test/budget.js",
          );
        }
        return { default: () => <h1>Budget</h1> };
      }),
    });
    const router = createRouter({
      routeTree: root.addChildren([journal, budget]),
      history: createMemoryHistory(),
      isServer: false,
      defaultPendingMinMs: 0,
    });
    await router.load();
    render(<RouterProvider router={router} />);
    const user = userEvent.setup();
    const query = screen.getByRole("textbox", { name: "Query" });
    await user.type(query, "select * from accounts");
    await act(() => router.preloadRoute({ to: "/budget" }));
    expect(query).toHaveValue("select * from accounts");
    expect(reload).not.toHaveBeenCalled();

    await user.click(screen.getByRole("link", { name: "Budget" }));
    expect(reload).not.toHaveBeenCalled();
    expect(await screen.findByText(/connection problem/i)).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Ledger" })).toBeVisible();
    const retry = screen.getByRole("button", { name: "Try Again" });
    await user.click(retry);
    expect(reload).not.toHaveBeenCalled();

    connection.mockReturnValue(true);
    await user.click(retry);
    expect(reload).toHaveBeenCalledOnce();
  });
});
