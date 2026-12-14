import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import {
  mayHoldUncostedBesideLots,
  uncostedReductionRefusals,
  withMatchedLotCosts,
} from "../uncosted-reductions";

/**
 * w31-routine/203: a sale written without its cost (`-2 QAV @ 25 USD`) leaves the
 * account QAV without a cost beside its lots. Stock reads a later posting at
 * cost into it as a reduction and refuses it when no lot matches; the engine
 * books a new lot. The booked streams below are what the engine returns
 * (WASM-free); the live check is `scripts/uncosted-reductions.ts`.
 */

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;
type Posting = Transaction["postings"][number];

const open = (account: string, booking?: string): DirectiveJson => ({
  type: "open",
  date: "2026-11-01",
  account,
  currencies: [],
  ...(booking === undefined ? {} : { booking }),
});
const transaction = (
  date: string,
  narration: string,
  postings: Posting[],
): Transaction => ({
  type: "transaction",
  date,
  flag: "*",
  narration,
  tags: [],
  links: [],
  postings,
});
const lot = (
  number: string,
  cost: string,
  date: string,
  account = "Assets:Broker",
): Posting => ({
  account,
  units: { number, currency: "QAV" },
  cost: { number: { kind: "per_unit", value: cost }, currency: "USD", date },
});
const plain = (
  account: string,
  number: string,
  currency: string,
  price?: string,
): Posting => ({
  account,
  units: { number, currency },
  ...(price === undefined ? {} : { price: { number: price, currency: "USD" } }),
});
const bookError = (message: string, line: number | null): BeancountError => ({
  message,
  code: "BOOK",
  phase: "validate",
  hint: null,
  file: line === null ? null : "main.bean",
  line,
  column: line === null ? null : 1,
  end_line: null,
  end_column: null,
  severity: "error",
});

/** Six QAV at 30 USD, two sold without their cost, then `later`. */
const ledger = (later: string[], booking = "") =>
  [
    `2026-11-01 open Assets:Broker${booking}`,
    "2026-11-01 open Assets:Cash",
    "",
    '2026-11-02 * "buy"',
    "  Assets:Broker  6 QAV {30 USD}",
    "  Assets:Cash  -180 USD",
    "",
    '2026-11-03 * "sale written without its cost"',
    "  Assets:Broker  -2 QAV @ 25 USD",
    "  Assets:Cash  50 USD",
    "",
    ...later,
    "",
  ].join("\n");

const BUY = transaction("2026-11-02", "buy", [
  lot("6", "30", "2026-11-02"),
  plain("Assets:Cash", "-180", "USD"),
]);
const SALE = transaction("2026-11-03", "sale written without its cost", [
  plain("Assets:Broker", "-2", "QAV", "25"),
  plain("Assets:Cash", "50", "USD"),
]);
/** The engine's booking of a buy dated 2026-11-04, as a new lot. */
const buyMore = (number: string, cost: string, cash: string) =>
  transaction("2026-11-04", "buy more", [
    lot(number, cost, "2026-11-04"),
    plain("Assets:Cash", cash, "USD"),
  ]);
const BUY_MORE_LINES = (spec: string, cash: string) => [
  '2026-11-04 * "buy more"',
  `  Assets:Broker  ${spec}`,
  `  Assets:Cash  ${cash}`,
];

const refusals = (
  text: string,
  directives: DirectiveJson[],
  errors: BeancountError[] = [],
  unbooked: DirectiveJson[] = [],
) =>
  uncostedReductionRefusals(
    directives,
    errors,
    { "main.bean": text },
    "main.bean",
    new Set(unbooked),
  );

describe("mayHoldUncostedBesideLots", () => {
  it("holds when an account writes a currency both at cost and without one", () => {
    const text = ledger(BUY_MORE_LINES("1 QAV {10 USD}", "-10 USD"));
    expect(mayHoldUncostedBesideLots({ "main.bean": text }, "main.bean")).toBe(
      true,
    );
  });

  it("does not hold when the uncosted posting is in another account or currency", () => {
    const text = [
      '2026-11-02 * "buy"',
      "  Assets:Broker  6 QAV {30 USD}",
      "  Assets:Cash  -180 USD",
      "",
      '2026-11-03 * "sale"',
      "  Assets:Other  -2 QAV @ 25 USD",
      "  Assets:Broker  -2 QAW @ 25 USD",
      "  Assets:Cash  100 USD",
    ].join("\n");
    expect(mayHoldUncostedBesideLots({ "main.bean": text }, "main.bean")).toBe(
      false,
    );
  });

  it("reads every loaded file", () => {
    const files = {
      "main.bean":
        'include "sales.bean"\n2026-11-02 * "buy"\n  Assets:Broker  6 QAV {30 USD}\n  Assets:Cash\n',
      "sales.bean":
        '2026-11-03 * "sale"\n  Assets:Broker  -2 QAV @ 25 USD\n  Assets:Cash\n',
    };
    expect(mayHoldUncostedBesideLots(files, "main.bean")).toBe(true);
  });
});

describe("uncostedReductionRefusals", () => {
  it("refuses a buy no lot matches, on its first line, in stock's words", () => {
    const text = ledger(BUY_MORE_LINES("1 QAV {10 USD}", "-10 USD"));
    const more = buyMore("1", "10", "-10");
    const found = refusals(text, [open("Assets:Broker"), BUY, SALE, more]);
    expect(found.refused).toEqual([more]);
    expect(found.accounts).toEqual(["Assets:Broker"]);
    expect(found.errors.map((error) => [error.line, error.message])).toEqual([
      [
        12,
        'No position matches "1 QAV {10 USD}" against balance (-2 QAV, 6 QAV {30 USD, 2026-11-02})',
      ],
    ]);
  });

  it("refuses the cover of a short sale written without its cost", () => {
    const text = [
      "2026-11-01 open Assets:Broker",
      "",
      '2026-11-03 * "short"',
      "  Assets:Broker  -3 QAV @ 25 USD",
      "  Assets:Cash  75 USD",
      "",
      '2026-11-04 * "cover"',
      "  Assets:Broker  3 QAV {20 USD}",
      "  Assets:Cash  -60 USD",
    ].join("\n");
    const cover = transaction("2026-11-04", "cover", [
      lot("3", "20", "2026-11-04"),
      plain("Assets:Cash", "-60", "USD"),
    ]);
    const found = refusals(text, [
      open("Assets:Broker"),
      transaction("2026-11-03", "short", [
        plain("Assets:Broker", "-3", "QAV", "25"),
        plain("Assets:Cash", "75", "USD"),
      ]),
      cover,
    ]);
    expect(found.errors.map((error) => [error.line, error.message])).toEqual([
      [7, 'No position matches "3 QAV {20 USD}" against balance (-3 QAV)'],
    ]);
  });

  it("leaves an account opened NONE, and a buy the engine reduces, alone", () => {
    const text = ledger(BUY_MORE_LINES("1 QAV {10 USD}", "-10 USD"), ' "NONE"');
    const more = buyMore("1", "10", "-10");
    expect(
      refusals(text, [open("Assets:Broker", "NONE"), BUY, SALE, more]).refused,
    ).toEqual([]);
    // A lot of the other sign: the engine books the reduction itself.
    const short = transaction("2026-11-02", "buy", [
      lot("-6", "30", "2026-11-02"),
      plain("Assets:Cash", "180", "USD"),
    ]);
    expect(
      refusals(ledger(BUY_MORE_LINES("1 QAV {10 USD}", "-10 USD")), [
        open("Assets:Broker"),
        short,
        SALE,
        more,
      ]).refused,
    ).toEqual([]);
  });

  it("refuses under FIFO a buy matching a lot, and under STRICT one too large or matching two", () => {
    const fifo = ledger(BUY_MORE_LINES("1 QAV {30 USD}", "-30 USD"), ' "FIFO"');
    const same = buyMore("1", "30", "-30");
    expect(
      refusals(fifo, [open("Assets:Broker", "FIFO"), BUY, SALE, same])
        .errors[0]!.message,
    ).toBe(
      'Not enough lots to reduce "1 QAV {30 USD}": 6 QAV {30 USD, 2026-11-02}',
    );
    const large = ledger(BUY_MORE_LINES("10 QAV {30 USD}", "-300 USD"));
    expect(
      refusals(large, [
        open("Assets:Broker"),
        BUY,
        SALE,
        buyMore("10", "30", "-300"),
      ]).errors[0]!.message,
    ).toBe(
      'Not enough lots to reduce "10 QAV {30 USD}": 6 QAV {30 USD, 2026-11-02}',
    );
    // Stock books the second buy before the sale, by date.
    const two = ledger([
      '2026-11-02 * "buy two"',
      "  Assets:Broker  1 QAV {40 USD}",
      "  Assets:Cash  -40 USD",
      "",
      ...BUY_MORE_LINES("1 QAV {}", "-30 USD"),
    ]);
    expect(
      refusals(two, [
        open("Assets:Broker"),
        BUY,
        transaction("2026-11-02", "buy two", [
          lot("1", "40", "2026-11-02"),
          plain("Assets:Cash", "-40", "USD"),
        ]),
        SALE,
        buyMore("1", "30", "-30"),
      ]).errors[0]!.message,
    ).toBe(
      'Ambiguous matches for "1 QAV {}": 6 QAV {30 USD, 2026-11-02}, 1 QAV {40 USD, 2026-11-02}',
    );
  });

  it("books a STRICT buy matching one lot, refusing nothing", () => {
    const text = ledger(BUY_MORE_LINES("1 QAV {30 USD}", "-30 USD"));
    expect(
      refusals(text, [
        open("Assets:Broker"),
        BUY,
        SALE,
        buyMore("1", "30", "-30"),
      ]).refused,
    ).toEqual([]);
  });

  it("gives way to the engine's errors on the refused transaction", () => {
    const text = ledger(BUY_MORE_LINES("1 QAV {10 USD}", "-12 USD"));
    const placed = bookError(
      "Transaction does not balance: residual -2 USD",
      12,
    );
    const named = bookError(
      'interpolation failed: something (2026-11-04, "buy more")',
      null,
    );
    const elsewhere = bookError("Transaction does not balance", 8);
    const found = refusals(
      text,
      [open("Assets:Broker"), BUY, SALE, buyMore("1", "10", "-12")],
      [placed, named, elsewhere],
    );
    expect([...found.replaced]).toEqual([placed, named]);
  });

  it("holds nothing for a transaction already left out, or refused before", () => {
    const text = ledger([
      ...BUY_MORE_LINES("1 QAV {10 USD}", "-10 USD"),
      "",
      '2026-11-05 * "again"',
      "  Assets:Broker  1 QAV {12 USD}",
      "  Assets:Cash  -12 USD",
    ]);
    const more = buyMore("1", "10", "-10");
    const again = transaction("2026-11-05", "again", [
      lot("1", "12", "2026-11-05"),
      plain("Assets:Cash", "-12", "USD"),
    ]);
    const directives = [open("Assets:Broker"), BUY, SALE, more, again];
    // The refused buy adds no lot: the next one quotes the same balance.
    expect(
      refusals(text, directives).errors.map((error) => error.message),
    ).toEqual([
      'No position matches "1 QAV {10 USD}" against balance (-2 QAV, 6 QAV {30 USD, 2026-11-02})',
      'No position matches "1 QAV {12 USD}" against balance (-2 QAV, 6 QAV {30 USD, 2026-11-02})',
    ]);
    // Without the uncosted sale, nothing is reduced.
    expect(refusals(text, directives, [], [SALE]).refused).toEqual([]);
  });

  // w31-routine/557: defaultBookingMethod callers observe no-space, escaped,
  // and indented booking_method options and ignore stray-quote spans.
  it.each([
    ["no-space", 'option"booking_method""NONE"\n'],
    ["escaped", 'option "booking_\\method" "NO\\NE"\n'],
    ["indented", '  option "booking_method" "NONE"\n'],
  ])(
    "honors %s booking_method NONE as the account default",
    (_label, optionLine) => {
      const text = `${optionLine}${ledger(BUY_MORE_LINES("1 QAV {10 USD}", "-10 USD"))}`;
      const more = buyMore("1", "10", "-10");
      expect(
        refusals(text, [open("Assets:Broker"), BUY, SALE, more]).refused,
      ).toEqual([]);
    },
  );

  it("ignores booking_method NONE inside a stray-quote multiline note", () => {
    const text = [
      'option "booking_method" "STRICT"',
      ledger(BUY_MORE_LINES("1 QAV {10 USD}", "-10 USD")),
      '2026-11-05 note Assets:Broker "hello',
      'option "booking_method" "NONE"',
      'world"',
      "",
    ].join("\n");
    const more = buyMore("1", "10", "-10");
    expect(
      refusals(text, [open("Assets:Broker"), BUY, SALE, more]).refused,
    ).toEqual([more]);
  });
});

describe("withMatchedLotCosts", () => {
  const booked = (directives: DirectiveJson[]) => ({ directives, errors: [] });

  it("writes the matched lot's cost into a STRICT buy the engine booked at another", () => {
    const text = ledger(BUY_MORE_LINES("1 QAV {}", "-10 USD"));
    const written = withMatchedLotCosts(
      booked([open("Assets:Broker"), BUY, SALE, buyMore("1", "10", "-10")]),
      { "main.bean": text },
      "main.bean",
    );
    expect(written!["main.bean"]!.split("\n")).toEqual(
      text
        .split("\n")
        .map((line) =>
          line === "  Assets:Broker  1 QAV {}"
            ? "  Assets:Broker  1 QAV {30 USD, 2026-11-02}"
            : line,
        ),
    );
  });

  it("writes a total cost the lot matches as the lot's, line breaks kept", () => {
    const text = ledger(BUY_MORE_LINES("2 QAV {{60 USD}}", "-60 USD")).replace(
      /\n/gu,
      "\r\n",
    );
    const written = withMatchedLotCosts(
      booked([open("Assets:Broker"), BUY, SALE, buyMore("2", "30", "-60")]),
      { "main.bean": text },
      "main.bean",
    )!["main.bean"]!;
    expect(written).toBe(
      text.replace("2 QAV {{60 USD}}", "2 QAV {30 USD, 2026-11-02}"),
    );
  });

  it("writes nothing where the engine booked the lot's cost and date", () => {
    const text = ledger(
      BUY_MORE_LINES("1 QAV {30 USD, 2026-11-02}", "-30 USD"),
    );
    const more = transaction("2026-11-04", "buy more", [
      lot("1", "30", "2026-11-02"),
      plain("Assets:Cash", "-30", "USD"),
    ]);
    expect(
      withMatchedLotCosts(
        booked([open("Assets:Broker"), BUY, SALE, more]),
        { "main.bean": text },
        "main.bean",
      ),
    ).toBeUndefined();
  });
});
