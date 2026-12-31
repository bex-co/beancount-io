/**
 * The failed-renewal banner belongs to a layout, so it is still there on the
 * next page: only the router tells that the reader has left (w31-routine/719).
 */
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useStripeRedirect } from "../use-stripe-redirect";

const PAGE = "https://stripe.invalid/session";
/** What the browser was told to do, and what the next page asked for. */
let events: string[] = [];
let answer: () => Promise<void>;
let router: ReturnType<typeof openBilling>;

function Layout() {
  const { redirect } = useStripeRedirect();
  const createSession = () =>
    new Promise<{ success: boolean; sessionUrl: string }>((done) => {
      answer = () => act(async () => done({ success: true, sessionUrl: PAGE }));
    });
  return (
    <>
      <button onClick={() => void redirect({ createSession, failure: "" })}>
        Update payment method
      </button>
      <Outlet />
    </>
  );
}

function openBilling() {
  const root = createRootRoute({ component: Layout });
  const page = (path: string, loader?: () => Promise<void>) =>
    createRoute({ getParentRoute: () => root, path, loader });
  const created = createRouter({
    history: createMemoryHistory({ initialEntries: ["/before", "/billing"] }),
    routeTree: root.addChildren([
      page("/before"),
      page("/billing"),
      // Never finishes, so the page that asked stays on the screen.
      page("/general", () => {
        events.push("read the next page");
        return new Promise(() => {});
      }),
    ]),
  });
  render(<RouterProvider router={created} />);
  return created;
}
/** Goes on without waiting for the next page. */
const go = (href: string) =>
  act(async () => void router.navigate({ href }).catch(() => {}));

beforeEach(async () => {
  events = [];
  vi.stubGlobal("location", {
    set href(url: string) {
      events.push(url);
    },
  });
  vi.stubGlobal("stop", () => events.push("stop"));
  router = openBilling();
  fireEvent.click(await screen.findByRole("button"));
});
afterEach(() => vi.unstubAllGlobals());

it("does not take away a reader who went to another page meanwhile", async () => {
  await go("/general");
  await answer();
  expect(events).toEqual(["read the next page"]);
});

it("does not take away a reader who went back meanwhile", async () => {
  await act(async () => router.history.back());
  await answer();
  expect(events).toEqual([]);
});

it("stops the browser on its way, before the next page asks for anything", async () => {
  await answer();
  await go("/general");
  expect(events).toEqual([PAGE, "stop", "read the next page"]);
});

it("goes on when only the address of the same page changes", async () => {
  await go("/billing?from=banner");
  await answer();
  await go("/billing");
  expect(events).toEqual([PAGE]);
});

// The router knows late, or never, that the page on the screen is the current
// one: after a page the server rendered it knows none until the first move is
// over, and while a page settles it still names the one before.
async function routerHasFinished(pathname?: string) {
  // Its own answer comes first, or it would replace this one.
  await waitFor(() => expect(router.state.status).toBe("idle"));
  act(() =>
    router.__store.setState((state) => ({
      ...state,
      resolvedLocation: pathname
        ? { ...state.location, pathname, href: pathname }
        : undefined,
    })),
  );
}

it("goes on when only the address changes on a page the server rendered", async () => {
  await routerHasFinished(undefined);
  await go("/billing?from=banner");
  await answer();
  expect(events).toEqual([PAGE]);
});

it("does not take away a reader who went back before the page settled", async () => {
  await routerHasFinished("/before");
  await act(async () => router.history.back());
  await answer();
  expect(events).toEqual([]);
});
