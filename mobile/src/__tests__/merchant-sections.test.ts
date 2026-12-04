import {
  buildMerchantSections,
  cadenceLabelKey,
} from "../screens/merchants-screen/selectors/merchant-sections";
import type { MerchantAggregate } from "../screens/merchants-screen/selectors/aggregate-payees";
import type { RecurrenceVerdict } from "../screens/merchants-screen/selectors/detect-recurrence";

const NETFLIX: MerchantAggregate = {
  payee: "Netflix",
  transactionCount: 12,
  firstDate: "2024-01-01",
  lastDate: "2025-06-01",
};
const UBER: MerchantAggregate = {
  payee: "Uber",
  transactionCount: 40,
  firstDate: "2024-01-01",
  lastDate: "2025-07-01",
};
const RENT: MerchantAggregate = {
  payee: "Landlord",
  transactionCount: 6,
  firstDate: "2024-01-01",
  lastDate: "2025-06-01",
};

const ZEBRA: MerchantAggregate = {
  payee: "Zebra",
  transactionCount: 7,
  firstDate: "2024-01-01",
  lastDate: "2025-06-01",
};
const APPLE: MerchantAggregate = {
  payee: "apple",
  transactionCount: 9,
  firstDate: "2024-01-01",
  lastDate: "2025-06-01",
};

const MONTHLY: RecurrenceVerdict = {
  cadence: "monthly",
  typicalAmountByCurrency: { USD: -15.99 },
  primaryCurrency: "USD",
  isApproximate: false,
  nextExpected: "2025-07-01",
  isOverdue: false,
  isLapsed: false,
  lastPaid: "2026-01-01",
};

const OVERDUE: RecurrenceVerdict = {
  ...MONTHLY,
  nextExpected: "2025-05-01",
  isOverdue: true,
  isLapsed: false,
  lastPaid: "2026-01-01",
};

// Merchants whose series had enough dates for detection to analyse, keyed by
// `merchantKey` as detection is (w21/169).
const ANALYSED: ReadonlySet<string> = new Set(["netflix", "uber", "landlord"]);

describe("buildMerchantSections", () => {
  it("pins detected recurring merchants above the general list", () => {
    const detections = new Map<string, RecurrenceVerdict | null>([
      ["netflix", MONTHLY],
      ["uber", null],
      ["landlord", OVERDUE],
    ]);
    const sections = buildMerchantSections(
      [UBER, NETFLIX, RENT],
      detections,
      ANALYSED,
      () => null,
      "",
      "count",
    );
    expect(sections.map((s) => s.key)).toEqual(["recurring", "all"]);
    expect(sections[0]!.data.map((row) => row.merchant.payee)).toEqual([
      "Landlord",
      "Netflix",
    ]);
    expect(sections[0]!.titleKey).toBe("merchantsRecurringSection");
    // Titled once a Recurring section precedes it (w21/020).
    expect(sections[1]!.titleKey).toBe("merchantsAllSection");
    expect(sections[1]!.data.map((row) => row.merchant.payee)).toEqual([
      "Uber",
      "Netflix",
      "Landlord",
    ]);
    expect(sections[1]!.data[1]!.resolved.isRecurring).toBe(true);
    expect(sections[1]!.data[1]!.inRecurringSection).toBe(false);
  });

  it("lets a notRecurring override hide a detection from the pin", () => {
    const detections = new Map([["netflix", MONTHLY]]);
    const sections = buildMerchantSections(
      [NETFLIX, UBER],
      detections,
      ANALYSED,
      (payee) => (payee === "Netflix" ? "notRecurring" : null),
      "",
      "alphabetical",
    );
    expect(sections.map((s) => s.key)).toEqual(["all"]);
    expect(sections[0]!.data[0]!.resolved.isRecurring).toBe(false);
    // The only section: no heading needed (w21/020).
    expect(sections[0]!.titleKey).toBe(null);
  });

  it("breaks recurring ties by code point, not by locale", () => {
    // Both live with the same next-expected date, so the payee tiebreak
    // decides: code-point order puts "Zebra" (Z=0x5A) before "apple"
    // (a=0x61), while localeCompare puts "apple" first.
    const detections = new Map<string, RecurrenceVerdict | null>([
      ["zebra", MONTHLY],
      ["apple", MONTHLY],
    ]);
    const sections = buildMerchantSections(
      [APPLE, ZEBRA],
      detections,
      new Set(["zebra", "apple"]),
      () => null,
      "",
      "count",
    );
    expect(sections.map((s) => s.key)).toEqual(["recurring", "all"]);
    expect(sections[0]!.data.map((row) => row.merchant.payee)).toEqual([
      "Zebra",
      "apple",
    ]);
  });

  it("lets a recurring override pin an undetected payee", () => {
    const sections = buildMerchantSections(
      [UBER],
      new Map([["uber", null]]),
      ANALYSED,
      (payee) => (payee === "Uber" ? "recurring" : null),
      "",
      "count",
    );
    expect(sections[0]!.key).toBe("recurring");
    expect(sections[0]!.data[0]!.resolved.cadence).toBe("irregular");
  });

  it("says a marked payee with too little history has no cadence yet", () => {
    // Two identical monthly rent payments read "Irregular" (w0/039).
    const sections = buildMerchantSections(
      [RENT],
      new Map([["landlord", null]]),
      new Set<string>(),
      (payee) => (payee === "Landlord" ? "recurring" : null),
      "",
      "count",
    );
    expect(sections[0]!.key).toBe("recurring");
    expect(sections[0]!.data[0]!.resolved.cadence).toBe("unknown");
  });

  it("filters both sections by search", () => {
    const detections = new Map([["netflix", MONTHLY]]);
    const sections = buildMerchantSections(
      [NETFLIX, UBER],
      detections,
      ANALYSED,
      () => null,
      "net",
      "count",
    );
    expect(sections[0]!.data.map((r) => r.merchant.payee)).toEqual(["Netflix"]);
    expect(sections[1]!.data.map((r) => r.merchant.payee)).toEqual(["Netflix"]);
  });
});

describe("cadenceLabelKey", () => {
  it("maps each cadence to a translation key", () => {
    expect(cadenceLabelKey("monthly")).toBe("merchantsCadenceMonthly");
    expect(cadenceLabelKey("irregular")).toBe("merchantsCadenceIrregular");
    expect(cadenceLabelKey("unknown")).toBe("merchantsCadenceUnknown");
    expect(cadenceLabelKey(null)).toBe(null);
  });
});
