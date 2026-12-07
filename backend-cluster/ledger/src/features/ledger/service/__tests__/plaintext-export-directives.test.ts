import type { DirectiveJson } from "@rustledger/wasm";
import { plaintextExportDirectives } from "@/features/ledger/service/ledger-journal-service";
import { markGeneratedDirective } from "@/foundation/rustledger/plugins/provenance";

const txn = (flag: string, narration: string): DirectiveJson =>
  ({
    type: "transaction",
    date: "2016-01-01",
    flag,
    narration,
    tags: [],
    links: [],
    meta: {},
    postings: [],
  }) as unknown as DirectiveJson;

const pad = (
  date: string,
  account: string,
  source_account = "Equity:Opening",
): DirectiveJson =>
  ({ type: "pad", date, account, source_account }) as unknown as DirectiveJson;
const balance = (
  date: string,
  account: string,
  number: string,
  currency = "USD",
): DirectiveJson =>
  ({
    type: "balance",
    date,
    account,
    amount: { number, currency },
  }) as unknown as DirectiveJson;
// The pad pass's transaction, marked generated as the engine marks it, which
// follows its pad in the snapshot's stream.
const paddingFor = (
  from: DirectiveJson,
  number: string,
  currency = "USD",
): DirectiveJson => {
  const { date, account, source_account } = from as unknown as {
    date: string;
    account: string;
    source_account: string;
  };
  const generated = {
    ...txn(
      "P",
      `(Padding inserted for Balance of ${number} ${currency} for difference ${number} ${currency})`,
    ),
    date,
    postings: [
      { account, units: { number, currency } },
      { account: source_account, units: { number: `-${number}`, currency } },
    ],
  } as unknown as DirectiveJson;
  markGeneratedDirective(generated);
  return generated;
};

const cashPad = pad("2016-03-01", "Assets:Cash");
const padding = paddingFor(cashPad, "300");
// The time clamp's own entries, which are not the ledger's.
const clamped = [
  txn("S", "Opening balance for 'Assets:Brokerage' (Summarization)"),
  txn("T", "Transfer balance"),
  txn("C", "Conversion for (-80 USD)"),
];
const stream = [
  { type: "open", date: "2015-01-01", account: "Assets:Cash" },
  clamped[0],
  cashPad,
  padding,
  balance("2016-03-02", "Assets:Cash", "800"),
  txn("*", "Sell part of the pre-window lot"),
  txn("!", "Pending"),
  clamped[1],
  clamped[2],
  { type: "price", date: "2016-04-01", currency: "VHT" },
] as unknown as DirectiveJson[];
const ledger = stream.filter((d) => !clamped.includes(d));

const describeEach = (directives: DirectiveJson[]) =>
  directives.map((directive) =>
    directive.type === "transaction"
      ? `${directive.flag} ${directive.narration}`
      : directive.type,
  );

describe("plaintextExportDirectives", () => {
  it("keeps a time window's opening summaries so the export loads on its own", () => {
    expect(
      describeEach(
        plaintextExportDirectives(stream, { windowed: true, ledger }),
      ),
    ).toEqual([
      "S Opening balance for 'Assets:Brokerage' (Summarization)",
      "pad",
      "balance",
      "* Sell part of the pre-window lot",
      "! Pending",
    ]);
  });

  it("emits pads but never the synthetic padding, transfer or conversion entries", () => {
    expect(
      describeEach(
        plaintextExportDirectives(stream, { windowed: false, ledger }),
      ),
    ).toEqual([
      "pad",
      "balance",
      "* Sell part of the pre-window lot",
      "! Pending",
    ]);
  });

  // w23-routine/239: the published descriptions of the plaintext journal say it holds
  // transactions, balance assertions and pads only
  // (`backend-v2/.../plaintext-journal-scope.ts`, `docs/mcp.md`). This pins the
  // scope they describe: every other directive type is left out, so widening
  // the export fails here and sends the author to correct that sentence. The
  // header's `open` of an account that names a booking method (w31-routine/175) is the
  // one the sentence allows; `plaintext-journal-header.test.ts` pins it.
  it("keeps transactions, balances and pads and no other directive type", () => {
    const types = [
      "transaction",
      "balance",
      "pad",
      "open",
      "close",
      "commodity",
      "price",
      "event",
      "query",
      "note",
      "document",
      "custom",
    ];
    const each = types.map((type) =>
      type === "transaction"
        ? txn("*", "kept")
        : ({ type, date: "2016-01-01" } as unknown as DirectiveJson),
    );
    const kept = plaintextExportDirectives(each, {
      windowed: false,
      ledger: each,
    }).map((directive) => directive.type);
    expect(kept.sort()).toEqual(["balance", "pad", "transaction"]);
  });

  // w21/745: since the API accepts any capital-letter flag (w21/652), these
  // are entries the user wrote, and they were left out of the export.
  it("exports a transaction written with a flag journal.py reserves", () => {
    const written = ["R", "S", "C", "P"].map((flag) =>
      txn(flag, `Written with flag ${flag}`),
    );
    expect(
      describeEach(
        plaintextExportDirectives(written, {
          windowed: false,
          ledger: written,
        }),
      ),
    ).toEqual([
      "R Written with flag R",
      "S Written with flag S",
      "C Written with flag C",
      "P Written with flag P",
    ]);
  });
});

// w31-routine/213: a pad is a request the loader fulfils against the balance
// assertions after it. A `time` window that ends between a pad and its
// assertion, or an `account` filter that selects the pad by its source
// account, kept the pad and dropped both the assertion and the padding, so
// the export failed with "Unused Pad entry" and the account read 0.
describe("plaintextExportDirectives with a pad whose assertion is not exported", () => {
  const bankPad = pad("2026-01-20", "Assets:Bank");
  const bankPadding = paddingFor(bankPad, "500.00");
  const bankBalance = balance("2026-02-01", "Assets:Bank", "500.00");
  const spend = txn("*", "Groceries");
  const bankLedger = [bankPad, bankPadding, bankBalance, spend];
  const exported = (
    selected: DirectiveJson[],
    all = bankLedger,
    windowed = true,
  ) => plaintextExportDirectives(selected, { windowed, ledger: all });

  // A window ending before the assertion, or `account=Equity:Opening`, which
  // selects the pad and its padding by the source account.
  it.each([
    ["a time window", true],
    ["an account filter", false],
  ])("writes the padding in the pad's place under %s", (_name, windowed) => {
    expect(exported([bankPad, bankPadding], bankLedger, windowed)).toEqual([
      bankPadding,
    ]);
  });

  it("writes the pad, not its padding, when its assertion is exported too", () => {
    expect(exported(bankLedger)).toEqual([bankPad, bankBalance, spend]);
  });

  it("replaces a pad that one of its currencies' assertions is missing for", () => {
    const multi = pad("2026-01-10", "Assets:Bank");
    const usd = paddingFor(multi, "100", "USD");
    const eur = paddingFor(multi, "50", "EUR");
    const usdBalance = balance("2026-01-15", "Assets:Bank", "100", "USD");
    const eurBalance = balance("2026-02-15", "Assets:Bank", "50", "EUR");
    const all = [multi, usd, eur, usdBalance, eurBalance];
    expect(exported([multi, usd, eur, usdBalance], all)).toEqual([
      usd,
      eur,
      usdBalance,
    ]);
    expect(exported(all, all)).toEqual([multi, usdBalance, eurBalance]);
  });

  it("leaves out a pad that generated nothing when its assertion is not exported", () => {
    const idle = pad("2026-01-20", "Assets:Bank");
    const held = balance("2026-02-01", "Assets:Bank", "0.00");
    expect(exported([idle], [idle, held])).toEqual([]);
  });

  it("asks only the first assertion per currency before the account's next pad", () => {
    const first = pad("2026-01-10", "Assets:Bank");
    const firstPadding = paddingFor(first, "100");
    const drawn = balance("2026-01-15", "Assets:Bank", "100");
    const later = balance("2026-01-18", "Assets:Bank", "100");
    const elsewhere = balance("2026-01-19", "Assets:Cash", "5");
    const second = pad("2026-01-20", "Assets:Bank");
    const secondPadding = paddingFor(second, "400");
    const redrawn = balance("2026-02-01", "Assets:Bank", "500");
    const all = [
      first,
      firstPadding,
      drawn,
      later,
      elsewhere,
      second,
      secondPadding,
      redrawn,
    ];
    expect(exported(all.slice(0, 3), all)).toEqual([first, drawn]);
    expect(exported(all.slice(0, 7), all)).toEqual([
      first,
      drawn,
      later,
      elsewhere,
      secondPadding,
    ]);
  });

  it("writes padding that a filter selected without its pad", () => {
    expect(exported([bankPadding, bankBalance])).toEqual([
      bankPadding,
      bankBalance,
    ]);
  });
});
