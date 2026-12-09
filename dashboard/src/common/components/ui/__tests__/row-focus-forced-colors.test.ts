import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { compile } from "tailwindcss";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * Custom row actions (the entries of every journal list — the Journal, an
 * account's journal and the Overview's recent activity — and Files rows) take
 * the shared Button's forced-colors focus outline; their shadow rings and
 * background tints vanish under forced colors (w4/262). This checks that the
 * exact utilities they now carry emit real forced-colors outline rules,
 * including the inset variant the full-width rows use. Pixels under real
 * forced-colors rendering were not measured in this environment.
 */
const OVERVIEW_SOURCES = [
  "src/features/reports/overview/components/account-balances-card.tsx",
  "src/features/reports/overview/components/money-movement-section.tsx",
];
const SOURCES = [
  "src/features/journal/components/journal-lines.tsx",
  "src/features/journal/components/journal-days.tsx",
  ...OVERVIEW_SOURCES,
  "src/features/ledger-editor/directory-browse/components/ledger-directory-view.tsx",
];
const CLASSES = [
  "forced-colors:focus-visible:[outline-style:solid]",
  "forced-colors:focus-visible:outline-2",
  "forced-colors:focus-visible:outline-offset-2",
  "forced-colors:focus-visible:-outline-offset-2",
  "forced-colors:focus-visible:outline-[CanvasText]",
];
const RING_CLASSES = [
  "focus-visible:ring-2",
  "focus-visible:ring-ring",
  "focus-visible:ring-inset",
];
let css = "";

beforeAll(async () => {
  const require = createRequire(`${process.cwd()}/`);
  const compiler = await compile(`@import "tailwindcss";`, {
    base: process.cwd(),
    loadStylesheet: async (id: string, base: string) => {
      const path = require.resolve(
        id === "tailwindcss" ? "tailwindcss/index.css" : id,
      );
      return { path, base, content: readFileSync(path, "utf8") };
    },
  });
  css = compiler.build([...CLASSES, ...RING_CLASSES]);
});

describe("Overview account row focus in ordinary colors", () => {
  it("emits an inset two-pixel focus-visible box shadow", () => {
    expect(css).toMatch(/--tw-ring-shadow:[^;]*calc\(2px \+/);
    expect(css).toMatch(/--tw-ring-inset:\s*inset/);
    expect(css).toMatch(/box-shadow:[^;]*var\(--tw-ring-shadow\)/);
  });

  it.each(OVERVIEW_SOURCES)("%s carries the focus ring", (path) => {
    const source = readFileSync(path, "utf8");
    const rowClasses = source.match(
      /"[^"\n]*focus-visible:outline-none[^"\n]*"/u,
    )?.[0];
    expect(rowClasses?.split(/\s+/u)).toEqual(
      expect.arrayContaining(RING_CLASSES),
    );
  });
});

describe("custom row focus under forced colors", () => {
  it("emits a solid CanvasText outline, outer and inset", () => {
    expect(css).toContain("forced-colors: active");
    expect(css).toMatch(/outline-style:\s*solid/);
    expect(css).toMatch(/outline-color:\s*CanvasText/);
    expect(css).toMatch(/outline-offset:\s*2px/);
    expect(css).toMatch(/outline-offset:\s*calc\(2px \* -1\)/);
  });

  it.each(SOURCES)("%s carries the forced-colors focus outline", (path) => {
    const source = readFileSync(path, "utf8");
    expect(source).toContain(
      "forced-colors:focus-visible:[outline-style:solid]",
    );
    expect(source).toContain(
      "forced-colors:focus-visible:outline-[CanvasText]",
    );
  });
});
