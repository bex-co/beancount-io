import { beforeEach, describe, expect, it, vi } from "vitest";

const requestHeaders = new Map<string, string>();
const cookies = new Map<string, string>();

vi.mock("@tanstack/react-start/server", () => ({
  getCookie: (name: string) => cookies.get(name),
  getRequestHeader: (name: string) => requestHeaders.get(name.toLowerCase()),
}));

vi.mock("@/config/config.server", () => ({
  serverConfig: { apiUrl: "http://backend-v2:4104/api-gateway/" },
}));

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

const { gql } = await import("@apollo/client");
const { AUTH_SESSION_COOKIE } =
  await import("@/common/lib/auth/session-cookie");
const { createApolloSsrClient } = await import("../factory.server");

const QUERY = gql`
  query SsrHeadersProbe {
    probe
  }
`;

async function headersSentToBackend(): Promise<Headers> {
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify({ data: { probe: true } }), {
      headers: { "content-type": "application/json" },
    }),
  );
  await createApolloSsrClient().query({
    query: QUERY,
    fetchPolicy: "network-only",
  });
  const [, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
  return new Headers(init.headers);
}

describe("createApolloSsrClient", () => {
  beforeEach(() => {
    requestHeaders.clear();
    cookies.clear();
    fetchMock.mockReset();
  });

  it("forwards the visitor's address, so anonymous queries are limited per visitor", async () => {
    requestHeaders.set("x-forwarded-for", "203.0.113.7");

    const headers = await headersSentToBackend();

    expect(headers.get("x-forwarded-for")).toBe("203.0.113.7");
    expect(headers.get("authorization")).toBeNull();
  });

  it("forwards the session as a bearer token alongside the address", async () => {
    requestHeaders.set("x-forwarded-for", "2001:db8::1");
    cookies.set(AUTH_SESSION_COOKIE, "session-token");

    const headers = await headersSentToBackend();

    expect(headers.get("x-forwarded-for")).toBe("2001:db8::1");
    expect(headers.get("authorization")).toBe("Bearer session-token");
  });

  it.each(["iframe", "frame", "embed", "object"])(
    "sends no session for a page that is shown in another page's %s",
    async (destination) => {
      requestHeaders.set("sec-fetch-dest", destination);
      requestHeaders.set("x-forwarded-for", "203.0.113.7");
      cookies.set(AUTH_SESSION_COOKIE, "session-token");

      const headers = await headersSentToBackend();

      expect(headers.get("authorization")).toBeNull();
      expect(headers.get("x-forwarded-for")).toBe("203.0.113.7");
    },
  );

  it("forwards the session for a page that is opened on its own", async () => {
    requestHeaders.set("sec-fetch-dest", "document");
    cookies.set(AUTH_SESSION_COOKIE, "session-token");

    const headers = await headersSentToBackend();

    expect(headers.get("authorization")).toBe("Bearer session-token");
  });

  it("sends no address when the request carries none", async () => {
    const headers = await headersSentToBackend();

    expect(headers.get("x-forwarded-for")).toBeNull();
  });
});
