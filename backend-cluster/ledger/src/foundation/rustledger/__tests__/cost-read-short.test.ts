import { costReadShortLine, withoutCostsReadShort } from "../cost-read-short";
import { parseableFiles } from "../parseable-files";

/**
 * w31-routine/242: the engine is handed none of a transaction whose cost it reads
 * short (`{1 500.00 USD}`, `{1 USD} {1500 USD}`), as stock drops it; the live
 * engine's reading and the services' balances are pinned in
 * `scripts/cost-read-short.ts`.
 */
const OPENS = [
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Assets:Broker",
  "",
];
/** A buy written `posting`, its lines from line 4. */
const buy = (posting: string) => [
  '2026-01-02 * "Buy"',
  `  Assets:Broker  ${posting}`,
  "  Assets:Cash",
];

describe("withoutCostsReadShort", () => {
  it.each([
    "2 QAR {1 500.00 USD}",
    "2 QAR {1 234 567.89 USD}",
    "2 QAR {1 500 USD, 2026-01-01}",
    "2 QAR {{3 000.00 USD}}",
    "2 QAR {1 500.00 # 9.95 USD}",
    "2 QAR {10 # 1 500 USD}",
    "-2 QAR {1 500 USD}",
    "2 QAR {1 500 USD} @ 1600 USD",
    "2 QAR {1 USD} {1500 USD}",
    "2 QAR {10 USD} {{20 USD}}",
    "2 QAR @ 2 USD {3 USD}",
    '2 QAR {"LOT}1", 1 500.00 USD}',
    '2 QAR {"a{b", 1 500.00 USD}',
    '2 QAR {"a\\"}b", 1 500.00 USD}',
  ])("blanks the transaction of %s, keeping every line", (posting) => {
    const source = [
      ...OPENS,
      ...buy(posting),
      "",
      ...buy("2 QAR {1500 USD}"),
      "",
    ];
    expect(withoutCostsReadShort(source.join("\n")).split("\n")).toEqual([
      ...OPENS,
      "",
      "",
      "",
      "",
      ...buy("2 QAR {1500 USD}"),
      "",
    ]);
  });

  it("blanks the whole transaction, its metadata and other postings with it", () => {
    const source = [
      '2026-01-02 * "Buy" #tag',
      '  memo: "x"',
      "  Assets:Broker  2 QAR {1500 USD}",
      "  Assets:Broker  2 QAR {1 500 USD}",
      '    lot: "a"',
      "  Assets:Cash",
      "2026-01-03 price QAR 1500 USD",
      "",
    ].join("\n");
    expect(withoutCostsReadShort(source).split("\n")).toEqual([
      "",
      "",
      "",
      "",
      "",
      "",
      "2026-01-03 price QAR 1500 USD",
      "",
    ]);
  });

  it.each([
    "2 QAR {1,500.00 USD}",
    "2 QAR {(1000 + 500) USD}",
    "2 QAR {1501 -1 USD}",
    "2 QAR {1500 * 1 USD}",
    "2 QAR {1500 USD} @ 1600 USD",
    "2 QAR {1500 USD} ; was {1 500 USD}",
    '2 QAR {1500 USD, "1 500"}',
    // The engine refuses these itself.
    "2 QAR {10 USD 2026-01-01}",
    "2 QAR {1 USD 2}",
    "2 500 QAR {1 USD}",
    "2 QAR {1 USD} @ 1 600 USD",
  ])("leaves %s as written", (posting) => {
    const source = [...OPENS, ...buy(posting), ""].join("\n");
    expect(withoutCostsReadShort(source)).toBe(source);
  });

  it("leaves a line inside a string, a comment and a metadata value alone", () => {
    const source = [
      '2026-01-02 * "Buy',
      '  Assets:Broker  2 QAR {1 500 USD}"',
      "  ; Assets:Broker  2 QAR {1 500 USD}",
      '  memo: "{1 500 USD}"',
      "  Assets:Broker  2 QAR {1500 USD}",
      "  Assets:Cash",
      "",
    ].join("\n");
    expect(withoutCostsReadShort(source)).toBe(source);
  });

  it("keeps a CRLF file's other lines as written", () => {
    const source = [
      "2026-01-01 open Assets:Cash USD\r",
      '2026-01-02 * "Buy"\r',
      "  Assets:Broker  2 QAR {1 500 USD}\r",
      "  Assets:Cash\r",
      "",
    ].join("\n");
    expect(withoutCostsReadShort(source)).toBe(
      "2026-01-01 open Assets:Cash USD\r\n\n\n\n",
    );
  });

  it("is what the engine is handed, in every file", () => {
    expect(
      parseableFiles(
        {
          "main.bean": `include "buys.bean"\n${buy("2 QAR {1 500 USD}").join("\n")}\n`,
          "buys.bean": `${buy("2 QAR {1 USD} {2 USD}").join("\n")}\n`,
        },
        "main.bean",
      ),
    ).toEqual({
      "main.bean": 'include "buys.bean"\n\n\n\n',
      "buys.bean": "\n\n\n",
    });
  });
});

describe("costReadShortLine", () => {
  it("is the first own line whose posting reads its cost short", () => {
    const lines = [
      '2026-01-02 * "Buy"',
      "  Assets:Broker  2 QAR {1500 USD}",
      "  Assets:Broker  2 QAR {1 500 USD}",
      "  Assets:Broker  2 QAR {1 USD} {2 USD}",
    ];
    expect(costReadShortLine(lines, 1)).toBe(2);
    // A line inside a value's string is none.
    expect(
      costReadShortLine(
        [
          '2026-01-02 * "Buy"',
          '  memo: "a',
          '  Assets:Broker  2 QAR {1 500 USD}"',
          "  Assets:Broker  2 QAR {1500 USD}",
        ],
        1,
      ),
    ).toBeUndefined();
  });
});
