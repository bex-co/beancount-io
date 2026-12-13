import fs from "fs";
import path from "path";
import { merchantRowText } from "../merchant-row-text";
import {
  detectRecurrence,
  formatLedgerDay,
  parseLedgerDay,
  type SeriesPoint,
} from "../selectors/detect-recurrence";
import type { MerchantListItem } from "../selectors/merchant-sections";
import { mapPayeeSeries } from "../selectors/payee-series";

/**
 * w21/139: VoiceOver read a Merchants row as the payee alone, dropping its
 * count, Recurring, cadence, typical amount and "Overdue".
 */
const t = ((key: string, options?: Record<string, unknown>) =>
  options ? `${key}(${JSON.stringify(options)})` : key) as never;

const netflix = (inRecurringSection: boolean, isOverdue: boolean) =>
  ({
    merchant: {
      payee: "Netflix",
      transactionCount: 12,
      lastDate: "2026-08-01",
    },
    resolved: {
      isRecurring: true,
      cadence: "monthly",
      detection: {
        cadence: "monthly",
        typicalAmountByCurrency: { USD: 15.99 },
        primaryCurrency: "USD",
        isApproximate: true,
        nextExpected: "2026-09-01",
        isOverdue,
        isLapsed: false,
        lastPaid: "2026-09-15",
      },
    },
    inRecurringSection,
  }) as unknown as MerchantListItem;

describe("merchantRowText", () => {
  it("reads a recurring overdue row in full", () => {
    const text = merchantRowText(netflix(true, true), t, "en", "2026-10-21");
    expect(text.accessibilityLabel).toBe(
      [
        "Netflix",
        'merchantsTransactionCount({"count":12})',
        "merchantsRecurringBadge",
        "merchantsCadenceMonthly",
        // w23-routine/395: the "~" the row shows is spoken as a word.
        'merchantsTypicalApprox({"amount":"-$15.99"})',
        "merchantsOverdue",
      ].join(", "),
    );
    expect(text.trailingAmount).toBe("~-$15.99");
    expect(text.trailingOverdue).toBe(true);
  });

  it("reads a general-list row as its count, badge and last date", () => {
    const text = merchantRowText(netflix(false, false), t, "en", "2026-10-21");
    expect(text.showBadge).toBe(true);
    expect(text.accessibilityLabel).toBe(
      [
        "Netflix",
        'merchantsTransactionCount({"count":12})',
        "merchantsRecurringBadge",
        text.lastDate,
      ].join(", "),
    );
  });
});

// w21/167: a pre-entered payment read as paid.
describe("a pre-entered payment on the Merchants row", () => {
  it("keeps Overdue and names the scheduled one", () => {
    const item = netflix(true, true);
    (item.resolved.detection as { scheduled?: string }).scheduled =
      "2026-11-01";
    expect(
      merchantRowText(item, t, "en", "2026-10-21").trailingMeta?.startsWith(
        "merchantsOverdue · merchantsScheduled(",
      ),
    ).toBe(true);
  });

  it("labels a last date after today as scheduled", () => {
    const item = netflix(false, false);
    item.merchant.lastDate = "2026-11-01";
    expect(
      merchantRowText(item, t, "en", "2026-10-21").lastDate.startsWith(
        "merchantsScheduled(",
      ),
    ).toBe(true);
  });
});

describe("the Merchants row", () => {
  it("is labelled by merchantRowText, with a testID per payee", () => {
    const row = fs.readFileSync(
      path.join(__dirname, "..", "merchant-row.tsx"),
      "utf8",
    );
    expect(
      row.includes("merchantRowText(item, t, locale, today, primaryCurrency)"),
    ).toBe(true);
    expect(row.includes("accessibilityLabel={accessibilityLabel}")).toBe(true);
    expect(row.includes("accessibilityLabel={merchant.payee}")).toBe(false);
    expect(row.includes("testID={`merchant-row-${merchant.payee}`}")).toBe(
      true,
    );
  });
});

// w21/461: a paycheck's typical amount read as an unsigned $5,000.00, like a bill.
// w23-routine/318: it then read -$5,000.00, opposite to the +$5,000.00 rows its
// detail lists; the series sums Income legs, so pay is negative there.
describe("the typical amount on a recurring row", () => {
  const typical = (amount: number, isApproximate = false) => {
    const item = netflix(true, false) as unknown as {
      resolved: { detection: Record<string, unknown> };
    };
    item.resolved.detection = {
      ...item.resolved.detection,
      typicalAmountByCurrency: { USD: amount },
      isApproximate,
    };
    return merchantRowText(
      item as unknown as MerchantListItem,
      t,
      "en",
      "2026-10-21",
    ).trailingAmount;
  };

  it("reads a paycheck as money in, as its rows and header do", () => {
    expect(typical(-5000)).toBe("+$5,000.00");
    expect(typical(-5000, true)).toBe("~+$5,000.00");
  });

  it("reads a bill as money out", () => {
    expect(typical(15.99)).toBe("-$15.99");
    expect(typical(15.99, true)).toBe("~-$15.99");
  });
});

// w21/615: the row showed the currency with the largest number, so one ¥980
// charge abroad replaced a $10.99 bill's amount.
describe("merchantRowText amount currency", () => {
  it("shows the bill's usual currency, not the largest number", () => {
    const item = netflix(true, false) as unknown as {
      resolved: { detection: Record<string, unknown> };
    };
    item.resolved.detection.typicalAmountByCurrency = { USD: 10.99, JPY: 980 };
    item.resolved.detection.primaryCurrency = "USD";
    const text = merchantRowText(
      item as unknown as MerchantListItem,
      t,
      "en",
      "2026-10-21",
    );
    expect(text.trailingAmount?.includes("10.99")).toBe(true);
    expect(text.trailingAmount?.includes("980")).toBe(false);
  });
});

// w21/719: the recurring amount read "-$15.99" for USD in a CAD ledger.
describe("a recurring amount in a ledger whose own dollar is another", () => {
  it("reads by code, and keeps the symbol in a USD ledger", () => {
    const row = netflix(true, false);
    expect(
      merchantRowText(row, t, "en", "2026-10-21", "CAD").trailingAmount,
    ).toBe("~-15.99 USD");
    expect(
      merchantRowText(row, t, "en", "2026-10-21", "USD").trailingAmount,
    ).toBe("~-$15.99");
  });

  it("is given the ledger's own currency by the Merchants list", () => {
    const read = (file: string) =>
      fs
        .readFileSync(path.join(__dirname, "..", file), "utf8")
        .replace(/\s+/g, "");
    expect(
      read("merchants-screen.tsx").includes(
        "primaryCurrency={primaryCurrency}",
      ),
    ).toBe(true);
    expect(
      read("merchant-row.tsx").includes(
        "merchantRowText(item,t,locale,today,primaryCurrency)",
      ),
    ).toBe(true);
  });
});

// w23-routine/316: the Sample ledger's Hooli paycheck, which also accrues five
// hours of vacation, read "-5.00 VACHR" on its Recurring row.
describe("a recurring paycheck that also accrues vacation hours", () => {
  const series: SeriesPoint[] = Array.from({ length: 10 }, (_, i) => {
    const date = formatLedgerDay(parseLedgerDay("2025-06-05")! + 14 * i);
    return [
      { date, currency: "USD", amount: -2550.6 },
      { date, currency: "VACHR", amount: -5 },
    ];
  }).flat();

  it("reads the paycheck in dollars, on screen and to VoiceOver", () => {
    const detection = detectRecurrence(series, "2025-10-20", "USD");
    const item = {
      merchant: {
        payee: "Hooli",
        transactionCount: 10,
        lastDate: "2025-10-09",
      },
      resolved: { isRecurring: true, cadence: "biweekly", detection },
      inRecurringSection: true,
    } as unknown as MerchantListItem;
    const text = merchantRowText(item, t, "en", "2025-10-20", "USD");
    expect(text.trailingAmount).toBe("+$2,550.60");
    expect(text.accessibilityLabel.includes("+$2,550.60")).toBe(true);
    expect(text.accessibilityLabel.includes("VACHR")).toBe(false);
  });

  it("is detected against the ledger's own currency on both screens", () => {
    const read = (file: string) =>
      fs
        .readFileSync(path.join(__dirname, "..", "..", file), "utf8")
        .replace(/\s+/g, "");
    for (const screen of [
      "merchants-screen/merchants-screen.tsx",
      "merchant-detail-screen/merchant-detail-screen.tsx",
    ]) {
      expect([
        screen,
        /usePayeeRecurrence\(ledgerId,primaryCurrency,?\)/.test(read(screen)),
      ]).toEqual([screen, true]);
    }
    expect(
      /detectRecurrence\(series,today,operatingCurrency,?\)/.test(
        read("merchants-screen/use-payee-recurrence.ts"),
      ),
    ).toBe(true);
  });
});

// w23-routine/318: bills now read "-" as their rows do, but a card payment's
// rows are unsigned transfers, so its amount must not guess a direction.
describe("a recurring payee that is only ever a transfer", () => {
  const months = ["05", "06", "07", "08", "09"];
  const recurring = (payee: string, rows: unknown[][]) => {
    const series = mapPayeeSeries(
      {
        types: [
          { name: "txn_date", dtype: "date" },
          { name: "payee", dtype: "str" },
          { name: "amount", dtype: "Decimal" },
          { name: "currency", dtype: "str" },
          { name: "account", dtype: "str" },
        ],
        rows,
      },
      {},
    ).get(payee)!;
    const detection = detectRecurrence(series, "2025-09-20", "USD");
    return merchantRowText(
      {
        merchant: { payee, transactionCount: 5, lastDate: "2025-09-10" },
        resolved: { isRecurring: true, cadence: "monthly", detection },
        inRecurringSection: true,
      } as unknown as MerchantListItem,
      t,
      "en",
      "2025-09-20",
      "USD",
    );
  };

  it("reads a card payment unsigned, as its rows do", () => {
    const text = recurring(
      "Chase:Slate",
      months.map((month) => [
        `2025-${month}-10`,
        "Chase:Slate",
        "677.90",
        "USD",
        "Liabilities:Chase:Slate",
      ]),
    );
    expect(text.trailingAmount).toBe("$677.90");
    expect(text.accessibilityLabel.includes("$677.90")).toBe(true);
    expect(text.accessibilityLabel.includes("-$677.90")).toBe(false);
  });

  it("still signs a bill read from its Expenses legs", () => {
    const text = recurring(
      "RiverBank Properties",
      months.map((month) => [
        `2025-${month}-06`,
        "RiverBank Properties",
        "2400.00",
        "USD",
        "Expenses:Home:Rent",
      ]),
    );
    expect(text.trailingAmount).toBe("-$2,400.00");
  });
});

// w21/759: a missed payment within the grace before Overdue still read
// "Next Oct 21, 2026" on Oct 23.
describe("a recurring row whose expected date has passed", () => {
  const due = (cadence: string, nextExpected: string) =>
    ({
      merchant: {
        payee: "Cleaner",
        transactionCount: 4,
        lastDate: "2026-10-07",
      },
      resolved: {
        isRecurring: true,
        cadence,
        detection: {
          cadence,
          typicalAmountByCurrency: { USD: 45 },
          primaryCurrency: "USD",
          isApproximate: false,
          nextExpected,
          isOverdue: false,
          isLapsed: false,
          lastPaid: "2026-10-07",
        },
      },
      inRecurringSection: true,
    }) as unknown as MerchantListItem;
  const meta = (cadence: string, nextExpected: string) =>
    merchantRowText(due(cadence, nextExpected), t, "en", "2026-10-23")
      .trailingMeta;

  it("says it was due, for every cadence, until it is Overdue", () => {
    for (const [cadence, date] of [
      ["biweekly", "2026-10-21"],
      ["monthly", "2026-10-15"],
      ["quarterly", "2026-09-01"],
      ["yearly", "2026-08-01"],
    ]) {
      expect([
        cadence,
        meta(cadence, date)?.startsWith("merchantsDueOn("),
      ]).toEqual([cadence, true]);
    }
  });

  it("keeps Next for today and later", () => {
    expect(
      meta("biweekly", "2026-10-23")?.startsWith("merchantsNextExpected("),
    ).toBe(true);
    expect(
      meta("monthly", "2026-11-15")?.startsWith("merchantsNextExpected("),
    ).toBe(true);
  });
});

// w21/761: the row named the furthest pre-entered date, not the next one.
describe("a merchant row with every entry scheduled", () => {
  const prepaid = (firstDate: string) =>
    ({
      merchant: {
        payee: "Prepaid",
        transactionCount: 2,
        firstDate,
        lastDate: "2026-10-31",
      },
      resolved: { isRecurring: false, detection: null },
      inRecurringSection: false,
    }) as unknown as MerchantListItem;

  it("names the next scheduled date, the first", () => {
    const text = merchantRowText(prepaid("2026-10-25"), t, "en", "2026-10-23");
    expect(text.lastDate.includes("Oct 25, 2026")).toBe(true);
  });

  it("keeps the last one when entries were made before", () => {
    const text = merchantRowText(prepaid("2026-10-01"), t, "en", "2026-10-23");
    expect(text.lastDate.includes("Oct 31, 2026")).toBe(true);
  });
});

// w22/012: in Persian the count printed in Latin digits ("71 تراکنش") under a
// date in Persian ones ("۷ سپتامبر ۲۰۱۷"), because `t` fills `{{count}}` as is.
describe("a Merchants row's count in the language's own digits", () => {
  // The real strings are plural objects; this fills the count the way they do.
  const translate = ((_key: string, options?: { count: number }) =>
    `${options?.count} تراکنش`) as never;

  it("reads in Persian digits, in the row and in what is spoken", () => {
    const text = merchantRowText(
      netflix(false, false),
      translate,
      "fa",
      "2026-10-21",
    );
    expect(text.subtitle).toBe("۱۲ تراکنش");
    expect(text.accessibilityLabel.split(", ")[1]).toBe("۱۲ تراکنش");
    expect(/[0-9]/.test(text.subtitle)).toBe(false);
  });

  it("reads in Latin digits in a language whose own digits are Latin", () => {
    for (const locale of ["en", "de", "ru", "zh"]) {
      expect(
        merchantRowText(netflix(false, false), translate, locale, "2026-10-21")
          .subtitle,
      ).toBe("12 تراکنش");
    }
  });

  it("is how the search field and the detail header read their counts too", () => {
    const read = (file: string) =>
      fs
        .readFileSync(path.join(__dirname, "..", "..", file), "utf8")
        .replace(/\s+/g, "");
    expect(
      read("merchants-screen/merchants-screen.tsx").includes(
        'localizeDigits(t("merchantsSearchPlaceholder",{count:merchants.length}),locale,)',
      ),
    ).toBe(true);
    expect(
      read("merchant-detail-screen/merchant-detail-screen.tsx").includes(
        'localizeDigits(t("merchantsTransactionCount",{count:stats.transactionCount,}),locale,)',
      ),
    ).toBe(true);
  });
});
