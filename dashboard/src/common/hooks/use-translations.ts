import { useTranslation } from "react-i18next";
import type en from "@/i18n/locales/en";
import type { PluralBaseKey } from "@/i18n/plural-keys";
import { formatNumber } from "@/common/lib/format/format-number";

type TranslationParams = Record<string, string | number>;

/**
 * Params that hold a count or a 1-based position (`{count} postings`,
 * `row {position}`, `Posting {number}`). Given as a number, each is written
 * in the app language's digits; a string (a BQL example, a character offset
 * already written) is left as it is.
 */
const NUMERIC_PARAMS = ["count", "position", "number"] as const;

/**
 * A plural key (`PLURAL_BASE_KEYS`) must be given `{ count }`, from which
 * i18next picks the language's form; every other key takes optional params.
 * A key typed as plain `string` (built at runtime) keeps optional params.
 */
type TranslateArgs<K extends string> = K extends PluralBaseKey
  ? [params: TranslationParams & { count: number }]
  : [params?: TranslationParams];

/**
 * Custom hook for type-safe translations
 *
 * Automatically extracts the message from the structured translation format.
 * All translations are now stored as objects with message and description.
 *
 * Usage:
 * ```tsx
 * const { t, i18n } = useTranslations();
 *
 * return <div>{t("common.home")}</div>;
 *
 * // Load resources before changing language; preserve the current UI on failure.
 * const { changeLanguage } = useChangeLanguage();
 * void changeLanguage("zh");
 * ```
 */
export function useTranslations() {
  const { t: i18nT, i18n } = useTranslation();

  const t = <K extends keyof typeof en>(
    key: K,
    ...[params]: TranslateArgs<K>
  ): string => {
    // Development-only validation
    if (import.meta.env.DEV) {
      // Validate namespace prefix
      if (!key.includes(".")) {
        console.error(
          `❌ TRANSLATION ERROR: Unprefixed key "${key}"\n\n` +
            `Translation keys MUST use namespace prefixes.\n` +
            `Format: t("namespace.keyName")\n\n` +
            `Examples:\n` +
            `  ✅ t("auth.login")\n` +
            `  ✅ t("common.save")\n` +
            `  ✅ t("journal.journal")\n` +
            `  ❌ t("${key}")\n\n` +
            `See AGENTS.md for more information.`,
        );
      }

      // Warn if key doesn't exist (TypeScript should catch this, but just in case)
      // A count key exists only as its plural variants (`key_one`,
      // `key_other`, …), which i18next resolves from `count`.
      const count = params?.count;
      if (
        count === undefined &&
        !i18n.exists(key, { lng: "en" }) &&
        i18n.exists(`${key}_other`, { lng: "en" })
      ) {
        console.error(
          `❌ TRANSLATION ERROR: "${key}" is a plural message; pass { count }.`,
        );
      } else if (
        !i18n.exists(key, {
          lng: "en",
          ...(typeof count === "number" ? { count } : {}),
        })
      ) {
        console.warn(
          `⚠️  Translation key not found: "${key}"\n` +
            `Add this key to the appropriate locale file.`,
        );
      }
    }

    // i18next returns the plain string with interpolation already applied
    // Our locale files are structured as { key: string } where the string value
    // is already extracted from the { message, description } format by the extractMessages function
    // A count or a position reads in the language's own digits and grouping
    // (`۱٬۰۴۴`, `1,044`), while plural selection still reads the number:
    // i18next takes interpolated values from `replace` when it is given
    // (w2/125, w5/1272).
    let replace: TranslationParams | undefined;
    for (const name of NUMERIC_PARAMS) {
      const value = params?.[name];
      if (typeof value === "number" && Number.isFinite(value)) {
        replace ??= { ...params };
        replace[name] = formatNumber(value, true, i18n.language);
      }
    }
    return replace ? i18nT(key, { ...params, replace }) : i18nT(key, params);
  };

  return {
    t,
    i18n,
  };
}
