// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  createRequestHandler,
  defaultStreamHandler,
} from "@tanstack/react-router/ssr/server";

// The server entry, the production router and the real route tree answer, with
// a backend that returns nothing. Only the Start handler, which needs the Start
// build, is replaced: it renders the router the way Start does.

const start = vi.hoisted(() => ({
  fetch: vi.fn<(request: Request) => Promise<Response>>(),
}));

vi.mock("@tanstack/react-start/server-entry", () => ({
  createServerEntry: (entry: unknown) => entry,
  default: start,
}));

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

// Outside the Start build, createIsomorphicFn is a stub that returns nothing.
vi.mock("@/i18n/detect-language", () => ({ detectLanguage: () => "en" }));

import server from "@/server";
import { getRouter } from "@/router";

async function serve(path: string) {
  start.fetch.mockImplementation((request) =>
    createRequestHandler({
      request,
      createRouter: () => {
        const router = getRouter();
        router.update({ isServer: true });
        return router;
      },
    })(defaultStreamHandler),
  );
  const response = await server.fetch(
    new Request(new URL(path, "https://beancount.io")),
  );
  return { response, body: await response.text() };
}

describe("the referrer policy of a served page", () => {
  it.each([
    "/auth/callback?oneTimeToken=once&next=%2Fpricing",
    "/Auth/Callback?oneTimeToken=once",
    "/auth/reset-password?token=once",
  ])("%s never sends its address on", async (path) => {
    const { response } = await serve(path);
    expect(response.status).toBe(200);
    expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
  });

  it("stays the browser's default elsewhere", async () => {
    const { response } = await serve("/auth/forgot-password");
    expect(response.status).toBe(200);
    expect(response.headers.get("Referrer-Policy")).toBeNull();
  });
});
