import { sourceListsADayOutOfOrder } from "../cross-file-order";

/**
 * w31-routine/318: stock sorts a day's entries of one kind by line number alone,
 * across files; the engine lists them in load order (the entry point's, then
 * each include's, depth first). These pin when BQL has to read the
 * materialized stream; the live rows against stock are `verifyCrossFileDayOrder`
 * (`scripts/cross-file-day-order.ts`).
 */
const GROCERIES = [
  '2026-08-20 * "WHOLE FOODS" "Groceries"',
  "  Assets:Bank:Checking  -62.10 USD",
  "  Expenses:Food",
].join("\n");
const REFUND = [
  '2026-08-20 * "ACME" "Refund"',
  "  Assets:Bank:Checking  25.00 USD",
  "  Income:Salary",
].join("\n");
const comments = (count: number) => ";\n".repeat(count);
/** `main.bean` with its entry on line 10, including `other.bean`. */
const main = (entry: string, include = 'include "other.bean"\n') =>
  `${include}${comments(9 - include.split("\n").length + 1)}${entry}\n`;
const outOfOrder = (files: Record<string, string>) =>
  sourceListsADayOutOfOrder(files, "main.bean");

describe("sourceListsADayOutOfOrder", () => {
  it("finds an included same-day transaction on a lower line", () => {
    expect(
      outOfOrder({ "main.bean": main(GROCERIES), "other.bean": REFUND }),
    ).toBe(true);
  });

  it("finds it with the include written after the entry point's entries", () => {
    expect(
      outOfOrder({
        "main.bean": `${comments(9)}${GROCERIES}\ninclude "other.bean"\n`,
        "other.bean": REFUND,
      }),
    ).toBe(true);
  });

  it("finds two included files against include order", () => {
    expect(
      outOfOrder({
        "main.bean": 'include "a.bean"\ninclude "b.bean"\n',
        "a.bean": `${comments(5)}${GROCERIES}\n`,
        "b.bean": `${REFUND}\n`,
      }),
    ).toBe(true);
  });

  it("finds a nested include, loaded depth first", () => {
    expect(
      outOfOrder({
        "main.bean": 'include "x.bean"\ninclude "w.bean"\n',
        "x.bean": `include "v.bean"\n${comments(4)}${GROCERIES}\n`,
        "v.bean": `${comments(2)}${REFUND}\n`,
        "w.bean": `${REFUND.replace("Refund", "Rebate")}\n`,
      }),
    ).toBe(true);
  });

  it.each([
    [
      "balance",
      "2026-08-20 balance Assets:Bank:Checking 0 USD",
      "2026-08-20 balance Income:Salary 0 USD",
    ],
    [
      "note",
      '2026-08-20 note Assets:Bank:Checking "main"',
      '2026-08-20 note Assets:Bank:Checking "other"',
    ],
    [
      "event",
      '2026-08-20 event "location" "Lisbon"',
      '2026-08-20 event "location" "Porto"',
    ],
    [
      "document",
      '2026-08-20 document Assets:Bank:Checking "main.pdf"',
      '2026-08-20 document Assets:Bank:Checking "other.pdf"',
    ],
    ["commodity", "2026-08-20 commodity QAPX", "2026-08-20 commodity QAPY"],
    [
      "quote of one commodity",
      "2026-08-20 price QAPX 150 USD",
      "2026-08-20 price QAPX 300 USD",
    ],
  ])("finds a %s in each file out of line order", (_kind, mine, other) => {
    expect(outOfOrder({ "main.bean": main(mine), "other.bean": other })).toBe(
      true,
    );
  });

  // The lexer reads `2026/08/20` and `2026-8-20` as the same day (w31-routine/107).
  it.each(["2026/08/20", "2026-8-20", "﻿2026-08-20"])(
    "sees an included entry dated %j as the same day",
    (date) => {
      expect(
        outOfOrder({
          "main.bean": main(GROCERIES),
          "other.bean": REFUND.replace("2026-08-20", date),
        }),
      ).toBe(true);
    },
  );

  // w31-routine/564: date-glued, indented, and syntax-recovered directives.
  it.each([
    [
      "date-glued * transactions",
      GROCERIES.replace("2026-08-20 *", "2026-08-20*"),
      REFUND.replace("2026-08-20 *", "2026-08-20*"),
    ],
    [
      "date-and-string-glued * transactions",
      GROCERIES.replace('2026-08-20 * "', '2026-08-20*"'),
      REFUND.replace('2026-08-20 * "', '2026-08-20*"'),
    ],
    [
      "date-glued ! transaction",
      GROCERIES,
      REFUND.replace("2026-08-20 *", "2026-08-20!"),
    ],
    [
      "date-glued txn",
      GROCERIES,
      REFUND.replace("2026-08-20 *", "2026-08-20txn"),
    ],
    [
      "date-glued capital flag",
      GROCERIES,
      REFUND.replace("2026-08-20 *", "2026-08-20P"),
    ],
    [
      "date-glued balance",
      "2026-08-20balance Assets:Bank:Checking 0 USD",
      "2026-08-20balance Income:Salary 0 USD",
    ],
    [
      "date-glued note",
      '2026-08-20note Assets:Bank:Checking "main"',
      '2026-08-20note Assets:Bank:Checking "other"',
    ],
    [
      "date-glued event",
      '2026-08-20event"location" "Lisbon"',
      '2026-08-20event"location" "Porto"',
    ],
    [
      "date-glued document",
      '2026-08-20document Assets:Bank:Checking "main.pdf"',
      '2026-08-20document Assets:Bank:Checking "other.pdf"',
    ],
    [
      "date-glued commodity",
      "2026-08-20commodityQAPX",
      "2026-08-20commodityQAPY",
    ],
    [
      "date-glued price",
      "2026-08-20price QAPX 150 USD",
      "2026-08-20price QAPX 300 USD",
    ],
    [
      "date-and-currency-glued price",
      "2026-08-20priceQAPX 150 USD",
      "2026-08-20priceQAPX 300 USD",
    ],
    ["indented transaction", GROCERIES, `  ${REFUND}`],
    [
      "indented + date-glued transaction",
      GROCERIES,
      `  ${REFUND.replace("2026-08-20 *", "2026-08-20*")}`,
    ],
    ["syntax-recovered // transaction", GROCERIES, `// ${REFUND}`],
    [
      "syntax-recovered #tag + date-glued transaction",
      GROCERIES,
      `#review ${REFUND.replace("2026-08-20 *", "2026-08-20*")}`,
    ],
    [
      "BOM + date-glued transaction",
      GROCERIES,
      `\uFEFF${REFUND.replace("2026-08-20 *", "2026-08-20*")}`,
    ],
  ])("finds %s out of line order", (_label, mine, other) => {
    expect(outOfOrder({ "main.bean": main(mine), "other.bean": other })).toBe(
      true,
    );
  });

  it("reads CRLF line endings", () => {
    expect(
      outOfOrder({
        "main.bean": main(GROCERIES).replace(/\n/gu, "\r\n"),
        "other.bean": REFUND.replace(/\n/gu, "\r\n"),
      }),
    ).toBe(true);
  });

  it("compares with the last of a day's entries in an earlier file", () => {
    // main.bean's day runs from line 2 to line 29, past the include's line 20.
    expect(
      outOfOrder({
        "main.bean": `include "other.bean"\n${GROCERIES}\n2026-08-21 * "x"\n${comments(23)}${GROCERIES}\n`,
        "other.bean": `${comments(19)}${REFUND}\n`,
      }),
    ).toBe(true);
  });

  it.each([
    ["one file", { "main.bean": `${REFUND}\n${GROCERIES}\n` }],
    [
      "an included entry on a higher line, where load order is line order",
      {
        "main.bean": main(GROCERIES),
        "other.bean": `${comments(20)}${REFUND}\n`,
      },
    ],
    [
      "an included entry on the same line",
      { "main.bean": main(GROCERIES), "other.bean": `${comments(9)}${REFUND}` },
    ],
    [
      "entries on another day",
      {
        "main.bean": main(GROCERIES),
        "other.bean": REFUND.replace("2026-08-20", "2026-08-21"),
      },
    ],
    [
      "same-day entries of another kind",
      {
        "main.bean": main(GROCERIES),
        "other.bean": '2026-08-20 note Assets:Bank:Checking "seen"',
      },
    ],
    [
      "another commodity's quote",
      {
        "main.bean": main("2026-08-20 price QAPX 150 USD"),
        "other.bean": "2026-08-20 price QAPY 300 USD",
      },
    ],
    [
      "opens, which the engine lists by account name",
      {
        "main.bean": main("2026-08-20 open Assets:Main"),
        "other.bean": "2026-08-20 open Assets:Other",
      },
    ],
    [
      "customs, which no table of their own lists",
      {
        "main.bean": main('2026-08-20 custom "budget" "main"'),
        "other.bean": '2026-08-20 custom "budget" "other"',
      },
    ],
    [
      "a file nothing includes",
      {
        "main.bean": main(GROCERIES, ""),
        "other.bean": REFUND,
      },
    ],
    [
      "a dated line written as a comment",
      { "main.bean": main(GROCERIES), "other.bean": `; ${REFUND}` },
    ],
    [
      "a date glued to a tag (not a # flag)",
      {
        "main.bean": main(GROCERIES),
        "other.bean": '2026-08-20#tag "not a transaction"\n',
      },
    ],
    [
      "date-glued opens, which the engine lists by account name",
      {
        "main.bean": main("2026-08-20open Assets:Main"),
        "other.bean": "2026-08-20open Assets:Other",
      },
    ],
    [
      "date-glued customs, which no table of their own lists",
      {
        "main.bean": main('2026-08-20custom"budget" "main"'),
        "other.bean": '2026-08-20custom"budget" "other"',
      },
    ],
  ])("leaves the files as written for %s", (_name, files) => {
    expect(outOfOrder(files)).toBe(false);
  });
});
