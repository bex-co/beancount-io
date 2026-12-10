import { afterEach, describe, expect, it, vi } from "vitest";
import { isPlatformShortcut } from "../keyboard-shortcuts";
import { matchesShortcutLetter } from "../keyboard/matches-shortcut-letter";

afterEach(() => vi.restoreAllMocks());

describe("shortcut letters", () => {
  it.each([
    [{ key: "s", code: "KeyS" }, true],
    [{ key: "S", code: "Semicolon" }, true],
    [{ key: "ы", code: "KeyS" }, true],
    [{ key: "س", code: "KeyS" }, true],
    [{ key: "ы", code: "KeyB" }, false],
    [{ key: "o", code: "KeyS" }, false],
    [{ key: "é", code: "KeyS" }, false],
    [{ key: "सa", code: "KeyS" }, false],
    [{ key: ".", code: "KeyS" }, false],
    [{ key: "Dead", code: "KeyS" }, false],
    [{ key: "Unidentified", code: "KeyS" }, false],
    [{ key: "ы", code: "KeyS", altKey: true }, false],
    [{ key: "ы", code: "KeyS", isComposing: true }, false],
    [{ key: "s", code: "KeyS", keyCode: 229 }, false],
  ] satisfies [KeyboardEventInit, boolean][])(
    "matches %j as the Save letter: %s",
    (init, expected) => {
      expect(
        matchesShortcutLetter(new KeyboardEvent("keydown", init), "s"),
      ).toBe(expected);
    },
  );

  it.each([
    ["ิ", "KeyB", "b"],
    ["لا", "KeyB", "b"],
    ["े", "KeyS", "s"],
  ])("uses the physical key for %s on %s", (key, code, letter) => {
    expect(
      matchesShortcutLetter(
        new KeyboardEvent("keydown", { key, code }),
        letter,
      ),
    ).toBe(true);
  });
});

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
      expect(shortcut({ ...primary, key: "E", shiftKey: true })).toBe(false);
      expect(shortcut({ ...primary, key: "x" })).toBe(false);
    },
  );
});
