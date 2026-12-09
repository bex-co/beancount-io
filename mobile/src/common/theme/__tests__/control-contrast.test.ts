/**
 * The guard the light neutral ramp never had.
 *
 * The ramp drifted to 1.10–1.34 against the surface — every control boundary
 * below the WCAG 1.4.11 minimum — and nothing failed. These assertions are the
 * thing that makes that regression loud: they read the real palettes and
 * measure, so a token edit that dulls a control fails the suite rather than
 * shipping.
 *
 * Ratios are asserted as `>= bar`, not pinned to today's numbers, so the
 * palette can be re-tuned upward freely. The table in `palette.ts` records
 * where each pair actually lands.
 */
import fs from "fs";
import path from "path";
import vm from "vm";
import { contrastRatio, relativeLuminance } from "../color-utils";
import { themes, type ThemeName } from "../palette";
import { switchTrackProps } from "../switch-colors";
import ts from "typescript";

/** WCAG 1.4.11 — boundary of an interactive component vs adjacent color. */
const NON_TEXT_BAR = 3;
/** WCAG 1.4.3 — text below 18pt. Placeholders are text. */
const TEXT_BAR = 4.5;

const THEME_NAMES: ThemeName[] = ["light", "dark"];

describe("control token contrast", () => {
  for (const name of THEME_NAMES) {
    const theme = themes[name].colorTheme;

    it(`gives the control boundary 3:1 against the base surface in ${name}`, () => {
      expect(
        contrastRatio(theme.controlBorder, theme.white) >= NON_TEXT_BAR,
      ).toBeTruthy();
    });

    it(`gives the control boundary 3:1 against its own fill in ${name}`, () => {
      expect(
        contrastRatio(theme.controlBorder, theme.controlFill) >= NON_TEXT_BAR,
      ).toBeTruthy();
    });

    // Section headers and inset bands fill with `black10`, and controls sit on
    // top of them in the picker and the filter sheet. Today that is the same
    // value as `controlFill`; this pins the pairing so the two can't drift
    // apart unnoticed.
    it(`gives the control boundary 3:1 against an inset band in ${name}`, () => {
      expect(
        contrastRatio(theme.controlBorder, theme.black10) >= NON_TEXT_BAR,
      ).toBeTruthy();
    });

    it(`gives the control boundary 3:1 against a selected tint in ${name}`, () => {
      expect(
        contrastRatio(theme.controlBorder, theme.controlSelected) >=
          NON_TEXT_BAR,
      ).toBeTruthy();
    });

    it(`keeps placeholder text readable on the control fill in ${name}`, () => {
      expect(
        contrastRatio(theme.controlPlaceholder, theme.controlFill) >= TEXT_BAR,
      ).toBeTruthy();
    });

    // The hierarchy that matters inside a field: what the user typed has to
    // outrank the hint, or a filled field reads as empty.
    it(`keeps entered text darker than the placeholder in ${name}`, () => {
      const entered = contrastRatio(theme.black90, theme.controlFill);
      const placeholder = contrastRatio(
        theme.controlPlaceholder,
        theme.controlFill,
      );
      expect(entered > placeholder).toBeTruthy();
    });

    // A fill that drifts away from the page would turn every control into a
    // slab; the boundary is what marks a control, not the fill.
    it(`keeps the control fill close to the base surface in ${name}`, () => {
      expect(
        contrastRatio(theme.controlFill, theme.white) < NON_TEXT_BAR,
      ).toBeTruthy();
    });
  }

  it("computes the WCAG reference ratio for black on white", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#ffffff", "#ffffff")).toBeCloseTo(1, 5);
    // Order must not matter.
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(
      contrastRatio("#ffffff", "#000000"),
      5,
    );
  });

  it("computes the WCAG reference luminances", () => {
    expect(relativeLuminance("#ffffff")).toBeCloseTo(1, 5);
    expect(relativeLuminance("#000000")).toBeCloseTo(0, 5);
  });

  it("refuses a color it cannot measure", () => {
    expect(() => relativeLuminance("rgba(0, 0, 0, 0.5)")).toThrow();
    expect(() => relativeLuminance("#fff")).toThrow();
  });
});

// w21/329: amber `warning` is a fill colour; used as text it was 2.36:1 on the
// Pending chip's tint and 2.68:1 on white in light mode.
describe("warning as text", () => {
  for (const name of THEME_NAMES) {
    const theme = themes[name].colorTheme;

    it(`reads at 4.5:1 on the surface and the warning tint in ${name}`, () => {
      expect(contrastRatio(theme.warningText, theme.white) >= TEXT_BAR).toBe(
        true,
      );
      expect(contrastRatio(theme.warningText, theme.black10) >= TEXT_BAR).toBe(
        true,
      );
      // The chip's own background: the warning at 14% over the surface.
      const tint = overlay(theme.warning, theme.white, 0.14);
      expect(contrastRatio(theme.warningText, tint) >= TEXT_BAR).toBe(true);
    });
  }

  it("is what the Pending chip and the stale-price text use", () => {
    const read = (relative: string) =>
      fs.readFileSync(path.join(__dirname, "..", "..", "..", relative), "utf8");
    const chip = read(
      "screens/transaction-detail-screen/transaction-detail-screen.tsx",
    );
    expect(/statusText:\s*\{[^}]*color: theme\.warningText/u.test(chip)).toBe(
      true,
    );
    const sheet = read("components/valuation-sheet/index.tsx");
    expect(/staleText:\s*\{[^}]*color: theme\.warningText/u.test(sheet)).toBe(
      true,
    );
  });
});

/** `foreground` at `alpha` over `background`, as a `#rrggbb`. */
function overlay(
  foreground: string,
  background: string,
  alpha: number,
): string {
  const channel = (hex: string, at: number) =>
    parseInt(hex.slice(1 + at * 2, 3 + at * 2), 16);
  const mixed = [0, 1, 2].map((at) =>
    Math.round(
      channel(foreground, at) * alpha + channel(background, at) * (1 - alpha),
    )
      .toString(16)
      .padStart(2, "0"),
  );
  return `#${mixed.join("")}`;
}

// w21/926: success and error are line and bar colours; as text on the card they
// measured 4.17:1 and 4.27:1 in light mode.
describe("success and error as text", () => {
  for (const name of THEME_NAMES) {
    const theme = themes[name].colorTheme;

    it(`read at 4.5:1 on the surface and the card in ${name}`, () => {
      for (const text of [theme.successText, theme.errorText]) {
        expect(contrastRatio(text, theme.white) >= TEXT_BAR).toBe(true);
        expect(contrastRatio(text, theme.controlFill) >= TEXT_BAR).toBe(true);
      }
    });
  }

  it("are what the income amount, the change row and the budget figures use", () => {
    const read = (relative: string) =>
      fs.readFileSync(path.join(__dirname, "..", "..", "..", relative), "utf8");
    expect(
      /amountPositive:\s*\{[^}]*color: theme\.successText/u.test(
        read("screens/transactions-screen/entry-row/index.tsx"),
      ),
    ).toBe(true);
    expect(
      read("common/d3/interactive-line-chart.tsx").includes(
        "color={lineTextColor}",
      ),
    ).toBe(true);
    const budget = read(
      "screens/budget-screen/components/budget-group-card.tsx",
    );
    expect(/errorText:\s*\{[^}]*color: theme\.errorText/u.test(budget)).toBe(
      true,
    );
    expect(
      budget
        .replace(/\s+/g, "")
        .includes("?theme.successText:theme.errorText;"),
    ).toBe(true);
  });
});

// w22/036: a Switch's off state is a control boundary. React Native on iOS maps
// `trackColor.false` to the native tint (the outline) and draws the off FILL from
// `ios_backgroundColor`, which no call site set, so the fill was iOS's default
// grey: 1.72:1 against white and 2.45:1 on the dark page.
describe("the Switch's off track", () => {
  for (const name of THEME_NAMES) {
    const theme = themes[name].colorTheme;
    const { trackColor, ios_backgroundColor } = switchTrackProps(theme);

    it(`has a fill that reaches 3:1 on the page and on the control fill in ${name}`, () => {
      expect(
        contrastRatio(ios_backgroundColor, theme.white) >= NON_TEXT_BAR,
      ).toBe(true);
      expect(
        contrastRatio(ios_backgroundColor, theme.controlFill) >= NON_TEXT_BAR,
      ).toBe(true);
    });

    it(`draws its outline in the fill's colour in ${name}`, () => {
      // On iOS `trackColor.false` is the outline: it must not be another colour.
      expect(trackColor.false).toBe(ios_backgroundColor);
    });

    it(`keeps the thumb apart from the off track in ${name}`, () => {
      // The merchant switch's thumb is `theme.white`, the page colour.
      expect(
        contrastRatio(theme.white, ios_backgroundColor) >= NON_TEXT_BAR,
      ).toBe(true);
    });

    it(`keeps the on state the brand colour in ${name}`, () => {
      expect(trackColor.true).toBe(theme.primary);
    });
  }

  it("is set by every Switch in the app", () => {
    const root = path.join(__dirname, "..", "..", "..");
    const files = (dir: string): string[] =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          return ["__tests__", "generated-graphql"].includes(entry.name)
            ? []
            : files(full);
        }
        return entry.name.endsWith(".tsx") ? [full] : [];
      });
    const unset: string[] = [];
    let seen = 0;
    for (const file of files(root)) {
      const source = ts.createSourceFile(
        file,
        fs.readFileSync(file, "utf8"),
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX,
      );
      const visit = (node: ts.Node) => {
        if (
          (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
          node.tagName.getText() === "Switch"
        ) {
          seen += 1;
          const sets = node.attributes.properties.some(
            (prop) =>
              (ts.isJsxAttribute(prop) &&
                prop.name.getText() === "ios_backgroundColor") ||
              (ts.isJsxSpreadAttribute(prop) &&
                prop.expression.getText().startsWith("switchTrackProps(")),
          );
          if (!sets) unset.push(path.relative(root, file));
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
    // The merchant Recurring toggle, New Ledger's Private and the text-input modal's.
    expect(seen >= 3).toBe(true);
    expect(unset).toEqual([]);
  });
});

// w23-routine/311: five interactive controls drew their sole boundary with
// hairline ramp tokens (`black20`/`black40`/`black60`, 1.18–1.78:1 in light,
// and `black20` at 2.50:1 in dark) instead of `controlBorder`.
// w23-routine/312: Browse ledgers (`LedgerSelectionScreen`) drew `styles.search`
// with `controlFill` alone (1.10:1 light / 1.21:1 dark) and no border at all.
type BorderCase = {
  name: string;
  file: string;
  /** Style keys merged in render order; the final borderColor must be `controlBorder`. */
  styles: string[];
  surface: keyof (typeof themes)["light"]["colorTheme"];
};

const CONTROL_BORDER_CASES: BorderCase[] = [
  {
    name: "TransactionFiltersScreen filter chip",
    file: "screens/transaction-filters-screen/transaction-filters-screen.tsx",
    styles: ["chip"],
    surface: "white",
  },
  {
    name: "ProfileScreen editable input card",
    file: "screens/profile/profile-screen.tsx",
    styles: ["card"],
    surface: "white",
  },
  {
    name: "ProfileScreen read-only email card",
    file: "screens/profile/profile-screen.tsx",
    styles: ["card", "readOnlyCard"],
    surface: "controlFill",
  },
  {
    name: "TextInputModal input",
    file: "components/text-input-modal/index.tsx",
    styles: ["input"],
    surface: "white",
  },
  {
    name: "ReferralScreen share-link container",
    file: "screens/referral-screen/referral-screen.tsx",
    styles: ["shareLinkContainer"],
    surface: "white",
  },
  {
    name: "MultiPostingsTransactionScreen inactive auto tag",
    file: "screens/multi-postings-transaction/multi-postings-transaction-screen.tsx",
    styles: ["postingAutoTag"],
    surface: "white",
  },
  {
    name: "MultiPostingsTransactionScreen active auto tag",
    file: "screens/multi-postings-transaction/multi-postings-transaction-screen.tsx",
    styles: ["postingAutoTag", "postingAutoTagActive"],
    surface: "controlSelected",
  },
  {
    name: "LedgerSelectionScreen search field",
    file: "screens/ledger-selection/index.tsx",
    styles: ["search"],
    surface: "white",
  },
];

const stub: unknown = new Proxy(function () {}, {
  get: (_target, key) => {
    if (key === "__esModule") return true;
    if (key === Symbol.toPrimitive) return () => 0;
    return stub;
  },
  apply: () => stub,
});

function loadGetStyles(
  relativeFile: string,
): (theme: unknown) => Record<string, Record<string, string | number>> {
  const exports: Record<string, unknown> = {};
  const source = ts.transpileModule(
    fs.readFileSync(
      path.join(__dirname, "..", "..", "..", relativeFile),
      "utf8",
    ),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
      },
    },
  ).outputText;
  vm.runInNewContext(`${source}\nexports.__getStyles = getStyles;`, {
    exports,
    require: (id: string) =>
      id === "react-native"
        ? {
            StyleSheet: {
              create: (styles: unknown) => styles,
              hairlineWidth: 0.5,
            },
          }
        : id === "@/common/theme/spacing"
          ? { iconActionSize: 44 }
          : stub,
  });
  return exports.__getStyles as (
    theme: unknown,
  ) => Record<string, Record<string, string | number>>;
}

describe("interactive control borders", () => {
  for (const testCase of CONTROL_BORDER_CASES) {
    const getStyles = loadGetStyles(testCase.file);
    for (const name of THEME_NAMES) {
      it(`uses controlBorder (>= 3:1) for ${testCase.name} in ${name}`, () => {
        const theme = themes[name].colorTheme;
        const allStyles = getStyles(theme);
        const merged = Object.assign(
          {},
          ...testCase.styles.map((key) => allStyles[key]),
        ) as Record<string, string | number>;
        const surface = theme[testCase.surface] as string;
        expect(Number(merged.borderWidth) > 0).toBe(true);
        expect(merged.borderColor).toBe(theme.controlBorder);
        expect(
          contrastRatio(String(merged.borderColor), surface) >= NON_TEXT_BAR,
        ).toBe(true);
        if (typeof merged.backgroundColor === "string") {
          expect(
            contrastRatio(String(merged.borderColor), merged.backgroundColor) >=
              NON_TEXT_BAR,
          ).toBe(true);
        }
      });
    }
  }
});
