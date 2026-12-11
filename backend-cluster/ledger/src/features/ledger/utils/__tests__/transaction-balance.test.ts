import BigNumber from "bignumber.js";
import { checkTransactionBalance } from "@/features/ledger/utils/transaction-balance";
import {
  scanInferredToleranceDefaults,
  scanInferToleranceFromCost,
  scanToleranceMultiplier,
} from "@/foundation/rustledger/tolerance-options";
import { entryInputToText } from "@/foundation/rustledger/entry-build";

const usd = (number: string) => ({ number, currency: "USD" });
const hool = (number: string) => ({ number, currency: "HOOL" });
const posting = (account: string, number?: string) => ({
  account,
  ...(number === undefined ? {} : { units: usd(number) }),
});

describe("checkTransactionBalance", () => {
  it("accepts a balanced transaction", () => {
    expect(
      checkTransactionBalance([
        posting("Expenses:Food", "10.00"),
        posting("Assets:Cash", "-10.00"),
      ]),
    ).toEqual({ ok: true, value: { residuals: [] } });
  });

  it("refuses a residual outside tolerance and names it", () => {
    const check = checkTransactionBalance([
      posting("Expenses:Food", "10"),
      posting("Assets:Cash", "-5"),
    ]);
    expect(check.ok).toBe(false);
    if (!check.ok && check.value.kind === "unbalanced") {
      expect(check.value.message).toBe(
        "Transaction does not balance: residual 5 USD",
      );
      expect(check.value.residuals).toEqual(["5 USD"]);
    } else {
      throw new Error("expected an unbalanced failure");
    }
  });

  it("keeps the residual precision of the postings", () => {
    const check = checkTransactionBalance([
      posting("Expenses:Food", "10.00"),
      posting("Assets:Cash", "-5.00"),
    ]);
    if (!check.ok && check.value.kind === "unbalanced") {
      expect(check.value.residuals).toEqual(["5.00 USD"]);
    } else {
      throw new Error("expected an unbalanced failure");
    }
  });

  it("tolerates dust within the inferred half-unit", () => {
    // 100.00 implies 0.005; a 0.004 residual passes.
    expect(
      checkTransactionBalance([
        posting("Expenses:Food", "100.00"),
        posting("Assets:Cash", "-99.996"),
      ]).ok,
    ).toBe(true);
  });

  // w21/648: Beancount has no 0.005 floor: high-precision numbers imply a
  // tiny tolerance, and both engines refuse a 0.004 residual on them.
  it("has no tolerance floor without a declared default", () => {
    expect(
      checkTransactionBalance([
        posting("Expenses:Food", "100.0000"),
        posting("Assets:Cash", "-99.9960"),
      ]).ok,
    ).toBe(false);
  });

  // w21/648: a whole number implied a 0.5 tolerance; Beancount gives none.
  it("infers no tolerance from a whole number", () => {
    expect(
      checkTransactionBalance([
        posting("Expenses:Food", "10"),
        posting("Assets:Cash", "-9.6"),
      ]).ok,
    ).toBe(false);
  });

  it("raises a currency's tolerance to its declared default", () => {
    const split = [
      posting("Assets:Cash", "-10.00"),
      posting("Expenses:A", "3.33"),
      posting("Expenses:B", "3.33"),
      posting("Expenses:C", "3.33"),
    ];
    const usd = new Map([["USD", new BigNumber("0.01")]]);
    expect(checkTransactionBalance(split).ok).toBe(false);
    expect(checkTransactionBalance(split, usd).ok).toBe(true);
    // A `*` default covers only a currency that implies no tolerance of its
    // own, as in Beancount: the split's 0.005 stands.
    const star = new Map([["*", new BigNumber("0.01")]]);
    expect(checkTransactionBalance(split, star).ok).toBe(false);
    const whole = [
      posting("Expenses:Food", "10"),
      posting("Assets:Cash", "-9"),
    ];
    expect(
      checkTransactionBalance(whole, new Map([["*", new BigNumber("1")]])).ok,
    ).toBe(true);
    expect(
      checkTransactionBalance(whole, new Map([["EUR", new BigNumber("1")]])).ok,
    ).toBe(false);
  });

  // w21/647: a priced posting was summed in its own currency, so a balanced
  // exchange read as "residual 110.00 USD, 100.00 EUR".
  it("weighs a priced posting as units × price, in the price's currency", () => {
    const exchange = (price: string) => [
      posting("Assets:Cash", "-110.00"),
      {
        account: "Assets:Bank",
        units: { number: "100.00", currency: "EUR" },
        price: usd(price),
      },
    ];
    expect(checkTransactionBalance(exchange("1.10")).ok).toBe(true);
    const check = checkTransactionBalance(exchange("1.11"));
    expect(check).toMatchObject({
      ok: false,
      value: {
        kind: "unbalanced",
        message: "Transaction does not balance: residual 1.0000 USD",
      },
    });
    // The weight interpolates an elided posting like any other amount.
    expect(
      checkTransactionBalance([exchange("1.10")[1]!, posting("Assets:Cash")])
        .ok,
    ).toBe(true);
  });

  // w23-routine/163: a cost posting weighs units × cost in the cost's currency, as
  // stock's get_weight balances it — the pre-check used to sum raw units.
  it("weighs a cost posting as units × cost, in the cost's currency", () => {
    const costed = (cost: string) => [
      posting("Assets:Cash", "-20"),
      {
        account: "Expenses:Food",
        units: usd("10"),
        cost: usd(cost),
      },
    ];
    expect(checkTransactionBalance(costed("2")).ok).toBe(true);
    const check = checkTransactionBalance(costed("2.5"));
    expect(check).toMatchObject({
      ok: false,
      value: {
        kind: "unbalanced",
        message: "Transaction does not balance: residual 5.0 USD",
      },
    });
    expect(
      checkTransactionBalance([costed("2")[1]!, posting("Assets:Cash")]).ok,
    ).toBe(true);
  });

  // w23-routine/163: a total-price posting weighs in its price's currency.
  it("weighs a total-price posting in its currency", () => {
    const totaled = (total: string) => [
      posting("Assets:Cash", "-20"),
      {
        account: "Expenses:Food",
        units: usd("10"),
        totalPrice: usd(total),
      },
    ];
    expect(checkTransactionBalance(totaled("20")).ok).toBe(true);
    expect(checkTransactionBalance(totaled("20.5"))).toMatchObject({
      ok: false,
      value: {
        kind: "unbalanced",
        message: "Transaction does not balance: residual 0.5 USD",
      },
    });
  });

  // w31-routine/174: stock divides a total price into a per-unit one at 28
  // significant digits and weighs units × that, so 3 EUR @@ 100 USD weighs
  // 99.99999999999999999999999999 USD; bean-check 3.2.3 refuses it against a
  // whole-number -100 USD, whose tolerance is zero.
  it("weighs a total price at stock's 28-digit per-unit figure", () => {
    const converted = (units: string, total: string, cashLeg: string) => [
      {
        account: "Assets:Euro",
        units: { number: units, currency: "EUR" },
        totalPrice: usd(total),
      },
      posting("Assets:Cash", cashLeg),
    ];
    expect(checkTransactionBalance(converted("3", "100", "-100"))).toEqual({
      ok: false,
      value: {
        kind: "unbalanced",
        message:
          "Transaction does not balance: residual -0.00000000000000000000000001 USD",
        residuals: ["-0.00000000000000000000000001 USD"],
      },
    });
    expect(
      checkTransactionBalance(converted("-3", "100", "100")),
    ).toMatchObject({
      ok: false,
      value: { residuals: ["0.00000000000000000000000001 USD"] },
    });
    expect(checkTransactionBalance(converted("3", "1", "-1"))).toMatchObject({
      ok: false,
      value: { residuals: ["-0.0000000000000000000000000001 USD"] },
    });
    // Two decimals imply a 0.005 tolerance, and 7 × 1000/7 rounds back to
    // 1000 at 28 digits: both balance in stock.
    expect(
      checkTransactionBalance(converted("3", "100.00", "-100.00")).ok,
    ).toBe(true);
    expect(checkTransactionBalance(converted("7", "1000", "-1000")).ok).toBe(
      true,
    );
    expect(
      checkTransactionBalance(
        converted("3", "100", "-100"),
        scanInferredToleranceDefaults([
          'option "inferred_tolerance_default" "*:0.001"',
        ]),
      ).ok,
    ).toBe(true);
  });

  // w31-routine/174: under infer_tolerance_from_cost stock widens a total price's
  // currency by the units' half-unit × the per-unit price (21 / 10.5 = 2),
  // capped at 0.5: 0.05 × 2 = 0.1 here, not the 0.5 the total gave.
  it("widens a total price's currency by its per-unit price", () => {
    const converted = (cashLeg: string) => [
      {
        account: "Assets:Euro",
        units: { number: "10.5", currency: "EUR" },
        totalPrice: usd("21"),
      },
      posting("Assets:Cash", cashLeg),
    ];
    const options = { fromCost: true };
    expect(
      checkTransactionBalance(converted("-20.7"), undefined, options),
    ).toMatchObject({
      ok: false,
      value: { residuals: ["0.3 USD"] },
    });
    expect(
      checkTransactionBalance(converted("-20.95"), undefined, options).ok,
    ).toBe(true);
  });

  // w23-routine/163: cost wins over a co-present price, as stock's get_weight does —
  // `{100 USD} @ 999 USD` against -1000 USD balances in stock.
  it("weighs cost over price when a posting carries both", () => {
    expect(
      checkTransactionBalance([
        posting("Assets:Cash", "-1000"),
        {
          account: "Assets:Stock",
          units: hool("10"),
          cost: usd("100"),
          price: usd("999"),
        },
      ]).ok,
    ).toBe(true);
  });

  // w23-routine/163: tolerance stays units-keyed — stock's infer_tolerance_from_cost
  // defaults to False, so a cost leg's decimals never widen the residual's
  // tolerance. 10 HOOL {100.00 USD} against -999.999 USD refuses in stock.
  it("infers tolerance from units, not cost, for a cost posting", () => {
    expect(
      checkTransactionBalance([
        posting("Assets:Cash", "-999.999"),
        {
          account: "Assets:Stock",
          units: hool("10"),
          cost: usd("100.00"),
        },
      ]),
    ).toMatchObject({
      ok: false,
      value: {
        kind: "unbalanced",
        message: "Transaction does not balance: residual 0.001 USD",
      },
    });
  });

  // The write path accepts a leading `+` and a bare `.5` (DECIMAL_NUMBER in
  // entry-build; `.5` renders as `0.5`, w23-routine/043), and Beancount reads their
  // decimals like any other spelling: `+100.00` implies 0.005 and `.50`
  // implies 0.005, so dust inside that tolerance balances. The pre-check used
  // to read no decimals from either spelling and refused what the engines book
  // (beancount 3.2.3 `infer_tolerances` keys both at their decimal precision).
  it("infers tolerance from plus-signed and leading-dot numbers", () => {
    expect(
      checkTransactionBalance([
        posting("Expenses:Food", "+100.00"),
        posting("Assets:Cash", "-99.996"),
      ]).ok,
    ).toBe(true);
    expect(
      checkTransactionBalance([
        posting("Expenses:Food", ".50"),
        posting("Assets:Cash", "-0.503"),
      ]).ok,
    ).toBe(true);
  });

  it("names a residual with its sign, as the engines do", () => {
    const check = checkTransactionBalance([
      posting("Expenses:Food", "5.00"),
      posting("Assets:Cash", "-10.00"),
    ]);
    expect(check).toMatchObject({
      ok: false,
      value: { residuals: ["-5.00 USD"] },
    });
  });

  it("rejects two or more elided postings", () => {
    const check = checkTransactionBalance([
      posting("Expenses:Food"),
      posting("Assets:Cash"),
    ]);
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.value.kind).toBe("elided-count");
  });

  it("interpolates one elided posting for the check", () => {
    expect(
      checkTransactionBalance([
        posting("Expenses:Food", "10.00"),
        posting("Assets:Cash"),
      ]),
    ).toEqual({ ok: true, value: { residuals: [] } });
  });

  // w31-routine/456: stock 3.2.3 books `1.00 USD`, `-1.00 USD` and a blank
  // leg as two postings, leaving the blank one out. The precheck refused it
  // "already balances" while the preview, which skips it, said valid.
  it("accepts one elided posting with nothing left to fill", () => {
    for (const postings of [
      [
        posting("Expenses:Food", "1.00"),
        posting("Assets:Cash", "-1.00"),
        posting("Equity:Open"),
      ],
      [
        posting("Expenses:Food", "1.00"),
        posting("Assets:Cash", "-1.00"),
        { account: "Expenses:Food", units: { number: "2", currency: "EUR" } },
        { account: "Assets:Cash", units: { number: "-2", currency: "EUR" } },
        posting("Equity:Open"),
      ],
      [posting("Expenses:Food", "0.00"), posting("Equity:Open")],
      [posting("Equity:Open")],
    ]) {
      expect(checkTransactionBalance(postings)).toEqual({
        ok: true,
        value: { residuals: [] },
      });
    }
    // Beside a blank leg too, a number that is no number is still refused.
    expect(
      checkTransactionBalance([
        posting("Expenses:Food", "abc"),
        posting("Equity:Open"),
      ]),
    ).toMatchObject({ ok: false, value: { kind: "unbalanced" } });
  });

  it("accepts one elided posting across multiple currencies", () => {
    const check = checkTransactionBalance([
      posting("Expenses:Food", "10.00"),
      { account: "Assets:Cash", units: { number: "-5.00", currency: "EUR" } },
      posting("Equity:Open"),
    ]);
    expect(check).toEqual({ ok: true, value: { residuals: [] } });
  });

  it("computes multi-currency residuals exactly", () => {
    const check = checkTransactionBalance([
      posting("Expenses:Food", "0.1"),
      posting("Expenses:Food", "0.2"),
      posting("Assets:Cash", "-0.3"),
    ]);
    // 0.1 + 0.2 - 0.3 is exactly zero in decimal math — no float dust.
    expect(check).toEqual({ ok: true, value: { residuals: [] } });
  });
});

describe("tolerance_multiplier", () => {
  const two = () => ({ multiplier: new BigNumber("2.0") });
  const tenth = () => ({ multiplier: new BigNumber("0.1") });

  // Stock and the engine multiply the inferred half-unit: 100.00 implies
  // 0.005 at the default, 0.01 at 2.0. Probed on beancount 3.2.3 and the
  // engine alike: both balance 0.008 dust at 2.0 and refuse it by default.
  it("widens the inferred tolerance", () => {
    const dust = (cash: string) => [
      posting("Expenses:Food", "100.00"),
      posting("Assets:Cash", cash),
    ];
    expect(checkTransactionBalance(dust("-99.992")).ok).toBe(false);
    expect(checkTransactionBalance(dust("-99.992"), new Map(), two()).ok).toBe(
      true,
    );
    expect(checkTransactionBalance(dust("-99.979"), new Map(), two()).ok).toBe(
      false,
    );
    // 0.004 dust balances by default and refuses at 0.1 (tol 0.0005).
    expect(checkTransactionBalance(dust("-99.996")).ok).toBe(true);
    expect(
      checkTransactionBalance(dust("-99.996"), new Map(), tenth()).ok,
    ).toBe(false);
  });

  it("leaves a rejected value at the default, as the engines do", () => {
    // Stock's failed conversion returns before it stores (still a
    // ParserError); the engine reports E7002 and checks at 0.5. The
    // precheck reads 0.5, so the refusal still names the residual.
    for (const multiplier of ["abc", "", " 2.0 ", "NaN", "Infinity"]) {
      const check = checkTransactionBalance(
        [posting("Expenses:Food", "100.00"), posting("Assets:Cash", "-99.992")],
        new Map(),
        {
          multiplier: scanToleranceMultiplier([
            `option "tolerance_multiplier" "${multiplier}"\n`,
          ]),
        },
      );
      expect(check.ok).toBe(false);
    }
    expect(
      checkTransactionBalance(
        [posting("Expenses:Food", "100.00"), posting("Assets:Cash", "-99.996")],
        new Map(),
        {
          multiplier: scanToleranceMultiplier([
            'option "tolerance_multiplier" "abc"\n',
          ]),
        },
      ).ok,
    ).toBe(true);
  });

  // Stock renames the deprecated spelling onto the option and applies it;
  // the engine's E7004 does the same. Last declaration wins either way.
  it("reads the deprecated alias and the last declaration", () => {
    const dust = [
      posting("Expenses:Food", "100.00"),
      posting("Assets:Cash", "-99.992"),
    ];
    const via = (main: string) =>
      checkTransactionBalance(dust, new Map(), {
        multiplier: scanToleranceMultiplier([main]),
      }).ok;
    expect(via('option "inferred_tolerance_multiplier" "2.0"\n')).toBe(true);
    expect(
      via(
        'option "inferred_tolerance_multiplier" "2.0"\noption "tolerance_multiplier" "0.5"\n',
      ),
    ).toBe(false);
    expect(
      via(
        'option "tolerance_multiplier" "0.5"\noption "inferred_tolerance_multiplier" "2.0"\n',
      ),
    ).toBe(true);
  });

  it("scans the multiplier like the engine reads it", () => {
    expect(scanToleranceMultiplier([]).toString()).toBe("0.5");
    expect(
      scanToleranceMultiplier([
        'option "tolerance_multiplier" "2.0" ; wide\n',
      ]).toString(),
    ).toBe("2");
    // The engine takes underscores, exponents, a plus and `.5`/`5.`;
    // surrounding spaces and a leading underscore read as no value.
    expect(
      scanToleranceMultiplier([
        'option "tolerance_multiplier" "2_0"\n',
      ]).toString(),
    ).toBe("20");
    expect(
      scanToleranceMultiplier([
        'option "tolerance_multiplier" "1e1"\n',
      ]).toString(),
    ).toBe("10");
    expect(
      scanToleranceMultiplier([
        'option "tolerance_multiplier" ".5"\n',
      ]).toString(),
    ).toBe("0.5");
    expect(
      scanToleranceMultiplier([
        'option "tolerance_multiplier" "-1"\n',
      ]).toString(),
    ).toBe("-1");
    expect(
      scanToleranceMultiplier([
        'option "tolerance_multiplier" " 2.0 "\n',
      ]).toString(),
    ).toBe("0.5");
    // A later invalid line keeps the earlier value, as stock's failed
    // conversion returns before it stores.
    expect(
      scanToleranceMultiplier([
        'option "tolerance_multiplier" "2.0"\noption "tolerance_multiplier" "abc"\n',
      ]).toString(),
    ).toBe("2");
    // An option outside the entry point is the caller's to withhold (w31-routine/103):
    // each contents entry is one file, and only main.bean is passed.
    expect(
      scanToleranceMultiplier([
        "2026-01-01 open Assets:Cash USD\n",
        'option "tolerance_multiplier" "2.0"\n',
      ]).toString(),
    ).toBe("2");
  });
});

describe("infer_tolerance_from_cost", () => {
  const costed = (units: string, cash: string) => [
    posting("Assets:Cash", cash),
    { account: "Assets:Stock", units: hool(units), cost: usd("100.00") },
  ];
  const fromCost = { fromCost: true };

  // 10 HOOL is whole: no share from the cost leg, so 0.001 USD refuses
  // with the flag on, as stock does. With decimals the leg widens USD by
  // min(share × cost, 0.5): 10.0 implies 0.05 × 100 → capped at 0.5.
  it("widens the cost currency only for decimal units", () => {
    expect(checkTransactionBalance(costed("10.0", "-999.90")).ok).toBe(false);
    expect(
      checkTransactionBalance(costed("10.0", "-999.90"), new Map(), fromCost)
        .ok,
    ).toBe(true);
    expect(
      checkTransactionBalance(costed("10", "-999.999"), new Map(), fromCost).ok,
    ).toBe(false);
  });

  it("caps each leg at 0.5 and sums legs", () => {
    // One leg caps at 0.5: 0.50 balances, 0.60 refuses.
    expect(
      checkTransactionBalance(costed("10.0", "-999.50"), new Map(), fromCost)
        .ok,
    ).toBe(true);
    expect(
      checkTransactionBalance(costed("10.0", "-999.40"), new Map(), fromCost)
        .ok,
    ).toBe(false);
    // Two legs sum to 1.0: 0.90 balances with the flag, refuses without.
    const twoLegs = (cash: string) => [
      posting("Assets:Cash", cash),
      { account: "Assets:Stock", units: hool("10.0"), cost: usd("100") },
      { account: "Assets:Stock", units: hool("10.0"), cost: usd("100") },
    ];
    expect(checkTransactionBalance(twoLegs("-1999.10")).ok).toBe(false);
    expect(
      checkTransactionBalance(twoLegs("-1999.10"), new Map(), fromCost).ok,
    ).toBe(true);
  });

  // 100.00 EUR @ 1.10 USD: the EUR leg implies 0.005, so the price share is
  // min(0.005 × 1.10, 0.5) = 0.0055 USD — 0.005 balances, 0.006 refuses.
  it("widens the price currency from the price share", () => {
    const priced = (cash: string) => [
      posting("Assets:Cash", cash),
      {
        account: "Assets:Bank",
        units: { number: "100.00", currency: "EUR" },
        price: usd("1.10"),
      },
    ];
    expect(checkTransactionBalance(priced("-110.005")).ok).toBe(false);
    expect(
      checkTransactionBalance(priced("-110.005"), new Map(), fromCost).ok,
    ).toBe(true);
    expect(
      checkTransactionBalance(priced("-110.006"), new Map(), fromCost).ok,
    ).toBe(false);
  });

  it("reads the flag as Beancount does", () => {
    expect(scanInferToleranceFromCost([])).toBe(false);
    for (const value of ["TRUE", "true", "True", "on", "ON", "1"]) {
      expect(
        scanInferToleranceFromCost([
          `option "infer_tolerance_from_cost" "${value}"\n`,
        ]),
      ).toBe(true);
    }
    // Stock reads every other value as false, with no error — including
    // "yes", which the engine used to take as true (w31-routine/139).
    for (const value of ["FALSE", "false", "yes", "0", "", "2"]) {
      expect(
        scanInferToleranceFromCost([
          `option "infer_tolerance_from_cost" "${value}"\n`,
        ]),
      ).toBe(false);
    }
    expect(
      scanInferToleranceFromCost([
        'option "infer_tolerance_from_cost" "TRUE"\noption "infer_tolerance_from_cost" "FALSE"\n',
      ]),
    ).toBe(false);
  });
});

/**
 * w31-routine/233: stock books a sale at cost that takes a whole lot at the lot's
 * units, so after `6.0 QAY {465 USD}` the sale `-6 QAY {465 USD} @ 240.31
 * USD` is booked `-6.0` and widens USD by 0.5 + 0.5 under the option: stock
 * accepts it against `2789.5 USD`. A write checks the entry before it reads
 * the ledger, so it leaves such a residual to the parse, which books it
 * against the lots (`total-rounding.test.ts` pins that verdict).
 */
describe("a posting at cost checked without the ledger's lots", () => {
  const qay = (number: string) => ({ number, currency: "QAY" });
  const sale = (units: string, cash: string, price = true) => [
    {
      account: "Assets:Broker",
      units: qay(units),
      cost: usd("465"),
      ...(price ? { price: usd("240.31") } : {}),
    },
    posting("Assets:Cash", cash),
  ];
  const unseen = { fromCost: true, lotsUnseen: true };

  it("leaves a residual in the cost currency to the parse", () => {
    // Written -6 implies no tolerance, so the entry alone is off by 0.5.
    expect(
      checkTransactionBalance(sale("-6", "2789.5"), new Map(), {
        fromCost: true,
      }),
    ).toMatchObject({
      ok: false,
      value: { kind: "unbalanced", residuals: ["-0.5 USD"] },
    });
    for (const [units, cash, price] of [
      ["-6", "2789.5", true],
      // Past the 0.5 + 0.5 a single lot gives: a sale split across lots
      // widens USD once per lot, so the parse decides this too.
      ["-6", "2791.1", true],
      ["-6", "2789.6", false],
      ["-6.0", "2789.6", false],
    ] as const) {
      expect(
        checkTransactionBalance(sale(units, cash, price), new Map(), unseen),
      ).toEqual({ ok: true, value: { residuals: [] } });
    }
  });

  it("still refuses the cost currency without infer_tolerance_from_cost", () => {
    // Booked units widen only the commodity then, never USD.
    expect(
      checkTransactionBalance(sale("-6", "2789.5"), new Map(), {
        lotsUnseen: true,
      }),
    ).toMatchObject({
      ok: false,
      value: { kind: "unbalanced", residuals: ["-0.5 USD"] },
    });
  });

  it("leaves the commodity's own residual to the parse, up to a tenth of the multiplier", () => {
    // Beside the commodity held without a cost, the booked units' decimals
    // set its tolerance too: -0.04 QAY is within the 0.05 of a -6.0 booked
    // from a 6.0 lot, which stock accepts. No booked units imply more, so
    // -0.06 QAY is refused, as stock refuses it.
    const beside = (moved: string) => [
      ...sale("-6", "2790", false),
      { account: "Assets:Held", units: qay("1.00") },
      { account: "Assets:Held", units: qay(moved) },
    ];
    expect(checkTransactionBalance(beside("-1.04")).ok).toBe(false);
    expect(
      checkTransactionBalance(beside("-1.04"), new Map(), { lotsUnseen: true }),
    ).toEqual({ ok: true, value: { residuals: [] } });
    expect(
      checkTransactionBalance(beside("-1.06"), new Map(), { lotsUnseen: true }),
    ).toMatchObject({
      ok: false,
      value: { kind: "unbalanced", residuals: ["-0.06 QAY"] },
    });
  });

  it("still refuses a cost posting in its own currency far off", () => {
    // `10 USD {3 USD}` against `-20 USD` is off by 10 USD; booked units
    // imply at most 0.05 USD without the option.
    expect(
      checkTransactionBalance(
        [
          { account: "Expenses:Food", units: usd("10"), cost: usd("3") },
          posting("Assets:Cash", "-20"),
        ],
        new Map(),
        { lotsUnseen: true },
      ),
    ).toMatchObject({
      ok: false,
      value: { kind: "unbalanced", residuals: ["10 USD"] },
    });
  });

  it("still refuses a residual no posting at cost reaches", () => {
    const check = checkTransactionBalance(
      [
        ...sale("-6", "2789.5"),
        {
          account: "Assets:Euro",
          units: { number: "10.00", currency: "EUR" },
        },
        {
          account: "Assets:Euro",
          units: { number: "-10.10", currency: "EUR" },
        },
      ],
      new Map(),
      unseen,
    );
    expect(check).toMatchObject({
      ok: false,
      value: {
        kind: "unbalanced",
        message: "Transaction does not balance: residual -0.10 EUR",
        residuals: ["-0.10 EUR"],
      },
    });
  });

  it("still refuses a transaction with no posting at cost", () => {
    expect(
      checkTransactionBalance(
        [posting("Expenses:Food", "10"), posting("Assets:Cash", "-5")],
        new Map(),
        unseen,
      ).ok,
    ).toBe(false);
  });
});

describe("scanInferredToleranceDefaults", () => {
  // w21/648: only a bare number was read; Beancount's "USD:0.01" was not.
  it("reads each currency and the * default, the later one winning", () => {
    const defaults = scanInferredToleranceDefaults([
      'option "inferred_tolerance_default" "USD:0.02"\n2020-01-01 open Assets:Cash USD\n',
      'option "inferred_tolerance_default" "*:0.005" ; all\noption "inferred_tolerance_default" "USD:0.01"\n',
    ]);
    expect(
      Object.fromEntries(
        [...defaults].map(([currency, value]) => [currency, value.toString()]),
      ),
    ).toEqual({ USD: "0.01", "*": "0.005" });
  });

  it("declares nothing for a bare number, which is not Beancount syntax", () => {
    expect(
      scanInferredToleranceDefaults([
        'option "inferred_tolerance_default" "0.02"\n',
      ]).size,
    ).toBe(0);
    expect(scanInferredToleranceDefaults([]).size).toBe(0);
  });
});

describe("entryInputToText with an elided posting", () => {
  it("renders the posting without an amount", () => {
    const text = entryInputToText({
      type: "transaction",
      entry: {
        date: "2026-09-01",
        flag: "*",
        narration: "Food",
        postings: [
          {
            account: "Expenses:Food",
            units: { number: "10.00", currency: "USD" },
          },
          { account: "Assets:Cash" },
        ],
      },
    });
    expect(text).toContain("Expenses:Food");
    expect(text).toContain("Assets:Cash");
    expect(text).not.toMatch(/Assets:Cash\s+\S/);
  });
});

describe("malformed posting amounts (w3-routine/641)", () => {
  it.each(["(12.50)", "-1,234.56", "abc"])(
    "reports %s as not a number instead of throwing",
    (number) => {
      // bignumber.js 11 throws on these where earlier versions returned NaN.
      expect(() => new BigNumber(number)).toThrow();
      const result = checkTransactionBalance([
        { units: { number, currency: "USD" } },
        { units: { number: "12.50", currency: "USD" } },
      ] as never);

      expect(result.ok).toBe(false);
      expect(result).toMatchObject({
        value: {
          kind: "unbalanced",
          message: `posting amount "${number} USD" is not a number`,
        },
      });
    },
  );
});
