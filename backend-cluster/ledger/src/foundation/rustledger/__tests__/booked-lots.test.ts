import type { DirectiveJson } from "@rustledger/wasm";
import { sourceMayRebookLots, withStockBookedLots } from "../booked-lots";
import { stockBookedLots } from "../booked-units";
import { markUnbookedDirective } from "../plugins/provenance";

/**
 * w31-routine/333: a sale that takes whole lots lists each at the lot's units, and a
 * STRICT sale that takes every lot lists them in the order the account took
 * them, as stock 3.2.3 books them. Each case gives the text, the stream as
 * rustledger 0.24.0 books it, and stock's postings (`loader.load_file`). The
 * live check through BQL, the journal and Entry Context is
 * `scripts/stock-lot-order.ts`.
 */

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;
type Posting = Transaction["postings"][number];

const open = (account: string, booking?: string): DirectiveJson =>
  ({
    type: "open",
    date: "2026-01-01",
    account,
    currencies: [],
    ...(booking === undefined ? {} : { booking }),
  }) as DirectiveJson;

/** `Account number CURRENCY {cost date}`, `@ price` after it when given. */
function posting(text: string): Posting {
  const [head, price] = text.split(" @ ");
  const [account, number, currency, cost, date] = head!
    .replace(/[{}]/gu, "")
    .split(/\s+/u);
  return {
    account: account!,
    units: { number: number!, currency: currency! },
    ...(cost === undefined
      ? {}
      : {
          cost: {
            number: { kind: "per_unit", value: cost },
            currency: "USD",
            date: date!,
          },
        }),
    ...(price === undefined
      ? {}
      : { price: { number: price, currency: "USD" } }),
  } as Posting;
}

const transaction = (
  date: string,
  narration: string,
  ...postings: string[]
): Transaction => ({
  type: "transaction",
  date,
  flag: "*",
  narration,
  tags: [],
  links: [],
  postings: postings.map(posting),
});

const show = (directive: Transaction) =>
  directive.postings.map(
    ({ account, units, cost }) =>
      `${account} ${units!.number}${cost ? ` {${cost.number && "value" in cost.number ? cost.number.value : ""}}` : ""}`,
  );

/** `directives` as the parse leaves them, `text` its `main.bean`. */
function rebook(text: string, directives: DirectiveJson[]): boolean {
  const files = { "main.bean": text };
  return withStockBookedLots(
    stockBookedLots(directives, [], files, "main.bean"),
    files,
    "main.bean",
  );
}

/** The note's repro: two lots out of date order, sold together. */
const REPRO = `2026-09-01 open Assets:Broker "STRICT"
2026-09-01 open Assets:Other
2026-09-01 open Assets:Cash USD
2026-09-01 open Income:Gains

2026-09-02 * "buy"
  Assets:Other  1 QAR {100 USD, 2026-09-02}
  Assets:Cash  -100 USD

2026-09-03 * "buy"
  Assets:Broker  2 QAR {110 USD, 2026-09-03}
  Assets:Cash  -220 USD

2026-09-04 * "transfer"
  Assets:Other  -1 QAR {100 USD, 2026-09-02}
  Assets:Broker  1 QAR {100 USD, 2026-09-02}

2026-09-10 * "sell all"
  Assets:Broker  -3.0 QAR {} @ 120 USD
  Assets:Cash  360.0 USD
  Income:Gains
`;

function reproStream(booking = "STRICT") {
  const sale = transaction(
    "2026-09-10",
    "sell all",
    "Assets:Broker -1 QAR {100 2026-09-02} @ 120",
    "Assets:Broker -2.0 QAR {110 2026-09-03} @ 120",
    "Assets:Cash 360.0 USD",
    "Income:Gains -40.0 USD",
  );
  return {
    sale,
    directives: [
      open("Assets:Broker", booking),
      open("Assets:Other"),
      open("Assets:Cash"),
      open("Income:Gains"),
      transaction(
        "2026-09-02",
        "buy",
        "Assets:Other 1 QAR {100 2026-09-02}",
        "Assets:Cash -100 USD",
      ),
      transaction(
        "2026-09-03",
        "buy",
        "Assets:Broker 2 QAR {110 2026-09-03}",
        "Assets:Cash -220 USD",
      ),
      transaction(
        "2026-09-04",
        "transfer",
        "Assets:Other -1 QAR {100 2026-09-02}",
        "Assets:Broker 1 QAR {100 2026-09-02}",
      ),
      sale,
    ],
  };
}

describe("withStockBookedLots", () => {
  it("lists a STRICT sale's lots in the order the account took them, at the lots' units (the note's repro)", () => {
    const { sale, directives } = reproStream();
    const [first, second] = sale.postings;
    expect(rebook(REPRO, directives)).toBe(true);
    expect(show(sale)).toEqual([
      "Assets:Broker -2 {110}",
      "Assets:Broker -1 {100}",
      "Assets:Cash 360.0",
      "Income:Gains -40.0",
    ]);
    // Each posting keeps its object, so the marks on it follow.
    expect(sale.postings.slice(0, 2)).toEqual([second, first]);
    expect(sale.postings[1]).toBe(first);
  });

  it("lists a STRICT_WITH_SIZE sale that takes every lot the same way", () => {
    const { sale, directives } = reproStream("STRICT_WITH_SIZE");
    rebook(REPRO, directives);
    expect(show(sale).slice(0, 2)).toEqual([
      "Assets:Broker -2 {110}",
      "Assets:Broker -1 {100}",
    ]);
  });

  it("keeps a FIFO sale's date order, and books the lot it empties at the lot's units", () => {
    const text = `2026-01-01 open Assets:Broker "FIFO"
2026-01-01 open Assets:Cash

2026-01-02 * "buy"
  Assets:Broker  1.500 QAY {100 USD}
  Assets:Cash
2026-01-03 * "buy"
  Assets:Broker  2 QAY {110 USD}
  Assets:Cash
2026-01-09 * "sell"
  Assets:Broker  -3.50 QAY {}
  Assets:Cash  370.000 USD
`;
    const sale = transaction(
      "2026-01-09",
      "sell",
      "Assets:Broker -1.500 QAY {100 2026-01-02}",
      "Assets:Broker -2.000 QAY {110 2026-01-03}",
      "Assets:Cash 370.000 USD",
    );
    const directives = [
      open("Assets:Broker", "FIFO"),
      open("Assets:Cash"),
      transaction(
        "2026-01-02",
        "buy",
        "Assets:Broker 1.500 QAY {100 2026-01-02}",
        "Assets:Cash -150.000 USD",
      ),
      transaction(
        "2026-01-03",
        "buy",
        "Assets:Broker 2 QAY {110 2026-01-03}",
        "Assets:Cash -220 USD",
      ),
      sale,
    ];
    expect(rebook(text, directives)).toBe(true);
    expect(show(sale)).toEqual([
      "Assets:Broker -1.500 {100}",
      "Assets:Broker -2 {110}",
      "Assets:Cash 370.000",
    ]);
  });

  it("keeps two written sales in written order, and a partial sale's units", () => {
    const text = REPRO.replace(
      "  Assets:Broker  -3.0 QAR {} @ 120 USD\n",
      "  Assets:Broker  -1 QAR {100 USD} @ 120 USD\n  Assets:Broker  -1 QAR {110 USD} @ 120 USD\n",
    ).replace("360.0 USD", "240.0 USD");
    const { directives } = reproStream();
    const sale = transaction(
      "2026-09-10",
      "sell all",
      "Assets:Broker -1 QAR {100 2026-09-02} @ 120",
      "Assets:Broker -1 QAR {110 2026-09-03} @ 120",
      "Assets:Cash 240.0 USD",
      "Income:Gains -30.0 USD",
    );
    directives[directives.length - 1] = sale;
    expect(rebook(text, directives)).toBe(false);
    expect(show(sale).slice(0, 2)).toEqual([
      "Assets:Broker -1 {100}",
      "Assets:Broker -1 {110}",
    ]);
  });

  it("leaves a sale whose text it cannot find, a NONE account and a refused sale as booked", () => {
    const missing = reproStream();
    rebook("", missing.directives);
    // The units are the lots' own; the order needs the written line.
    expect(show(missing.sale).slice(0, 2)).toEqual([
      "Assets:Broker -1 {100}",
      "Assets:Broker -2 {110}",
    ]);

    const none = reproStream("NONE");
    expect(rebook(REPRO, none.directives)).toBe(false);
    expect(show(none.sale).slice(0, 2)).toEqual([
      "Assets:Broker -1 {100}",
      "Assets:Broker -2.0 {110}",
    ]);

    const refused = reproStream();
    markUnbookedDirective(refused.sale);
    expect(rebook(REPRO, refused.directives)).toBe(false);
    expect(show(refused.sale)[1]).toBe("Assets:Broker -2.0 {110}");
  });

  // w31-routine/557: defaultBookingMethod callers observe no-space, escaped,
  // and indented booking_method options and ignore stray-quote spans.
  it.each([
    ["no-space", 'option"booking_method""NONE"\n'],
    ["escaped", 'option "booking_\\method" "NO\\NE"\n'],
    ["indented", '  option "booking_method" "NONE"\n'],
  ])(
    "leaves an account defaulting to %s booking_method NONE as booked",
    (_label, optionLine) => {
      const text = `${optionLine}${REPRO.replace(' "STRICT"', "")}`;
      const stream = reproStream();
      stream.directives[0] = open("Assets:Broker");
      expect(rebook(text, stream.directives)).toBe(false);
      expect(show(stream.sale).slice(0, 2)).toEqual([
        "Assets:Broker -1 {100}",
        "Assets:Broker -2.0 {110}",
      ]);
    },
  );
});

describe("sourceMayRebookLots", () => {
  const may = (text: string) => sourceMayRebookLots({ "main.bean": text });

  it("reads a lot dated before its day, or units at cost written to two scales", () => {
    expect(may(REPRO)).toBe(true);
    expect(may(REPRO.replace("-3.0 QAR", "-3 QAR"))).toBe(true);
    expect(
      may(`2026-01-02 * "buy"
  Assets:Broker  2 QAY {110 USD}
2026-01-09 * "sell"
  Assets:Broker  -2.0 QAY {}
`),
    ).toBe(true);
  });

  it("passes lots dated on their day, sales naming a lot, and one scale", () => {
    // How bean-example writes its trades.
    const trades = `2016-10-16 * "Buy shares of ITOT"
  Assets:US:ETrade:Cash  -1075.20 USD
  Assets:US:ETrade:ITOT  25 ITOT {42.65 USD, 2016-10-16}
2016/10/17 * "Buy shares of ITOT"
  Assets:US:ETrade:ITOT  5 ITOT {42.70 USD, 2016/10/17}
  ; a comment {not a cost}
  Assets:US:ETrade:Cash
2017-03-01 * "Sell shares of ITOT"
  Assets:US:ETrade:ITOT  -25 ITOT {42.65 USD, 2016-10-16} @ 50.00 USD
  Assets:US:ETrade:Cash  1250.00 USD
  Income:US:ETrade:Gains
`;
    expect(may(trades)).toBe(false);
    expect(
      may(trades.replace("{42.70 USD, 2016/10/17}", "{42.70 USD, 2016-10-15}")),
    ).toBe(true);
    expect(may(trades.replace("-25 ITOT", "-25.0 ITOT"))).toBe(true);
  });

  it("says yes to units it cannot read, and reads scales across files", () => {
    expect(
      may('2026-01-02 * "x"\n  Assets:Broker  (2 * 3) QAY {110 USD}\n'),
    ).toBe(true);
    expect(
      sourceMayRebookLots({
        "main.bean": '2026-01-02 * "x"\n  Assets:Broker  2 QAY {110 USD}\n',
        "other.bean": '2026-01-03 * "y"\n  Assets:Broker  -2.0 QAY {}\n',
      }),
    ).toBe(true);
    expect(may('2026-01-02 * "x {1}"\n  Assets:Cash  2 USD\n')).toBe(false);
  });

  // w31-routine/578: unpadded, extended, BOM-prefixed, and indented dates.
  it.each([
    ["unpadded dash cost date", "2026-9-2"],
    ["unpadded slash cost date", "2026/9/2"],
    ["extended year cost date", "02026-09-02"],
    ["extended month/day cost date", "2026-009-002"],
  ])("detects a different-day %s in a cost spec", (_label, costDate) => {
    expect(
      may(`2026-09-03 * "buy1"
  Assets:Broker  2 QAR {110 USD, 2026-09-03}
  Assets:Cash  -220 USD
2026-09-04 * "buy2"
  Assets:Broker  1 QAR {100 USD, ${costDate}}
  Assets:Cash  -100 USD
2026-09-05 * "sell"
  Assets:Broker  -3 QAR {} @ 120 USD
  Assets:Cash  360 USD
`),
    ).toBe(true);
  });

  it.each([
    ["unpadded header date", '2026-9-4 * "buy2"'],
    ["unpadded slash header date", '2026/9/4 * "buy2"'],
    ["extended year header date", '02026-09-04 * "buy2"'],
    ["extended month/day header date", '2026-009-004 * "buy2"'],
    ["date-glued unpadded header", '2026-9-4*"buy2"'],
    ["indented standalone header", '  2026-09-04 * "buy2"'],
    ["indented unpadded standalone header", '\t2026-9-4 * "buy2"'],
    ["recovered header after refused token", 'old 2026-09-04 * "buy2"'],
  ])(
    "reads a %s above a costed buy instead of reusing an earlier transaction's date",
    (_label, header) => {
      // An earlier 2026-09-02 transaction sits above buy2 so skipping buy2's
      // header would mistakenly treat {100 USD, 2026-09-02} as same-day.
      expect(
        may(`2026-09-02 * "unrelated"
  Assets:Cash  1 USD
  Income:Other  -1 USD

${header}
  Assets:Broker  1 QAR {100 USD, 2026-09-02}
  Assets:Cash  -100 USD
`),
      ).toBe(true);
    },
  );

  it("reads a BOM-prefixed header and normalizes same-day vs different-day cost dates", () => {
    expect(
      may(`\uFEFF2026-09-04 * "buy2"
  Assets:Broker  1 QAR {100 USD, 2026-9-2}
  Assets:Cash  -100 USD
`),
    ).toBe(true);
    expect(
      may(`\uFEFF2026-09-03 * "buy1"
  Assets:Broker  2 QAR {110 USD, 2026-9-3}
  Assets:Cash  -220 USD
`),
    ).toBe(false);
  });

  it.each([
    ["double-brace total cost with date first", "{{2026-9-2, 100 USD}}"],
    [
      "double-brace total cost with padded date first",
      "{{2026-09-02, 100 USD}}",
    ],
    [
      "cost label containing a same-day date before the real cost date",
      '{"bought 2026-09-04 lot", 100 USD, 2026-9-2}',
    ],
    ["cost label containing a closing brace", '{"a}b", 100 USD, 2026-09-02}'],
    ["multiline cost label", '{"line1\nline2", 100 USD, 2026-9-2}'],
  ])("detects a different-day cost date in %s", (_label, spec) => {
    expect(
      may(`2026-09-04 * "buy2"
  Assets:Broker  1 QAR ${spec}
  Assets:Cash  -100 USD
`),
    ).toBe(true);
  });

  it("ignores a date-shaped line inside a multiline narration", () => {
    expect(
      may(`2026-09-04 * "buy2
2026-09-02"
  Assets:Broker  1 QAR {100 USD, 2026-09-02}
  Assets:Cash  -100 USD
`),
    ).toBe(true);
  });

  it.each([
    ["unpadded dash cost on padded header", "2026-09-03", "2026-9-3"],
    ["unpadded slash cost on padded header", "2026-09-03", "2026/9/3"],
    ["extended year cost on padded header", "2026-09-03", "02026-09-03"],
    ["extended month/day cost on padded header", "2026-09-03", "2026-009-003"],
    ["padded cost on unpadded header", "2026-9-3", "2026-09-03"],
    ["unpadded cost on extended header", "02026-009-003", "2026/9/3"],
    ["unpadded cost on indented header", "  2026-9-3", "02026-09-03"],
  ])(
    "preserves the fast path for same-day %s",
    (_label, headerDate, costDate) => {
      expect(
        may(`2026-01-01 open Assets:Broker "STRICT"
2026-01-01 open Assets:Cash USD

${headerDate} * "buy"
  Assets:Broker  2 QAR {110 USD, ${costDate}}
  Assets:Cash  -220 USD
`),
      ).toBe(false);
    },
  );
});
