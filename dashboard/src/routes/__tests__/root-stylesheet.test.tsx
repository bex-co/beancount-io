import { resolve } from "node:path";
import { renderToString } from "react-dom/server";
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  HeadContent,
  RouterProvider,
} from "@tanstack/react-router";
import { describe, expect, it, vi } from "vitest";
import { createLocalization } from "@/i18n/init";
import type { RouterContext } from "@/common/types/router-context";
import { Route as RootRoute } from "@/routes/__root";
import { compileAppStylesheet } from "@/test/tailwind";

// Vitest does not build CSS, so `?url` would resolve to "": stand in the
// hashed file name a build emits.
const { APP_CSS_URL } = vi.hoisted(() => ({
  APP_CSS_URL: "/lgassets/style-0a1b2c3d.css",
}));
vi.mock("@/style.css?url", () => ({ default: APP_CSS_URL }));
vi.mock("@/common/root-route/error-page", () => ({ default: () => null }));
vi.mock("@/common/root-route/not-found-page", () => ({ default: () => null }));
vi.mock("@/common/root-route/shell-component", () => ({
  ShellComponent: () => null,
}));
vi.mock("@/common/root-route/root-component", () => ({
  RootComponent: () => null,
}));
vi.mock("@/common/server-fn", () => ({
  fetchUserProfile: vi.fn(async () => ({ status: "signed-out" as const })),
  toAuthContext: () => ({
    userProfile: null,
    authStatus: "signed-out" as const,
  }),
}));

async function serverRenderedDocument() {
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
  });
  const page = createRoute({
    getParentRoute: () => root,
    path: "/",
    component: () => <main>Page content</main>,
  });
  const router = createRouter({
    routeTree: root.addChildren([page]),
    context: {
      localization: createLocalization(),
      client: {} as RouterContext["client"],
    },
    isServer: true,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  router.ssr = { manifest: undefined };
  await router.load();
  const html = renderToString(<RouterProvider router={router} />);
  return new DOMParser().parseFromString(html, "text/html");
}

// The stylesheet is one immutable /lgassets file the browser caches, not a
// copy inlined into every no-cache HTML response (w3-routine/681). Statement print
// rules ride the same file through src/style.css (w4/001).
describe("root stylesheet delivery", () => {
  it("links the app stylesheet from the server-rendered head instead of inlining it", async () => {
    const doc = await serverRenderedDocument();

    const links = [...doc.querySelectorAll('link[rel="stylesheet"]')];
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      APP_CSS_URL,
    ]);
    // In <head>, so it blocks first paint: server HTML never shows unstyled.
    expect(links[0].parentElement).toBe(doc.head);
    expect(doc.querySelectorAll("style")).toHaveLength(0);
    expect(doc.body.textContent).toContain("Page content");
  });

  it("takes class names from src/ only, so the server links the file the client build emits", async () => {
    // The server and client builds each compile src/style.css, and the server
    // links its own result's file name. Scanning the whole package let the
    // server build read the client build's .output/ where no .gitignore hid
    // it (the Docker context), so production linked a stylesheet that was
    // never emitted (w5/1467). scripts/check-linked-assets.mjs catches the
    // mismatch after a build; this pins the cause.
    const { root } = await compileAppStylesheet();
    // null would be the unpinned whole-package scan.
    expect(root && root !== "none" && resolve(root.base, root.pattern)).toBe(
      resolve("src"),
    );
  });
});
