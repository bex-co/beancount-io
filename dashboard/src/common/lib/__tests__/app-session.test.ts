import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSafeRedirectPath } from "@/common/lib/auth/auth";
import {
  APP_MARKER_PARAM,
  isAppSession,
  rememberAppSession,
} from "../app-session";

const visit = (search: string) =>
  window.history.replaceState(null, "", `/ledger${search}`);

beforeEach(() => {
  window.sessionStorage.clear();
  visit("");
});
afterEach(() => vi.restoreAllMocks());

describe("isAppSession (ADR 001 D14)", () => {
  it("is false for an ordinary visit", () => {
    expect(isAppSession()).toBe(false);
  });

  it("holds for the rest of the tab once a page carried the marker", () => {
    visit(`?${APP_MARKER_PARAM}=1`);
    rememberAppSession();
    expect(isAppSession()).toBe(true);

    visit("");
    expect(isAppSession()).toBe(true);
  });

  it("only reads: a marked page it was not told to remember is forgotten", () => {
    visit(`?${APP_MARKER_PARAM}=1`);
    expect(isAppSession()).toBe(true);

    visit("");
    expect(isAppSession()).toBe(false);
  });

  it("does not outlive the tab", () => {
    visit(`?${APP_MARKER_PARAM}=1`);
    rememberAppSession();

    window.sessionStorage.clear();
    visit("");
    expect(isAppSession()).toBe(false);
  });

  it("still reads the URL where storage is blocked", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    visit(`?${APP_MARKER_PARAM}=1`);
    rememberAppSession();

    expect(isAppSession()).toBe(true);
  });
});

describe("where a sign-in continues", () => {
  it.each([
    "/pricing",
    "/pricing?billing=yearly",
    "/pricing/",
    "/settings/billing",
    "/settings/billing?plan=growth",
    // The router matches routes case-insensitively, so these spellings land
    // on the same billing pages as the lowercase ones above.
    "/PRICING",
    "/PRICING?billing=yearly",
    "/Settings/Billing",
    "/SETTINGS/BILLING?plan=growth",
    "/%50RICING",
    "/settings/%42illing",
  ])("drops %s in a session an app started", (next) => {
    visit(`?${APP_MARKER_PARAM}=1`);

    expect(getSafeRedirectPath(next)).toBeUndefined();
  });

  it.each([
    // Encoded spellings decode to the billing paths above, as the origin
    // checks in getSafeRedirectPath already account for: a later layer
    // reads them as pricing or billing.
    "/%70ricing",
    "/pricing%2f",
    "/%73ettings/billing",
    "/settings%2fbilling",
    "/%2570ricing",
    "/ledger/%2e%2e/pricing",
  ])("drops %s, which decodes to a billing path, in an app session", (next) => {
    visit(`?${APP_MARKER_PARAM}=1`);

    expect(getSafeRedirectPath(next)).toBeUndefined();
  });

  it.each([
    "/ledger",
    "/pricing-guide",
    "/settings/general",
    "/%70ricing-guide",
  ])("keeps %s in a session an app started", (next) => {
    visit(`?${APP_MARKER_PARAM}=1`);

    expect(getSafeRedirectPath(next)).toBe(next);
  });

  it("keeps pricing for an ordinary visit", () => {
    expect(getSafeRedirectPath("/pricing?billing=yearly")).toBe(
      "/pricing?billing=yearly",
    );
    expect(getSafeRedirectPath("/%70ricing?billing=yearly")).toBe(
      "/%70ricing?billing=yearly",
    );
    expect(getSafeRedirectPath("/PRICING?billing=yearly")).toBe(
      "/PRICING?billing=yearly",
    );
  });
});
