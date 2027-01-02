// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  createRequestHandler,
  defaultStreamHandler,
} from "@tanstack/react-router/ssr/server";

// The server entry, the production router and the real document shell (theme
// script, analytics, head, router scripts) render a fixture page, so every
// script a page starts with is in the markup. Only the Start handler, which
// needs the Start build, is replaced: it renders the router the way Start does.

const start = vi.hoisted(() => ({
  fetch: vi.fn<(request: Request) => Promise<Response>>(),
}));

vi.mock("@tanstack/react-start/server-entry", () => ({
  createServerEntry: (entry: unknown) => entry,
  default: start,
}));

vi.mock("@/routeTree.gen", async () => {
  const { createElement } = await import("react");
  const { createRootRoute, createRoute, Outlet } = await vi.importActual<
    typeof import("@tanstack/react-router")
  >("@tanstack/react-router");
  const { ShellComponent } =
    await import("@/common/root-route/shell-component");
  const root = createRootRoute({
    shellComponent: ShellComponent,
    component: () => createElement(Outlet),
  });
  return {
    routeTree: root.addChildren([
      createRoute({
        getParentRoute: () => root,
        path: "/",
        component: () => createElement("p", null, "Fixture page"),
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

// Outside the Start build, createIsomorphicFn is a stub that returns nothing;
// the server side is what a server render calls.
vi.mock("@/common/lib/http/request-nonce", async () => ({
  getRequestNonce: (await import("@/common/lib/http/request-nonce.server"))
    .getRequestNonceOnServer,
}));

import server from "@/server";
import { getRouter } from "@/router";

const origin = "https://beancount.io";

function renderPage(request: Request): Promise<Response> {
  return createRequestHandler({
    request,
    createRouter: () => {
      const router = getRouter();
      router.update({ isServer: true });
      return router;
    },
    // Start's client entry, as the build manifest lists it.
    getRouterManifest: () => ({
      routes: {
        __root__: {
          preloads: ["/lgassets/main-HASH.js"],
          assets: [
            {
              tag: "script",
              attrs: { type: "module", async: true },
              children: 'import("/lgassets/main-HASH.js")',
            },
          ],
        },
      },
    }),
  })(defaultStreamHandler);
}

async function serve(path: string) {
  start.fetch.mockImplementation(renderPage);
  const response = await server.fetch(new Request(new URL(path, origin)));
  return { response, body: await response.text() };
}

function nonceOf(attributes: string): string | undefined {
  const match = /\snonce=(?:"([^"]*)"|'([^']*)')/.exec(attributes);
  return match ? (match[1] ?? match[2]) : undefined;
}

/**
 * The page's scripts that a browser runs. An empty inline script never runs,
 * so no policy checks it (the router renders one as a render marker).
 */
function scripts(body: string): { attributes: string; text: string }[] {
  return [...body.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)]
    .map(([, attributes, text]) => ({ attributes, text }))
    .filter(({ attributes, text }) => / src=/.test(attributes) || text !== "");
}

function policyNonce(response: Response): string | undefined {
  return /'nonce-([^']+)'/.exec(
    response.headers.get("Content-Security-Policy-Report-Only") ?? "",
  )?.[1];
}

describe("a server-rendered page's script nonce", () => {
  it("puts the policy's nonce on every script the page starts with", async () => {
    const { response, body } = await serve("/");
    expect(body).toContain("Fixture page");
    const nonce = policyNonce(response);
    expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/);

    const all = scripts(body);
    // The theme script, both analytics scripts, the router's state and its
    // client entry: each has to run, so each must carry the nonce.
    expect(all.some(({ text }) => text.includes("vite-ui-theme"))).toBe(true);
    expect(all.some(({ attributes }) => attributes.includes("gtag/js"))).toBe(
      true,
    );
    expect(all.some(({ text }) => text.includes('gtag("config"'))).toBe(true);
    expect(all.some(({ text }) => text.includes("$_TSR"))).toBe(true);
    expect(all.some(({ text }) => text.includes("main-HASH.js"))).toBe(true);
    for (const { attributes, text } of all) {
      expect(
        nonceOf(attributes),
        `<script${attributes}>${text.slice(0, 60)}`,
      ).toBe(nonce);
    }
    // The browser's router reads the nonce back from here when it hydrates.
    expect(body).toContain(`<meta property="csp-nonce" content="${nonce}"/>`);
    expect(body).toContain(
      `<link rel="modulepreload" href="/lgassets/main-HASH.js" nonce="${nonce}"/>`,
    );
  });

  it("is new for every request", async () => {
    const first = await serve("/");
    const second = await serve("/");
    const firstNonce = policyNonce(first.response);
    const secondNonce = policyNonce(second.response);
    expect(firstNonce).toBeDefined();
    expect(secondNonce).toBeDefined();
    expect(secondNonce).not.toBe(firstNonce);
    expect(first.body).not.toContain(secondNonce);
    expect(nonceOf(scripts(second.body)[0].attributes)).toBe(secondNonce);
  });

  it("is not sent with data the server answers", async () => {
    start.fetch.mockResolvedValue(Response.json({ result: "ok" }));
    const response = await server.fetch(
      new Request(new URL("/_serverFn/abc", origin), { method: "POST" }),
    );
    expect(response.headers.has("Content-Security-Policy-Report-Only")).toBe(
      false,
    );
  });
});
