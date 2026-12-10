import { readFileSync } from "fs";
import { resolve } from "path";
import { formatHex, parse } from "culori";
import { describe, it, expect } from "vitest";
import {
  opacity,
  getChartColors,
  getLossColor,
  hclColorRange,
  getTreeMapColors,
} from "../color";

const css = readFileSync(resolve(__dirname, "../../../../style.css"), "utf-8");

/** The --chart-1..9 values of one rule block (the light palette or `.dark`), as hex. */
function chartTokenHexes(selector: string): string[] {
  const start = css.indexOf(`${selector} {`);
  const block = css.slice(start, css.indexOf("}", start));
  return Array.from({ length: 9 }, (_, index) => {
    const match = block.match(
      new RegExp(`--chart-${index + 1}:\\s*(oklch\\([^)]+\\))`),
    );
    if (!match) throw new Error(`--chart-${index + 1} missing in ${selector}`);
    return formatHex(parse(match[1]));
  });
}

describe("Color Utils", () => {
  describe("opacity", () => {
    it("should apply opacity to a hex color", () => {
      const result = opacity("#ff0000", 0.5);
      expect(result).toMatch(/^rgba?\(/);
      expect(result).toContain("255");
      expect(result).toContain("0");
      expect(result).toContain("0.5");
    });

    it("should apply opacity to an rgb color", () => {
      const result = opacity("rgb(255, 0, 0)", 0.5);
      expect(result).toMatch(/^rgba?\(/);
      expect(result).toContain("0.5");
    });

    it("should apply opacity to an hsl color", () => {
      const result = opacity("hsl(0, 100%, 50%)", 0.5);
      expect(result).toMatch(/^rgba?\(/);
      expect(result).toContain("0.5");
    });

    it("should apply opacity to an oklch color", () => {
      const result = opacity("oklch(0.541 0.281 293.009)", 0.5);
      expect(result).toMatch(/^rgba?\(/);
      expect(result).toContain("0.5");
    });

    it("should clamp opacity to 0 if less than 0", () => {
      const result = opacity("#ff0000", -0.5);
      expect(result).toMatch(/^rgba?\(/);
      expect(result).toContain("0)"); // alpha should be 0
    });

    it("should clamp opacity to 1 if greater than 1", () => {
      const result = opacity("#ff0000", 1.5);
      expect(result).toMatch(/^rgba?\(/);
      // When alpha is 1, culori may omit it and return rgb instead of rgba
      expect(result).toContain("255");
    });

    it("should handle opacity value of 0", () => {
      const result = opacity("#ff0000", 0);
      expect(result).toMatch(/^rgba?\(/);
      expect(result).toContain("0)");
    });

    it("should handle opacity value of 1", () => {
      const result = opacity("#ff0000", 1);
      expect(result).toMatch(/^rgba?\(/);
      expect(result).toContain("255");
    });

    it("should return original color for invalid color string", () => {
      const invalidColor = "not-a-color";
      const result = opacity(invalidColor, 0.5);
      expect(result).toBe(invalidColor);
    });

    it("should handle empty color string", () => {
      const result = opacity("", 0.5);
      expect(result).toBe("");
    });
  });

  describe("getChartColors", () => {
    it("returns the theme it is given, whatever the page's CSS says (w5/1299)", () => {
      // On a live switch a chart rebuilds before the `dark` class lands, so
      // the colors must follow the argument, not the stylesheet.
      const root = document.documentElement;
      root.style.setProperty("--chart-1", "oklch(0.52 0.17 138)");
      try {
        expect(getChartColors(true)[0]).toBe("#5fc535");
        expect(getChartColors(false)[0]).toBe("#2b7e00");
      } finally {
        root.style.removeProperty("--chart-1");
      }
    });

    it.each([
      [false, "@utility light-theme-colors"],
      [true, ".dark"],
    ] as const)(
      "keeps the exact --chart-1..9 colors of style.css (isDark %s)",
      (isDark, selector) => {
        // The colors charts read from these tokens before w5/1299: a chart
        // whose theme does not change keeps every series' color.
        expect(getChartColors(isDark)).toEqual(chartTokenHexes(selector));
      },
    );

    it("returns a fresh array each call", () => {
      const first = getChartColors(false);
      first.reverse();
      expect(getChartColors(false)[0]).toBe("#2b7e00");
    });
  });

  describe("getLossColor", () => {
    it("should return a hex color", () => {
      expect(getLossColor()).toMatch(/^#[0-9a-f]{6}$/i);
    });

    it("should match the palette's red so callers can filter it out", () => {
      // DistributionBar reserves this color for negative bars and removes it
      // from the series palette; that only works if the two agree.
      expect(getChartColors(false)).toContain(getLossColor());
    });

    it("should resolve from the --loss token when it is set", () => {
      const root = document.documentElement;
      root.style.setProperty("--loss", "oklch(0.65 0.22 25)");

      try {
        expect(getLossColor()).toBe("#f94144"); // dark-theme loss red
      } finally {
        root.style.removeProperty("--loss");
      }
    });
  });

  describe("hclColorRange", () => {
    it("should generate correct number of colors", () => {
      const colors = hclColorRange(5);
      expect(colors).toHaveLength(5);
    });

    it("should generate single color", () => {
      const colors = hclColorRange(1);
      expect(colors).toHaveLength(1);
      expect(colors[0]).toMatch(/^#[0-9a-f]{6}$/i);
    });

    it("should generate many colors", () => {
      const colors = hclColorRange(20);
      expect(colors).toHaveLength(20);
    });

    it("should return all hex color strings", () => {
      const colors = hclColorRange(10);
      colors.forEach((color) => {
        expect(color).toMatch(/^#[0-9a-f]{6}$/i);
      });
    });

    it("should use default chroma and luminance when not provided", () => {
      const colors = hclColorRange(3);
      expect(colors).toHaveLength(3);
      expect(colors[0]).toMatch(/^#[0-9a-f]{6}$/i);
    });

    it("should accept custom chroma value", () => {
      const colors = hclColorRange(3, 50);
      expect(colors).toHaveLength(3);
      expect(colors[0]).toMatch(/^#[0-9a-f]{6}$/i);
    });

    it("should accept custom luminance value", () => {
      const colors = hclColorRange(3, 30, 60);
      expect(colors).toHaveLength(3);
      expect(colors[0]).toMatch(/^#[0-9a-f]{6}$/i);
    });

    it("should generate different colors with different chroma", () => {
      const colors1 = hclColorRange(3, 30, 80);
      const colors2 = hclColorRange(3, 50, 80);
      // At least some colors should be different
      const allSame = colors1.every((color, i) => color === colors2[i]);
      expect(allSame).toBe(false);
    });

    it("should generate evenly distributed hues", () => {
      const colors = hclColorRange(4, 30, 80);
      expect(colors).toHaveLength(4);
      // All colors should be different
      const uniqueColors = new Set(colors);
      expect(uniqueColors.size).toBe(4);
    });
  });

  describe("getTreeMapColors", () => {
    it("should return exactly 15 colors", () => {
      const colors = getTreeMapColors();
      expect(colors).toHaveLength(15);
    });

    it("should return all hex color strings", () => {
      const colors = getTreeMapColors();
      colors.forEach((color) => {
        expect(color).toMatch(/^#[0-9a-f]{6}$/i);
      });
    });

    it("should return all unique colors", () => {
      const colors = getTreeMapColors();
      const uniqueColors = new Set(colors);
      expect(uniqueColors.size).toBe(15);
    });

    it("should return consistent colors across calls", () => {
      const colors1 = getTreeMapColors();
      const colors2 = getTreeMapColors();
      expect(colors1).toEqual(colors2);
    });
  });
});
