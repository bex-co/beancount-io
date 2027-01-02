// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

const start = vi.hoisted(() => ({
  fetch: vi.fn<(request: Request) => Promise<Response>>(),
}));

vi.mock("@tanstack/react-start/server-entry", () => ({
  createServerEntry: (entry: unknown) => entry,
  default: start,
}));

import server from "@/server";

function serve(path: string, response: Response) {
  start.fetch.mockResolvedValue(response);
  return server.fetch(new Request(new URL(path, "https://beancount.io")));
}

const html = { "Content-Type": "text/html; charset=utf-8" };

describe("X-Content-Type-Options on what the server entry answers", () => {
  it.each<[string, string, Response]>([
    ["a page", "/auth/login", new Response("page", { headers: html })],
    [
      "a 404 page",
      "/nope",
      new Response("missing", { status: 404, headers: html }),
    ],
    [
      "a missing build asset",
      "/lgassets/gone-HASH.js",
      new Response("missing", { status: 404, headers: html }),
    ],
    ["a failed render", "/", new Response("oops", { status: 500 })],
    [
      "an empty answer",
      "/auth/csp-report",
      new Response(null, { status: 204 }),
    ],
    // The platform's own redirect, whose headers cannot be changed in place.
    [
      "a redirect",
      "/logout",
      Response.redirect("https://beancount.io/auth/logout", 307),
    ],
  ])("marks %s", async (_case, path, answer) => {
    const { status } = answer;
    const response = await serve(path, answer);
    expect(response.status).toBe(status);
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("sends it once and keeps the other headers", async () => {
    const headers = new Headers({
      Location: "/oauth/consent",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    headers.append("Set-Cookie", "a=1");
    headers.append("Set-Cookie", "b=2");
    const response = await serve(
      "/oauth/start",
      new Response(null, { status: 303, headers }),
    );
    // A second copy would read "nosniff, nosniff".
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(response.headers.get("Location")).toBe("/oauth/consent");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.getSetCookie()).toEqual(["a=1", "b=2"]);
  });
});
