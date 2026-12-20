import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/config/config.server", () => ({
  serverConfig: { apiUrl: "http://backend-v2:4104/api-gateway/" },
}));

const { getBackendBase, proxyOauthInteractionLogin } =
  await import("../forward-to-backend");

describe("OAuth backend forwarding", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("dials the in-cluster SSR address, not a localhost fallback", () => {
    // The SSR server and the backend are different containers. Resolving this
    // from the isomorphic browser config instead left it at
    // http://localhost:4104, so approving consent failed with ECONNREFUSED on
    // every deployment where the two are not the same host.
    expect(getBackendBase()).toBe("http://backend-v2:4104");
  });

  it("sends the interaction login to that address", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 303 }));

    await proxyOauthInteractionLogin(
      new Request("https://books.example.test/oauth/mobile-consent?uid=abc", {
        method: "POST",
        body: "decision=approve",
      }),
    );

    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toBe(
      "http://backend-v2:4104/api-gateway/oauth/interaction/abc/login",
    );
  });

  it("forwards the visitor's address so the anonymous login is limited per visitor", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 303 }));

    await proxyOauthInteractionLogin(
      new Request("https://books.example.test/oauth/mobile-consent?uid=abc", {
        method: "POST",
        body: "decision=approve",
        headers: { "x-forwarded-for": "203.0.113.7" },
      }),
    );

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.headers).toMatchObject({ "x-forwarded-for": "203.0.113.7" });
  });
});
