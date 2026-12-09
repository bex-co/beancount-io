import { describe, it, expect, afterEach } from "vitest";
import { formatImportDateForDisplay } from "../format-import-date";

const originalTZ = process.env.TZ;

afterEach(() => {
  process.env.TZ = originalTZ;
});

describe("formatImportDateForDisplay", () => {
  it.each(["UTC", "America/Los_Angeles", "Asia/Shanghai", "Pacific/Apia"])(
    "shows the same calendar day in %s",
    (timeZone) => {
      process.env.TZ = timeZone;
      expect(formatImportDateForDisplay("2024-06-15", "en-US")).toBe(
        "6/15/2024",
      );
    },
  );

  it("shows a calendar day the local zone skipped", () => {
    process.env.TZ = "Pacific/Apia";
    expect(formatImportDateForDisplay("2011-12-30", "en-US")).toBe(
      "12/30/2011",
    );
  });

  it("respects the requested locale order", () => {
    process.env.TZ = "UTC";
    expect(formatImportDateForDisplay("2024-06-15", ["de-DE", "en-US"])).toBe(
      "15.6.2024",
    );
  });

  it.each([
    ["fa", "۲۰۲۶/۸/۲۸"],
    ["en", "8/28/2026"],
    ["de", "28.8.2026"],
    ["zh", "2026/8/28"],
  ])("shows the Gregorian import date in %s", (language, date) => {
    expect(formatImportDateForDisplay("2026-08-28", language)).toBe(date);
  });

  it("returns unparseable input verbatim instead of 'Invalid Date'", () => {
    expect(formatImportDateForDisplay("not-a-date", "en-US")).toBe(
      "not-a-date",
    );
    expect(formatImportDateForDisplay("2023-02-29", "en-US")).toBe(
      "2023-02-29",
    );
    expect(formatImportDateForDisplay("", "en-US")).toBe("");
  });
  /** Years 0–99 are not remapped to 1900–1999 (w4/277). */
  it.each(["UTC", "America/Los_Angeles", "Pacific/Apia"])(
    "keeps years below 100 exact in %s",
    (timeZone) => {
      process.env.TZ = timeZone;
      expect(formatImportDateForDisplay("0001-01-01", "en-US")).toBe("1/1/1");
      expect(formatImportDateForDisplay("0004-02-29", "en-US")).toBe("2/29/4");
      expect(formatImportDateForDisplay("0099-12-31", "en-US")).toBe(
        "12/31/99",
      );
      expect(formatImportDateForDisplay("0100-01-01", "en-US")).toBe("1/1/100");
      expect(formatImportDateForDisplay("0001-01-01", "de-DE")).toBe("1.1.1");
      expect(formatImportDateForDisplay("0003-02-29", "en-US")).toBe(
        "0003-02-29",
      );
    },
  );
});
