import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { handleConsentPost } from "../handle-consent-post";
import { backendBaseFromApiUrl } from "@/common/lib/oauth/forward-to-backend";

const CONSENT_URL = "https://beancount.io/oauth/consent?uid=abc";

function expectRecoveryRedirect(response: Response) {
  expect(response.status).toBe(303);
  expect(response.headers.get("location")).toBe("/oauth/request-failed");
  expect(response.headers.get("cache-control")).toBe("no-store");
}

describe("handleConsentPost", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("forwards a small form body upstream and maps the redirect", async () => {
    fetchMock.mockResolvedValue(
      new Response(null, {
        status: 303,
        headers: [
          ["location", "https://beancount.io/done"],
          ["set-cookie", "interaction=; Max-Age=0; Path=/oauth/consent"],
          ["set-cookie", "resume=example; HttpOnly; Path=/api-gateway/oauth"],
        ],
      }),
    );

    const response = await handleConsentPost({
      request: new Request(CONSENT_URL, {
        method: "POST",
        body: "consent=accept",
      }),
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.body).toBe("consent=accept");
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("https://beancount.io/done");
    expect(response.headers.getSetCookie()).toEqual([
      "interaction=; Max-Age=0; Path=/oauth/consent",
      "resume=example; HttpOnly; Path=/api-gateway/oauth",
    ]);
  });

  it.each(["consent", "identity-consent", "mobile-consent"])(
    "redirects expired %s submissions to the recovery page",
    async (path) => {
      fetchMock.mockResolvedValue(
        Response.json({ error: "internal details" }, { status: 400 }),
      );
      const response = await handleConsentPost({
        request: new Request(`https://beancount.io/oauth/${path}?uid=abc`, {
          method: "POST",
          body: "decision=approve",
        }),
      });
      expectRecoveryRedirect(response);
      expect(await response.text()).toBe("");
    },
  );

  it.each([200, 303, 403, 503])(
    "redirects an upstream %i without a usable redirect to the recovery page",
    async (status) => {
      fetchMock.mockResolvedValue(
        new Response(null, {
          status,
          headers: status === 403 ? { location: "/backend-error" } : {},
        }),
      );
      expectRecoveryRedirect(
        await handleConsentPost({
          request: new Request(CONSENT_URL, { method: "POST" }),
        }),
      );
    },
  );

  it("redirects a failed upstream connection to the recovery page", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    expectRecoveryRedirect(
      await handleConsentPost({
        request: new Request(CONSENT_URL, { method: "POST" }),
      }),
    );
  });

  it("preserves a reverse-proxy prefix while removing the API gateway suffix", () => {
    expect(
      backendBaseFromApiUrl(
        "https://books.example.test/beancount/api-gateway/",
      ),
    ).toBe("https://books.example.test/beancount");
  });

  it("forwards a mobile cancellation as the standard interaction decision", async () => {
    fetchMock.mockResolvedValue(
      new Response(null, {
        status: 303,
        headers: {
          location: "io.beancount.ios:/oauth/callback?error=access_denied",
        },
      }),
    );

    const response = await handleConsentPost({
      request: new Request(
        "https://beancount.io/oauth/mobile-consent?uid=mobile-1",
        { method: "POST", body: "decision=cancel" },
      ),
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("/api-gateway/oauth/interaction/mobile-1/login");
    expect(init.body).toBe("decision=cancel");
    expect(response.headers.get("location")).toContain("access_denied");
  });

  it.each(["", "a/b", "a?b", "a#b", "..", "abc\n"])(
    "rejects malformed interaction uid %j without forwarding",
    async (uid) => {
      const url = new URL(CONSENT_URL);
      url.searchParams.set("uid", uid);
      const response = await handleConsentPost({
        request: new Request(url, { method: "POST", body: "consent=accept" }),
      });
      expectRecoveryRedirect(response);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("rejects an oversized declared Content-Length before reading the body", async () => {
    // The Request constructor strips forbidden headers like Content-Length,
    // so fake the minimal request surface the handler touches.
    const request = {
      url: CONSENT_URL,
      headers: new Headers({ "content-length": String(10 * 1024 * 1024) }),
      body: null,
    } as unknown as Request;

    const response = await handleConsentPost({ request });

    expectRecoveryRedirect(response);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects an invalid Content-Length", async () => {
    const request = {
      url: CONSENT_URL,
      headers: new Headers({ "content-length": "not-a-number" }),
      body: null,
    } as unknown as Request;

    const response = await handleConsentPost({ request });

    expectRecoveryRedirect(response);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a streamed body that exceeds the cap without buffering it", async () => {
    const oversizedChunk = new Uint8Array(64 * 1024 + 1);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(oversizedChunk);
        controller.close();
      },
    });
    const request = new Request(CONSENT_URL, {
      method: "POST",
      body: stream,
      duplex: "half",
    } as RequestInit);

    const response = await handleConsentPost({ request });

    expectRecoveryRedirect(response);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
