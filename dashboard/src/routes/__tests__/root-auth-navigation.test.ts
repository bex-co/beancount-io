import { ApolloClient, ApolloLink, InMemoryCache } from "@apollo/client";
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { of, throwError } from "rxjs";
import { describe, expect, it, vi } from "vitest";
import type { UserProfile } from "@/common/server-fn/user";
import type { RouterContext } from "@/common/types/router-context";
import { GetCurrentUserDocument } from "@/graphql/definitions";
import { createLocalization } from "@/i18n/init";
import { Route as RootRoute } from "@/routes/__root";

vi.mock("@/style.css?url", () => ({ default: "/style.css" }));
vi.mock("@/common/root-route/error-page", () => ({ default: () => null }));
vi.mock("@/common/root-route/not-found-page", () => ({ default: () => null }));
vi.mock("@/common/root-route/shell-component", () => ({
  ShellComponent: () => null,
}));
vi.mock("@/common/root-route/root-component", () => ({
  RootComponent: () => null,
}));

const profile: UserProfile = {
  __typename: "UserProfileResponse",
  id: "u1",
  firstName: "First",
  lastName: null,
  email: "qa@example.test",
  username: "qa",
  locale: "en",
  defaultCurrency: null,
  emailReportStatus: null,
  tier: "GROWTH",
  hasEverSubscribed: false,
  limits: {
    __typename: "UserLimits",
    ledgersUsed: 0,
    ledgersMax: 3,
    collaboratorsPerLedgerMax: 5,
    maxDirectives: 1000,
  },
};

function buildRouter(initialProfile: UserProfile | null) {
  const readProfile = vi.fn(() =>
    of({ data: { userProfile: initialProfile } }),
  );
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(readProfile),
  });
  const root = createRootRouteWithContext<RouterContext>()({
    beforeLoad: RootRoute.options.beforeLoad,
  });
  const overview = createRoute({ getParentRoute: () => root, path: "/" });
  const journal = createRoute({ getParentRoute: () => root, path: "/journal" });
  const report = createRoute({ getParentRoute: () => root, path: "/report" });
  const gallery = createRoute({ getParentRoute: () => root, path: "/gallery" });
  const router = createRouter({
    context: { client, localization: createLocalization() },
    history: createMemoryHistory(),
    isServer: false,
    routeTree: root.addChildren([overview, journal, report, gallery]),
  });
  return { router, client, readProfile };
}

describe("root profile reads during client navigation", () => {
  it.each([
    ["signed in", profile],
    ["signed out", null],
  ])(
    "uses one network read across load, navigation and preload when %s",
    async (_session, initialProfile) => {
      const { router, readProfile } = buildRouter(initialProfile);
      await router.load();
      await router.navigate({ to: "/journal" });
      await router.preloadRoute({ to: "/report" });
      await router.navigate({ to: "/gallery" });
      expect(router.state.location.pathname).toBe("/gallery");
      expect(readProfile).toHaveBeenCalledTimes(1);
      expect(router.state.matches[0].context.userProfile).toEqual(
        initialProfile,
      );
    },
  );

  it("refreshes on entry and uses a subsequent profile cache write on navigation", async () => {
    const { router, client, readProfile } = buildRouter(profile);
    client.writeQuery({
      query: GetCurrentUserDocument,
      data: { userProfile: { ...profile, firstName: "Before entry" } },
    });
    await router.load();
    expect(router.state.matches[0].context.userProfile).toEqual(profile);

    const updatedProfile = { ...profile, firstName: "Changed", tier: "FREE" };
    client.writeQuery({
      query: GetCurrentUserDocument,
      data: { userProfile: updatedProfile },
    });
    await router.navigate({ to: "/journal" });
    expect(router.state.matches[0].context.userProfile).toEqual(updatedProfile);
    expect(readProfile).toHaveBeenCalledTimes(1);
  });

  it("retries after an unavailable identity read without calling it signed-out", async () => {
    const { router, readProfile } = buildRouter(profile);
    readProfile.mockReturnValueOnce(throwError(() => new Error("Unavailable")));
    await router.load();
    expect(router.state.matches[0].context.authStatus).toBe("unavailable");

    await router.navigate({ to: "/journal" });
    expect(router.state.matches[0].context.authStatus).toBe("signed-in");
    expect(readProfile).toHaveBeenCalledTimes(2);
  });
});
