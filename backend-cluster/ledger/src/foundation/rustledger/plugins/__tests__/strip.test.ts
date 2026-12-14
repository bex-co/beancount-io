import type { FileMap } from "@rustledger/wasm";
import {
  neutralizeIncludedOptionsAndPlugins,
  runPluginBundlesAsMembers,
  stripFavaPlugins,
  stripUnavailablePlugins,
} from "../strip";

describe("stripFavaPlugins", () => {
  it("blanks fava.plugins.* lines in place, keeps native plugins, preserves line numbers", () => {
    const source = [
      'option "title" "My Ledger"', // line 1
      'plugin "beancount.plugins.auto_accounts"', // line 2 (native — keep)
      'plugin "fava.plugins.amortize_over"', // line 3 (fava — strip)
      'plugin "fava.plugins.link_documents" "cfg"', // line 4 (fava + config — strip)
      "", // line 5
      "2020-01-01 open Assets:Cash", // line 6
    ].join("\n");
    const files: FileMap = { "main.bean": source };

    const { strippedFiles, stripped } = stripFavaPlugins(files, "main.bean");

    expect(stripped).toEqual([
      { name: "fava.plugins.amortize_over", line: 3 },
      { name: "fava.plugins.link_documents", line: 4 },
    ]);
    const out = strippedFiles["main.bean"].split("\n");
    expect(out).toHaveLength(6); // line count (and thus line numbers) preserved
    expect(out[1]).toBe('plugin "beancount.plugins.auto_accounts"'); // native untouched
    expect(out[2]).toBe(""); // amortize blanked
    expect(out[3]).toBe(""); // link_documents blanked
    expect(out[5]).toBe("2020-01-01 open Assets:Cash");
  });

  // w31-routine/099: Beancount skips a whole line starting with any of `*#:!&?%`,
  // and a `"` on it opens no string, so the plugin after it is still read.
  it.each(
    ["*", "#", ":", "!", "&", "?", "%"].flatMap((start) => [
      [start, "without a quote", ""],
      [start, "with an unmatched quote", ' 5"'],
    ]),
  )("strips the plugin after a %s line %s", (start, _case, quote) => {
    const files: FileMap = {
      "main.bean": `${start} a note${quote}\nplugin "fava.plugins.amortize_over"\n`,
    };
    const { strippedFiles, stripped } = stripFavaPlugins(files, "main.bean");
    expect(stripped).toEqual([{ name: "fava.plugins.amortize_over", line: 2 }]);
    expect(strippedFiles["main.bean"]).toBe(`${start} a note${quote}\n\n`);
  });

  // w31-routine/269: a quote on a column-0 tag line opens a string that runs to the
  // next `"`: a plugin line it closes in is no plugin to stock, and one below
  // the line it closes on is read.
  it("reads plugins after a tag line's quote as stock does", () => {
    const tag = '#NOTE bought a 27" monitor';
    const amortize = 'plugin "fava.plugins.amortize_over"';
    expect(
      stripFavaPlugins({ "main.bean": `${tag}\n${amortize}\n` }, "main.bean")
        .stripped,
    ).toEqual([]);
    const below: FileMap = {
      "main.bean": `${tag}\n2026-08-30 * "Coffee qa"\n  Assets:Cash  -4.50 USD\n${amortize}\n`,
    };
    expect(stripFavaPlugins(below, "main.bean").stripped).toEqual([
      { name: "fava.plugins.amortize_over", line: 4 },
    ]);
  });

  it("returns the same FileMap reference when there is nothing to strip", () => {
    const files: FileMap = {
      "main.bean":
        'plugin "beancount.plugins.auto_accounts"\n2020-01-01 open Assets:Cash\n',
    };
    const result = stripFavaPlugins(files, "main.bean");
    expect(result.stripped).toEqual([]);
    expect(result.strippedFiles).toBe(files);
  });

  it("only scans the entry-point file", () => {
    const files: FileMap = {
      "main.bean": 'include "included.bean"',
      "included.bean": 'plugin "fava.plugins.amortize_over"',
    };
    const { strippedFiles, stripped } = stripFavaPlugins(files, "main.bean");
    expect(stripped).toEqual([]);
    expect(strippedFiles["included.bean"]).toBe(
      'plugin "fava.plugins.amortize_over"',
    );
  });

  it("returns the same reference when the entry point is absent", () => {
    const files: FileMap = { "other.bean": "" };
    const result = stripFavaPlugins(files, "main.bean");
    expect(result.strippedFiles).toBe(files);
    expect(result.stripped).toEqual([]);
  });
});

describe("stripUnavailablePlugins", () => {
  it("blanks unrealized in both spellings and reports its original source line", () => {
    const files = {
      "main.bean": [
        'plugin "unrealized"',
        'plugin "beancount.plugins.implicit_prices"',
        '  plugin "beancount.plugins.unrealized" "Unrealized" ; legacy',
        "2026-01-01 open Assets:Cash",
      ].join("\n"),
    };

    const result = stripUnavailablePlugins(files, "main.bean");
    expect(result.strippedFiles["main.bean"].split("\n")).toEqual([
      "",
      'plugin "beancount.plugins.implicit_prices"',
      "",
      "2026-01-01 open Assets:Cash",
    ]);
    expect(result.errors).toMatchObject([
      {
        code: "E8005",
        severity: "error",
        file: "main.bean",
        line: 1,
        message: 'Unavailable plugin "unrealized" in Beancount 3',
      },
      {
        code: "E8005",
        severity: "error",
        file: "main.bean",
        line: 3,
        message:
          'Unavailable plugin "beancount.plugins.unrealized" in Beancount 3',
      },
    ]);
  });

  // w31-routine/172: the engine runs its own plugin for each of these names, where
  // stock Beancount 3.2.3 cannot import the module at all.
  it("blanks every name stock Beancount cannot import, keeping what it can", () => {
    const files = {
      "main.bean": [
        "plugin \"beancount.plugins.rename_accounts\" \"{'A:B': 'A:C'}\"",
        'plugin "noduplicates"',
        'plugin "beancount.plugins.tag_pending"',
        'plugin "beancount.plugins.noduplicates"',
        'plugin "fava.plugins.link_documents"',
        'plugin "my_plugins.rules"',
        'plugin "effective_date"',
        "plugin \"foo.rename_accounts\" \"{'A:B': 'A:C'}\"",
      ].join("\n"),
    };

    const result = stripUnavailablePlugins(files, "main.bean");
    expect(result.strippedFiles["main.bean"].split("\n")).toEqual([
      "",
      "",
      "",
      'plugin "beancount.plugins.noduplicates"',
      'plugin "fava.plugins.link_documents"',
      "",
      "",
      "",
    ]);
    expect(
      result.errors.map(({ code, file, line, message, hint }) => ({
        code,
        file,
        line,
        message,
        hint,
      })),
    ).toEqual([
      {
        code: "E8005",
        file: "main.bean",
        line: 1,
        message:
          'Unknown plugin "beancount.plugins.rename_accounts": Beancount.io can\'t run this plugin',
        hint: expect.stringContaining("Remove the plugin line"),
      },
      {
        code: "E8005",
        file: "main.bean",
        line: 2,
        message:
          'Unknown plugin "noduplicates": Beancount.io can\'t run this plugin',
        hint: 'Did you mean "beancount.plugins.noduplicates"?',
      },
      {
        code: "E8005",
        file: "main.bean",
        line: 3,
        message:
          'Unknown plugin "beancount.plugins.tag_pending": Beancount.io can\'t run this plugin',
        hint: expect.stringContaining("Remove the plugin line"),
      },
      {
        code: "E8005",
        file: "main.bean",
        line: 6,
        message:
          'Unknown plugin "my_plugins.rules": Beancount.io can\'t run this plugin',
        hint: expect.stringContaining("Remove the plugin line"),
      },
      {
        code: "E8005",
        file: "main.bean",
        line: 7,
        message:
          'Unknown plugin "effective_date": Beancount.io can\'t run this plugin',
        hint: expect.stringContaining("Remove the plugin line"),
      },
      // w31-routine/173: a dotted path no longer runs the engine's plugin of its last
      // segment.
      {
        code: "E8005",
        file: "main.bean",
        line: 8,
        message:
          'Unknown plugin "foo.rename_accounts": Beancount.io can\'t run this plugin',
        hint: expect.stringContaining("Remove the plugin line"),
      },
    ]);
  });

  // w31-routine/371: the engine pads, checks and finds documents itself, and refused
  // these names; the parse runs each step only where stock does.
  it("blanks Beancount's own steps with no error, and reports one with a config", () => {
    const files = {
      "main.bean": [
        'plugin "beancount.ops.documents"',
        'plugin "beancount.ops.pad"',
        'plugin "beancount.ops.balance"',
        'plugin "beancount.ops.documents" "x"',
        'plugin "beancount.ops.balance" ""',
        "2026-01-01 open Assets:Cash",
      ].join("\n"),
    };

    const result = stripUnavailablePlugins(files, "main.bean");
    expect(result.strippedFiles["main.bean"].split("\n")).toEqual([
      "",
      "",
      "",
      "",
      "",
      "2026-01-01 open Assets:Cash",
    ]);
    expect(
      result.errors.map(({ code, line, message }) => ({ code, line, message })),
    ).toEqual([
      {
        code: null,
        line: 4,
        message:
          'Error applying plugin "beancount.ops.documents": process_documents() takes 2 positional arguments but 3 were given',
      },
      {
        code: null,
        line: 4,
        message:
          'Error applying plugin "beancount.ops.documents": verify_document_files_exist() takes 2 positional arguments but 3 were given',
      },
      {
        code: null,
        line: 5,
        message:
          'Error applying plugin "beancount.ops.balance": check() takes 2 positional arguments but 3 were given',
      },
    ]);
  });

  // w31-routine/237: a config written one key per line is one directive, which the
  // engine ran when only its first line was read.
  it("blanks every line of a refused plugin written over several, reporting its first", () => {
    const files = {
      "main.bean": [
        'option "operating_currency" "USD"',
        'plugin "beancount.plugins.rename_accounts" "{',
        "  'Expenses:Food:Coffee': 'Expenses:Food:Restaurants',",
        '}"',
        '  plugin "beancount_reds_plugins.effective_date.effective_date" "{',
        "  'Expenses': {'earnings_account': 'Equity:Earnings:Current'},",
        '}" ; reds',
        'plugin "beancount.plugins.check_commodity" "{',
        "  'Assets:.*': 'VT.*',",
        '}"',
        "2026-01-01 open Assets:Cash",
      ].join("\n"),
    };
    const result = stripUnavailablePlugins(files, "main.bean");
    expect(result.strippedFiles["main.bean"].split("\n")).toEqual([
      'option "operating_currency" "USD"',
      "",
      "",
      "",
      "",
      "",
      "",
      'plugin "beancount.plugins.check_commodity" "{',
      "  'Assets:.*': 'VT.*',",
      '}"',
      "2026-01-01 open Assets:Cash",
    ]);
    expect(result.errors.map(({ line, message }) => [line, message])).toEqual([
      [
        2,
        'Unknown plugin "beancount.plugins.rename_accounts": Beancount.io can\'t run this plugin',
      ],
      [
        5,
        'Unknown plugin "beancount_reds_plugins.effective_date.effective_date": Beancount.io can\'t run this plugin',
      ],
    ]);
  });

  it("leaves plugin text in comments, quoted content and included files alone", () => {
    const plugin = 'plugin "beancount.plugins.unrealized"';
    const files = {
      "main.bean": [
        `; ${plugin}`,
        '2026-01-01 note Assets:Cash "continued',
        plugin,
        'text"',
        'include "included.bean"',
      ].join("\n"),
      "included.bean": plugin,
    };
    const result = stripUnavailablePlugins(files, "main.bean");
    expect(result.strippedFiles).toBe(files);
    expect(result.errors).toEqual([]);
  });

  // w31-routine/190: stock's currency_accounts books its legs under
  // `Equity:CurrencyAccounts` when its config is not a valid account name,
  // where the engine used the text as written.
  describe("currency_accounts", () => {
    const CURRENCY_ACCOUNTS = "beancount.plugins.currency_accounts";
    const ledger = (pluginLine: string) => ({
      "main.bean": [
        'option "operating_currency" "USD"',
        pluginLine,
        "2026-01-01 open Assets:Cash",
      ].join("\n"),
    });

    it.each([
      ["no root", "CurrencyAccounts"],
      ["a lower-case component", "Equity:trading"],
      ["a lower-case root", "equity:Trading"],
      ["a trailing colon", "Equity:CA:"],
      ["a space inside", "Equity:Currency Accounts"],
      ["an underscore", "Equity:Currency_Accounts"],
      ["an empty config", ""],
      ["a blank config", "   "],
    ])(
      "hands the engine Equity:CurrencyAccounts for a base with %s",
      (_case, config) => {
        const result = stripUnavailablePlugins(
          ledger(`plugin "${CURRENCY_ACCOUNTS}" "${config}" ; trading`),
          "main.bean",
        );
        expect(result.strippedFiles["main.bean"].split("\n")).toEqual([
          'option "operating_currency" "USD"',
          `plugin "${CURRENCY_ACCOUNTS}" "Equity:CurrencyAccounts"`,
          "2026-01-01 open Assets:Cash",
        ]);
        expect(result.errors).toEqual([]);
      },
    );

    it.each([
      "Equity:Trading",
      "Capital:CA",
      "Equity:CurrencyAccounts:Spot",
      "Equity:2026",
      "Équité:Währung-FX",
    ])("leaves the valid base %s as written", (config) => {
      const files = ledger(`plugin "${CURRENCY_ACCOUNTS}" "${config}"`);
      const result = stripUnavailablePlugins(files, "main.bean");
      expect(result.strippedFiles).toBe(files);
      expect(result.errors).toEqual([]);
    });

    it("hands the engine a valid base without its surrounding space, as stock strips it", () => {
      const result = stripUnavailablePlugins(
        ledger(`plugin "${CURRENCY_ACCOUNTS}" "  Equity:Trading\\t"`),
        "main.bean",
      );
      expect(result.strippedFiles["main.bean"].split("\n")[1]).toBe(
        `plugin "${CURRENCY_ACCOUNTS}" "Equity:Trading"`,
      );
      expect(result.errors).toEqual([]);
    });

    it("hands the engine the base of a config written over several lines, on its first", () => {
      const result = stripUnavailablePlugins(
        {
          "main.bean": [
            'option "operating_currency" "USD"',
            `plugin "${CURRENCY_ACCOUNTS}" "`,
            "  Equity:Trading",
            '" ; trading',
            "2026-01-01 open Assets:Cash",
          ].join("\n"),
        },
        "main.bean",
      );
      expect(result.strippedFiles["main.bean"].split("\n")).toEqual([
        'option "operating_currency" "USD"',
        `plugin "${CURRENCY_ACCOUNTS}" "Equity:Trading"`,
        "",
        "",
        "2026-01-01 open Assets:Cash",
      ]);
      expect(result.errors).toEqual([]);
    });

    it("blanks the plugin with no config and reports it on its line, as stock's plugin fails", () => {
      const result = stripUnavailablePlugins(
        ledger(`  plugin "${CURRENCY_ACCOUNTS}" ; no base`),
        "main.bean",
      );
      expect(result.strippedFiles["main.bean"].split("\n")).toEqual([
        'option "operating_currency" "USD"',
        "",
        "2026-01-01 open Assets:Cash",
      ]);
      expect(result.errors).toEqual([
        expect.objectContaining({
          code: "E8005",
          severity: "error",
          phase: "plugin",
          file: "main.bean",
          line: 2,
          message: `Plugin "${CURRENCY_ACCOUNTS}" needs a configuration string: the base account for its currency accounts`,
          hint: `Add the base account as its config: plugin "${CURRENCY_ACCOUNTS}" "Equity:CurrencyAccounts"`,
        }),
      ]);
    });

    it("leaves the plugin in a comment, a string or an included file alone", () => {
      const plugin = `plugin "${CURRENCY_ACCOUNTS}"`;
      const files = {
        "main.bean": [
          `; ${plugin} "CurrencyAccounts"`,
          '2026-01-01 note Assets:Cash "continued',
          plugin,
          'text"',
          'include "included.bean"',
        ].join("\n"),
        "included.bean": `${plugin} "CurrencyAccounts"`,
      };
      const result = stripUnavailablePlugins(files, "main.bean");
      expect(result.strippedFiles).toBe(files);
      expect(result.errors).toEqual([]);
    });
  });
});

// w31-routine/155: the engine has no `auto`, and its `pedantic` runs no check_drained.
describe("runPluginBundlesAsMembers", () => {
  const rewrite = (...lines: string[]) =>
    runPluginBundlesAsMembers({ "main.bean": lines.join("\n") }, "main.bean")[
      "main.bean"
    ]!.split("\n");

  it("runs auto as auto_accounts then implicit_prices, keeping every line", () => {
    expect(
      rewrite('plugin "beancount.plugins.auto"', "2026-01-01 open Assets:Cash"),
    ).toEqual([
      "",
      "2026-01-01 open Assets:Cash",
      'plugin "beancount.plugins.auto_accounts"',
      'plugin "beancount.plugins.implicit_prices"',
    ]);
  });

  it("adds check_drained after pedantic, before the plugins declared after it", () => {
    expect(
      rewrite(
        'plugin "beancount.plugins.leafonly"',
        'plugin "beancount.plugins.pedantic"',
        "2026-01-01 open Assets:Cash",
        '  plugin "beancount.plugins.close_tree" ; closes children',
        "2026-01-02 open Assets:Bank",
      ),
    ).toEqual([
      'plugin "beancount.plugins.leafonly"',
      "",
      "2026-01-01 open Assets:Cash",
      "",
      "2026-01-02 open Assets:Bank",
      'plugin "beancount.plugins.pedantic"',
      'plugin "beancount.plugins.check_drained"',
      '  plugin "beancount.plugins.close_tree" ; closes children',
    ]);
  });

  it("gives each member the bundle's config, as Beancount does", () => {
    expect(rewrite('plugin "beancount.plugins.auto" "a\\"b"')).toEqual([
      "",
      'plugin "beancount.plugins.auto_accounts" "a\\"b"',
      'plugin "beancount.plugins.implicit_prices" "a\\"b"',
    ]);
  });

  // w31-routine/237: a plugin written over several lines moves whole.
  it("moves a plugin written over several lines whole, and hands members such a config", () => {
    expect(
      rewrite(
        'plugin "beancount.plugins.pedantic"',
        'plugin "beancount.plugins.check_commodity" "{',
        "  'Assets:.*': 'USD',",
        '}" ; ignore USD',
        "2026-01-01 open Assets:Cash",
      ),
    ).toEqual([
      "",
      "",
      "",
      "",
      "2026-01-01 open Assets:Cash",
      'plugin "beancount.plugins.pedantic"',
      'plugin "beancount.plugins.check_drained"',
      'plugin "beancount.plugins.check_commodity" "{',
      "  'Assets:.*': 'USD',",
      '}" ; ignore USD',
    ]);
    expect(rewrite('plugin "beancount.plugins.auto" "a', 'b"')).toEqual([
      "",
      "",
      'plugin "beancount.plugins.auto_accounts" "a',
      'b"',
      'plugin "beancount.plugins.implicit_prices" "a',
      'b"',
    ]);
  });

  it("leaves a ledger without a bundle, or one in a string or comment, as it is", () => {
    for (const source of [
      'plugin "beancount.plugins.auto_accounts"\n',
      '; plugin "beancount.plugins.auto"\n',
      '2026-01-01 note Assets:Cash "a\nplugin "beancount.plugins.auto"\nb"\n',
      // Appended inside the open string, the members would not run.
      'plugin "beancount.plugins.pedantic"\n2026-01-01 note Assets:Cash "open\n',
    ]) {
      const files: FileMap = { "main.bean": source };
      expect(runPluginBundlesAsMembers(files, "main.bean")).toBe(files);
    }
  });

  it("reads plugins only from the entry point", () => {
    const files: FileMap = {
      "main.bean": 'include "other.bean"\n',
      "other.bean": 'plugin "beancount.plugins.auto"\n',
    };
    expect(runPluginBundlesAsMembers(files, "main.bean")).toBe(files);
  });
});

describe("neutralizeIncludedOptionsAndPlugins (#4)", () => {
  // w31-routine/285: stock reads an option or plugin after a token it refuses, and
  // ignores it in an included file all the same; it reads an include after
  // an option's fields, which then is no option.
  it("blanks an included option read past an error, and keeps an include after one", () => {
    const files: FileMap = {
      "main.bean": 'include "opts.bean"\n2024-01-01 open Assets:Cash',
      "opts.bean": [
        '// option "name_assets" "Actif"',
        '#off plugin "beancount.plugins.auto_accounts"',
        'option "title" "x" include "more.bean"',
      ].join("\n"),
    };
    const out = neutralizeIncludedOptionsAndPlugins(files, "main.bean");
    expect(out["opts.bean"].split("\n")).toEqual([
      "",
      "",
      'option "title" "x" include "more.bean"',
    ]);
  });

  it("blanks option/plugin lines in INCLUDED files, preserving line numbers", () => {
    const files: FileMap = {
      "main.bean": 'include "opts.bean"\n2024-01-01 open Assets:Cash',
      "opts.bean": [
        'option "name_assets" "Actif"', // line 1 — blank
        'plugin "fava.plugins.amortize_over"', // line 2 — blank
        "2023-06-01 open Assets:Cash", // line 3 — keep (a real directive)
      ].join("\n"),
    };
    const out = neutralizeIncludedOptionsAndPlugins(files, "main.bean");
    const opts = out["opts.bean"].split("\n");
    expect(opts).toHaveLength(3); // line numbers preserved
    expect(opts[0]).toBe(""); // included option neutralized
    expect(opts[1]).toBe(""); // included plugin neutralized
    expect(opts[2]).toBe("2023-06-01 open Assets:Cash"); // real directive untouched
    // The entry point's own option/plugin directives are authoritative — untouched.
    expect(out["main.bean"]).toBe(files["main.bean"]);
  });

  // w31-routine/237: the engine ran an included directive whose string spans lines.
  it("blanks every line of an included directive written over several", () => {
    const files: FileMap = {
      "main.bean": 'include "sub.bean"\n2024-01-01 open Assets:Cash',
      "sub.bean": [
        'plugin "beancount.plugins.rename_accounts" "{',
        "  'Assets:Cash': 'Assets:Bank',",
        '}"',
        'option "title" "Sub',
        'Ledger" ; two lines',
        '2024-01-02 custom "memo" "',
        'plugin ""', // the memo's text, not a directive
        '"',
      ].join("\n"),
    };
    const out = neutralizeIncludedOptionsAndPlugins(files, "main.bean");
    expect(out["sub.bean"].split("\n")).toEqual([
      "",
      "",
      "",
      "",
      "",
      '2024-01-02 custom "memo" "',
      'plugin ""',
      '"',
    ]);
  });

  // w31-routine/246: stock opens an included file's account written with a method that
  // is no `Booking` name with that file's own `booking_method`.
  it("opens an included account with an unread method by its file's own option", () => {
    const files: FileMap = {
      "main.bean": 'option "booking_method" "FIFO"\ninclude "b.bean"\n',
      "b.bean": [
        '2024-01-01 open Assets:Before "fifo"',
        'option "booking_method" "LIFO"',
        '2024-01-01 open Assets:After "fifo"',
        '2024-01-01 open Assets:None ""',
        "",
      ].join("\n"),
    };
    expect(
      neutralizeIncludedOptionsAndPlugins(files, "main.bean")["b.bean"],
    ).toBe(
      [
        '2024-01-01 open Assets:Before "STRICT"',
        "",
        '2024-01-01 open Assets:After "LIFO"',
        "2024-01-01 open Assets:None   ",
        "",
      ].join("\n"),
    );
  });

  // w31-routine/556: escaped booking_method in an included file still governs invalid opens before neutralization.
  it("honors an included file's escaped booking_method option before blanking it", () => {
    const files: FileMap = {
      "main.bean": 'option "booking_method" "STRICT"\ninclude "b.bean"\n',
      "b.bean": [
        'option "booking_\\method" "FIFO"',
        '2024-01-01 open Assets:After "fifo"',
        "",
      ].join("\n"),
    };
    expect(
      neutralizeIncludedOptionsAndPlugins(files, "main.bean")["b.bean"],
    ).toBe(["", '2024-01-01 open Assets:After "FIFO"', ""].join("\n"));
  });

  it("never touches the entry-point file's option/plugin directives", () => {
    const files: FileMap = {
      "main.bean": 'option "name_assets" "Actif"\ninclude "a.bean"',
      "a.bean": "2024-01-01 open Assets:Cash",
    };
    const out = neutralizeIncludedOptionsAndPlugins(files, "main.bean");
    // Nothing to neutralize in a.bean → same FileMap reference returned.
    expect(out).toBe(files);
    expect(out["main.bean"]).toContain('option "name_assets" "Actif"');
  });

  it("returns the same reference when no included file has option/plugin lines", () => {
    const files: FileMap = {
      "main.bean": 'include "a.bean"',
      "a.bean":
        '2024-01-01 open Assets:Cash\n2024-01-02 * "x"\n  Assets:Cash 1 USD\n  Income:Y',
    };
    expect(neutralizeIncludedOptionsAndPlugins(files, "main.bean")).toBe(files);
  });
});
