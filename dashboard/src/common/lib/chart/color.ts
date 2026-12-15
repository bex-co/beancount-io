import {
  formatHex,
  formatRgb,
  modeHsl,
  modeOklab,
  modeOklch,
  modeRgb,
  parse,
  useMode as registerMode,
} from "culori/fn";

// Only the spaces the theme and palettes are written in. The default entry
// registers every space culori knows, which every report page downloaded
// before it could hydrate (w1/m51).
registerMode(modeRgb);
registerMode(modeHsl);
registerMode(modeOklab);
registerMode(modeOklch);

/**
 * Apply opacity to a color
 * @param color - Color string in any format (hex, rgb, hsl, oklch, etc.)
 * @param opacity - Opacity value between 0 and 1
 * @returns RGBA color string with the specified opacity
 */
export const opacity = (color: string, opacity: number): string => {
  // Validate opacity is between 0 and 1
  const validOpacity = Math.max(0, Math.min(1, opacity));

  // Parse the color string
  const parsed = parse(color);

  // If parsing fails, return original color
  if (!parsed) return color;

  // Create new color object with alpha channel
  const colorWithAlpha = { ...parsed, alpha: validOpacity };

  // Format as rgba string
  return formatRgb(colorWithAlpha) || color;
};

/**
 * Read a CSS custom property off :root and convert it to hex
 * @param name - Custom property name, e.g. "--loss"
 * @returns Hex color string, or null when unavailable (SSR) or unparseable
 */
function readCssColor(name: string): string | null {
  if (typeof document === "undefined" || typeof window === "undefined") {
    return null;
  }

  const value = getComputedStyle(document.documentElement)
    .getPropertyValue(name)
    .trim();

  if (!value) return null;

  const parsed = parse(value);
  if (!parsed) return null;

  return formatHex(parsed) || null;
}

/**
 * Convert HCL color to hex string
 * HCL (Hue-Chroma-Luminance) color space provides perceptually uniform colors
 * @param hue - Hue value (0-360 degrees)
 * @param chroma - Chroma value (color intensity)
 * @param luminance - Luminance value (brightness)
 * @returns Hex color string
 */
function hclToHex(hue: number, chroma: number, luminance: number): string {
  // Convert HCL to RGB using D3-like algorithm
  const h = hue * (Math.PI / 180);
  const a = chroma * Math.cos(h);
  const b = chroma * Math.sin(h);

  // Convert Lab to XYZ
  const l = (luminance + 16) / 116;
  const y = l * l * l;
  const x = (a / 500 + l) * (a / 500 + l) * (a / 500 + l);
  const z = (l - b / 200) * (l - b / 200) * (l - b / 200);

  // Convert XYZ to RGB (D65 illuminant)
  let r = x * 3.2404542 + y * -1.5371385 + z * -0.4985314;
  let g = x * -0.969266 + y * 1.8760108 + z * 0.041556;
  let bVal = x * 0.0556434 + y * -0.2040259 + z * 1.0572252;

  // Apply gamma correction
  r = r > 0.0031308 ? 1.055 * Math.pow(r, 1 / 2.4) - 0.055 : 12.92 * r;
  g = g > 0.0031308 ? 1.055 * Math.pow(g, 1 / 2.4) - 0.055 : 12.92 * g;
  bVal =
    bVal > 0.0031308 ? 1.055 * Math.pow(bVal, 1 / 2.4) - 0.055 : 12.92 * bVal;

  // Clamp and convert to 0-255
  const toHex = (n: number) => {
    const clamped = Math.max(0, Math.min(1, n));
    const val = Math.round(clamped * 255);
    return val.toString(16).padStart(2, "0");
  };

  return `#${toHex(r)}${toHex(g)}${toHex(bVal)}`;
}

/**
 * Generate an array of HCL colors
 * Uses the HCL color space to generate colors that are perceived to be of equal brightness
 * Matches the color generation strategy used in Fava
 * @param count - Number of colors to generate
 * @param chroma - Chroma channel value (color intensity, default: 30)
 * @param luminance - Luminance channel value (brightness, default: 80)
 * @returns Array of hex color strings
 */
export function hclColorRange(
  count: number,
  chroma = 30,
  luminance = 80,
): string[] {
  const offset = 130; // Starting hue — the brand olive, so the ramp opens on-brand
  const delta = 360 / count; // Hue step

  return Array.from({ length: count }, (_, index) => {
    const hue = (index * delta + offset) % 360;
    return hclToHex(hue, chroma, luminance);
  });
}

/**
 * Get 15 HCL colors for treemap visualizations
 * Follows Fava's generation strategy, rotated to start at the brand hue.
 * Adapts luminance for dark mode so tiles harmonize with dark surfaces while
 * maintaining strong contrast with light foreground labels.
 * @returns Array of 15 hex color strings
 */
export const getTreeMapColors = (isDark = false): string[] => {
  return isDark ? hclColorRange(15, 34, 34) : hclColorRange(15, 30, 80);
};

/**
 * Get the color for negative amounts, resolved from the --loss design token.
 *
 * This is the same red as --chart-8, so callers that reserve it for negative
 * values can filter it out of getChartColors() to keep the two distinguishable.
 * @returns Hex color string
 */
export const getLossColor = (): string => {
  return readCssColor("--loss") ?? "#d40924";
};

/**
 * --chart-N series numbers in the order a categorical chart (pie slices,
 * unrelated series) should use them: the brand first, every neighbour at
 * least ~70° apart on the hue wheel, and --chart-8 — the loss red — last, so
 * a chart with eight categories or fewer never paints a holding in the color
 * reserved for losses.
 */
const CATEGORICAL_CHART_ORDER = [1, 7, 5, 6, 4, 3, 9, 2, 8] as const;

/**
 * Static hex values of --chart-1..9 for each theme. ECharts themes are
 * registered once, before a chart exists and independent of the active
 * theme, so they cannot read the CSS variables; these mirror style.css and a
 * test holds them to it.
 */
export const CHART_PALETTE = {
  light: [
    "#2b7e00",
    "#008455",
    "#a46e00",
    "#ad36a7",
    "#c25500",
    "#007f7f",
    "#426ec2",
    "#d40924",
    "#b14f69",
  ],
  dark: [
    "#5fc535",
    "#00bb85",
    "#dba341",
    "#e068d8",
    "#f3813f",
    "#00afaf",
    "#719def",
    "#f94144",
    "#f07f9a",
  ],
} as const;

/**
 * The chart series colors, --chart-1..9 in order, for the theme the app has
 * resolved (`useIsDarkTheme()`). A chart passes `isDark` and lists it among
 * its option's memo inputs, so a theme switch rebuilds the option with the
 * new colors. Not read from the CSS variables: on a live switch a chart
 * re-renders before the `dark` class lands, and read colors would be the old
 * theme's (w5/1299).
 * @returns A fresh array of hex colors, starting with the brand primary
 */
export const getChartColors = (isDark: boolean): string[] => [
  ...CHART_PALETTE[isDark ? "dark" : "light"],
];

/** Reorder a --chart-1..9 list into categorical order. */
export function toCategoricalOrder(colors: readonly string[]): string[] {
  return CATEGORICAL_CHART_ORDER.map((series) => colors[series - 1]);
}

/**
 * The categorical series color at `index` as a CSS value. For DOM swatches
 * beside a chart: it follows the theme without JavaScript and renders the
 * same on the server, where the tokens cannot be read.
 */
export const categoricalChartVar = (index: number): string =>
  `var(--chart-${CATEGORICAL_CHART_ORDER[index % CATEGORICAL_CHART_ORDER.length]})`;

/**
 * The chart series colors in categorical order, for a canvas whose slices or
 * series are unrelated categories. Taken from the theme the app has resolved
 * rather than read from the CSS variables: on a live theme switch a chart
 * re-renders before the `dark` class lands, and read colors would be the old
 * theme's. The same category keeps its hue in light and dark.
 */
export const getCategoricalChartColors = (isDark: boolean): string[] =>
  toCategoricalOrder(CHART_PALETTE[isDark ? "dark" : "light"]);

/**
 * The two money-movement roles, shared by every overview chart and card:
 * money in is --chart-2 (sea green) and money out --chart-5 (orange), the
 * same colors the cash-flow Sankey gives income and spending.
 */
export const getMoneyFlowColors = (
  isDark: boolean,
): { income: string; expenses: string } => {
  const palette = CHART_PALETTE[isDark ? "dark" : "light"];
  return { income: palette[1], expenses: palette[4] };
};
