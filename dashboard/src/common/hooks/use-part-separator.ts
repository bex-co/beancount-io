import { useTranslation } from "react-i18next";
import { partSeparator } from "@/common/lib/format/part-separator";

/**
 * What joins the parts of one line in the app language: "، " in Persian,
 * whose zero `۰` a middle dot beside its digits read as, and " · " in the
 * other languages (`partSeparator`, w23-routine/391). Reads the language from
 * i18next itself, as `useDateLocale` does, so it re-renders on a language
 * change and needs nothing from `useTranslations`.
 */
export function usePartSeparator(): string {
  const { i18n } = useTranslation();
  return partSeparator(i18n.language);
}
