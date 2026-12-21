// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  createRequestHandler,
  defaultRenderHandler,
} from "@tanstack/react-router/ssr/server";
import { Route as ConsentRoute } from "@/routes/oauth.consent";
import { Route as IdentityConsentRoute } from "@/routes/oauth.identity-consent";
import { Route as MobileConsentRoute } from "@/routes/oauth.mobile-consent";

// The production router and SSR boundary, with fixture routes standing in for
// the consent page's backend reads: one route declares the consent pages'
// headers and one plays a public ledger page.
vi.mock("@/routeTree.gen", async () => {
  const { createElement } = await import("react");
  const { createRootRoute, createRoute, Outlet } = await vi.importActual<
    typeof import("@tanstack/react-router")
  >("@tanstack/react-router");
  const { denyFramingHeaders: headers } = await vi.importActual<
    typeof import("@/common/lib/http/frame-headers")
  >("@/common/lib/http/frame-headers");
  const root = createRootRoute({
    component: () =>
      createElement(
        "html",
        null,
        createElement("body", null, createElement(Outlet)),
      ),
  });
  const page = () => createElement("p", null, "Fixture route loaded");
  return {
    routeTree: root.addChildren([
      createRoute({
        getParentRoute: () => root,
        path: "/oauth/consent",
        headers,
        component: page,
      }),
      createRoute({
        getParentRoute: () => root,
        path: "/ledger/$ledgerOwner/$ledgerName",
        component: page,
      }),
    ]),
  };
});

vi.mock("@/common/apollo/client", async () => {
  const { ApolloClient, ApolloLink, InMemoryCache } =
    await vi.importActual<typeof import("@apollo/client")>("@apollo/client");
  return {
    getClient: () =>
      new ApolloClient({
        ssrMode: true,
        link: ApolloLink.empty(),
        cache: new InMemoryCache(),
      }),
  };
});

const { getRouter } = await import("@/router");

async function serve(path: string) {
  return createRequestHandler({
    request: new Request(new URL(path, "https://beancount.io")),
    createRouter: () => {
      const router = getRouter();
      router.update({ isServer: true });
      return router;
    },
  })(defaultRenderHandler);
}

describe("framing of the OAuth consent pages", () => {
  it.each([
    ["/oauth/consent", ConsentRoute],
    ["/oauth/identity-consent", IdentityConsentRoute],
    ["/oauth/mobile-consent", MobileConsentRoute],
  ])("%s forbids every page from framing it", async (_, route) => {
    expect(await route.options.headers?.({} as never)).toEqual({
      "Content-Security-Policy": "frame-ancestors 'none'",
      "X-Frame-Options": "DENY",
    });
  });

  it.each(["/oauth/consent?uid=abc", "/OAuth/Consent?uid=abc"])(
    "the page at %s is served with both headers",
    async (path) => {
      const response = await serve(path);
      expect(await response.text()).toContain("Fixture route loaded");
      expect(response.headers.get("Content-Security-Policy")).toBe(
        "frame-ancestors 'none'",
      );
      expect(response.headers.get("X-Frame-Options")).toBe("DENY");
    },
  );

  it("leaves a public ledger page embeddable", async () => {
    const response = await serve("/ledger/open_ledger/example");
    expect(await response.text()).toContain("Fixture route loaded");
    expect(response.headers.get("X-Frame-Options")).toBeNull();
    expect(response.headers.get("Content-Security-Policy")).toBeNull();
  });
});
