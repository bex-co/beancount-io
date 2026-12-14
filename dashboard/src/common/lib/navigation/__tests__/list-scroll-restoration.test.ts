import type { ParsedLocation } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";
import { getScrollRestorationKey } from "../list-scroll-restoration";

function location(
  pathname: string,
  state: ParsedLocation["state"],
): ParsedLocation {
  return { pathname, state, href: pathname } as ParsedLocation;
}

/**
 * The profile and account-journal lists keep their scroll record across
 * visits, under every spelling the router matches to those pages.
 */
describe("getScrollRestorationKey", () => {
  const state = {
    listScrollKey: "list",
    profileListScrollKey: "profile",
    __TSR_key: "entry",
  };

  it.each([
    "/ledger/alice",
    // The router matches routes case-insensitively (as in #345).
    "/LEDGER/alice/",
    "/Ledger/Alice",
  ])("keeps the list record on the profile %s", (pathname) => {
    expect(getScrollRestorationKey(location(pathname, state))).toBe("list");
  });

  it.each([
    "/ledger/alice/books/account/Assets",
    "/LEDGER/alice/books/ACCOUNT/Assets/",
  ])("keeps the list record on the account journal %s", (pathname) => {
    expect(getScrollRestorationKey(location(pathname, state))).toBe("list");
  });

  it("keys other pages by their history entry", () => {
    expect(
      getScrollRestorationKey(location("/ledger/alice/books/journal", state)),
    ).toBe("entry");
    expect(
      getScrollRestorationKey(location("/LEDGER/alice/books/JOURNAL", state)),
    ).toBe("entry");
  });
});
