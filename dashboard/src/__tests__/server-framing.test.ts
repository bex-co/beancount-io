// @vitest-environment node
import { expect, it, vi } from "vitest";
import { AUTH_SESSION_COOKIE } from "@/common/lib/auth/session-cookie";

const start = vi.hoisted(() => ({
  fetch: vi.fn<(request: Request) => Promise<Response>>(),
}));

vi.mock("@tanstack/react-start/server-entry", () => ({
  createServerEntry: (entry: unknown) => entry,
  default: start,
}));

import server from "@/server";

/** What the server entry says about framing a page that no route denies. */
async function framingOf(headers: Record<string, string>) {
  start.fetch.mockResolvedValue(
    new Response("page", { headers: { "Content-Type": "text/html" } }),
  );
  const response = await server.fetch(
    new Request("http://192.0.2.7:42600/ledger/alice/main", { headers }),
  );
  // The page's script policy is beside it in the same header.
  const policies = response.headers.get("Content-Security-Policy")?.split(", ");
  return {
    csp: policies?.find((policy) => policy.includes("frame-ancestors")) ?? null,
    xfo: response.headers.get("X-Frame-Options"),
  };
}

const session = { Cookie: `${AUTH_SESSION_COOKIE}=session-token` };
const open = { csp: null, xfo: null };
const denied = { csp: "frame-ancestors 'none'", xfo: "DENY" };

it("keeps a signed-in page out of frames when the browser does not say where it shows it", async () => {
  expect(await framingOf(session)).toEqual(denied);
});

it.each(["document", "iframe"])(
  "leaves a page alone that the browser shows in: %s",
  async (destination) => {
    const told = { ...session, "Sec-Fetch-Dest": destination };
    expect(await framingOf(told)).toEqual(open);
  },
);

it("leaves a signed-out page alone, which an owner may embed", async () => {
  expect(await framingOf({})).toEqual(open);
  expect(await framingOf({ Cookie: "i18nextLng=de" })).toEqual(open);
});
