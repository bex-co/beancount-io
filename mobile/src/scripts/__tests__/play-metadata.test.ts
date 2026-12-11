import {
  derivePlayListings,
  playListingErrors,
  trimPlayShortDescription,
} from "../play-metadata";
import {
  formatPlayPlan,
  playParityErrors,
  playBaselineDigest,
} from "../play-release";
import type { PlayBaseline } from "../play-api";
import { claimsNoPurchases } from "../store-metadata";
import * as fs from "fs";

describe("Play listing copy", () => {
  it("derives all 16 locales from canonical copy and native Bulgarian/Persian sources", () => {
    const version = JSON.parse(fs.readFileSync("package.json", "utf8")).version;
    const listings = derivePlayListings(process.cwd(), version);
    expect(listings.length).toBe(16);
    expect(listings.flatMap(playListingErrors)).toEqual([]);
    expect(
      listings.find((listing) => listing.language === "zh-CN")!.fullDescription,
    ).toBe(
      JSON.parse(
        fs.readFileSync(`metadata/version/${version}/zh-Hans.json`, "utf8"),
      ).description,
    );
    expect(
      listings
        .find((listing) => listing.language === "bg")!
        .fullDescription.includes("Вашият"),
    ).toBe(true);
    expect(
      listings
        .find((listing) => listing.language === "fa")!
        .fullDescription.includes("دفتر"),
    ).toBe(true);
  });

  it("enforces all three limits by Unicode code point and rejects blank copy", () => {
    const listing = {
      language: "en-US",
      title: "😀".repeat(30),
      shortDescription: "a".repeat(80),
      fullDescription: "a".repeat(4000),
    };
    expect(playListingErrors(listing)).toEqual([]);
    for (const field of [
      "title",
      "shortDescription",
      "fullDescription",
    ] as const) {
      expect(
        playListingErrors({ ...listing, [field]: `${listing[field]}x` }).length,
      ).toBe(1);
      expect(playListingErrors({ ...listing, [field]: " " }).length).toBe(1);
    }
  });

  it("trims short descriptions at complete word boundaries, including Chinese", () => {
    expect(
      trimPlayShortDescription(
        "Double-entry books you own. See your whole financial life, keep the plain-text ledger and its history.",
        "en-US",
      ),
    ).toBe("Double-entry books you own. See your whole financial life");
    expect(trimPlayShortDescription("  Your  ledger  ", "en-US")).toBe(
      "Your ledger",
    );
    expect(
      trimPlayShortDescription(`${"ledger ".repeat(11)}financial`, "en-US"),
    ).toBe("ledger ".repeat(11).trim());
    const chinese = trimPlayShortDescription(
      "你的财务记录和账本".repeat(12),
      "zh-CN",
    );
    expect([...chinese].length <= 80).toBe(true);
    expect(chinese.length > 70).toBe(true);
    expect(
      trimPlayShortDescription(`${"😀 ".repeat(39)}financial`, "en-US"),
    ).toBe("😀 ".repeat(39).trim());
  });
});

describe("Play release review", () => {
  const after = {
    language: "fa",
    title: "دفتر",
    shortDescription: "متن",
    fullDescription: "توضیح",
  };
  const plan = {
    version: "1.20260906.47",
    baselineDigest: "digest",
    locales: [
      {
        before: null,
        after,
        images: {
          phoneScreenshots: [{ file: "public.png", sha256: "checksum" }],
          featureGraphic: [{ file: "feature.png", sha256: "feature-checksum" }],
        },
      },
    ],
  };
  const baseline: PlayBaseline = {
    packageName: "io.beancount.android",
    capturedAt: "2026-09-08T00:00:00Z",
    listings: [],
  };

  it("prints every locale and image diff without reading credentials or copying private fields", () => {
    const injected = {
      ...baseline,
      access_token: "secret-token",
      private_key: "secret-key",
    };
    const report = formatPlayPlan(plan, injected);
    expect(report.includes("=== fa (create) ===")).toBe(true);
    expect(report.includes("+ دفتر")).toBe(true);
    expect(report.includes("feature.png sha256=feature-checksum")).toBe(true);
    expect(report.includes("secret-")).toBe(false);
    expect(report.includes("private_key")).toBe(false);
  });

  it("detects absent locales, changed copy, and mismatched image checksums", () => {
    expect(playParityErrors(plan, baseline)).toEqual(["fa: missing listing"]);
    const remote = {
      ...baseline,
      listings: [
        {
          ...after,
          images: {
            phoneScreenshots: [{ id: "1", url: "public", sha256: "checksum" }],
            featureGraphic: [
              { id: "2", url: "public", sha256: "feature-checksum" },
            ],
          },
        },
      ],
    };
    expect(playParityErrors(plan, remote)).toEqual([]);
    remote.listings[0].title = "changed";
    remote.listings[0].images.phoneScreenshots[0].sha256 = "different";
    expect(playParityErrors(plan, remote)).toEqual([
      "fa: title differs",
      "fa: phoneScreenshots count, order, or checksum differs",
    ]);
    expect(playBaselineDigest(remote) === playBaselineDigest(baseline)).toBe(
      false,
    );
    expect(playBaselineDigest(remote)).toBe(
      playBaselineDigest({ ...remote, capturedAt: "later" }),
    );
  });
});

describe("the listings no longer say the app sells nothing (ADR 001)", () => {
  // The closing line every listing carried before the apps sold the plans.
  const retired: Record<string, string> = {
    "en-US": "Beancount is free, with no ads and no in-app purchases.",
    ca: "Beancount és gratuït, sense anuncis ni compres integrades.",
    "de-DE": "Beancount ist kostenlos, werbefrei und ohne In-App-Käufe.",
    "es-ES": "Beancount es gratis, sin anuncios ni compras dentro de la app.",
    "fr-FR": "Beancount est gratuit, sans publicité ni achat intégré.",
    "nl-NL": "Beancount is gratis, zonder reclame of in-appaankopen.",
    "pt-BR": "O Beancount é grátis, sem anúncios e sem compras no app.",
    "pt-PT": "O Beancount é gratuito, sem publicidade nem compras na app.",
    ru: "Beancount бесплатен, без рекламы и встроенных покупок.",
    sk: "Beancount je bezplatný, bez reklám a nákupov v aplikácii.",
    uk: "Beancount безкоштовний, без реклами та покупок у застосунку.",
    "zh-Hans": "Beancount 免费使用，没有广告，也没有应用内购买。",
    bg: "Beancount е безплатен, без реклами и без покупки в приложението.",
    fa: "Beancount رایگان است و تبلیغات یا خرید درون‌برنامه‌ای ندارد.",
  };

  it("recognizes the retired claim in every language that carried it", () => {
    for (const [locale, sentence] of Object.entries(retired)) {
      expect([locale, claimsNoPurchases(`Intro.\n\n${sentence}`)]).toEqual([
        locale,
        true,
      ]);
    }
  });

  it("finds the claim in no App Store or Play listing", () => {
    const version = JSON.parse(fs.readFileSync("package.json", "utf8")).version;
    const descriptions = [
      ...fs
        .readdirSync("metadata/version-template")
        .map((file) => `metadata/version-template/${file}`),
      ...fs
        .readdirSync(`metadata/version/${version}`)
        .map((file) => `metadata/version/${version}/${file}`),
      ...fs
        .readdirSync("metadata/play-source")
        .map((file) => `metadata/play-source/${file}`),
    ].map((file) => {
      const copy = JSON.parse(fs.readFileSync(file, "utf8"));
      return [file, claimsNoPurchases(copy.description)];
    });
    expect(descriptions.filter(([, claims]) => claims)).toEqual([]);
    expect(descriptions.length).toBe(30);
  });

  it("refuses a Play listing that makes the claim", () => {
    const version = JSON.parse(fs.readFileSync("package.json", "utf8")).version;
    const [listing] = derivePlayListings(process.cwd(), version);
    expect(playListingErrors(listing)).toEqual([]);
    expect(
      playListingErrors({
        ...listing,
        fullDescription: `${listing.fullDescription}\n\n${retired["en-US"]}`,
      }),
    ).toEqual([
      `${listing.language}: fullDescription says the app has no in-app purchases`,
    ]);
  });
});
