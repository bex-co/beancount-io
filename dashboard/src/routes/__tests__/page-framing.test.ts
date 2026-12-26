// @vitest-environment node
import { createRouter } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";
import { routeTree } from "@/routeTree.gen";

/**
 * Which pages another site may show in a frame, decided by the real route
 * tree. A page's response carries the `headers` of every route it matches,
 * merged parent first, so a layout's framing policy reaches every page below
 * it. `consent-framing.test.tsx` shows those headers reaching the response.
 */
const router = createRouter({ routeTree, isServer: true });

async function framingHeadersOf(path: string) {
  const { foundRoute, matchedRoutes } = router.getMatchedRoutes(path);
  // A path that fell through to the root's not-found page proves nothing.
  expect(foundRoute?.id, path).not.toBe("__root__");
  const headers = new Headers();
  for (const route of matchedRoutes) {
    const own = await route.options.headers?.({} as never);
    for (const [name, value] of Object.entries(own ?? {})) {
      headers.set(name, value);
    }
  }
  return {
    csp: headers.get("Content-Security-Policy"),
    xfo: headers.get("X-Frame-Options"),
  };
}

describe("pages no other site may frame", () => {
  it.each([
    "/auth/login",
    "/auth/login/device",
    "/auth/sign-up",
    "/auth/forgot-password",
    "/auth/reset-password",
    "/settings",
    "/settings/general",
    "/settings/billing",
    "/settings/api-keys",
    "/settings/ssh-keys",
    "/settings/danger-zone",
    "/settings/no-such-section",
    "/ledger/open_ledger/example/settings",
    "/oauth/consent",
    "/oauth/identity-consent",
    "/oauth/mobile-consent",
  ])("%s forbids every page from framing it", async (path) => {
    expect(await framingHeadersOf(path)).toEqual({
      csp: "frame-ancestors 'none'",
      xfo: "DENY",
    });
  });
});

describe("pages owners embed", () => {
  it.each([
    "/ledger/open_ledger/example",
    "/ledger/open_ledger/example/journal",
    "/ledger/open_ledger/example/balance-sheet",
    "/ledger/open_ledger/example/accounts",
  ])("%s stays embeddable", async (path) => {
    expect(await framingHeadersOf(path)).toEqual({ csp: null, xfo: null });
  });
});
