import type { DirectiveJson } from "@rustledger/wasm";
import { dateNoneBookedLots } from "../none-lot-dates";

/**
 * w31-routine/260: stock dates every lot a `"NONE"` account takes on its
 * transaction's day; rustledger 0.24 leaves a posting that runs against the
 * account's holdings undated, so after the first sale every later posting
 * of the commodity came back without a date. The booked stream is scripted
 * here (WASM-free), as rustledger returns it; the live run is in
 * `scripts/none-lot-dates.ts`.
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
  units: string,
  perUnit: string,
  {
    account = "Assets:Crypto",
    lotDate,
  }: { account?: string; lotDate?: string } = {},
): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  narration: "trade",
  tags: [],
  links: [],
  postings: [
    {
      account,
      units: { number: units, currency: "QABTC" },
      cost: {
        number: { kind: "per_unit", value: perUnit },
        currency: "USD",
        ...(lotDate === undefined ? {} : { date: lotDate }),
      },
    },
    { account: "Assets:Cash", units: { number: "0", currency: "USD" } },
  ],
});
/** The repro's postings as the engine books them: the first buy alone dated. */
const repro = (): DirectiveJson[] => [
  trade("2024-01-10", "1", "30000", { lotDate: "2024-01-10" }),
  trade("2024-06-01", "-0.5", "30000"),
  trade("2024-07-01", "1", "50000"),
  trade("2025-09-01", "-1", "50000"),
];
const lotDates = (directives: readonly DirectiveJson[]) =>
  directives.flatMap((directive) =>
    directive.type === "transaction"
      ? directive.postings.flatMap(({ cost }) =>
          cost === undefined ? [] : [cost.date],
        )
      : [],
  );
const dated = (directives: DirectiveJson[], source = "") => {
  dateNoneBookedLots(directives, { "main.bean": source }, "main.bean");
  return lotDates(directives);
};
const STOCK = ["2024-01-10", "2024-06-01", "2024-07-01", "2025-09-01"];

describe("dateNoneBookedLots", () => {
  it("dates each lot of an account opened NONE on its transaction's day, as stock books it", () => {
    expect(dated([open("Assets:Crypto", "NONE"), ...repro()])).toEqual(STOCK);
  });

  it("reads the ledger's booking_method option for an account opened without one", () => {
    expect(
      dated(
        [open("Assets:Crypto"), ...repro()],
        'option "booking_method" "NONE"\n',
      ),
    ).toEqual(STOCK);
  });

  // w31-routine/557: no-space, escaped, indented, and stray-quote booking_method options.
  it.each([
    ["no-space", 'option"booking_method""NONE"\n'],
    ["escaped name and value", 'option "booking_\\method" "NO\\NE"\n'],
    ["indented", '  option "booking_method" "NONE"\n'],
  ])("reads %s booking_method NONE options", (_label, source) => {
    expect(dated([open("Assets:Crypto"), ...repro()], source)).toEqual(STOCK);
  });

  it("ignores booking_method NONE inside a stray-quote multiline note", () => {
    const source = [
      'option "booking_method" "STRICT"',
      '2024-01-05 note Assets:Crypto "hello',
      'option "booking_method" "NONE"',
      'world"',
      "",
    ].join("\n");
    expect(dated([open("Assets:Crypto"), ...repro()], source)).toEqual([
      "2024-01-10",
      undefined,
      undefined,
      undefined,
    ]);
  });

  it("reads an open's method over the option, wherever the open is in the stream", () => {
    const directives = [...repro(), open("Assets:Crypto", "FIFO")];
    expect(dated(directives, 'option "booking_method" "NONE"\n')).toEqual([
      "2024-01-10",
      undefined,
      undefined,
      undefined,
    ]);
    expect(dated([...repro(), open("Assets:Crypto", "NONE")])).toEqual(STOCK);
  });

  it("keeps a written date, and leaves every other account as the engine booked it", () => {
    const directives = [
      open("Assets:Crypto", "NONE"),
      open("Assets:Fifo", "FIFO"),
      trade("2025-09-01", "-1", "50000", { lotDate: "2024-07-01" }),
      trade("2025-09-02", "-1", "50000", { account: "Assets:Fifo" }),
    ];
    expect(dated(directives)).toEqual(["2024-07-01", undefined]);
  });

  it("says whether it dated a lot, for implicit_prices to draw again (w31-routine/365)", () => {
    const files = { "main.bean": "" };
    expect(
      dateNoneBookedLots(
        [open("Assets:Crypto", "NONE"), ...repro()],
        files,
        "main.bean",
      ),
    ).toBe(true);
    expect(
      dateNoneBookedLots(
        [open("Assets:Crypto", "FIFO"), ...repro()],
        files,
        "main.bean",
      ),
    ).toBe(false);
    expect(
      dateNoneBookedLots(
        [
          open("Assets:Crypto", "NONE"),
          trade("2024-01-10", "1", "30000", { lotDate: "2024-01-10" }),
        ],
        files,
        "main.bean",
      ),
    ).toBe(false);
  });

  it("gives the posting a new cost and keeps the directive", () => {
    const directives = [open("Assets:Crypto", "NONE"), ...repro()];
    const sale = directives[2]!;
    const cost =
      sale.type === "transaction" ? sale.postings[0]!.cost : undefined;
    dateNoneBookedLots(directives, { "main.bean": "" }, "main.bean");
    expect(directives[2]).toBe(sale);
    expect(sale.type === "transaction" && sale.postings[0]!.cost).not.toBe(
      cost,
    );
    expect(cost?.date).toBeUndefined();
  });
});
