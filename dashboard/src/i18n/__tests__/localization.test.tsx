import { describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { useTranslation } from "react-i18next";
import { createLocalization } from "../init";
import { LocalizationProvider } from "../provider";
import { SUPPORTED_LANGUAGES } from "../config";
import { getSEOMetadata, createHeadMeta } from "@/common/lib/seo/seo-helpers";

vi.unmock("react-i18next");

function Greeting() {
  const { t, i18n } = useTranslation();
  return <p lang={i18n.language}>{t("common.tryAgain")}</p>;
}

// A catalog is its `locales/**/<language>.ts` modules, about 50, which the test
// runner fetches one after another: all 14 took 20 to 60 s on a busy machine.
// Fetched side by side first, a catalog loads several times faster, and one
// test per language keeps each well inside the time limit.
const localeModules = import.meta.glob([
  "/src/**/locales/**/*.ts",
  "!**/__tests__/**",
]);

function fetchCatalogModules(language: string) {
  return Promise.all(
    Object.entries(localeModules)
      .filter(([path]) => path.endsWith(`/${language}.ts`))
      .map(([, load]) => load()),
  );
}

describe("request-scoped localization", () => {
  it.each(SUPPORTED_LANGUAGES)(
    "starts with English only and loads %s on demand",
    async (language) => {
      await fetchCatalogModules(language);
      const locale = createLocalization();
      expect(Object.keys(locale.i18n.services.resourceStore.data)).toEqual([
        "en",
      ]);
      expect(await locale.changeLanguage(language)).toBe(true);
      expect(locale.i18n.language).toBe(language);
      const message = locale.i18n.getResource(
        language,
        "translation",
        "common.tryAgain",
      );
      expect(message).toEqual(expect.any(String));
      expect(locale.i18n.t("common.tryAgain")).toBe(message);
    },
  );

  it("isolates concurrent SSR body text, metadata, and resource stores", async () => {
    const french = createLocalization();
    const german = createLocalization();
    await Promise.all([
      french.changeLanguage("fr"),
      german.changeLanguage("de"),
    ]);
    const render = (locale: typeof french) =>
      renderToString(
        <LocalizationProvider localization={locale}>
          <Greeting />
        </LocalizationProvider>,
      );
    expect(render(french)).toContain('lang="fr"');
    expect(render(german)).toContain('lang="de"');
    expect(render(french)).not.toEqual(render(german));
    expect(french.i18n.hasResourceBundle("de", "translation")).toBe(false);
    expect(german.i18n.hasResourceBundle("fr", "translation")).toBe(false);
    const metadata = getSEOMetadata(
      french.i18n,
      "seo.login.title",
      "seo.login.description",
    );
    expect(metadata.title).toBe(french.i18n.t("seo.login.title"));
    expect(createHeadMeta(french.i18n, metadata).meta).toContainEqual({
      property: "og:locale",
      content: "fr_FR",
    });
  });

  it("rejects unsupported paths without changing the displayed language", async () => {
    const locale = createLocalization();
    await expect(locale.changeLanguage("../../invalid")).rejects.toThrow(
      "Unsupported language",
    );
    expect(locale.i18n.language).toBe("en");
  });

  it("lets an immediate English choice supersede an in-flight locale", async () => {
    const locale = createLocalization();
    const first = locale.changeLanguage("zh");
    const last = locale.changeLanguage("en");
    expect(await first).toBe(false);
    expect(await last).toBe(true);
    expect(locale.i18n.language).toBe("en");
    expect(locale.getDateLocale().code).toBe("en-US");
  });

  it("settles the date locale with the active language", async () => {
    const locale = createLocalization();
    expect(locale.getDateLocale().code).toBe("en-US");
    await locale.changeLanguage("zh");
    expect(locale.getDateLocale().code).toBe("zh-CN");
    expect(locale.i18n.language).toBe("zh");
  });
});
