import type { DirectiveJson } from "@rustledger/wasm";
import {
  totalOnlyCostErrors,
  zeroUnitsAtCostErrors,
} from "../zero-units-at-cost";

/**
 * w31-routine/140: stock bean-check 3.2.3 refuses a posting held at cost whose units
 * are zero (`Amount is zero: "0 VTI"`, on the posting's line); rustledger
 * 0.24.0 books it as an empty lot and reports nothing. The booked stream is
 * scripted here (WASM-free) as the engine returns it; the same fixtures run
 * through the real engine in `verify:rustledger`.
 */
type Posting = Extract<
  DirectiveJson,
  { type: "transaction" }
>["postings"][number];

const atCost = (
  units: string,
  cost: NonNullable<Posting["cost"]>,
  account = "Assets:Broker",
): Posting => ({ account, units: { number: units, currency: "VTI" }, cost });
const perUnit = (value: string): NonNullable<Posting["cost"]> => ({
  number: { kind: "per_unit", value },
  currency: "USD",
  date: "2026-09-01",
});
const cash = (number: string): Posting => ({
  account: "Assets:Cash",
  units: { number, currency: "USD" },
});
const txn = (
  narration: string,
  postings: Posting[],
  date = "2026-09-01",
): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  payee: "qa",
  narration,
  tags: [],
  links: [],
  postings,
});

const HEADER = [
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Assets:Broker",
  "",
];
/** The rule over `lines` (after two opens) as the ledger's one file. */
const check = (directives: DirectiveJson[], ...lines: string[]) =>
  zeroUnitsAtCostErrors(
    directives,
    { "main.bean": [...HEADER, ...lines, ""].join("\n") },
    "main.bean",
  ).map((error) => [error.file, error.line, error.code, error.message]);

describe("zeroUnitsAtCostErrors", () => {
  it("refuses zero units at an explicit cost on the posting's line, as stock does", () => {
    expect(
      check(
        [txn("zero", [atCost("0", perUnit("5")), cash("0")])],
        '2026-09-01 * "qa" "zero"',
        "  Assets:Broker  0 VTI {5 USD}",
        "  Assets:Cash  0 USD",
      ),
    ).toEqual([
      ["main.bean", 5, "ZERO_UNITS_AT_COST", 'Amount is zero: "0 VTI"'],
    ]);
  });

  it("accepts zero units at an empty cost, as stock does", () => {
    expect(
      check(
        [txn("empty", [atCost("0", {}), cash("0")])],
        '2026-09-01 * "qa" "empty"',
        "  Assets:Broker  0 VTI {}",
        "  Assets:Cash  0 USD",
      ),
    ).toEqual([]);
  });

  it("accepts a cost with only a date, a label or a currency, and a priced zero", () => {
    const zeroEur: Posting = {
      account: "Assets:Cash",
      units: { number: "0", currency: "EUR" },
      price: { number: "1.1", currency: "USD" },
    };
    expect(
      check([
        txn("date", [atCost("0", { date: "2026-08-01" }), cash("0")]),
        txn("label", [atCost("0", { label: "lot" }), cash("0")]),
        txn("currency", [atCost("0", { currency: "USD" }), cash("0")]),
        txn("price", [zeroEur, cash("0")]),
      ]),
    ).toEqual([]);
  });

  it("leaves a posting with units alone", () => {
    expect(
      check(
        [txn("buy", [atCost("10", perUnit("5")), cash("-50")])],
        '2026-09-01 * "qa" "buy"',
        "  Assets:Broker  10 VTI {5 USD}",
        "  Assets:Cash  -50 USD",
      ),
    ).toEqual([]);
  });

  it("prints the units as booked: their scale, and a cost of zero or a total", () => {
    expect(
      check(
        [
          txn("scaled", [atCost("0.00", perUnit("5")), cash("0")]),
          txn("free", [atCost("0", perUnit("0")), cash("0")]),
          txn("total", [
            atCost("0", {
              number: { kind: "total", value: "5" },
              currency: "USD",
            }),
            cash("-5"),
          ]),
        ],
        '2026-09-01 * "qa" "scaled"',
        "  Assets:Broker  0.00 VTI {5 USD}",
        "  Assets:Cash  0 USD",
        '2026-09-01 * "qa" "free"',
        "  Assets:Broker  0 VTI {0 USD}",
        "  Assets:Cash  0 USD",
        '2026-09-01 * "qa" "total"',
        "  Assets:Broker  0 VTI {{5 USD}}",
        "  Assets:Cash  -5 USD",
      ),
    ).toEqual([
      ["main.bean", 5, "ZERO_UNITS_AT_COST", 'Amount is zero: "0.00 VTI"'],
      ["main.bean", 8, "ZERO_UNITS_AT_COST", 'Amount is zero: "0 VTI"'],
      ["main.bean", 11, "ZERO_UNITS_AT_COST", 'Amount is zero: "0 VTI"'],
    ]);
  });

  it("places a zero sale on its own block, past a same-day buy of the lot", () => {
    expect(
      check(
        [
          txn("buy", [atCost("1", perUnit("5")), cash("-5")]),
          txn("sale", [
            atCost("1", perUnit("5")),
            atCost("0", perUnit("5")),
            cash("-5"),
          ]),
        ],
        '2026-09-01 * "qa" "buy"',
        "  Assets:Broker  1 VTI {5 USD}",
        "  Assets:Cash  -5 USD",
        "",
        '2026-09-01 * "qa" "sale"',
        "  Assets:Broker  1 VTI {5 USD}",
        "  Assets:Broker  0 VTI {5 USD}",
        "  Assets:Cash  -5 USD",
      ),
    ).toEqual([
      ["main.bean", 10, "ZERO_UNITS_AT_COST", 'Amount is zero: "0 VTI"'],
    ]);
  });

  it("reports each zero posting of one transaction on its own line", () => {
    expect(
      check(
        [
          txn("two", [
            atCost("0", perUnit("5")),
            atCost("0", perUnit("6")),
            cash("0"),
          ]),
        ],
        '2026-09-01 * "qa" "two"',
        "  Assets:Broker  0 VTI {5 USD}",
        "  Assets:Broker  0 VTI {6 USD}",
        "  Assets:Cash  0 USD",
      ),
    ).toEqual([
      ["main.bean", 5, "ZERO_UNITS_AT_COST", 'Amount is zero: "0 VTI"'],
      ["main.bean", 6, "ZERO_UNITS_AT_COST", 'Amount is zero: "0 VTI"'],
    ]);
  });

  it("reads past strings, an empty cost, a flag, a label and an expression", () => {
    expect(
      check(
        [
          txn("multi\nline", [
            atCost("0", {}),
            atCost("0", perUnit("6")),
            cash("0"),
          ]),
          txn("flagged", [
            atCost("0", { ...perUnit("5"), label: "a}b" }),
            atCost("0", perUnit("7")),
            cash("0"),
          ]),
        ],
        '2026/09/01 * "qa" "multi',
        'line"',
        '  note: "a',
        "  Assets:Broker  0 VTI {5 USD}",
        '  b"',
        "  Assets:Broker  0 VTI {}",
        "  Assets:Broker  0 VTI {6 USD}",
        "  Assets:Cash  0 USD",
        '2026-09-01 * "qa" "flagged"',
        '  ! Assets:Broker  0 VTI {5 USD, "a}b"}  ; comment',
        "  Assets:Broker  (1-1) VTI {7 USD}",
        "  Assets:Cash  0 USD",
      ),
    ).toEqual([
      ["main.bean", 10, "ZERO_UNITS_AT_COST", 'Amount is zero: "0 VTI"'],
      ["main.bean", 13, "ZERO_UNITS_AT_COST", 'Amount is zero: "0 VTI"'],
      ["main.bean", 14, "ZERO_UNITS_AT_COST", 'Amount is zero: "0 VTI"'],
    ]);
  });

  it("finds a posting in an included file", () => {
    const errors = zeroUnitsAtCostErrors(
      [txn("zero", [atCost("0", perUnit("5")), cash("0")])],
      {
        "main.bean": 'include "trades.bean"\n',
        "trades.bean":
          '2026-09-01 * "qa" "zero"\n  Assets:Broker  0 VTI {5 USD}\n  Assets:Cash  0 USD\n',
      },
      "main.bean",
    );
    expect(errors.map((e) => [e.file, e.line, e.column])).toEqual([
      ["trades.bean", 2, 1],
    ]);
  });

  it("has no place for a posting whose transaction is not in the source", () => {
    const errors = zeroUnitsAtCostErrors(
      [txn("generated", [atCost("0", perUnit("5")), cash("0")])],
      { "main.bean": HEADER.join("\n") },
      "main.bean",
    );
    expect(errors.map((e) => [e.file, e.line, e.message])).toEqual([
      [null, null, 'Amount is zero: "0 VTI"'],
    ]);
  });
});

/**
 * w31-routine/218: the engine leaves the units of a posting it could not fill as an
 * empty number. `new BigNumber("")` throws, so the zero check above failed
 * the whole parse, and every read of the ledger with it.
 */
describe("a posting the engine could not fill", () => {
  const unfilled = (cost: NonNullable<Posting["cost"]>): Posting => ({
    account: "Assets:Broker",
    units: { number: "", currency: "QAR" },
    cost,
  });
  const compound = (perUnit: string, total: string) => ({
    number: { kind: "compound" as const, per_unit: perUnit, total },
    currency: "USD",
  });
  const totalCost = (value: string) => ({
    number: { kind: "total" as const, value },
    currency: "USD",
  });

  it("holds no zero units, and reading it does not throw", () => {
    expect(
      check(
        [txn("buy", [unfilled(compound("10", "5")), cash("-55.00")])],
        '2026-09-01 * "qa" "buy"',
        "  Assets:Broker  QAR {10 # 5 USD}",
        "  Assets:Cash  -55.00 USD",
      ),
    ).toEqual([]);
  });

  /** The total-only rule over `lines` (after two opens) as the ledger's one file. */
  const totalOnly = (directives: DirectiveJson[], ...lines: string[]) =>
    totalOnlyCostErrors(
      directives,
      { "main.bean": [...HEADER, ...lines, ""].join("\n") },
      "main.bean",
    );
  const engineRefusal = (account: string, narration: string) => ({
    message: `interpolation failed: cannot interpolate the units number for the ${account} posting: a total cost \`{{...}}\` contributes the same weight whatever the units are, so the balance cannot single one out; write the cost per unit (\`{...}\`) or state the units (2026-09-01, "${narration}")`,
    code: "BOOK",
    phase: "validate",
    hint: null,
    file: null,
    line: null,
    column: null,
    end_line: null,
    end_column: null,
    severity: "error" as const,
  });

  it("at a total cost alone is refused on its line in stock's words, in place of the engine's refusal", () => {
    const found = totalOnly(
      [
        txn("total", [unfilled(totalCost("55")), cash("-55.00")]),
        txn("labelled", [
          {
            ...unfilled(totalCost("500")),
            cost: { ...totalCost("500"), label: "lot" },
          },
          cash("-55.00"),
        ]),
        txn("free", [
          unfilled({
            number: { kind: "per_unit", value: "0" },
            currency: "USD",
          }),
          cash("-55.00"),
        ]),
        txn("compound", [unfilled(compound("0", "500")), cash("-55.00")]),
      ],
      '2026-09-01 * "qa" "total"',
      "  Assets:Broker  QAR {{55 USD}}",
      "  Assets:Cash  -55.00 USD",
      '2026-09-01 * "qa" "labelled"',
      '  Assets:Broker  QAR {{500 USD, "lot"}}  ; a } in a "comment"',
      "  Assets:Cash  -55.00 USD",
      '2026-09-01 * "qa" "free"',
      "  ! Assets:Broker  QAR {0 USD}",
      "  Assets:Cash  -55.00 USD",
      '2026-09-01 * "qa" "compound"',
      "  Assets:Broker  QAR {0 # 500 USD}",
      "  Assets:Cash  -55.00 USD",
    );
    expect(
      found.errors.map((error) => [error.line, error.code, error.message]),
    ).toEqual([
      [5, "BOOK", "Cannot infer per-unit cost only from total"],
      [8, "BOOK", "Cannot infer per-unit cost only from total"],
      [11, "BOOK", "Cannot infer per-unit cost only from total"],
      [14, "BOOK", "Cannot infer per-unit cost only from total"],
    ]);
    expect(found.replaces(engineRefusal("Assets:Broker", "total"))).toBe(true);
    expect(found.replaces(engineRefusal("Assets:Broker", "free"))).toBe(true);
    // Another account's or transaction's refusal stays.
    expect(found.replaces(engineRefusal("Assets:Other", "total"))).toBe(false);
    expect(found.replaces(engineRefusal("Assets:Broker", "other"))).toBe(false);
  });

  it("at a per-unit number, or with its units, is left to the engine", () => {
    const found = totalOnly(
      [
        txn("compound", [unfilled(compound("10", "5")), cash("-55.00")]),
        txn("held", [
          atCost("5", {
            number: { kind: "total", value: "55" },
            currency: "USD",
          }),
          cash("-55.00"),
        ]),
      ],
      '2026-09-01 * "qa" "compound"',
      "  Assets:Broker  QAR {10 # 5 USD}",
      "  Assets:Cash  -55.00 USD",
      '2026-09-01 * "qa" "held"',
      "  Assets:Broker  5 VTI {{55 USD}}",
      "  Assets:Cash  -55.00 USD",
    );
    expect(found.errors).toEqual([]);
    expect(found.replaces(engineRefusal("Assets:Broker", "compound"))).toBe(
      false,
    );
  });
});
