import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GetCurrentUserDocument } from "@/graphql/definitions";

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  // The browser has one client, which a test before may have made.
  vi.resetModules();
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify({ data: { userProfile: null } }), {
      headers: { "content-type": "application/json" },
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

it.each([
  { framed: false, credentials: "include" },
  { framed: true, credentials: "omit" },
])(
  "asks with credentials=$credentials on a page with framed=$framed",
  async ({ framed, credentials }) => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    // This page is the frame when another window is the top one.
    vi.stubGlobal("top", framed ? frame.contentWindow : window);
    try {
      expect(window.self !== window.top).toBe(framed);
      const { createApolloCsrClient } = await import("../factory.client");
      await createApolloCsrClient().query({ query: GetCurrentUserDocument });
      expect(fetchMock).toHaveBeenCalledOnce();
      expect(fetchMock.mock.calls[0][1]).toMatchObject({ credentials });
    } finally {
      frame.remove();
    }
  },
);
