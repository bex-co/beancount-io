import type { BeancountError } from "@rustledger/wasm";
import {
  isRawPluginProcessing,
  locateOptionErrors,
  reconcileOptionErrors,
} from "../option-validation";

// w21/308: Beancount's own default `account_previous_balances` and
// `account_rounding` raised red E7002 / E7007 errors that bean-check accepts.
const error = (
  message: string,
  severity: BeancountError["severity"] = "error",
): BeancountError => ({
  message,
  code: null,
  phase: null,
  hint: null,
  file: null,
  line: null,
  column: null,
  end_line: null,
  end_column: null,
  severity,
});

describe("reconcileOptionErrors", () => {
  it("drops E7002 for a valid leaf Beancount joins under Equity", () => {
    for (const leaf of ["Opening-Balances", "Rounding", "Earnings", "401k"]) {
      expect(
        reconcileOptionErrors([
          error(`[E7002] Invalid leaf account name: '${leaf}'`),
        ]),
      ).toEqual([]);
    }
  });

  it("keeps E7002 for a leaf that is not a valid component", () => {
    for (const leaf of [
      "rounding",
      "my rounding",
      "Under_score",
      "-Lead",
      "",
      // Caseless, titlecase and a combining mark: stock's `is_valid_leaf`
      // refuses each too (w31-routine/251).
      "收益",
      "ǅx",
      "Cafe\u0301",
    ]) {
      const bad = error(`[E7002] Invalid leaf account name: '${leaf}'`);
      expect(reconcileOptionErrors([bad])).toEqual([bad]);
    }
  });

  it("downgrades E7007 to a warning and keeps its text", () => {
    const notice = error(
      "[E7007] Option 'account_rounding' is accepted for compatibility but has no effect: no rounding residual is produced.",
    );
    expect(reconcileOptionErrors([notice])).toEqual([
      { ...notice, severity: "warning" },
    ]);
  });

  // w31-routine/139: bean-check overwrites a scalar option set twice and reports
  // nothing; the engine applies the last value too.
  it("downgrades a repeated scalar option to a warning", () => {
    for (const name of ["title", "booking_method", "name_income"]) {
      const repeated = error(
        `[E7003] Option "${name}" is set more than once; the last value wins`,
      );
      expect(reconcileOptionErrors([repeated])).toEqual([
        { ...repeated, severity: "warning" },
      ]);
    }
  });

  // w31-routine/139: bean-check reads any value of these two booleans without error.
  it("drops E7002 for a boolean spelling Beancount reads", () => {
    for (const [name, value] of [
      ["render_commas", "yes"],
      ["render_commas", "no"],
      ["render_commas", "on"],
      ["infer_tolerance_from_cost", "maybe"],
      ["infer_tolerance_from_cost", "yes"],
      ["infer_tolerance_from_cost", ""],
    ]) {
      expect(
        reconcileOptionErrors([
          error(
            `[E7002] Invalid value "${value}" for option "${name}": expected TRUE, FALSE, 1 or 0`,
          ),
        ]),
      ).toEqual([]);
    }
  });

  it("keeps every other invalid option value", () => {
    const kept = [
      error(
        '[E7002] Invalid value "BOGUS" for option "booking_method": expected one of STRICT, STRICT_WITH_SIZE, FIFO, LIFO, HIFO, AVERAGE, NONE',
      ),
      error(
        '[E7002] Invalid value "abc" for option "inferred_tolerance_multiplier": expected decimal number',
      ),
      error(
        '[E7002] Invalid value "yes" for option "some_other_flag": expected TRUE, FALSE, 1 or 0',
      ),
    ];
    expect(reconcileOptionErrors(kept)).toEqual(kept);
  });

  it("leaves every other error alone, in order", () => {
    const others = [
      error("[E7006] Document root 'x' does not exist"),
      error("Balance failed", "error"),
      error("note", "warning"),
    ];
    expect(reconcileOptionErrors(others)).toEqual(others);
  });
});

// w21/309: option errors came with no file, line or code, so their rows could
// not be tapped and no editor banner listed them.
describe("locateOptionErrors", () => {
  const main = [
    '; an option here must not match: option "bogus_option" "x"',
    'option "bogus_option" "x"',
    'option "operating_currency" "USD"',
    'option "render_commas" "maybe"',
    'option "title" "A"',
    'option "title" "B"',
    'option "name_assets" "assets"',
    'option "account_rounding" "Rounding"',
    'option "inferred_tolerance_multiplier" "3"',
    "",
  ].join("\n");
  const files = { "main.bean": main, "sub.bean": 'option "title" "C"\n' };
  const locate = (message: string) =>
    locateOptionErrors([error(message)], files, "main.bean")[0]!;

  it("puts an invalid option on its line and moves the tag into code", () => {
    expect(locate('[E7001] Invalid option "bogus_option"')).toMatchObject({
      code: "E7001",
      message: 'Invalid option "bogus_option"',
      file: "main.bean",
      line: 2,
    });
  });

  it("finds the option by the value a message quotes", () => {
    expect(
      locate(
        '[E7002] Invalid value "maybe" for option "render_commas": expected TRUE, FALSE, 1 or 0',
      ),
    ).toMatchObject({ code: "E7002", file: "main.bean", line: 4 });
    expect(
      locate("[E7008] Invalid account type name: 'assets' cannot begin"),
    ).toMatchObject({
      code: "E7008",
      line: 7,
    });
  });

  it("puts a repeated option on its last line", () => {
    expect(
      locate(
        '[E7003] Option "title" is set more than once; the last value wins',
      ),
    ).toMatchObject({ code: "E7003", line: 6 });
  });

  it("keeps the severity and locates a warning too", () => {
    const [located] = locateOptionErrors(
      [error("[E7007] Option 'account_rounding' has no effect", "warning")],
      files,
      "main.bean",
    );
    expect(located).toMatchObject({
      severity: "warning",
      code: "E7007",
      line: 8,
    });
  });

  // w1/209: E7004 quotes only the new name; the line declares the old one.
  it("puts a renamed option on the line that uses its old name", () => {
    expect(locate("[E7004] Renamed to 'tolerance_multiplier'.")).toMatchObject({
      code: "E7004",
      message: "Renamed to 'tolerance_multiplier'.",
      file: "main.bean",
      line: 9,
    });
  });

  it("moves the tag into code where it cannot place, and leaves the rest alone", () => {
    const unknown = error('[E7001] Invalid option "not_in_the_file"');
    const placed = { ...error("Balance failed"), file: "main.bean", line: 9 };
    const root = error("[E7006] Document root 'x' does not exist");
    expect(
      locateOptionErrors([unknown, placed, root], files, "main.bean"),
    ).toEqual([
      // Unplaced, but its code is a field, not a tag in the text (w1/209).
      {
        ...unknown,
        code: "E7001",
        message: 'Invalid option "not_in_the_file"',
      },
      placed,
      root,
    ]);
    expect(locateOptionErrors([unknown], {}, "main.bean")).toEqual([unknown]);
  });

  // w31-routine/555: stock Beancount and rustledger accept optional whitespace
  // around quoted option strings and decode string-literal escapes.
  it("places E7001/E7002/E7004 on no-space, escaped, and BOM option lines", () => {
    const spacedAndEscaped = [
      '\uFEFFoption"bom_opt""v"',
      'option"bogus_opt""val"',
      'option "bogus_\\opt" "val"',
      'option"tolerance_multiplier""abc"',
      'option "t\\olerance_multiplier" "a\\bc"',
      'option"inferred_tolerance_multiplier""3"',
      'option "inferred_t\\olerance_multiplier" "3"',
      'option "use_p\\recise_interpolation" "TRUE"',
      'option "name_assets" "a\\ssets"',
      "",
    ].join("\n");
    const locateIn = (source: string, message: string) =>
      locateOptionErrors(
        [error(message)],
        { "main.bean": source },
        "main.bean",
      )[0]!;

    expect(
      locateIn(spacedAndEscaped, '[E7001] Invalid option "bom_opt"'),
    ).toMatchObject({ code: "E7001", file: "main.bean", line: 1 });
    expect(
      locateIn(
        'option"bogus_opt""val"\n',
        '[E7001] Invalid option "bogus_opt"',
      ),
    ).toMatchObject({ code: "E7001", file: "main.bean", line: 1 });
    expect(
      locateIn(spacedAndEscaped, '[E7001] Invalid option "bogus_opt"'),
    ).toMatchObject({ code: "E7001", file: "main.bean", line: 3 });
    expect(
      locateIn(
        'option"tolerance_multiplier""abc"\n',
        '[E7002] Invalid value "abc" for option "tolerance_multiplier": expected decimal number',
      ),
    ).toMatchObject({ code: "E7002", file: "main.bean", line: 1 });
    expect(
      locateIn(
        spacedAndEscaped,
        '[E7002] Invalid value "abc" for option "tolerance_multiplier": expected decimal number',
      ),
    ).toMatchObject({ code: "E7002", file: "main.bean", line: 5 });
    expect(
      locateIn(
        'option"inferred_tolerance_multiplier""3"\n',
        "[E7004] Renamed to 'tolerance_multiplier'.",
      ),
    ).toMatchObject({ code: "E7004", file: "main.bean", line: 1 });
    expect(
      locateIn(spacedAndEscaped, "[E7004] Renamed to 'tolerance_multiplier'."),
    ).toMatchObject({ code: "E7004", file: "main.bean", line: 7 });
    // `\r` decodes to CR (not `r`), matching rustledger's E7001 message.
    expect(
      locateIn(
        spacedAndEscaped,
        '[E7001] Invalid option "use_p\recise_interpolation"',
      ),
    ).toMatchObject({ code: "E7001", file: "main.bean", line: 8 });
    expect(
      locateIn(
        spacedAndEscaped,
        "[E7008] Invalid account type name: 'assets' cannot begin",
      ),
    ).toMatchObject({ code: "E7008", file: "main.bean", line: 9 });
  });

  it("ignores option-like lines swallowed by stray-quote or tag-line strings", () => {
    const withStrayQuote = [
      'option "bogus_opt" "real"',
      '2026-08-29 note Assets:Cash "Start',
      'option "bogus_opt" "real"',
      'end"',
      "",
    ].join("\n");
    expect(
      locateOptionErrors(
        [error('[E7001] Invalid option "bogus_opt"')],
        { "main.bean": withStrayQuote },
        "main.bean",
      )[0],
    ).toMatchObject({ code: "E7001", file: "main.bean", line: 1 });

    const withRunaway = [
      '#NOTE bought a 27" monitor',
      'option "bogus_opt" "val"',
      "",
    ].join("\n");
    expect(
      locateOptionErrors(
        [error('[E7001] Invalid option "bogus_opt"')],
        { "main.bean": withRunaway },
        "main.bean",
      )[0],
    ).toMatchObject({ code: "E7001", file: null, line: null });
  });
});

// w21/656: the engine ignores `option "plugin_processing_mode" "raw"`.
describe("raw plugin processing", () => {
  const main = (text: string) => ({ "main.bean": text, "x.bean": "" });

  it("is read from the entry point's last declaration", () => {
    expect(
      isRawPluginProcessing(
        main('option "plugin_processing_mode" "raw"\n'),
        "main.bean",
      ),
    ).toBe(true);
    expect(
      isRawPluginProcessing(
        main(
          'option "plugin_processing_mode" "raw"\noption "plugin_processing_mode" "default"\n',
        ),
        "main.bean",
      ),
    ).toBe(false);
    expect(
      isRawPluginProcessing(
        main('; option "plugin_processing_mode" "raw"\n'),
        "main.bean",
      ),
    ).toBe(false);
    // Text after the value is a syntax error stock drops (w31-routine/184).
    expect(
      isRawPluginProcessing(
        main('option "plugin_processing_mode" "raw" extra\n'),
        "main.bean",
      ),
    ).toBe(false);
    expect(
      isRawPluginProcessing(
        main('option "plugin_processing_mode" "raw" ; note\n'),
        "main.bean",
      ),
    ).toBe(true);
    // Beancount reads options only from the entry point.
    expect(
      isRawPluginProcessing(
        {
          "main.bean": "",
          "x.bean": 'option "plugin_processing_mode" "raw"\n',
        },
        "main.bean",
      ),
    ).toBe(false);
  });

  // w31-routine/555: optional whitespace, escape decoding, and string boundaries.
  it.each([
    ["no spaces", 'option"plugin_processing_mode""raw"\n'],
    ["no space after option", 'option"plugin_processing_mode" "raw"\n'],
    ["no space between strings", 'option "plugin_processing_mode""raw"\n'],
    ["escaped name", 'option "plugin_\\processing_mode" "raw"\n'],
    ["escaped value", 'option "plugin_processing_mode" "ra\\w"\n'],
    ["escaped name and value", 'option"plugin_\\processing_mode""ra\\w"\n'],
    ["leading UTF-8 BOM", '\uFEFFoption"plugin_processing_mode""raw"\n'],
  ])("enables raw mode for %s", (_label, source) => {
    expect(isRawPluginProcessing(main(source), "main.bean")).toBe(true);
  });

  it("lets a later no-space or escaped declaration turn raw mode back off", () => {
    expect(
      isRawPluginProcessing(
        main(
          'option "plugin_processing_mode" "raw"\noption"plugin_\\processing_mode""defa\\ult"\n',
        ),
        "main.bean",
      ),
    ).toBe(false);
  });

  it.each([
    [
      "option swallowed by a stray-quote multiline note",
      '2026-08-29 note Assets:Cash "Start\noption "plugin_processing_mode" "raw"\nend"\n',
    ],
    [
      "option swallowed by a tag-line runaway string",
      '#NOTE bought a 27" monitor\noption "plugin_processing_mode" "raw"\n',
    ],
    [
      "control-escaped name (\\n is newline)",
      'option "plugi\\n_processing_mode" "raw"\n',
    ],
    [
      "control-escaped value (\\n is newline)",
      'option "plugin_processing_mode" "r\\naw"\n',
    ],
    [
      "no-space option with trailing junk",
      'option"plugin_processing_mode""raw" extra\n',
    ],
  ])("does not enable raw mode for %s", (_label, source) => {
    expect(isRawPluginProcessing(main(source), "main.bean")).toBe(false);
  });
});
