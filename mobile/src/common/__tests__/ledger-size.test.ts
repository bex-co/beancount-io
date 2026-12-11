import { formatLedgerSize, formatLedgerSizeOver } from "../ledger-size";
import { setNumberLocale } from "../number-locale";

/**
 * w7/m10: plans limit a ledger's size in KB, 1 MB = 1024 KB. The plan sheet
 * and the size refusal write it as MB or GB in the app's language.
 */
const spaced = (text: string) => text.replace(/ /g, " ");

describe("a ledger size", () => {
  afterEach(() => setNumberLocale("en"));

  it("reads each plan's limit as the plans state it", () => {
    const limits: [number, string][] = [
      [102400, "100 MB"],
      [1048576, "1 GB"],
      [5242880, "5 GB"],
      [20971520, "20 GB"],
    ];
    for (const [kb, written] of limits) {
      expect([kb, formatLedgerSize(kb)]).toEqual([kb, spaced(written)]);
    }
  });

  it("keeps one decimal, and only when there is one", () => {
    expect(formatLedgerSize(154112)).toBe(spaced("150.5 MB"));
    expect(formatLedgerSize(1572864)).toBe(spaced("1.5 GB"));
    expect(formatLedgerSize(102450)).toBe(spaced("100 MB"));
    expect(formatLedgerSize(512)).toBe(spaced("0.5 MB"));
  });

  it("follows the app's language, numbers and units alike", () => {
    const written: [string, string][] = [
      ["de", "1,5 GB"],
      ["fr", "1,5 Go"],
      ["ru", "1,5 ГБ"],
      ["uk", "1,5 ГБ"],
      ["bg", "1,5 ГБ"],
      ["fa", "۱٫۵ گیگابایت"],
      ["zh", "1.5 GB"],
    ];
    for (const [language, size] of written) {
      setNumberLocale(language);
      expect([language, formatLedgerSize(1572864)]).toEqual([
        language,
        spaced(size),
      ]);
    }
  });

  it("never wraps between the number and its unit", () => {
    expect(formatLedgerSize(102400).includes(" ")).toBe(false);
  });
});

describe("the size a refused write would bring a ledger to", () => {
  it("reads above the limit when the write only just crosses it", () => {
    // 100 MB plus 40 KB, 1 KB and 1 byte: "100 MB, over its 100 MB limit"
    // at one decimal.
    expect(formatLedgerSizeOver(102441, 102400)).toBe(spaced("100.04 MB"));
    expect(formatLedgerSizeOver(102401, 102400)).toBe(spaced("100.001 MB"));
    expect(formatLedgerSizeOver(1048577, 1048576)).toBe(spaced("1.001 GB"));
  });

  it("keeps one decimal when that already reads above it", () => {
    expect(formatLedgerSizeOver(154112, 102400)).toBe(spaced("150.5 MB"));
    expect(formatLedgerSizeOver(2097152, 1048576)).toBe(spaced("2 GB"));
    expect(formatLedgerSizeOver(1048576, 102400)).toBe(spaced("1 GB"));
  });
});
