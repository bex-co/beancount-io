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

  describe("where the consent POST came from", () => {
    const consentUrl = "https://books.example.test/oauth/consent?uid=abc";

    function post(headers: Record<string, string>, url = consentUrl) {
      return proxyOauthInteractionLogin(
        new Request(url, { method: "POST", body: "decision=approve", headers }),
      );
    }

    it.each<[string, Record<string, string>]>([
      [
        "a page on another site",
        { origin: "https://elsewhere.example", "sec-fetch-site": "cross-site" },
      ],
      [
        "another host, named only by Origin",
        { origin: "https://elsewhere.example" },
      ],
      [
        "another site, reported only by Sec-Fetch-Site",
        { "sec-fetch-site": "cross-site" },
      ],
      [
        "a sibling host on the same site",
        {
          origin: "https://other.books.example.test",
          "sec-fetch-site": "same-site",
        },
      ],
      [
        "another host, behind a proxy that names the public one",
        {
          origin: "https://elsewhere.example",
          "x-forwarded-host": "books.example.test",
        },
      ],
      [
        "a hidden origin from a sibling host",
        { origin: "null", "sec-fetch-site": "same-site" },
      ],
      [
        "a hidden origin in a browser without Sec-Fetch-Site",
        { origin: "null" },
      ],
    ])(
      "refuses a POST from %s without contacting the backend",
      async (_, headers) => {
        const response = await post(headers);

        expect(fetchMock).not.toHaveBeenCalled();
        expect(response.status).toBe(303);
        expect(response.headers.get("location")).toBe("/oauth/request-failed");
      },
    );

    it.each<[string, Record<string, string>, string?]>([
      [
        "the consent page itself",
        {
          origin: "https://books.example.test",
          "sec-fetch-site": "same-origin",
        },
      ],
      ["a browser that sends neither header", {}],
      [
        "the consent page behind a proxy that ends TLS",
        { origin: "https://books.example.test" },
        "http://books.example.test/oauth/consent?uid=abc",
      ],
      [
        "the consent page behind a proxy that rewrites Host",
        {
          origin: "https://books.example.test",
          "sec-fetch-site": "same-origin",
        },
        "http://dashboard.internal:3000/oauth/mobile-consent?uid=abc",
      ],
      [
        "an older browser behind a proxy that rewrites Host",
        {
          origin: "https://books.example.test",
          "x-forwarded-host": "books.example.test",
        },
        "http://dashboard.internal:3000/oauth/mobile-consent?uid=abc",
      ],
      [
        "the consent page under a no-referrer policy",
        { origin: "null", "sec-fetch-site": "same-origin" },
      ],
    ])("forwards a POST from %s", async (_, headers, url) => {
      fetchMock.mockResolvedValue(
        new Response(null, {
          status: 303,
          headers: { location: "https://books.example.test/done" },
        }),
      );

      const response = await post(headers, url);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(response.headers.get("location")).toBe(
        "https://books.example.test/done",
      );
    });
  });
});
