import { describe, it, expect } from "vitest";
import {
  currencyMinorDigits,
  formatNumber,
  formatPercent,
  fractionDigitsOf,
} from "../format-number";

describe("formatNumber", () => {
  it("uses the supplied locale for thousands separators", () => {
    expect(formatNumber(80149.807, true, "en")).toBe("80,149.807");
    // ICU spells the French group separator with a narrow no-break space whose
    // exact code point moves between versions; the decimal comma does not.
    expect(formatNumber(80149.807, true, "fr")).toMatch(/^80.149,807$/);
  });

  it("ignores the runtime default locale", () => {
    // The regression this guards: `toLocaleString()` with no locale formats
    // with the browser's preference, so a server render and a French browser's
    // hydration disagree and React throws away the server-rendered report.
    const original = Number.prototype.toLocaleString;
    Number.prototype.toLocaleString = function (
      this: number,
      locale?: Intl.LocalesArgument,
      options?: Intl.NumberFormatOptions,
    ) {
      return original.call(this, locale ?? "fr", options);
    };
    try {
      expect(formatNumber(80149.807, true, "en")).toBe("80,149.807");
    } finally {
      Number.prototype.toLocaleString = original;
    }
  });

  it("omits separators when renderCommas is false, regardless of locale", () => {
    expect(formatNumber(1234567.89, false, "fr")).toBe("1234567.89");
    expect(formatNumber(1234567, false, "fr")).toBe("1234567");
  });

  it("strips trailing zeros without separators", () => {
    expect(formatNumber(1.5, false, "en")).toBe("1.5");
    expect(formatNumber(1.004, false, "en")).toBe("1");
  });
});

describe("formatNumber with a currency (w0/010)", () => {
  it("writes an ISO currency at its minor-unit precision", () => {
    expect(formatNumber(4559.8, true, "en", "USD")).toBe("4,559.80");
    expect(formatNumber(109529.339, true, "en", "USD")).toBe("109,529.34");
    expect(formatNumber(-2095.6, true, "en", "USD")).toBe("-2,095.60");
    expect(formatNumber(1200, true, "en", "JPY")).toBe("1,200");
    expect(formatNumber(1.2345, true, "en", "KWD")).toBe("1.235");
  });

  it("lets render_commas change grouping only, not precision", () => {
    expect(formatNumber(48471.38532, true, "en", "USD")).toBe("48,471.39");
    expect(formatNumber(48471.38532, false, "en", "USD")).toBe("48471.39");
  });

  it("keeps source-driven formatting for non-ISO commodities", () => {
    expect(formatNumber(1346.683, true, "en", "MUSD")).toBe("1,346.683");
    expect(formatNumber(64, true, "en", "VHT")).toBe("64");
    expect(formatNumber(-13, true, "en", "VACHR")).toBe("-13");
    expect(formatNumber(0.5, true, "en", "BTC")).toBe("0.5");
  });

  it("never prints a negative zero for a sub-cent residue", () => {
    expect(formatNumber(-0.003, true, "en", "USD")).toBe("0.00");
    expect(formatNumber(-0.005, true, "en", "USD")).toBe("-0.01");
  });

  it("is unchanged without a currency", () => {
    expect(formatNumber(4559.8, true, "en")).toBe("4,559.8");
  });
});

describe("formatNumber with source fraction digits (w4/m45)", () => {
  it("keeps every digit a non-ISO source decimal carried", () => {
    expect(formatNumber(4.00995, true, "en", "ETH", 5)).toBe("4.00995");
    expect(formatNumber(4.00995, false, "en", "ETH", 5)).toBe("4.00995");
    expect(formatNumber(-4.00995, true, "en", "ETH", 5)).toBe("-4.00995");
    expect(formatNumber(0.0004, true, "en", "BTC", 4)).toBe("0.0004");
    expect(formatNumber(1234.56789, true, "en", "ETH", 5)).toBe("1,234.56789");
    expect(formatNumber(1234.56789, false, "en", "ETH", 5)).toBe("1234.56789");
    expect(formatNumber(1234.56789, true, "fr", "ETH", 5)).toMatch(
      /^1.234,56789$/,
    );
  });

  it("rounds computed residue to the recorded precision", () => {
    expect(formatNumber(0.1 + 0.2, true, "en", "ETH", 1)).toBe("0.3");
    expect(formatNumber(0.00039999999999999996, true, "en", "BTC", 4)).toBe(
      "0.0004",
    );
  });

  it("keeps the fallback rounding when it allows more digits than the minimum", () => {
    expect(formatNumber(1.2345, true, "en", "BTC", 2)).toBe("1.235");
    expect(formatNumber(1.2345, false, "en", "BTC", 1)).toBe("1.23");
    expect(formatNumber(1.2345, true, "en", "BTC")).toBe("1.235");
    expect(formatNumber(1.2345, false, "en", "BTC")).toBe("1.23");
  });

  it.each([
    ["48.740", "MUSD", 3, "48.740", "48.740", "48,740"],
    ["15600.00", "IRAUSD", 2, "15,600.00", "15600.00", "15.600,00"],
    [394.75, "RGAGX", 3, "394.750", "394.750", "394,750"],
    ["0.12567890", "BTC", 8, "0.12567890", "0.12567890", "0,12567890"],
    ["-326.580", "MUSD", 3, "-326.580", "-326.580", "-326,580"],
  ] as const)(
    "keeps the source digits of %s %s with or without grouping",
    (value, unit, digits, grouped, ungrouped, german) => {
      expect(formatNumber(value, true, "en", unit, digits)).toBe(grouped);
      expect(formatNumber(value, false, "de", unit, digits)).toBe(ungrouped);
      expect(formatNumber(value, true, "de", unit, digits)).toBe(german);
    },
  );

  it("keeps recorded whole commodities unpadded", () => {
    expect(formatNumber("25", true, "en", "VACHR")).toBe("25");
    expect(formatNumber("25", false, "de", "VACHR")).toBe("25");
  });

  it("leaves an ISO currency at its minor units", () => {
    expect(formatNumber(68033, true, "en", "USD", 5)).toBe("68,033.00");
    expect(formatNumber(4.00995, true, "en", "USD", 5)).toBe("4.01");
    expect(formatNumber(1234.5, true, "en", "JPY", 3)).toBe("1,235");
  });
});

describe("formatNumber with an exact decimal string (w4/m52)", () => {
  it("formats a balance a double cannot hold, digit for digit", () => {
    // 2^53 + 1: as a number this is 9007199254740992.
    expect(formatNumber("9007199254740993", true, "en", "USD")).toBe(
      "9,007,199,254,740,993.00",
    );
    expect(formatNumber("9007199254740993", false, "en", "USD")).toBe(
      "9007199254740993.00",
    );
    expect(formatNumber("-9007199254740993.5", true, "de", "EUR")).toBe(
      "-9.007.199.254.740.993,50",
    );
  });

  it("keeps a commodity's source digits and the ungrouped '.' separator", () => {
    expect(formatNumber("12345678901234.00995", true, "en", "ETH", 5)).toBe(
      "12,345,678,901,234.00995",
    );
    expect(formatNumber("12345678901234.00995", false, "de", "ETH", 5)).toBe(
      "12345678901234.00995",
    );
  });

  it("formats ordinary amounts as the number would, without a negative zero", () => {
    expect(formatNumber("4559.8", true, "en", "USD")).toBe(
      formatNumber(4559.8, true, "en", "USD"),
    );
    expect(formatNumber("-0.001", true, "en", "USD")).toBe("0.00");
  });
});

describe("formatNumber with more than 20 source places (w4/1001)", () => {
  it("keeps a tiny decimal string nonzero, digit for digit", () => {
    const tiny = "0.000000000000000000000001";
    expect(formatNumber(tiny, true, "en", "NEAR", fractionDigitsOf(tiny))).toBe(
      tiny,
    );
    expect(
      formatNumber(tiny, false, "en", "NEAR", fractionDigitsOf(tiny)),
    ).toBe(tiny);
  });

  it("still caps a double at 20 places", () => {
    expect(formatNumber(1e-24, true, "en", "NEAR", 24)).toBe("0");
  });

  // The same dust through the real entry point: an exponent-notation decimal
  // string is exact, so it stays nonzero like any other tiny string (w4/1001).
  it("keeps a dust balance in exponent notation nonzero", () => {
    const dust = "5e-7";
    expect(formatNumber(dust, true, "en", "NEAR", fractionDigitsOf(dust))).toBe(
      "0.0000005",
    );
  });
});

// w21/993: CLDR's cash digits rounded HUF, COP, IDR and PKR to whole units.
describe("ISO 4217 minor units", () => {
  it("keeps the cents of the currencies CLDR rounds to whole units", () => {
    expect(formatNumber("1234.56", true, "en", "HUF")).toBe("1,234.56");
    for (const code of ["COP", "IDR", "PKR", "AFN", "ALL", "YER"]) {
      expect(currencyMinorDigits(code)).toBe(2);
    }
  });

  it("keeps three digits for the dinar, and none for yen and won", () => {
    expect(formatNumber("1234.567", true, "en", "IQD")).toBe("1,234.567");
    expect(currencyMinorDigits("JPY")).toBe(0);
    expect(currencyMinorDigits("KRW")).toBe(0);
    expect(currencyMinorDigits("USD")).toBe(2);
    expect(currencyMinorDigits("KWD")).toBe(3);
  });

  it("leaves a commodity that is not an ISO currency alone", () => {
    expect(currencyMinorDigits("BTC")).toBe(undefined);
  });
});

/** A share in the language's digits and percent sign (w2/133). */
describe("formatPercent", () => {
  it.each([
    ["fa", 0.3422, 2, undefined, "۳۴٫۲۲٪"],
    ["en", 0.3422, 2, undefined, "34.22%"],
    ["en", 0.5, 2, 0, "50%"],
    ["fa", 0.342, 1, undefined, "۳۴٫۲٪"],
    ["en", 0, 1, undefined, "0.0%"],
  ])("writes %s %s at %s digits", (locale, ratio, max, min, expected) => {
    expect(formatPercent(ratio, locale, max, min)).toBe(expected);
  });

  // Nearest, but "100%" only for the whole and "0%" only for nothing, as
  // mobile writes a budget's progress and a Reports share (w23-routine/370,
  // 372): $10.00 of $9.96, $497.60 of $500, $10 of $2,500, $3,600 of $21,600.
  it.each([
    ["en", 10 / 9.96, 0, undefined, "101%"],
    ["en", 497.6 / 500, 0, undefined, "99%"],
    ["en", 1.004, 0, undefined, "101%"],
    ["en", 0.9952, 0, undefined, "99%"],
    ["en", 1, 0, undefined, "100%"],
    ["en", 10 / 2500, 0, undefined, "<1%"],
    ["en", 0.004, 0, undefined, "<1%"],
    ["en", 0, 0, undefined, "0%"],
    ["en", 3600 / 21600, 0, undefined, "17%"],
    ["en", 0.005, 0, undefined, "1%"],
    ["en", 0.994, 0, undefined, "99%"],
    ["en", 1.5, 0, undefined, "150%"],
    // A share at one digit: a step of 0.1.
    ["en", 0.0004, 1, 0, "<0.1%"],
    ["en", 0.9996, 1, 0, "99.9%"],
    ["en", 1, 1, 0, "100%"],
    ["en", 0, 1, 0, "0%"],
    ["en", 1 / 3000, 1, undefined, "<0.1%"],
    ["en", 2999 / 3000, 1, undefined, "99.9%"],
    ["en", 1, 1, undefined, "100.0%"],
    ["en", 0, 1, undefined, "0.0%"],
    ["fa", 0.004, 0, undefined, "<۱٪"],
    ["fa", 1.004, 0, undefined, "۱۰۱٪"],
    ["de", 0.0004, 1, 0, "<0,1 %"],
    ["de", 0.9996, 1, 0, "99,9 %"],
  ])(
    "writes %s %s at %s digits at its ends",
    (locale, ratio, max, min, expected) => {
      expect(formatPercent(ratio, locale, max, min)).toBe(expected);
    },
  );

  it("follows the language's own spacing", () => {
    expect(formatPercent(0.3422, "de", 2)).toBe(
      new Intl.NumberFormat("de", {
        style: "percent",
        minimumFractionDigits: 2,
      }).format(0.3422),
    );
  });
});
