import { collectLedgerPlugins } from "@/foundation/rustledger/plugins";
import {
  collectLedgerPluginDeclarations,
  scanDirectives,
} from "@/foundation/rustledger/plugins/collect-plugins";
import golden from "./plugins.golden.json";

/**
 * GOLDEN VALUES (plugins.golden.json) were produced by the REAL beancount 3.2.0
 * parser via the in-repo venv — the exact list `getLedgerPlugins` returns
 * (`ledger.options.get("plugin", [])`, config dropped):
 *
 *   cd backend-cluster/beancount-ledger
 *   ./.venv/bin/python -c "
 *     from beancount.parser import parser
 *     _e, _err, options_map = parser.parse_string(SOURCE)
 *     print([name for name, cfg in options_map.get('plugin', [])])"
 *
 * `collectLedgerPlugins` scans the raw entry-point source (the WASM does not
 * surface `plugin` directives — it only exposes `title`/`operating_currencies`
 * in `getOptions()`; verified live), so each case below feeds the same SOURCE
 * string the golden was captured from.
 */

const SOURCES: Record<keyof typeof golden & string, string> = {
  _comment: "",
  single: 'plugin "beancount.plugins.auto_accounts"\n',
  with_config: 'plugin "beancount.plugins.leafonly" "config-string"\n',
  multiple:
    'plugin "beancount.plugins.auto_accounts"\nplugin "beancount.plugins.leafonly"\n',
  duplicate: 'plugin "p.a"\nplugin "p.a"\n',
  indented: '  plugin "p.indented"\n',
  comment_line: '; plugin "p.commented"\nplugin "p.real"\n',
  trailing_comment: 'plugin "p.real" ; a comment\n',
  trailing_junk: 'plugin "p.a" "cfg" extra\n',
  empty: "2020-01-01 open Assets:Checking\n",
  empty_name: 'plugin ""\n',
};

describe("collectLedgerPlugins", () => {
  const cases = (
    Object.keys(golden) as Array<keyof typeof golden & string>
  ).filter((key) => key !== "_comment");

  it.each(cases)("matches the beancount golden for %s", (key) => {
    expect(collectLedgerPlugins(SOURCES[key])).toEqual(golden[key]);
  });

  it("returns [] for undefined/empty source", () => {
    expect(collectLedgerPlugins(undefined)).toEqual([]);
    expect(collectLedgerPlugins("")).toEqual([]);
  });

  it("only scans the entry-point source it is given (included files ignored)", () => {
    // Beancount collects `plugin` directives only from the top-level file; the
    // caller therefore passes files[entryPoint], never a concatenation. A source
    // with no plugin lines yields [].
    expect(collectLedgerPlugins('include "accounts.bean"\n')).toEqual([]);
  });

  it("decodes escaped quotes in the plugin name", () => {
    expect(collectLedgerPlugins('plugin "a\\"b"\n')).toEqual(['a"b']);
  });

  it("tolerates no space between the keyword and the name literal", () => {
    expect(collectLedgerPlugins('plugin"p.nospace"\n')).toEqual(["p.nospace"]);
  });

  // w31-routine/285: stock's parser, recovering from a syntax error on a line, reads
  // a `plugin` after the token it refused, and runs it; and it refuses a
  // `plugin` with a declaration after its fields. Stock 3.2.3's
  // `options_map["plugin"]` on the same text.
  it.each<[string, string[]]>([
    [
      '// plugin "beancount.plugins.auto_accounts"',
      ["beancount.plugins.auto_accounts"],
    ],
    [
      'TODO: plugin "beancount.plugins.auto_accounts"',
      ["beancount.plugins.auto_accounts"],
    ],
    [
      '#off plugin "beancount.plugins.auto_accounts"',
      ["beancount.plugins.auto_accounts"],
    ],
    ['plugin "beancount.plugins.auto_accounts" include "sub.bean"', []],
    ['// plugin "beancount.plugins.auto_accounts" junk', []],
    ['* plugin "beancount.plugins.auto_accounts"', []],
  ])("reads the plugins stock runs on %j", (line, plugins) => {
    expect(
      collectLedgerPlugins(`${line}\n2020-01-01 open Assets:Cash\n`),
    ).toEqual(plugins);
  });

  // w31-routine/287: and on a dated line it refuses for the plugin later on it.
  it.each<[string, string[]]>([
    [
      '2019-12-31 plugin "beancount.plugins.auto_accounts"',
      ["beancount.plugins.auto_accounts"],
    ],
    [
      '2019-12-31 * "a" plugin "beancount.plugins.auto_accounts"',
      ["beancount.plugins.auto_accounts"],
    ],
    ['2019-12-31 * "a" plugin "beancount.plugins.auto_accounts" junk', []],
    ['2019-12-31 * "plugin beancount.plugins.auto_accounts"', []],
  ])("reads the plugins stock runs on dated %j", (line, plugins) => {
    expect(
      collectLedgerPlugins(`${line}\n2020-01-01 open Assets:Cash\n`),
    ).toEqual(plugins);
  });

  // w31-routine/289: and run onto an indented line of a dated directive.
  it.each<[string, string[]]>([
    [
      '  Assets:Cash -5 USD plugin "beancount.plugins.auto_accounts"',
      ["beancount.plugins.auto_accounts"],
    ],
    [
      '  ref: "x" plugin "beancount.plugins.auto_accounts"',
      ["beancount.plugins.auto_accounts"],
    ],
    ['  Assets:Cash -5 USD plugin "beancount.plugins.auto_accounts" junk', []],
    ['  memo: "plugin beancount.plugins.auto_accounts"', []],
  ])("reads the plugins stock runs on indented %j", (line, plugins) => {
    expect(
      collectLedgerPlugins(
        `2019-12-31 * "a"\n${line}\n2020-01-01 open Assets:Cash\n`,
      ),
    ).toEqual(plugins);
  });
});

/**
 * w31-routine/237: a plugin's config, a Python literal, is often a dict written one
 * key per line, and Beancount's strings may run over several lines. Each
 * expected list is stock 3.2.3's `options_map["plugin"]` for its source
 * (`parser.parse_string`), config kept.
 */
describe("collectLedgerPluginDeclarations over several lines", () => {
  const plugin = (name: string, config: string | null = null) => ({
    name,
    config,
  });
  const DOCSTRING_CONFIG =
    "{\n  'sector': ['Technology', 'Financials', 'Energy'],\n  'name': None,\n}";

  it.each([
    [
      "commodity_attr's docstring config",
      `plugin "beancount.plugins.commodity_attr" "${DOCSTRING_CONFIG}"\n`,
      [plugin("beancount.plugins.commodity_attr", DOCSTRING_CONFIG)],
    ],
    ["a name over two lines", 'plugin "a\nb" "c"\n', [plugin("a\nb", "c")]],
    [
      "a comment after the config",
      'plugin "a" "{\nx}" ; note\n',
      [plugin("a", "{\nx}")],
    ],
    [
      "an escaped quote in the config",
      'plugin "a" "{\n\'k\': \\"v\\"\n}"\n',
      [plugin("a", "{\n'k': \"v\"\n}")],
    ],
    [
      "CRLF line breaks",
      'plugin "a" "{\r\n x\r\n}"\r\n',
      [plugin("a", "{\r\n x\r\n}")],
    ],
    [
      "a plugin after one",
      'plugin "a" "{\n}"\nplugin "b"\n',
      [plugin("a", "{\n}"), plugin("b")],
    ],
    [
      "a skipped line with a quote before it",
      '* heading "q\nplugin "a" "{\nx}"\n',
      [plugin("a", "{\nx}")],
    ],
    // The config starts where the name closes; a later line is no config.
    ["a config on the next line", 'plugin "a"\n"cfg"\n', [plugin("a")]],
    ["a name on the next line", 'plugin\n"a"\n', []],
    ["content after the config", 'plugin "a" "{\nx}" junk\n', []],
    // A backslash before a line break is no escape stock's lexer reads.
    ["a backslash before a line break", 'plugin "a" "x\\\ny"\n', []],
    // Plugin text inside another string is that string's content.
    [
      "plugin text inside a custom's strings",
      '2026-01-01 custom "memo" "\nplugin ""\n"\nplugin "real"\n',
      [plugin("real")],
    ],
    [
      "plugin text inside a note",
      '2026-01-01 open Assets:Cash\n2026-01-02 note Assets:Cash "see\nplugin "beancount.plugins.check_commodity"\n"\n',
      [],
    ],
    [
      "a quote that never closes",
      '2026-01-01 note Assets:Cash "open\nplugin\n',
      [],
    ],
  ])("reads %s as stock does", (_case, source, expected) => {
    expect(collectLedgerPluginDeclarations(source)).toEqual(expected);
  });

  it("gives each directive the lines it covers, as callers split them", () => {
    const source = [
      'option "title" "My', // 1
      'Ledger"', // 2
      "plugin \"beancount.plugins.check_commodity\" \"{\r\n  'A:.*': 'VT.*',\r", // 3-4
      '}" ; ignore VT', // 5
      '  plugin "beancount.plugins.leafonly"', // 6
    ].join("\n");
    const { plugins, ranges, unclosedQuote } = scanDirectives(source);
    expect(ranges).toEqual([
      { line: 1, endLine: 2 },
      { line: 3, endLine: 5 },
      { line: 6, endLine: 6 },
    ]);
    expect(
      plugins.map(({ name, rawConfig, line, endLine, text }) => ({
        name,
        rawConfig,
        line,
        endLine,
        text,
      })),
    ).toEqual([
      {
        name: "beancount.plugins.check_commodity",
        rawConfig: "{\r\n  'A:.*': 'VT.*',\r\n}",
        line: 3,
        endLine: 5,
        text: "plugin \"beancount.plugins.check_commodity\" \"{\r\n  'A:.*': 'VT.*',\r\n}\" ; ignore VT",
      },
      {
        name: "beancount.plugins.leafonly",
        rawConfig: undefined,
        line: 6,
        endLine: 6,
        text: '  plugin "beancount.plugins.leafonly"',
      },
    ]);
    expect(source.split(/\r\n|\r|\n/u)).toHaveLength(6);
    expect(unclosedQuote).toBe(false);
    expect(
      scanDirectives('2026-01-01 note Assets:Cash "open\n').unclosedQuote,
    ).toBe(true);
  });
});
