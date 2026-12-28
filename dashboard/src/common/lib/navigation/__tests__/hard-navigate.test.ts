// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { hardNavigate } from "../hard-navigate";

function stubLocation() {
  const location = { assign: vi.fn(), replace: vi.fn() };
  vi.stubGlobal("window", { location });
  return location;
}

describe("hardNavigate", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps the current page in the tab's history", () => {
    const location = stubLocation();
    hardNavigate("/pricing");
    expect(location.assign).toHaveBeenCalledExactlyOnceWith("/pricing");
    expect(location.replace).not.toHaveBeenCalled();
  });

  it("takes the current page's place with replace", () => {
    const location = stubLocation();
    hardNavigate("/pricing", { replace: true });
    expect(location.replace).toHaveBeenCalledExactlyOnceWith("/pricing");
    expect(location.assign).not.toHaveBeenCalled();
  });
});
