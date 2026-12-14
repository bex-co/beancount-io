import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import {
  averageBookingErrors,
  defaultBookingMethod,
  mayBookAverage,
} from "../average-booking";

/**
 * w21/708: Beancount 3.2 refuses a sale from an AVERAGE position ("AVERAGE
 * method is not supported") and does not book it; rustledger booked it at the
 * average cost, and the ledger read as clean. The booked stream is scripted
 * here (WASM-free), as rustledger returns it.
 */
const open = (account: string, booking?: string): DirectiveJson => ({
  type: "open",
  date: "2024-01-01",
  account,
  currencies: [],
  ...(booking ? { booking } : {}),
});
const trade = (
  date: string,
  narration: string,
  units: string,
  perUnit: string,
  account = "Assets:Broker",
): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  narration,
  tags: [],
  links: [],
  postings: [
    {
      account,
      units: { number: units, currency: "VTI" },
      cost: { number: { kind: "per_unit", value: perUnit }, currency: "USD" },
    },
    { account: "Assets:Cash" },
  ],
});
const buys = [
  trade("2024-01-02", "Buy", "10", "100"),
  trade("2024-02-02", "Buy", "10", "200"),
];
const sell = trade("2024-06-01", "Sell", "-10", "150");
/** The check over `source` as the ledger's one file. */
const refusals = (directives: DirectiveJson[], source = "") =>
  averageBookingErrors(directives, { "main.bean": source }, "main.bean");
const check = (directives: DirectiveJson[], source = "") =>
  refusals(directives, source).errors;

describe("averageBookingErrors", () => {
  it("refuses a sale from an account opened AVERAGE, as Beancount does", () => {
    const errors = check([open("Assets:Broker", "AVERAGE"), ...buys, sell], "");
    expect(errors.map((e) => [e.code, e.message])).toEqual([
      ["BOOK", 'AVERAGE method is not supported (2024-06-01, "Sell")'],
    ]);
  });

  // w31-routine/183: Beancount books no refused sale, so no balance may count it.
  it("returns each refused sale, for the snapshot to mark it not booked", () => {
    const later = trade("2024-07-01", "Sell", "-5", "150");
    const { errors, refused } = refusals([
      open("Assets:Broker", "AVERAGE"),
      ...buys,
      sell,
      later,
    ]);
    expect(refused).toHaveLength(errors.length);
    expect(refused[0]).toBe(sell);
    expect(refused[1]).toBe(later);
    expect(
      refusals([open("Assets:Broker", "FIFO"), ...buys, sell]).refused,
    ).toEqual([]);
  });

  it("is placed on the sale's line, where bean-check reports it", () => {
    const source = [
      '2024-01-01 open Assets:Broker VTI "AVERAGE"',
      '2024-06-01 * "Sell"',
      "  Assets:Broker  -10 VTI {} @ 300 USD",
      "  Assets:Cash",
    ].join("\n");
    const [error] = check(
      [open("Assets:Broker", "AVERAGE"), ...buys, sell],
      source,
    );
    expect([error.file, error.line, error.message]).toEqual([
      "main.bean",
      2,
      "AVERAGE method is not supported",
    ]);
  });

  // w21/721: located by date and narration, the error had no file or line
  // when another entry that day shared the narration, or the sale had none.
  it("finds the sale by its posting, not its narration", () => {
    const shared = [
      '2024-01-01 open Assets:Broker VTI "AVERAGE"',
      '2024-06-01 * "Vanguard" "Rebalance"',
      "  Assets:Other  5 BND {80 USD}",
      "  Assets:Cash",
      "",
      '2024-06-01 * "Vanguard" "Rebalance"',
      "  Assets:Broker  -10 VTI {} @ 120 USD",
      "  Assets:Cash",
    ].join("\n");
    expect(
      check([open("Assets:Broker", "AVERAGE"), ...buys, sell], shared).map(
        (e) => [e.file, e.line],
      ),
    ).toEqual([["main.bean", 6]]);
    const bare = [
      '2024-01-01 open Assets:Broker VTI "AVERAGE"',
      "2024-06-01 *",
      "  Assets:Broker  -10.00 VTI {} @ 120 USD",
      "  Assets:Cash",
    ].join("\n");
    expect(
      check([open("Assets:Broker", "AVERAGE"), ...buys, sell], bare).map(
        (e) => [e.file, e.line],
      ),
    ).toEqual([["main.bean", 2]]);
  });

  // w21/733: the flag was read as the account.
  it("finds a flagged sale, whichever way its flag is written", () => {
    for (const posting of [
      "  ! Assets:Broker  -10 VTI {} @ 120 USD",
      "  !Assets:Broker  -10 VTI {} @ 120 USD",
      "  M Assets:Broker  -10 VTI {} @ 120 USD",
    ]) {
      const flagged = [
        '2024-01-01 open Assets:Broker VTI "AVERAGE"',
        '2024-06-01 * "Vanguard" "Rebalance"',
        posting,
        "  Assets:Cash",
        "",
        '2024-06-01 * "Vanguard" "Rebalance"',
        "  Assets:Cash  0 USD",
      ].join("\n");
      expect(
        check([open("Assets:Broker", "AVERAGE"), ...buys, sell], flagged).map(
          (e) => [e.file, e.line],
        ),
      ).toEqual([["main.bean", 2]]);
    }
  });

  it("tells two like sales on one day apart by order", () => {
    const twice = [
      '2024-06-01 * "Sell"',
      "  Assets:Broker  -5 VTI {}",
      "  Assets:Cash",
      "",
      '2024-06-01 * "Sell"',
      "  Assets:Broker  -5 VTI {}",
      "  Assets:Cash",
    ].join("\n");
    const half = trade("2024-06-01", "Sell", "-5", "150");
    expect(
      check(
        [open("Assets:Broker", "AVERAGE"), ...buys, half, { ...half }],
        twice,
      ).map((e) => e.line),
    ).toEqual([1, 5]);
  });

  it("follows option booking_method, unless the account names its own", () => {
    const option = 'option "booking_method" "AVERAGE"\n';
    expect(check([open("Assets:Broker"), ...buys, sell], option)).toHaveLength(
      1,
    );
    expect(
      check([open("Assets:Broker", "FIFO"), ...buys, sell], option),
    ).toEqual([]);
  });

  // w31-routine/184: text after the value is a syntax error; stock books STRICT.
  it("ignores a booking_method option with text after its value", () => {
    expect(
      check(
        [open("Assets:Broker"), ...buys, sell],
        'option "booking_method" "AVERAGE" "FIFO"\n',
      ),
    ).toEqual([]);
    expect(
      check(
        [open("Assets:Broker"), ...buys, sell],
        'option "booking_method" "AVERAGE"  ; the default\n',
      ),
    ).toHaveLength(1);
  });

  // w21/722: the first option was read, though the last one wins.
  it("follows the last booking_method option", () => {
    const options = (first: string, last: string) =>
      `option "booking_method" "${first}"\noption "booking_method" "${last}"\n`;
    expect(
      check([open("Assets:Broker"), ...buys, sell], options("AVERAGE", "FIFO")),
    ).toEqual([]);
    expect(
      check([open("Assets:Broker"), ...buys, sell], options("FIFO", "AVERAGE")),
    ).toHaveLength(1);
  });

  // w31-routine/246: stock refuses a value that is no `Booking` name and keeps the
  // method set before it; BOGUS read as the default, so the sale was booked.
  it("keeps the last booking_method option stock reads", () => {
    const options = (...values: string[]) =>
      values.map((value) => `option "booking_method" "${value}"\n`).join("");
    expect(
      check(
        [open("Assets:Broker"), ...buys, sell],
        options("AVERAGE", "BOGUS"),
      ),
    ).toHaveLength(1);
    expect(
      check([open("Assets:Broker"), ...buys, sell], options("AVERAGE", "fifo")),
    ).toHaveLength(1);
    expect(
      check([open("Assets:Broker"), ...buys, sell], options("average")),
    ).toEqual([]);
  });

  it("leaves purchases, other methods and other accounts alone", () => {
    expect(check([open("Assets:Broker", "AVERAGE"), ...buys], "")).toEqual([]);
    expect(check([open("Assets:Broker", "FIFO"), ...buys, sell], "")).toEqual(
      [],
    );
    expect(
      check(
        [
          open("Assets:Broker", "AVERAGE"),
          open("Assets:Other"),
          trade("2024-01-02", "Buy", "10", "100", "Assets:Other"),
          trade("2024-06-01", "Sell", "-10", "100", "Assets:Other"),
        ],
        "",
      ),
    ).toEqual([]);
  });

  it("counts a short position: opening it is fine, covering it is a sale", () => {
    const errors = check(
      [
        open("Assets:Broker", "AVERAGE"),
        trade("2024-01-02", "Short", "-10", "100"),
        trade("2024-03-02", "Cover", "10", "90"),
      ],
      "",
    );
    expect(errors.map((e) => e.message)).toEqual([
      'AVERAGE method is not supported (2024-03-02, "Cover")',
    ]);
  });

  // w31-routine/195: stock books no refused sale, so the position it would have
  // overdrawn is still long, and the next buy adds to it.
  it("holds nothing from a refused sale: a buy after one larger than the position is booked", () => {
    const errors = check(
      [
        open("Assets:Broker", "AVERAGE"),
        trade("2024-01-02", "Buy", "5", "100"),
        trade("2024-03-02", "Sell", "-20", "150"),
        trade("2024-04-02", "Buy again", "5", "200"),
        trade("2024-05-02", "Sell again", "-3", "150"),
      ],
      "",
    );
    expect(errors.map((e) => e.message)).toEqual([
      'AVERAGE method is not supported (2024-03-02, "Sell")',
      'AVERAGE method is not supported (2024-05-02, "Sell again")',
    ]);
  });

  it("is worth running only on a ledger that names AVERAGE", () => {
    expect(
      mayBookAverage({
        "main.bean": 'include "broker.bean"',
        "broker.bean": '2024-01-01 open Assets:Broker VTI "AVERAGE"',
      }),
    ).toBe(true);
    expect(
      mayBookAverage({ "main.bean": '2024-01-01 open Assets:Broker "FIFO"' }),
    ).toBe(false);
  });

  // w31-routine/557: defaultBookingMethod and mayBookAverage must follow
  // Beancount's option lexer (optional spacing, indentation, escapes, BOM,
  // and string/stray-quote state).
  it.each([
    ["no spaces", 'option"booking_method""AVERAGE"\n'],
    ["no space after option", 'option"booking_method" "AVERAGE"\n'],
    ["no space between strings", 'option "booking_method""AVERAGE"\n'],
    ["escaped name", 'option "booking_\\method" "AVERAGE"\n'],
    ["escaped value", 'option "booking_method" "AVER\\AGE"\n'],
    [
      "fully escaped value",
      'option "booking_method" "\\A\\V\\E\\R\\A\\G\\E"\n',
    ],
    [
      "no-space escaped name and value",
      'option"booking_\\method""AVER\\AGE"\n',
    ],
    ["indented with spaces", '  option "booking_method" "AVERAGE"\n'],
    ["indented with tab", '\toption "booking_method" "AVERAGE"\n'],
    ["leading UTF-8 BOM", '\uFEFFoption "booking_method" "AVERAGE"\n'],
  ])("reads booking_method AVERAGE with %s", (_label, source) => {
    expect(defaultBookingMethod({ "main.bean": source }, "main.bean")).toBe(
      "AVERAGE",
    );
    expect(mayBookAverage({ "main.bean": source })).toBe(true);
    expect(check([open("Assets:Broker"), ...buys, sell], source)).toHaveLength(
      1,
    );
  });

  it("lets a later no-space, escaped, or indented option override AVERAGE", () => {
    const overridden = [
      'option "booking_method" "AVERAGE"',
      '  option"booking_\\method""FI\\FO"',
      "",
    ].join("\n");
    expect(defaultBookingMethod({ "main.bean": overridden }, "main.bean")).toBe(
      "FIFO",
    );
    expect(check([open("Assets:Broker"), ...buys, sell], overridden)).toEqual(
      [],
    );
  });

  it.each([
    [
      "stray-quote multiline note",
      [
        'option "booking_method" "STRICT"',
        '2024-01-05 note Assets:Broker "hello',
        'option "booking_method" "AVERAGE"',
        'world"',
        "",
      ].join("\n"),
      "STRICT",
    ],
    [
      "tag-line runaway string",
      [
        'option "booking_method" "STRICT"',
        '#NOTE bought a 27" monitor',
        'option "booking_method" "AVERAGE"',
        "",
      ].join("\n"),
      "STRICT",
    ],
    [
      "valid multiline string",
      [
        'option "booking_method" "STRICT"',
        '2024-01-05 note Assets:Broker "hello',
        'option \\"booking_method\\" \\"AVERAGE\\"',
        'world"',
        "",
      ].join("\n"),
      "STRICT",
    ],
    [
      "control-escaped name (\\n is newline)",
      'option "booki\\ng_method" "AVERAGE"\n',
      undefined,
    ],
    [
      "double-backslash value (decodes to literal backslash)",
      'option "booking_method" "AVER\\\\AGE"\n',
      undefined,
    ],
  ])(
    "does not falsely trigger AVERAGE on %s",
    (_label, source, expectedDefault) => {
      expect(defaultBookingMethod({ "main.bean": source }, "main.bean")).toBe(
        expectedDefault,
      );
      expect(check([open("Assets:Broker"), ...buys, sell], source)).toEqual([]);
    },
  );

  it("recognizes escaped AVERAGE in open directives while skipping unrelated backslashes", () => {
    expect(
      mayBookAverage({
        "main.bean": 'include "broker.bean"\n',
        "broker.bean": '2024-01-01 open Assets:Broker VTI "AVER\\AGE"\n',
      }),
    ).toBe(true);
    expect(
      mayBookAverage({
        "main.bean": [
          'option "booking_method" "FIFO"',
          '2024-01-01 open Assets:Broker "FIFO"',
          '2024-01-02 * "escaped \\"quote\\" and \\n newline"',
          "",
        ].join("\n"),
      }),
    ).toBe(false);
    expect(
      mayBookAverage({
        "main.bean": 'option "booking_method" "AVER\\\\AGE"\n',
      }),
    ).toBe(false);
  });
});

// w31-routine/202: stock stops at the AVERAGE refusal, so a sale also larger than
// the position has that one error, not the engine's beside it.
describe("averageBookingErrors' superseded engine errors", () => {
  const engineError = (
    message: string,
    entry = '(2024-06-01, "Sell")',
  ): BeancountError => ({
    message: `${message} ${entry}`,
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
  const tooLarge = engineError(
    "Not enough units in Assets:Broker: requested 25, available 20; not enough to reduce",
  );
  const big = trade("2024-06-01", "Sell", "-25", "150");
  const superseded = (
    directives: DirectiveJson[],
    errors: BeancountError[],
  ): BeancountError[] => [
    ...averageBookingErrors(
      directives,
      { "main.bean": "" },
      "main.bean",
      errors,
    ).superseded,
  ];

  it("names the engine's error for the refused sale's account", () => {
    const directives = [open("Assets:Broker", "AVERAGE"), ...buys, big];
    expect(superseded(directives, [tooLarge])).toEqual([tooLarge]);
    // Read without the engine's errors, as the other callers do.
    expect(
      averageBookingErrors(directives, { "main.bean": "" }, "main.bean")
        .superseded.size,
    ).toBe(0);
  });

  it("keeps an engine error for another account, or for a sale it does not refuse", () => {
    const other = engineError(
      "Not enough units in Assets:Fifo: requested 5, available 2; not enough to reduce",
    );
    expect(
      superseded(
        [open("Assets:Broker", "AVERAGE"), ...buys, big],
        [other, tooLarge],
      ),
    ).toEqual([tooLarge]);
    expect(
      superseded([open("Assets:Broker", "FIFO"), ...buys, big], [tooLarge]),
    ).toEqual([]);
  });

  it("keeps it when a transaction not refused shares the date and narration", () => {
    const twin = trade("2024-06-01", "Sell", "5", "150", "Assets:Other");
    expect(
      superseded(
        [open("Assets:Broker", "AVERAGE"), ...buys, big, twin],
        [tooLarge],
      ),
    ).toEqual([]);
    // Two refused twins share it: each one's error goes.
    expect(
      superseded(
        [open("Assets:Broker", "AVERAGE"), ...buys, big, { ...big }],
        [tooLarge, { ...tooLarge }],
      ),
    ).toHaveLength(2);
  });
});
