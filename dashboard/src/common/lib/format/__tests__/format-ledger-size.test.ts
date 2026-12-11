import { describe, expect, it } from "vitest";
import { formatLedgerSize, KB } from "../format-ledger-size";

const MB = KB * KB;
const GB = MB * KB;

describe("formatLedgerSize", () => {
  it.each([
    [102_400, "100 MB"],
    [1_048_576, "1 GB"],
    [5_242_880, "5 GB"],
    [20_971_520, "20 GB"],
  ])("states a plan limit of %s KB as %s", (kb, text) => {
    expect(formatLedgerSize(kb * KB, "en")).toBe(text);
  });

  it("writes MB below 1 GB and GB from it, to one decimal", () => {
    expect(formatLedgerSize(12.34 * MB, "en")).toBe("12.3 MB");
    expect(formatLedgerSize(1023 * MB, "en")).toBe("1,023 MB");
    expect(formatLedgerSize(1.25 * GB, "en")).toBe("1.3 GB");
  });

  it("writes KB below 1 MB, so a new ledger does not read as 0 MB", () => {
    expect(formatLedgerSize(0, "en")).toBe("0 kB");
    expect(formatLedgerSize(12_800, "en")).toBe("13 kB");
  });

  it("rounds away from a limit when asked", () => {
    // Just under 100 MB reads under it, just over reads over it.
    expect(formatLedgerSize(100 * MB - 30 * KB, "en", "down")).toBe("99.9 MB");
    expect(formatLedgerSize(100 * MB + 40 * KB, "en", "up")).toBe("100.1 MB");
    // An exact figure stays as it is.
    expect(formatLedgerSize(1.1 * MB, "en", "up")).toBe("1.1 MB");
    expect(formatLedgerSize(1.1 * MB, "en", "down")).toBe("1.1 MB");
  });

  it("writes the number and unit the app language's way", () => {
    expect(formatLedgerSize(12.3 * MB, "de")).toBe("12,3 MB");
    expect(formatLedgerSize(12.3 * MB, "fr")).toMatch(/^12,3\s?Mo$/);
    expect(formatLedgerSize(GB, "fa")).toMatch(/^۱\s?GB$/);
  });
});
