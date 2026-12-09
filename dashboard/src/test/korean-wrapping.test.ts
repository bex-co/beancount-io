import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";

it("keeps Korean words together while leaving other languages' wrapping alone", () => {
  const css = readFileSync(resolve("src/style.css"), "utf8").replace(
    /\/\*[\s\S]*?\*\//gu,
    "",
  );
  const selectors = Array.from(
    css.matchAll(/([^{}]+)\{[^{}]*\bword-break:\s*keep-all\s*;/gu),
    ([, selector]) => selector.trim(),
  );
  expect(selectors).toEqual([":lang(ko)"]);
});
