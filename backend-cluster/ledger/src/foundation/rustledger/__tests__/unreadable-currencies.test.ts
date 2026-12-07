import { parseableFiles } from "../parseable-files";
import {
  unreadableCurrencyErrors,
  withoutUnreadableCurrencies,
} from "../unreadable-currencies";

/**
 * A futures currency with a digit, `'`, `.`, `_` or `-` after its slash
 * (w31-routine/250). Stock Beancount 3.2.3 loads every ledger below clean, reading
 * `/6E` as one currency; rustledger 0.24.0 reads it as `/`, `6` and `E`, so
 * `2 /6E` books two sixths of `E` and `price /6E 1.09 USD` reads as
 * `price E 6 USD`, with no error. The live engine's reading is pinned in
 * `scripts/futures-currencies.ts`.
 */
const check = (main: string, other?: Record<string, string>) =>
  unreadableCurrencyErrors({ "main.bean": main, ...other }, "main.bean").map(
    (e) => `${e.file}:${e.line}:${e.column} ${e.code} ${e.message}`,
  );

const unreadable = (currency: string) =>
  `P0012 Currency "${currency}" cannot be read here yet: the hosted engine needs a capital letter right after "/", not "${currency[1]}"`;

describe("a futures currency the engine reads as a division", () => {
  it("is reported on every line that writes one, wherever it stands", () => {
    const lines = [
      "2026-01-01 commodity /6E",
      '  name: "Euro FX"',
      "2026-01-01 open Assets:Broker USD,/6E",
      "2026-02-01 price /6E 1.09 USD",
      '2026-08-30 * "buy /6E"',
      "  Assets:Broker  2 /6E {1.0850 USD}",
      "  Assets:Cash  -2.17 USD",
      "    contract: 1 /6E",
      "2026-08-31 balance Assets:Broker  2 /6E",
      '2026-08-31 custom "margin" 2 /6E',
      "2026-08-31 price EUR 1 /6E",
    ];
    expect(check(`${lines.join("\n")}\n`)).toEqual([
      `main.bean:1:22 ${unreadable("/6E")}`,
      `main.bean:3:35 ${unreadable("/6E")}`,
      `main.bean:4:18 ${unreadable("/6E")}`,
      `main.bean:6:20 ${unreadable("/6E")}`,
      `main.bean:8:17 ${unreadable("/6E")}`,
      `main.bean:9:37 ${unreadable("/6E")}`,
      `main.bean:10:30 ${unreadable("/6E")}`,
      `main.bean:11:24 ${unreadable("/6E")}`,
    ]);
  });

  it.each([
    // Written against its number, as the engine read `1/6JZ26` as a sixth.
    ["  Assets:Broker  1/6JZ26 {0.0067 USD}", "/6JZ26", 19],
    // A quotient stock-quotients.ts leaves alone: `5/2USD` is 5 of `/2USD`.
    ["  Assets:Broker  5/2USD", "/2USD", 19],
    // As a cost's or a price's currency.
    ["  Assets:Broker  1 ES {2 /6J}", "/6J", 26],
    ["  Assets:Broker  1 ES @ 2 /6B", "/6B", 27],
    // Any of `'._-` before the first capital too.
    ["  Assets:Broker  1 /.X", "/.X", 20],
    ["  Assets:Broker  1 /_X1", "/_X1", 20],
    ["  Assets:Broker  1 /'X", "/'X", 20],
    ["  Assets:Broker  1 /-X", "/-X", 20],
  ])("is reported in a posting: %j", (posting, currency, column) => {
    expect(
      check(`2026-08-30 * "t"\n${posting}\n  Assets:Cash  -1 USD\n`),
    ).toEqual([`main.bean:2:${column} ${unreadable(currency)}`]);
  });

  it("is reported once per line, at the first such currency", () => {
    expect(check("2026-01-01 open Assets:Broker /6E,/6J\n")).toEqual([
      `main.bean:1:31 ${unreadable("/6E")}`,
    ]);
  });

  it("is reported in an included file, and not in a file nothing loads", () => {
    expect(
      check('include "futures.bean"\n', {
        "futures.bean": "\n2026-01-01 commodity /6J\n",
        "draft.bean": "2026-01-01 commodity /6J\n",
      }),
    ).toEqual([`futures.bean:2:22 ${unreadable("/6J")}`]);
  });

  it("reads a CRLF file", () => {
    expect(
      check(
        '2026-01-01 open Assets:Cash\r\n2026-01-02 * "x"\r\n  Assets:Broker  1 /6E\r\n  Assets:Cash\r\n',
      ),
    ).toEqual([`main.bean:3:20 ${unreadable("/6E")}`]);
  });

  it.each([
    // The engine reads each of these as written.
    "2026-01-01 commodity /ESZ26",
    "2026-01-01 open Assets:Broker /NQH21_QNEG21C13100",
    '2026-01-01 * "t"\n  Assets:Broker  1 /E6 {1 USD}\n  Assets:Cash',
    // A division stock reads as one (`stock-quotients.ts`).
    '2026-01-01 * "t"\n  Assets:Cash  10/6 USD\n  Assets:Other',
    '2026-01-01 * "t"\n  Assets:Cash  10 / 6 USD\n  Assets:Other',
    '2026-01-01 * "t"\n  Assets:Cash  10 /6 USD\n  Assets:Other',
    // Not a currency: a string, a comment, a tag, a link or a date.
    '2026-01-01 note Assets:Cash "bought 2 /6E"',
    "2026-01-01 open Assets:Cash USD ; for /6E",
    '2026-01-01 * "t" #fx/6E ^fx/6J\n  Assets:Cash  1 USD\n  Assets:Other',
    "2026/01/01 open Assets:Cash USD",
    // A line Beancount skips, and a dated line inside a multi-line string.
    "* /6E positions",
    '2026-01-01 * "first\n2026-01-01 commodity /6E\nlast"\n  Assets:Cash  1 USD\n  Assets:Other',
    // Not a dated directive.
    'option "operating_currency" "/6E"',
  ])("leaves alone: %j", (text) => {
    expect(check(`${text}\n`)).toEqual([]);
  });
});

describe("withoutUnreadableCurrencies", () => {
  it("blanks each directive that writes such a currency, keeping every line", () => {
    const source = [
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 commodity /6E",
      '  name: "Euro FX"',
      "",
      '2026-08-30 * "buy"',
      "  Assets:Broker  2 /6E {1.0850 USD}",
      "  Assets:Cash",
      "2026-08-31 price /ESZ26 5000 USD",
      "",
    ].join("\n");
    expect(withoutUnreadableCurrencies(source).split("\n")).toEqual([
      "2026-01-01 open Assets:Cash USD",
      "",
      "",
      "",
      "",
      "",
      "",
      "2026-08-31 price /ESZ26 5000 USD",
      "",
    ]);
  });

  it("returns a source with no such currency as it is", () => {
    const source = "2026-01-01 commodity /ESZ26\n2026-01-02 price X 10/6 USD\n";
    expect(withoutUnreadableCurrencies(source)).toBe(source);
  });

  it("is what the engine is handed, in every file", () => {
    const parseable = parseableFiles(
      {
        "main.bean": 'include "fx.bean"\n2026-01-01 commodity /6E\n',
        "fx.bean": "2026-02-01 price /6J 0.0067 USD\n",
      },
      "main.bean",
    );
    expect(parseable).toEqual({
      "main.bean": 'include "fx.bean"\n\n',
      "fx.bean": "\n",
    });
  });
});
