import type { BeancountError } from "@rustledger/wasm";
import { withIncludedOptionErrors } from "../included-option-errors";

/**
 * w31-routine/335: stock Beancount 3.2.3 checks each included file's `option` lines
 * with that file's own `Builder`, though it applies none of them beyond the
 * file. Every expected error below is the one stock's `bean-check` (or, for
 * the value tables, the option's own converter) gives for the same line;
 * the engine is handed none of these lines and read every one clean.
 */
const errorsOf = (
  included: string,
  other: Record<string, string> = {},
  main = 'include "b.bean"\n',
) =>
  withIncludedOptionErrors(
    [],
    { "main.bean": main, "b.bean": included, ...other },
    "main.bean",
  ).map((e) => `${e.file}:${e.line} ${e.code} ${e.message}`);

/** An `option` line for `value`, escaped as Beancount's lexer reads it. */
const optionLine = (name: string, value: string) =>
  `option "${name}" "${value.replace(/\\/gu, "\\\\").replace(/"/gu, '\\"')}"\n`;

describe("an option line in an included file", () => {
  it.each([
    ["bogus_option", "x", ["E7001 Invalid option: 'bogus_option'"]],
    [
      "experiment_explicit_tolerances",
      "TRUE",
      ["E7001 Invalid option: 'experiment_explicit_tolerances'"],
    ],
    ["Title", "x", ["E7001 Invalid option: 'Title'"]],
    ["", "x", ["E7001 Invalid option: ''"]],
    ["filename", "x", ["E7005 Option 'filename' may not be set"]],
    ["plugin", "x", ["E7005 Option 'plugin' may not be set"]],
    [
      "inferred_tolerance_default",
      "USD",
      [
        "E7002 Error for option 'inferred_tolerance_default': Invalid value 'USD'",
      ],
    ],
    [
      "inferred_tolerance_default",
      "USD:abc",
      [
        "E7002 Error for option 'inferred_tolerance_default': Invalid value 'USD:abc'",
      ],
    ],
    [
      "display_precision",
      "bad",
      ["E7002 Error for option 'display_precision': Invalid value 'bad'"],
    ],
    [
      "tolerance_multiplier",
      "abc",
      [
        "E7002 Error for option 'tolerance_multiplier': Impossible to create Decimal instance from abc: [<class 'decimal.ConversionSyntax'>]",
      ],
    ],
    [
      "plugin_processing_mode",
      "weird",
      [
        "E7002 Error for option 'plugin_processing_mode': Invalid value 'weird'",
      ],
    ],
    [
      "inferred_tolerance_multiplier",
      "0.6",
      ["E7004 Renamed to 'tolerance_multiplier'."],
    ],
    // Renamed first, then converted under its new name.
    [
      "inferred_tolerance_multiplier",
      "abc",
      [
        "E7004 Renamed to 'tolerance_multiplier'.",
        "E7002 Error for option 'tolerance_multiplier': Impossible to create Decimal instance from abc: [<class 'decimal.ConversionSyntax'>]",
      ],
    ],
    [
      "allow_pipe_separator",
      "TRUE",
      [
        "E7004 Allowing pipe separator temporarily; this will go away eventually.",
      ],
    ],
    [
      "allow_deprecated_none_for_tags_and_links",
      "x",
      ["E7004 Allowing None for tags and link will go away eventually."],
    ],
  ])("option %j %j is reported at its line", (name, value, expected) => {
    expect(errorsOf(`\n${optionLine(name, value)}`)).toEqual(
      expected.map((error) => `b.bean:2 ${error}`),
    );
  });

  it.each([
    ["title", "x"],
    ["operating_currency", "lowercase"],
    ["conversion_currency", "x"],
    ["documents", "x"],
    ["include", "c.bean"],
    ["input_hash", "x"],
    ["dcontext", "x"],
    ["commodities", "x"],
    ["long_string_maxlines", "abc"],
    ["render_commas", "maybe"],
    ["infer_tolerance_from_cost", "x"],
    ["use_precise_interpolation", "x"],
    ["insert_pythonpath", "TRUE"],
    ["tolerance_multiplier", ""],
    ["tolerance_multiplier", "Infinity"],
    ["tolerance_multiplier", " 0.5 "],
    ["inferred_tolerance_default", "USD:0.01x"],
    ["inferred_tolerance_default", "*:0.5"],
    ["display_precision", "USD:0.01"],
    ["plugin_processing_mode", "raw"],
    ["plugin_processing_mode", "default"],
    // Reported where the file's own options are read for it: w31-routine/251 and
    // w31-routine/246.
    ["name_assets", "支出"],
    ["account_current_earnings", "收益"],
    ["booking_method", "fifo"],
  ])("option %j %j, which stock takes here, is not", (name, value) => {
    expect(errorsOf(optionLine(name, value))).toEqual([]);
  });

  it("is read as stock's lexer reads it", () => {
    const included = [
      // Escapes decoded, a value over two lines, an indented line.
      'option "bo\\"gus" "x"',
      'option "plugin_processing_mode" "a',
      'b"',
      '  option "plugin" "x" ; a comment',
      // A directive stock's parser reads past an error before it.
      '// option "after_slash" "x"',
      // Text after the value is a syntax error, reported elsewhere.
      'option "trailer" "x" extra',
      // Comments, skipped lines and strings hold no directive.
      '; option "commented" "x"',
      '* option "skipped" "x"',
      '2026-01-01 note Assets:Cash "option \\"quoted\\" \\"x\\""',
      'option"glued""x"',
    ].join("\r\n");
    expect(errorsOf(`${included}\r\n`)).toEqual([
      `b.bean:1 E7001 Invalid option: 'bo"gus'`,
      "b.bean:2 E7002 Error for option 'plugin_processing_mode': Invalid value 'a\r\nb'",
      "b.bean:4 E7005 Option 'plugin' may not be set",
      "b.bean:5 E7001 Invalid option: 'after_slash'",
      "b.bean:10 E7001 Invalid option: 'glued'",
    ]);
  });

  it("is reported in every file the entry point loads, once, and in none other", () => {
    expect(
      errorsOf(
        'include "c.bean"\ninclude "main.bean"\noption "in_b" "x"\n',
        {
          "c.bean": 'option "in_c" "x"\n',
          "sub/d.bean": 'option "in_d" "x"\n',
          "unreached.bean": 'option "unreached" "x"\n',
        },
        'option "in_main" "x"\ninclude "b.bean"\ninclude "c.bean"\ninclude "sub/*.bean"\n',
      ),
    ).toEqual([
      "b.bean:3 E7001 Invalid option: 'in_b'",
      "c.bean:1 E7001 Invalid option: 'in_c'",
      "sub/d.bean:1 E7001 Invalid option: 'in_d'",
    ]);
  });

  it("leaves the errors it is handed as they are", () => {
    const engine: BeancountError = {
      message: "engine",
      code: "E1001",
      phase: "validate",
      hint: null,
      file: "main.bean",
      line: 1,
      column: 1,
      end_line: null,
      end_column: null,
      severity: "error",
    };
    const files = { "main.bean": 'include "b.bean"\n', "b.bean": "" };
    expect(withIncludedOptionErrors([engine], files, "main.bean")).toEqual([
      engine,
    ]);
  });
});

/**
 * `tolerance_multiplier`'s converter is `D()` (`beancount.core.number`),
 * Python's `Decimal()` after dropping commas and spaces: each value's
 * expected error is stock's own, `null` where it converts.
 */
describe("a tolerance_multiplier value", () => {
  const syntax = (value: string) =>
    `Impossible to create Decimal instance from ${value}: [<class 'decimal.ConversionSyntax'>]`;
  const range = (value: string) =>
    `Impossible to create Decimal instance from ${value}: [<class 'decimal.InvalidOperation'>]`;
  it.each([
    ["", null],
    [" ", syntax(" ")],
    ["+1", null],
    ["1.", null],
    [".5", null],
    [".", syntax(".")],
    ["1E+5", null],
    ["1e", syntax("1e")],
    ["e5", syntax("e5")],
    ["-INF", null],
    ["infinity1", syntax("infinity1")],
    ["NaN12", null],
    ["snan5", null],
    ["nan1.2", syntax("nan1.2")],
    ["1__0", null],
    ["_1", null],
    ["in_f", null],
    ["_", syntax("_")],
    ["\t1\u00a0", null],
    ["\u00a0", syntax("\u00a0")],
    ["1\u200b", syntax("1\u200b")],
    ["١٢", null],
    ["１２", null],
    ["𝟙", null],
    ["1e-٣", null],
    ["Ⅷ", syntax("Ⅷ")],
    ["²", syntax("²")],
    ["1,000", null],
    ["1 000", null],
    [",", syntax(",")],
    ["0x10", syntax("0x10")],
    ["--1", syntax("--1")],
    ["1/2", syntax("1/2")],
    ["1.2.3", syntax("1.2.3")],
    ["1e999999999999999999", null],
    ["1e1000000000000000000", range("1e1000000000000000000")],
    ["10e999999999999999999", range("10e999999999999999999")],
    ["0.1e1000000000000000000", null],
    ["00010e999999999999999998", null],
    ["١e1000000000000000000", range("١e1000000000000000000")],
    ["0e999999999999999999", null],
    ["0e1000000000000000000", range("0e1000000000000000000")],
    ["1e-1999999999999999997", null],
    ["1e-1999999999999999998", range("1e-1999999999999999998")],
    ["11e-1999999999999999998", range("11e-1999999999999999998")],
    ["0.000e-1999999999999999994", null],
    ["0.000e-1999999999999999995", range("0.000e-1999999999999999995")],
    ["0.0000001e-1999999999999999990", null],
    ["1e+0000000000000000000000005", null],
  ])("%j is converted as stock converts it", (value, expected) => {
    expect(errorsOf(optionLine("tolerance_multiplier", value))).toEqual(
      expected === null
        ? []
        : [
            `b.bean:1 E7002 Error for option 'tolerance_multiplier': ${expected}`,
          ],
    );
  });
});

/** `options_validate_tolerance_map`: `re.match(r"(.*):([\d\.]+)")`, then `D()`. */
describe("an inferred_tolerance_default value", () => {
  it.each([
    ["USD:0.01:abc", null],
    ["A:B:0.5", null],
    [":0.5", null],
    ["USD:١", null],
    ["USD:1e3", null],
    ["USD:5.", null],
    ["USD:", "Invalid value 'USD:'"],
    ["USD:-0.5", "Invalid value 'USD:-0.5'"],
    ["", "Invalid value ''"],
    ["USD\n:0.01", "Invalid value 'USD\n:0.01'"],
    [
      "USD:1.2.3",
      "Impossible to create Decimal instance from 1.2.3: [<class 'decimal.ConversionSyntax'>]",
    ],
    [
      "USD:..",
      "Impossible to create Decimal instance from ..: [<class 'decimal.ConversionSyntax'>]",
    ],
  ])("%j is converted as stock converts it", (value, expected) => {
    expect(errorsOf(optionLine("inferred_tolerance_default", value))).toEqual(
      expected === null
        ? []
        : [
            `b.bean:1 E7002 Error for option 'inferred_tolerance_default': ${expected}`,
          ],
    );
  });
});
