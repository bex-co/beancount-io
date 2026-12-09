import { MockedProvider } from "@apollo/client/testing/react";
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  HeadContent,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { RouterContext } from "@/common/types/router-context";
import { createLocalization } from "@/i18n/init";
import { Route as RootRoute } from "@/routes/__root";
import { Route as LoginRoute } from "@/routes/auth.login.index";
import { Route as SignUpRoute } from "@/routes/auth.sign-up";
import { Route as ForgotPasswordRoute } from "@/routes/auth.forgot-password";
import { Route as DashboardRoute } from "@/routes/ledger.index";
import { Route as BillingRoute } from "@/routes/settings.billing";

vi.mock("@/common/root-route/not-found-page", () => ({ default: () => null }));
vi.mock("@/common/root-route/error-page", () => ({ default: () => null }));
vi.mock("@/common/root-route/shell-component", () => ({
  ShellComponent: () => null,
}));
vi.mock("@/common/root-route/root-component", () => ({
  RootComponent: () => null,
}));
vi.mock("@/style.css?url", () => ({ default: "/style.css" }));
vi.mock("@/common/hooks/use-hides-billing", () => ({
  useHidesBilling: () => false,
}));
vi.mock(
  "@/features/ledger-list/pages/dashboard-page/components/dashboard-layout",
  () => ({ DashboardLayout: () => null }),
);
vi.mock("@/features/user-settings/pages/general/subscription-section", () => ({
  SubscriptionSection: () => null,
}));

const recovery = `rcv_${"a".repeat(64)}`;
const pages = [
  {
    route: LoginRoute,
    path: "/auth/login",
    titleKey: "seo.login.title",
    descriptionKey: "seo.login.description",
  },
  {
    route: LoginRoute,
    path: "/auth/login",
    titleKey: "seo.login.title",
    descriptionKey: "seo.login.description",
    query: `?recovery=${recovery}`,
    noIndex: true,
  },
  {
    route: SignUpRoute,
    path: "/auth/sign-up",
    titleKey: "seo.signUp.title",
    descriptionKey: "seo.signUp.description",
  },
  {
    route: ForgotPasswordRoute,
    path: "/auth/forgot-password",
    titleKey: "seo.forgotPassword.title",
    descriptionKey: "seo.forgotPassword.description",
  },
  {
    route: DashboardRoute,
    path: "/ledger",
    titleKey: "seo.dashboard.title",
    descriptionKey: "seo.dashboard.description",
    noIndex: true,
  },
  {
    route: BillingRoute,
    path: "/settings/billing",
    titleKey: "userSettings.billing",
    noIndex: true,
  },
];

describe("document metadata for standalone pages", () => {
  it.each(pages)(
    "has a single metadata owner on $path (noindex: $noIndex)",
    async ({ route, path, titleKey, descriptionKey, noIndex, query }) => {
      const localization = createLocalization();
      const context = { localization } as RouterContext;
      const root = createRootRouteWithContext<RouterContext>()({
        head: RootRoute.options.head,
        shellComponent: ({ children }) => (
          <html lang="en">
            <head>
              <HeadContent />
            </head>
            <body>{children}</body>
          </html>
        ),
        component: () => (
          <MockedProvider>
            <Outlet />
          </MockedProvider>
        ),
      });
      const page = createRoute({
        getParentRoute: () => root,
        path: route === LoginRoute ? "/auth/login/" : path,
        head: route.options.head as typeof RootRoute.options.head,
        staticData: route.options.staticData,
        validateSearch:
          route === LoginRoute ? LoginRoute.options.validateSearch : undefined,
        component: route.options.component,
      });
      const router = createRouter({
        context,
        routeTree: root.addChildren([page]),
        history: createMemoryHistory({
          initialEntries: [path + (query ?? "")],
        }),
        isServer: true,
      });
      router.ssr = { manifest: undefined };
      await router.load();
      const html = renderToString(<RouterProvider router={router} />);
      const { head } = new DOMParser().parseFromString(html, "text/html");
      const tags = (selector: string) => [...head.querySelectorAll(selector)];
      expect(tags("title").map((tag) => tag.textContent)).toEqual([
        localization.i18n.t(titleKey),
      ]);
      expect(
        tags('meta[name="description"]').map((tag) =>
          tag.getAttribute("content"),
        ),
      ).toEqual(descriptionKey ? [localization.i18n.t(descriptionKey)] : []);
      expect(
        tags('meta[property="og:locale"]').map((tag) =>
          tag.getAttribute("content"),
        ),
      ).toEqual(["en_US"]);
      expect(
        tags('meta[name="robots"]').map((tag) => tag.getAttribute("content")),
      ).toEqual(noIndex ? ["noindex, follow"] : []);
      expect(tags('link[rel="canonical"]')).toHaveLength(noIndex ? 0 : 1);
      expect(tags('link[rel="alternate"]')).toHaveLength(noIndex ? 0 : 16);
      expect(
        tags('meta[name="referrer"]').map((tag) => tag.getAttribute("content")),
      ).toEqual(query ? ["no-referrer"] : []);
      expect(head.innerHTML).not.toContain(recovery);
    },
  );
});
