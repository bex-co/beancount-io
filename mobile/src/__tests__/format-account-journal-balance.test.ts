import {
  formatAccountJournalBalance,
  formatAccountJournalChange,
  formatUnitsChange,
} from "../screens/account-detail-screen/utils/format-account-journal-balance";

describe("formatAccountJournalBalance", () => {
  it("keeps the minus on a negative running balance", () => {
    expect(formatAccountJournalBalance(-0.02, "USD")).toBe("-$0.02");
  });

  it("formats positive balances without a plus prefix", () => {
    expect(formatAccountJournalBalance(150, "USD")).toBe("$150.00");
  });

  it("formats zero without a sign", () => {
    expect(formatAccountJournalBalance(0, "USD")).toBe("$0.00");
  });

  it("falls back to a currency code for unknown commodities", () => {
    expect(formatAccountJournalBalance(-12.5, "MUSD")).toBe("-12.50 MUSD");
  });

  it("preserves three-decimal recorded scale for journal balances", () => {
    expect(formatAccountJournalBalance(930.904, "MUSD", 3)).toBe(
      "930.904 MUSD",
    );
  });
});

describe("formatAccountJournalChange", () => {
  it("prefixes a plus on gains at recorded scale", () => {
    expect(formatAccountJournalChange(423.284, "MUSD", 3)).toBe(
      "+423.284 MUSD",
    );
  });
});

// w21/784: a change of −0.003 USD read a red "-$0.00" under a "$0.00" day.
describe("a change or balance that rounds to nothing", () => {
  it("reads without a sign at the shown scale", () => {
    expect(formatAccountJournalChange(-0.003, "USD", 2)).toBe("$0.00");
    expect(formatAccountJournalChange(0.004, "USD", 2)).toBe("$0.00");
    expect(formatAccountJournalBalance(-0.004, "USD", 2)).toBe("$0.00");
  });

  it("keeps the sign of a change the scale shows", () => {
    expect(formatAccountJournalChange(-0.005, "USD", 2)).toBe("-$0.01");
    expect(formatAccountJournalChange(-0.003, "USD", 3)).toBe("-$0.003");
  });
});

// w23-routine/329: an Open or Balance row of a commodity account read
// "+0 QACUTOFF" beside a "0 QACUTOFF" day.
describe("formatUnitsChange", () => {
  it("leaves the sign off units that show as zero", () => {
    expect(formatUnitsChange(0, "QACUTOFF", 0)).toBe("0 QACUTOFF");
    expect(formatUnitsChange(0.0004, "VTI", 3)).toBe("0.000 VTI");
    expect(formatUnitsChange(-0.0004, "VTI", 3)).toBe("0.000 VTI");
  });

  it("signs units the scale shows", () => {
    expect(formatUnitsChange(1, "QACUTOFF", 0)).toBe("+1 QACUTOFF");
    expect(formatUnitsChange(-100, "NWRB", 0)).toBe("-100 NWRB");
    expect(formatUnitsChange(597.748, "RGAGX", 3)).toBe("+597.748 RGAGX");
  });

  it("signs the ledger's digits where a double cannot hold them", () => {
    const eth = "1.234567890123456789";
    expect(formatUnitsChange(Number(eth), "ETH", 18, eth)).toBe(`+${eth} ETH`);
    expect(formatUnitsChange(-Number(eth), "ETH", 18, `-${eth}`)).toBe(
      `-${eth} ETH`,
    );
  });
});
