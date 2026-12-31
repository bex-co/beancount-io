/**
 * A page that the server rendered without knowing who is signed in asks by
 * itself in the browser, where no read has failed yet (w31-routine/710). The
 * real root route, session link and check run here.
 */
import { ApolloClient, ApolloLink, InMemoryCache } from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createSessionLink } from "@/common/apollo/links/session-link";
import { Authenticated } from "@/common/components/authenticated";
import { toAuthContext } from "@/common/server-fn/user";
import type { RouterContext } from "@/common/types/router-context";
import { createLocalization } from "@/i18n/init";
import { Route as RootRoute } from "@/routes/__root";
import { createLedgerServer } from "@/test/ledger-server";
import { SignedInUserCheck } from "..";

vi.mock("@/style.css?url", () => ({ default: "/style.css" }));

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it.each([
  ["alice", "User menu"],
  [null, "Log In"],
] as const)("shows the answer without a reload: %s", async (session, shown) => {
  const { server, link } = createLedgerServer();
  server.session = session;
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: ApolloLink.from([createSessionLink(vi.fn()), link]),
  });
  const beforeLoad = RootRoute.options.beforeLoad!;
  let served = true;
  const router = createRouter({
    routeTree: createRootRouteWithContext<RouterContext>()({
      beforeLoad: (context) =>
        served
          ? toAuthContext({ status: "unavailable", error: new Error("502") })
          : beforeLoad(context as Parameters<typeof beforeLoad>[0]),
      component: () => (
        <>
          <Authenticated fallback="Log In">User menu</Authenticated>
          <SignedInUserCheck />
        </>
      ),
    }),
    context: { client, localization: createLocalization() },
    isServer: false,
    history: createMemoryHistory(),
  });
  await router.load();
  render(
    <ApolloProvider client={client}>
      <RouterProvider router={router} />
    </ApolloProvider>,
  );
  await act(() => vi.advanceTimersByTimeAsync(100));
  // Not while the page may still hydrate.
  expect(server.requests).toEqual([]);
  expect(screen.queryByText(/User menu|Log In/)).toBeNull();

  served = false;
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(server.requests).toEqual(["GetCurrentUser"]);
  expect(screen.getByText(shown)).toBeVisible();
  client.stop();
});
