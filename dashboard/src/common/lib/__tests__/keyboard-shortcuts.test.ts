import { afterEach, describe, expect, it, vi } from "vitest";
import { isPlatformShortcut } from "../keyboard-shortcuts";

afterEach(() => vi.restoreAllMocks());

describe("platform shortcuts", () => {
  it.each([
    {
      platform: "MacIntel",
      primary: { metaKey: true },
      other: { ctrlKey: true },
    },
    { platform: "iPad", primary: { metaKey: true }, other: { ctrlKey: true } },
    {
      platform: "iPhone",
      primary: { metaKey: true },
      other: { ctrlKey: true },
    },
    { platform: "Win32", primary: { ctrlKey: true }, other: { metaKey: true } },
    {
      platform: "Linux x86_64",
      primary: { ctrlKey: true },
      other: { metaKey: true },
    },
  ])(
    "accepts only the primary modifier for $platform",
    ({ platform, primary, other }) => {
      vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
      const shortcut = (init: KeyboardEventInit) =>
        isPlatformShortcut(
          new KeyboardEvent("keydown", { key: "e", ...init }),
          "e",
        );

      expect(shortcut(primary)).toBe(true);
      expect(shortcut(other)).toBe(false);
      expect(shortcut({ ...primary, ...other })).toBe(false);
      expect(shortcut({ ...primary, altKey: true })).toBe(false);
      expect(shortcut({ ...primary, key: "x" })).toBe(false);
    },
  );
});
