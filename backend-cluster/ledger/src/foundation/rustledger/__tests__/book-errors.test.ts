import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import {
  locateBookErrors,
  loneElidedTransactions,
  pairBookErrors,
  unbookedTransactions,
  withoutUnbookedTransactions,
} from "../book-errors";

// w21/534: booking and interpolation errors had no file or line, so the app
// could not open them. The messages are the engine's own for the note's
// fixtures.
const book = (message: string): BeancountError => ({
  message,
  code: "BOOK",
  phase: "validate",
  hint: null,
  file: null,
  line: null,
  column: null,
  end_line: null,
  end_column: null,
  severity: "error",
});

const main = [
  'option "operating_currency" "USD"',
  "2025-01-01 open Assets:QaBroker2 USD,HOOL",
  "",
  '2026-01-05 * "Cafe" "qa cost and elided"',
  "  Assets:QaBroker2 10 HOOL {}",
  "  Assets:Cash",
  "",
  '2026-01-06 * "Shop" "bare at at"',
  "  Assets:QaBroker2 10 HOOL @@",
  "  Assets:Cash",
  '2026-01-07 * "Gap"',
  "  Expenses:X",
  "  Assets:Cash",
].join("\n");

describe("locateBookErrors", () => {
  it("puts an interpolation error on its transaction's first line", () => {
    const [located] = locateBookErrors(
      [
        book(
          'interpolation failed: cannot infer currency for posting to account Assets:Cash (2026-01-05, "qa cost and elided")',
        ),
      ],
      { "main.bean": main },
      "main.bean",
    );
    expect(located).toMatchObject({ file: "main.bean", line: 4, column: 1 });
    expect(located.code).toBe("BOOK");
  });

  it("locates a bare @@ price and a payeeless entry", () => {
    const located = locateBookErrors(
      [
        book(
          'interpolation failed: cannot tell which currency the bare price on the Assets:QaBroker2 posting should be computed in; write the price currency (e.g. `@ 1.20 USD`) (2026-01-06, "bare at at")',
        ),
        book(
          'interpolation failed: cannot infer currency for posting to account Expenses:X (2026-01-07, "Gap")',
        ),
      ],
      { "main.bean": main },
      "main.bean",
    );
    expect(located.map((error) => error.line)).toEqual([8, 11]);
  });

  // w31-routine/107: the engine names the entry `2026-02-01` however its line spells
  // the date; stock's lexer reads `2026/02/01` and `2026-2-1` too.
  it.each(["2026-02-01", "2026/02/01", "2026-2-1"])(
    "finds a transaction dated %s",
    (date) => {
      const [located] = locateBookErrors(
        [book('interpolation failed: x (2026-02-01, "Rent")')],
        { "main.bean": `\n${date} * "Rent"\n  A 1 USD` },
        "main.bean",
      );
      expect(located).toMatchObject({ file: "main.bean", line: 2 });
    },
  );

  it("finds a transaction in an included file", () => {
    const [located] = locateBookErrors(
      [book('interpolation failed: x (2026-02-01, "Rent")')],
      {
        "main.bean": 'include "sub/a.bean"',
        "sub/a.bean": '\n\n2026-02-01 * "Rent"\n  A 1 USD',
      },
      "main.bean",
    );
    expect(located).toMatchObject({ file: "sub/a.bean", line: 3 });
  });

  it("pairs same-day twins in order and leaves an unmatched count alone", () => {
    const twins = {
      "main.bean": '2026-03-01 * "Dup"\n  A\n2026-03-01 * "Dup"\n  A',
    };
    const message = 'interpolation failed: x (2026-03-01, "Dup")';
    expect(
      locateBookErrors([book(message), book(message)], twins, "main.bean").map(
        (error) => error.line,
      ),
    ).toEqual([1, 3]);
    expect(
      locateBookErrors([book(message)], twins, "main.bean")[0].line,
    ).toBeNull();
  });

  it("leaves other errors and located ones as they were", () => {
    const other = { ...book("something"), code: "E1001" };
    const located = {
      ...book('x (2026-01-05, "qa cost and elided")'),
      file: "main.bean",
      line: 99,
    };
    expect(
      locateBookErrors([other, located], { "main.bean": main }, "main.bean"),
    ).toEqual([other, located]);
  });
});

// w21/678: a sale that matches no lot is reported, yet the engine keeps it half
// booked, and every balance counted it. These pick out the transactions a
// `BOOK` error names so balances can skip them.
describe("unbookedTransactions", () => {
  const tx = (date: string, narration: string): DirectiveJson =>
    ({ type: "transaction", date, narration, postings: [] }) as never;
  const noLot = (date: string, narration: string) =>
    book(`No matching lot for VTI in Assets:Broker (${date}, "${narration}")`);
  const sell = tx("2026-03-01", "QA Sell");
  const buy = tx("2026-02-01", "QA Buy");

  it("names the transaction a BOOK error ends with", () => {
    expect(
      unbookedTransactions([noLot("2026-03-01", "QA Sell")], [buy, sell]),
    ).toEqual([sell]);
  });

  it("ignores other error codes and directives that are not transactions", () => {
    const open = { type: "open", date: "2026-03-01" } as never as DirectiveJson;
    const other = { ...book('x (2026-03-01, "QA Sell")'), code: "E1001" };
    expect(unbookedTransactions([other], [open, sell])).toEqual([]);
    expect(
      unbookedTransactions([noLot("2026-03-01", "QA Sell")], [open]),
    ).toEqual([]);
  });

  it("marks every twin when as many errors name them as there are twins", () => {
    const twin = tx("2026-03-01", "QA Sell");
    expect(
      unbookedTransactions(
        [noLot("2026-03-01", "QA Sell"), noLot("2026-03-01", "QA Sell")],
        [sell, twin],
      ),
    ).toEqual([sell, twin]);
  });

  it("leaves twins alone when it cannot tell which one failed", () => {
    const twin = tx("2026-03-01", "QA Sell");
    expect(
      unbookedTransactions([noLot("2026-03-01", "QA Sell")], [sell, twin]),
    ).toEqual([]);
  });

  it("reads an escaped quote in the narration", () => {
    const quoted = tx("2026-03-01", 'Say "hi"');
    expect(
      unbookedTransactions([noLot("2026-03-01", 'Say \\"hi\\"')], [quoted]),
    ).toEqual([quoted]);
  });

  it("finds nothing when no error names a transaction", () => {
    expect(unbookedTransactions([], [buy, sell])).toEqual([]);
  });

  // w31-routine/218: the engine leaves the units of a posting it could not fill
  // empty. Its twin, or a plugin's revalidation that dropped its error, must
  // not let a balance read that number.
  const unfilled = (narration: string): DirectiveJson =>
    ({
      type: "transaction",
      date: "2026-03-01",
      narration,
      postings: [
        {
          account: "Assets:Broker",
          units: { number: "", currency: "QAR" },
          cost: { number: { kind: "total", value: "55" }, currency: "USD" },
        },
        { account: "Assets:Cash", units: { number: "-55", currency: "USD" } },
      ],
    }) as never;

  it("names a transaction holding a posting the engine could not fill, whatever its errors", () => {
    const refused = unfilled("QA Buy");
    expect(unbookedTransactions([], [buy, refused])).toEqual([refused]);
    // One error for two twins tells neither apart; the empty number does.
    const twin = tx("2026-03-01", "QA Buy");
    expect(
      unbookedTransactions([noLot("2026-03-01", "QA Buy")], [refused, twin]),
    ).toEqual([refused]);
  });

  it("names it once when its error names it too", () => {
    const refused = unfilled("QA Sell");
    expect(
      unbookedTransactions([noLot("2026-03-01", "QA Sell")], [refused]),
    ).toEqual([refused]);
  });
});

// w31-routine/315: the engine names a transaction by its date and narration alone.
// With a twin that shares both, the error had no place and the failed sale
// stayed in every balance, half booked. The engine books every posting of a
// transaction it does not refuse, so the twin it left as written is the one.
// The postings are the engine's own for the note's fixtures; stock 3.2.3
// places each error on the line asserted.
describe("same-day twins the engine left apart", () => {
  type Posting = Extract<
    DirectiveJson,
    { type: "transaction" }
  >["postings"][number];
  const tx = (narration: string, ...postings: Posting[]): DirectiveJson =>
    ({
      type: "transaction",
      date: "2026-08-31",
      flag: "*",
      narration,
      tags: [],
      links: [],
      postings,
    }) as DirectiveJson;
  const usd = (account: string, number: string): Posting => ({
    account,
    units: { number, currency: "USD" },
  });
  const elided = (account: string): Posting => ({ account });
  const lot = (account: string, number: string, cost: object): Posting =>
    ({ account, units: { number, currency: "QAX" }, cost }) as Posting;
  const BOOKED = {
    number: { kind: "per_unit", value: "10.00" },
    currency: "USD",
    date: "2026-08-30",
  };
  const notEnough = (narration: string) =>
    book(
      `Not enough units in Assets:Broker: requested 3, available 2; not enough to reduce (2026-08-31, "${narration}")`,
    );
  const text = (...lines: string[]) => ({ "main.bean": lines.join("\n") });
  const linesOf = (
    errors: BeancountError[],
    files: Record<string, string>,
    directives: DirectiveJson[],
    settled?: ReadonlySet<DirectiveJson>,
  ) =>
    locateBookErrors(errors, files, "main.bean", {
      directives: () => directives,
      settled,
    }).map((error) => error.line);

  // The note's live repro: an oversold sale and a cash transfer.
  const sale = tx(
    "Sell QAX",
    lot("Assets:Broker", "-3", { currency: "USD" }),
    usd("Assets:Cash", "36.00"),
    elided("Income:Gains"),
  );
  const transfer = tx(
    "Sell QAX",
    usd("Assets:Bank", "-1.00"),
    usd("Assets:Cash", "1.00"),
  );
  const saleAndTransfer = text(
    '2026-08-31 * "Sell QAX"',
    "  Assets:Broker  -3 QAX {} @ 12.00 USD",
    "  Assets:Cash  36.00 USD",
    "  Income:Gains",
    "",
    '2026-08-31 * "Sell QAX"',
    "  Assets:Bank  -1.00 USD",
    "  Assets:Cash  1.00 USD",
  );

  it("names the oversold sale, not the transfer that shares its date and narration", () => {
    for (const stream of [
      [sale, transfer],
      [transfer, sale],
    ]) {
      expect(unbookedTransactions([notEnough("Sell QAX")], stream)).toEqual([
        sale,
      ]);
    }
    expect(
      linesOf([notEnough("Sell QAX")], saleAndTransfer, [sale, transfer]),
    ).toEqual([1]);
  });

  it("places the error by the twins' text without the booked stream", () => {
    // Only the sale writes a posting to the account the error names.
    expect(
      locateBookErrors([notEnough("Sell QAX")], saleAndTransfer, "main.bean")[0]
        .line,
    ).toBe(1);
  });

  it("names the second of two sales from one account, which the engine left without a lot", () => {
    const first = tx(
      "Sell QAX",
      lot("Assets:Broker", "-3", BOOKED),
      usd("Assets:Cash", "36.00"),
      usd("Income:Gains", "-6.00"),
    );
    const second = tx(
      "Sell QAX",
      lot("Assets:Broker", "-3", { currency: "USD" }),
      usd("Assets:Cash", "36.00"),
      elided("Income:Gains"),
    );
    const files = text(
      '2026-08-31 * "Sell QAX"',
      "  Assets:Broker  -3 QAX {} @ 12.00 USD",
      "  Assets:Cash  36.00 USD",
      "  Income:Gains",
      '2026-08-31 * "Sell QAX"',
      "  Assets:Broker  -3 QAX {} @ 12.00 USD",
      "  Assets:Cash  36.00 USD",
      "  Income:Gains",
    );
    expect(
      unbookedTransactions([notEnough("Sell QAX")], [first, second]),
    ).toEqual([second]);
    expect(linesOf([notEnough("Sell QAX")], files, [first, second])).toEqual([
      5,
    ]);
  });

  it("names a STRICT sale that matched two lots and a sale at a cost no lot has", () => {
    const booked = tx("Trade", lot("Assets:Broker", "-2", BOOKED));
    const ambiguous = tx(
      "Trade",
      lot("Assets:Broker", "-2", { currency: "USD" }),
    );
    const unmatched = tx(
      "Trade",
      lot("Assets:Broker", "-2", {
        number: { kind: "per_unit", value: "12.00" },
        currency: "USD",
      }),
    );
    expect(
      unbookedTransactions(
        [
          book(
            'Ambiguous lot match for QAX: 2 lots match in Assets:Broker (2026-08-31, "Trade")',
          ),
        ],
        [booked, ambiguous],
      ),
    ).toEqual([ambiguous]);
    expect(
      unbookedTransactions(
        [
          book(
            'No matching lot for QAX in Assets:Broker (2026-08-31, "Trade")',
          ),
        ],
        [booked, unmatched],
      ),
    ).toEqual([unmatched]);
  });

  it("names the twin whose posting to the account the engine could not fill", () => {
    const coffee = tx(
      "Coffee",
      usd("Expenses:Food", "4.50"),
      usd("Assets:Cash", "-4.50"),
    );
    const bought = tx(
      "Coffee",
      lot("Assets:Broker", "1", {}),
      elided("Assets:Cash"),
    );
    const error = book(
      'interpolation failed: cannot infer currency for posting to account Assets:Cash (2026-08-31, "Coffee")',
    );
    expect(unbookedTransactions([error], [coffee, bought])).toEqual([bought]);
  });

  it("pairs each error with the one twin it fits, in any order", () => {
    const broker = tx("Sell", lot("Assets:Broker", "-3", {}));
    const fine = tx("Sell", usd("Assets:Cash", "1.00"));
    const other = tx("Sell", { ...lot("Assets:Other", "-3", {}) });
    const errors = [
      book('No matching lot for QAX in Assets:Other (2026-08-31, "Sell")'),
      book('No matching lot for QAX in Assets:Broker (2026-08-31, "Sell")'),
    ];
    const paired = pairBookErrors(errors, [broker, fine, other]);
    expect(errors.map((error) => paired.get(error)?.nth)).toEqual([2, 0]);
  });

  it("leaves twins the engine left alike unpaired", () => {
    const one = tx("Sell", lot("Assets:Broker", "-3", {}));
    const two = tx("Sell", lot("Assets:Broker", "-3", {}));
    const fine = tx("Sell", usd("Assets:Cash", "1.00"));
    expect(
      unbookedTransactions(
        [book('No matching lot for QAX in Assets:Broker (2026-08-31, "Sell")')],
        [one, two, fine],
      ),
    ).toEqual([]);
  });

  it("skips a twin the ledger refused itself, whose own error gave way", () => {
    // Stock refuses the buy "Failed to categorize posting 1"; the error left
    // names no account, and both twins hold postings the engine left.
    const sold = tx(
      "Trade",
      lot("Assets:BrokerB", "-1", { currency: "USD" }),
      usd("Assets:Cash", "13.00"),
      elided("Income:Gains"),
    );
    const refused = tx(
      "Trade",
      lot("Assets:BrokerA", "1", {}),
      elided("Assets:Cash"),
    );
    const error = book(
      'interpolation failed: multiple postings missing amounts or with unresolved cost specs for currency USD (2 unknowns) (2026-08-31, "Trade")',
    );
    const files = text(
      '2026-08-31 * "Trade"',
      "  Assets:BrokerB  -1 QAX {} @ 13.00 USD",
      "  Assets:Cash  13.00 USD",
      "  Income:Gains",
      '2026-08-31 * "Trade"',
      "  Assets:BrokerA  1 QAX {}",
      "  Assets:Cash",
    );
    expect(unbookedTransactions([error], [sold, refused])).toEqual([]);
    expect(
      unbookedTransactions([error], [sold, refused], new Set([refused])),
    ).toEqual([sold]);
    expect(linesOf([error], files, [sold, refused])).toEqual([null]);
    expect(
      linesOf([error], files, [sold, refused], new Set([refused])),
    ).toEqual([1]);
  });

  it("marks a twin in another file and places its error by the twins' text", () => {
    const files = {
      "main.bean": 'include "a.bean"\ninclude "b.bean"',
      "a.bean":
        '2026-08-31 * "Sell QAX"\n  Assets:Bank  -1.00 USD\n  Assets:Cash',
      "b.bean": '\n\n2026-08-31 * "Sell QAX"\n  Assets:Broker  -3 QAX {}',
    };
    expect(
      unbookedTransactions([notEnough("Sell QAX")], [sale, transfer]),
    ).toEqual([sale]);
    expect(
      locateBookErrors([notEnough("Sell QAX")], files, "main.bean", {
        directives: () => [sale, transfer],
      })[0],
    ).toMatchObject({ file: "b.bean", line: 3, column: 1 });
  });
});

// A wallet counted in an included file: the count failed beside a same-day
// sale in the main file with the same empty narration, and the error had no
// file or line, so the first of the errors it set off could not be opened.
// Stock's `bean-check` 3.2.3 reports these at count.bean:5 and main.bean:15.
describe("same-day twins in two files, told apart by their text", () => {
  const files = {
    "main.bean": [
      "2026-01-01 open Assets:Wallet",
      "2026-01-01 open Assets:Bank USD",
      "2026-01-01 open Income:Sales USD",
      "2026-01-01 open Expenses:Food USD",
      'include "count.bean"',
      "",
      '2026-03-31 * "Sale" ""',
      "  Assets:Wallet  2 QAV5 {5.00 USD}",
      "  Income:Sales  -10.00 USD",
      "",
      '2026-03-31 * "Interest" ""',
      "  Assets:Bank  1.00 USD",
      "  Income:Sales  -1.00 USD",
      "",
      '2026-04-01 * "Lunch" ""',
      "  Assets:Wallet  -2 QAV5 {5.00 USD}",
      "  Expenses:Food  10.00 USD",
    ].join("\n"),
    "count.bean": [
      '2026-03-22 * "count" ""',
      "  Assets:Wallet  4 QAV5 {5.00 USD}",
      "  Assets:Bank  -20.00 USD",
      "",
      '2026-03-31 * "count" ""',
      "  Assets:Wallet  -6 QAV5 {5.00 USD}",
      "  Assets:Bank  30.00 USD",
      "",
      '2026-04-01 * "Fee" ""',
      "  Assets:Bank  -1.00 USD",
      "  Expenses:Food  1.00 USD",
    ].join("\n"),
  };
  // The engine's messages for the fixture.
  const count = book(
    'Not enough units in Assets:Wallet: requested 6, available 4; not enough to reduce (2026-03-31, "")',
  );
  const lunch = book(
    'Ambiguous lot match for QAV5: 2 lots match in Assets:Wallet (2026-04-01, "")',
  );
  const places = (
    errors: BeancountError[],
    source: Record<string, string> = files,
  ) =>
    locateBookErrors(errors, source, "main.bean").map(({ file, line }) => ({
      file,
      line,
    }));

  it("places a failed count and the sale it set off where stock does", () => {
    expect(places([count, lunch])).toEqual([
      { file: "count.bean", line: 5 },
      { file: "main.bean", line: 15 },
    ]);
  });

  it("leaves it unplaced when two twins write the units asked for", () => {
    // Above, the sale writes Assets:Wallet too, but 2 units where the count
    // asks 6; here it writes 6 as well.
    const sixToo = {
      ...files,
      "main.bean": files["main.bean"].replace(
        "  Assets:Wallet  2 QAV5",
        "  Assets:Wallet  6 QAV5",
      ),
    };
    expect(places([count], sixToo)).toEqual([{ file: null, line: null }]);
  });

  it("tells twins in one account apart by the commodity the error names", () => {
    const twenties = {
      ...files,
      "count.bean": files["count.bean"].replace(
        "  Assets:Bank  -1.00 USD\n  Expenses:Food  1.00 USD",
        "  Assets:Wallet  -1 QAV20 {20.00 USD}\n  Expenses:Food  20.00 USD",
      ),
    };
    expect(places([lunch], twenties)).toEqual([
      { file: "main.bean", line: 15 },
    ]);
  });

  it("leaves it unplaced when a twin's posting to the account writes no units", () => {
    const elided = {
      ...files,
      "main.bean": files["main.bean"].replace(
        "  Assets:Bank  1.00 USD\n  Income:Sales  -1.00 USD",
        "  Assets:Wallet\n  Income:Sales  -1.00 USD",
      ),
    };
    expect(places([count], elided)).toEqual([{ file: null, line: null }]);
  });

  it("leaves an error that names no reduction unplaced", () => {
    const error = book(
      'interpolation failed: cannot infer currency for posting to account Assets:Wallet (2026-03-31, "")',
    );
    expect(places([error])).toEqual([{ file: null, line: null }]);
  });

  // As many errors as twins: each twin is one error's, but the twins' order in
  // the files (main.bean first) is not the engine's, which books the count
  // first. Paired in that order, the two errors swapped places.
  const twoFailing = {
    ...files,
    "main.bean": files["main.bean"]
      .replace(
        '\n\n2026-03-31 * "Interest" ""\n  Assets:Bank  1.00 USD\n  Income:Sales  -1.00 USD',
        "",
      )
      .replace(
        "  Assets:Wallet  2 QAV5 {5.00 USD}",
        "  Assets:Wallet  2 QAV5 {5.00 USD}\n  Assets:Broker  -2 HOOL {10.00 USD}",
      ),
  };
  const broker = book(
    'Not enough units in Assets:Broker: requested 2, available 1; not enough to reduce (2026-03-31, "")',
  );

  it("places as many errors as twins in two files by the twins' text, not their order", () => {
    expect(places([count, broker], twoFailing)).toEqual([
      { file: "count.bean", line: 5 },
      { file: "main.bean", line: 7 },
    ]);
  });

  it("pairs an error the text cannot place with the twin left", () => {
    const error = book('interpolation failed: x (2026-03-31, "")');
    expect(places([count, error], twoFailing)).toEqual([
      { file: "count.bean", line: 5 },
      { file: "main.bean", line: 7 },
    ]);
  });

  it("leaves the rest unplaced when the text leaves more twins than errors", () => {
    // The text places both reductions on the count, which leaves two twins
    // for the third error and no way to say which is its own.
    const error = book('interpolation failed: x (2026-03-31, "")');
    expect(places([count, count, error])).toEqual([
      { file: "count.bean", line: 5 },
      { file: "count.bean", line: 5 },
      { file: null, line: null },
    ]);
  });
});

// w31-routine/138: stock drops a transaction's only posting when it has no amount and
// reports nothing; the engine reports it as "cannot infer currency".
describe("loneElidedTransactions", () => {
  const tx = (
    narration: string | undefined,
    ...postings: object[]
  ): DirectiveJson =>
    ({
      type: "transaction",
      date: "2026-09-07",
      ...(narration === undefined ? {} : { narration }),
      postings,
    }) as never;
  const noCurrency = (account: string, narration: string) =>
    book(
      `interpolation failed: cannot infer currency for posting to account ${account} (2026-09-07, "${narration}")`,
    );
  const cash = { account: "Assets:Cash" };

  it("pairs a lone elided posting with its error", () => {
    const lone = tx("single elided posting", cash);
    const error = noCurrency("Assets:Cash", "single elided posting");
    const other = noCurrency("Assets:Cash", "something else");
    const found = loneElidedTransactions([error, other], [lone]);
    expect([...found.transactions]).toEqual([lone]);
    expect([...found.errors]).toEqual([error]);
  });

  it("pairs a narrationless one and an escaped quote", () => {
    const bare = tx(undefined, cash);
    const quoted = tx('Say "hi"', cash);
    const found = loneElidedTransactions(
      [
        noCurrency("Assets:Cash", ""),
        noCurrency("Assets:Cash", 'Say \\"hi\\"'),
      ],
      [bare, quoted],
    );
    expect([...found.transactions]).toEqual([bare, quoted]);
    expect(found.errors.size).toBe(2);
  });

  it("leaves two elided postings, a price, a cost and another account", () => {
    const found = loneElidedTransactions(
      [
        noCurrency("Assets:Cash", "two"),
        noCurrency("Assets:Cash", "priced"),
        noCurrency("Assets:Cash", "costed"),
        noCurrency("Assets:Bank", "other account"),
      ],
      [
        tx("two", cash, { account: "Assets:Bank" }),
        tx("priced", { ...cash, price: { number: "1", currency: "EUR" } }),
        tx("costed", { ...cash, cost: { currency: "EUR" } }),
        tx("other account", cash),
      ],
    );
    expect(found.transactions.size).toBe(0);
    expect(found.errors.size).toBe(0);
  });

  it("leaves a key alone when its errors and transactions are not as many", () => {
    const found = loneElidedTransactions(
      [noCurrency("Assets:Cash", "twin"), noCurrency("Assets:Cash", "twin")],
      [tx("twin", cash), tx("twin", cash, { account: "Assets:Bank" })],
    );
    expect(found.transactions.size).toBe(0);
    expect(found.errors.size).toBe(0);
  });
});

describe("withoutUnbookedTransactions", () => {
  const sale = book(
    'No matching lot for VTI in Assets:Broker (2026-03-01, "QA Sell")',
  );
  const source = [
    '2026-02-01 * "QA Buy"',
    "  Assets:Broker  10 VTI {100.00 USD}",
    '2026-03-01 * "QA Sell"',
    '  note: "kept with its entry"',
    "  Assets:Broker  -5 VTI {101.00 USD}",
    "  Income:Gains",
    "",
    '2026-04-01 * "After"',
    "  Assets:Cash  1 USD",
  ];

  it("blanks the transaction's lines and nothing else, line for line", () => {
    const out = withoutUnbookedTransactions(
      { "main.bean": source.join("\n") },
      [sale],
      "main.bean",
    )!["main.bean"];
    expect(out.split("\n")).toEqual([
      source[0],
      source[1],
      "",
      "",
      "",
      "",
      "",
      source[7],
      source[8],
    ]);
  });

  it("keeps a CRLF file's line breaks", () => {
    const out = withoutUnbookedTransactions(
      { "main.bean": source.join("\r\n") },
      [sale],
      "main.bean",
    )!["main.bean"];
    expect(out.split("\r\n")).toHaveLength(source.length);
    expect(out).not.toContain("QA Sell");
    expect(out).toContain("QA Buy");
  });

  it("blanks the whole transaction for an error on one of its postings (w31-routine/198)", () => {
    const categorize = {
      ...book("Failed to categorize posting 2"),
      file: "main.bean",
      line: 5,
    };
    const out = withoutUnbookedTransactions(
      { "main.bean": source.join("\n") },
      [categorize],
      "main.bean",
    )!["main.bean"];
    expect(out.split("\n")).toEqual([
      source[0],
      source[1],
      "",
      "",
      "",
      "",
      "",
      source[7],
      source[8],
    ]);
  });

  it("changes nothing when no error can be placed on a transaction", () => {
    expect(
      withoutUnbookedTransactions(
        { "main.bean": source.join("\n") },
        [book('No matching lot (2030-01-01, "Nope")')],
        "main.bean",
      ),
    ).toBeUndefined();
    expect(
      withoutUnbookedTransactions({ "main.bean": "" }, [], "main.bean"),
    ).toBeUndefined();
  });
});

// w31-routine/582: book-errors.ts missed non-`*`/`!`/`txn` flags (`?`, `&`, `#`,
// `%`, `P`, `[A-Z]`), date-glued headers (`2026-01-05*`), flag-glued strings
// (`2026-01-05 *"..."`), trailing `;` comments containing quotes, omitted or
// multiline narrations, raw unescaped quotes in rustledger `BOOK` errors, and
// BOM/indented/syntax-recovered headers.
describe("transaction header variants and trailing comments (w31-routine/582)", () => {
  const noLot = (narration: string, date = "2026-01-05") =>
    book(`No matching lot for QAL2 in Assets:Broker (${date}, "${narration}")`);

  it.each([
    ["? flag", '2026-01-05 ? "sell-q"', "sell-q"],
    ["& flag", '2026-01-05 & "sell-amp"', "sell-amp"],
    ["# flag", '2026-01-05 # "sell-hash"', "sell-hash"],
    ["% flag", '2026-01-05 % "sell-pct"', "sell-pct"],
    ["P flag", '2026-01-05 P "sell-P"', "sell-P"],
    ["custom uppercase flag", '2026-01-05 Q "sell-Q"', "sell-Q"],
    ["date-glued *", '2026-01-05* "sell-dglued"', "sell-dglued"],
    ["date-glued ?", '2026-01-05? "sell-qglued"', "sell-qglued"],
    ["date-glued txn", '2026-01-05txn "sell-txng"', "sell-txng"],
    ["date-glued P", '2026-01-05P "sell-Pg"', "sell-Pg"],
    ["flag-glued string", '2026-01-05 *"sell-fglued"', "sell-fglued"],
    ["date+flag-glued string", '2026-01-05*"sell-bglued"', "sell-bglued"],
    ["flag-glued txn string", '2026-01-05 txn"sell-txnf"', "sell-txnf"],
    ["flag-glued # string", '2026-01-05 #"sell-hashf"', "sell-hashf"],
    ["flag-glued pipe string", '2026-01-05 *|"sell-pipe"', "sell-pipe"],
    [
      "trailing comment with quotes",
      '2026-01-05 * "sell-cmt" ; retry "v2"',
      "sell-cmt",
    ],
    [
      "payee + narration + quoted comment",
      '2026-01-05 * "Payee" "sell-pn" ; retry "v2"',
      "sell-pn",
    ],
    [
      "semicolon inside narration + quoted comment",
      '2026-01-05 * "sell ; inner" ; retry "v2"',
      "sell ; inner",
    ],
    ["omitted narration", "2026-01-05 *", ""],
    ["omitted narration with quoted comment", '2026-01-05 * #tag ; "v2"', ""],
    ["empty narration", '2026-01-05 * "" ; "v2"', ""],
    ["payee with empty narration", '2026-01-05 * "Payee" "" ; "v2"', ""],
    [
      "escaped quotes in narration (raw engine error)",
      '2026-01-05 * "sell \\"hi\\"" ; "v2"',
      'sell "hi"',
    ],
    ["escaped newline in narration", '2026-01-05 * "sell\\nhi"', "sell\nhi"],
    [
      "escaped backslash in narration",
      '2026-01-05 * "sell \\\\hi"',
      "sell \\hi",
    ],
    [
      "multiline narration (LF)",
      '2026-01-05 * "sell\nline2" ; "v2"',
      "sell\nline2",
    ],
    [
      "multiline payee and narration",
      '2026-01-05 * "Payee\np2" "sell\nline2" ; "v2"',
      "sell\nline2",
    ],
    [
      "standalone indented header",
      '  2026-01-05 * "sell-indent"',
      "sell-indent",
    ],
    [
      "syntax-recovered header",
      '#TODO 2026-01-05 * "sell-recov"',
      "sell-recov",
    ],
  ])("locateBookErrors locates %s", (_label, header, narration) => {
    const body = header.startsWith("  ")
      ? "    Assets:Broker  -1 QAL2 {100 USD}\n    Assets:Cash  100 USD"
      : "  Assets:Broker  -1 QAL2 {100 USD}\n  Assets:Cash  100 USD";
    const source = ["2026-01-01 open Assets:Broker", "", header, body, ""].join(
      "\n",
    );
    const [located] = locateBookErrors(
      [noLot(narration)],
      { "main.bean": source },
      "main.bean",
    );
    expect(located).toMatchObject({ file: "main.bean", line: 3, column: 1 });
  });

  it("locates a BOM-prefixed transaction on line 1 and CRLF multiline narration", () => {
    const bomSource = [
      '\uFEFF2026-01-05 * "sell-bom" ; "v2"',
      "  Assets:Broker  -1 QAL2 {100 USD}",
      "  Assets:Cash  100 USD",
    ].join("\n");
    expect(
      locateBookErrors(
        [noLot("sell-bom")],
        { "main.bean": bomSource },
        "main.bean",
      )[0],
    ).toMatchObject({ file: "main.bean", line: 1, column: 1 });

    const crlfSource = [
      "2026-01-01 open Assets:Broker",
      '2026-01-05 * "sell\r\nline2" ; "v2"',
      "  Assets:Broker  -1 QAL2 {100 USD}",
      "  Assets:Cash  100 USD",
    ].join("\r\n");
    expect(
      locateBookErrors(
        [noLot("sell\r\nline2")],
        { "main.bean": crlfSource },
        "main.bean",
      )[0],
    ).toMatchObject({ file: "main.bean", line: 2, column: 1 });
  });

  it("ignores date-like lines inside multiline notes and invalid transaction headers", () => {
    const source = [
      '2026-01-01 note Assets:Cash "quoted',
      '2026-01-05 * "fake"',
      '"',
      '2026-01-05 #tag "not-a-flag"',
      '2026-01-05 P"glued-capital"',
      '2026-01-05 PP "two-capitals"',
      '2026-01-05 ** "double-star"',
    ].join("\n");
    for (const narr of [
      "fake",
      "not-a-flag",
      "glued-capital",
      "two-capitals",
      "double-star",
    ]) {
      expect(
        locateBookErrors(
          [noLot(narr)],
          { "main.bean": source },
          "main.bean",
        )[0],
      ).toMatchObject({ file: null, line: null });
    }
  });

  it("unbookedTransactions matches raw unescaped quotes, backslashes, and multiline narrations", () => {
    const makeTx = (narration: string): DirectiveJson =>
      ({
        type: "transaction",
        date: "2026-01-05",
        narration,
        postings: [],
      }) as never;
    const quoted = makeTx('sell "hi"');
    const slash = makeTx("sell \\hi");
    const multi = makeTx("sell\nline2");
    expect(
      unbookedTransactions(
        [noLot('sell "hi"'), noLot("sell \\hi"), noLot("sell\nline2")],
        [quoted, slash, multi],
      ),
    ).toEqual([quoted, slash, multi]);
  });

  it("loneElidedTransactions matches raw unescaped quotes and multiline narrations", () => {
    const cash = { account: "Assets:Cash" };
    const makeTx = (narration: string): DirectiveJson =>
      ({
        type: "transaction",
        date: "2026-01-05",
        narration,
        postings: [cash],
      }) as never;
    const noCurrency = (narration: string) =>
      book(
        `interpolation failed: cannot infer currency for posting to account Assets:Cash (2026-01-05, "${narration}")`,
      );
    const quoted = makeTx('Say "hi"');
    const multi = makeTx("line1\nline2");
    const found = loneElidedTransactions(
      [noCurrency('Say "hi"'), noCurrency("line1\nline2")],
      [quoted, multi],
    );
    expect([...found.transactions]).toEqual([quoted, multi]);
    expect(found.errors.size).toBe(2);
  });

  it.each([
    ["? flag", '2026-01-05 ? "sell-q"', "sell-q"],
    ["P flag", '2026-01-05 P "sell-P"', "sell-P"],
    ["date-glued *", '2026-01-05* "sell-dglued"', "sell-dglued"],
    ["flag-glued string", '2026-01-05 *"sell-fglued"', "sell-fglued"],
    [
      "trailing comment with quotes",
      '2026-01-05 * "sell-cmt" ; retry "v2"',
      "sell-cmt",
    ],
    ["omitted narration", "2026-01-05 *", ""],
    ["multiline narration", '2026-01-05 * "sell\nline2"', "sell\nline2"],
    [
      "standalone indented header",
      '  2026-01-05 * "sell-indent"',
      "sell-indent",
    ],
    [
      "syntax-recovered header",
      '#TODO 2026-01-05 * "sell-recov"',
      "sell-recov",
    ],
  ])(
    "withoutUnbookedTransactions blanks the full transaction for %s",
    (_label, header, narration) => {
      const body = header.startsWith("  ")
        ? ["    Assets:Broker  -1 QAL2 {100 USD}", "    Assets:Cash  100 USD"]
        : ["  Assets:Broker  -1 QAL2 {100 USD}", "  Assets:Cash  100 USD"];
      const before = [
        "2026-01-01 open Assets:Broker",
        '2026-01-02 * "buy"',
        "  Assets:Broker  1 QAL2 {50 USD}",
        "  Assets:Cash  -50 USD",
        "",
      ];
      const after = ["", '2026-01-06 * "after"', "  Assets:Cash  1 USD"];
      const source = [...before, header, ...body, ...after].join("\n");
      const out = withoutUnbookedTransactions(
        { "main.bean": source },
        [noLot(narration)],
        "main.bean",
      );
      expect(out).toBeDefined();
      const blankedLines = out!["main.bean"]!.split("\n");
      expect(blankedLines).toHaveLength(source.split("\n").length);
      expect(out!["main.bean"]).toContain('"buy"');
      expect(out!["main.bean"]).toContain('"after"');
      expect(out!["main.bean"]).not.toContain("100 USD");
      expect(out!["main.bean"]).not.toContain("line2");
    },
  );
});
