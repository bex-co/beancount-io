/**
 * What a route without an error page of its own does in the browser when it
 * cannot be loaded (w31-routine/739). The real router runs the loads; only
 * their answers are given by hand.
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  notFound,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ErrorBoundary } from "@/common/components/error-boundary";
import LoadErrorPage from "../load-error-page";

type Load = PromiseWithResolvers<void>;

let loads: Load[];

beforeEach(() => {
  loads = [];
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const settle = (ms = 100) => act(() => vi.advanceTimersByTimeAsync(ms));
const tryAgain = () => screen.getByRole("button", { name: "Try Again" });
const press = (button: HTMLElement) => act(async () => button.click());

/** Opens /entry within a frame that has a boundary, as the ledger has. */
async function open({
  Page = () => <h1>The entry</h1>,
  failure = new TypeError("Failed to fetch"),
  validateSearch = () => ({}),
}: {
  Page?: () => React.ReactNode;
  failure?: Error;
  validateSearch?: () => object;
} = {}) {
  const root = createRootRoute({
    component: () => (
      <ErrorBoundary>
        <Outlet />
      </ErrorBoundary>
    ),
    notFoundComponent: () => <h1>Not here</h1>,
  });
  const entry = createRoute({
    getParentRoute: () => root,
    path: "/entry",
    validateSearch,
    loader: () => {
      const load = Promise.withResolvers<void>();
      loads.push(load);
      return load.promise;
    },
    component: Page,
  });
  const other = createRoute({
    getParentRoute: () => root,
    path: "/other",
    component: () => <h1>Another page</h1>,
  });
  const router = createRouter({
    routeTree: root.addChildren([entry, other]),
    history: createMemoryHistory({ initialEntries: ["/entry"] }),
    defaultErrorComponent: LoadErrorPage,
  });
  render(<RouterProvider router={router} />);
  await settle();
  loads[0]?.reject(failure);
  await settle();
  return router;
}

describe("while it waits for the server", () => {
  it("asks every half minute, and stays as the reader has it", async () => {
    await open();
    expect(document.body).toHaveFocus();
    const button = tryAgain();
    const details = document.querySelector("details")!;
    details.open = true;
    button.focus();

    await settle(31_000);
    expect(loads).toHaveLength(2);
    loads[1].reject(new TypeError("Failed to fetch"));
    await settle();
    expect(tryAgain()).toBe(button);
    expect(button).toHaveFocus();
    expect(document.querySelector("details")).toBe(details);

    await settle(30_000);
    expect(loads).toHaveLength(3);
    loads[2].resolve();
    await settle();
    // The router loads the page that now has an answer.
    loads[3].resolve();
    await settle();
    expect(screen.getByRole("heading")).toHaveTextContent("The entry");
    await settle(60_000);
    expect(loads).toHaveLength(4);
  });

  it("goes on to the page that says it is not there", async () => {
    await open();
    await settle(31_000);
    loads[1].reject(notFound() as never);
    await settle();
    loads[2].reject(notFound() as never);
    await settle();
    expect(screen.getByRole("heading")).toHaveTextContent("Not here");
  });

  it("leaves the page alone that the reader went to meanwhile", async () => {
    const router = await open();
    await settle(31_000);
    await act(() => router.navigate({ to: "/other" }));
    await settle();
    const invalidate = vi.spyOn(router, "invalidate");
    loads[1].resolve();
    await settle(60_000);
    expect(screen.getByRole("heading")).toHaveTextContent("Another page");
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("does not ask about an address that it cannot read", async () => {
    await open({
      validateSearch: () => {
        throw new Error("Unreadable search");
      },
    });
    const button = tryAgain();
    await settle(61_000);
    expect(tryAgain()).toBe(button);
    expect(loads).toHaveLength(0);
  });
});

describe("Try Again", () => {
  it("makes one attempt at a time, and has the focus after one that fails", async () => {
    await open();
    tryAgain().focus();
    await press(tryAgain());
    expect(tryAgain()).toHaveAttribute("aria-busy", "true");
    fireEvent.click(tryAgain());
    await settle();
    expect(loads).toHaveLength(2);

    loads[1].reject(new TypeError("Failed to fetch"));
    await settle();
    expect(tryAgain()).toBeEnabled();
    expect(tryAgain()).toHaveFocus();

    await press(tryAgain());
    loads[2].resolve();
    await settle();
    expect(screen.getByRole("heading")).toHaveTextContent("The entry");
    expect(loads).toHaveLength(3);
  });

  it("leaves the focus where the reader has moved it", async () => {
    await open();
    await press(tryAgain());
    const home = screen.getByRole("link", { name: "Go Home" });
    const elsewhere = document.body.appendChild(
      document.createElement("button"),
    );
    elsewhere.focus();
    loads[1].reject(new TypeError("Failed to fetch"));
    await settle();
    expect(home).not.toBeInTheDocument();
    expect(elsewhere).toHaveFocus();
    elsewhere.remove();
  });
});

describe("the boundary around the page still gets", () => {
  const section = /^This section couldn't be displayed/;

  it("a page that fails while it is drawn", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failing = vi.fn((): React.ReactNode => {
      throw new Error("Synthetic fault");
    });
    const router = await open();
    router.routesByPath["/other"].options.component = failing;
    await act(() => router.navigate({ to: "/other" }));
    await settle();
    expect(failing).toHaveBeenCalled();
    expect(screen.getByText(section)).toBeVisible();
    expect(screen.queryByRole("link", { name: "Go Home" })).toBeNull();
  });

  it("code that a deploy has replaced, which only a reload brings", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await open({
      failure: new TypeError("Failed to fetch dynamically imported module: x"),
    });
    expect(screen.getByRole("button", { name: "Reload page" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Try Again" })).toBeNull();
  });
});
