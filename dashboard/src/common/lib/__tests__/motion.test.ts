import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { smoothScrollBehavior } from "../motion";

afterEach(() => vi.unstubAllGlobals());

it("checks the current motion preference on each scripted scroll", () => {
  const preference = { matches: false };
  const matchMedia = vi.fn(() => preference);
  vi.stubGlobal("matchMedia", matchMedia);

  expect(smoothScrollBehavior()).toBe("smooth");
  preference.matches = true;
  expect(smoothScrollBehavior()).toBe("auto");
  expect(matchMedia).toHaveBeenLastCalledWith(
    "(prefers-reduced-motion: reduce)",
  );
});

it("keeps normal scrolling if the browser cannot report the preference", () => {
  vi.stubGlobal("matchMedia", undefined);
  expect(smoothScrollBehavior()).toBe("smooth");
});

it("gives dialogs and menus a short CSS animation while preserving spinners", () => {
  const css = readFileSync(resolve(process.cwd(), "src/style.css"), "utf8");
  const reduced = css.match(
    /@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/,
  )?.[1];
  expect(reduced).toMatch(
    /:not\(\.animate-spin\)[^{]*\{\s*animation-duration:\s*0\.01ms !important;/,
  );
  expect(reduced).toContain("transition: none !important");
});
