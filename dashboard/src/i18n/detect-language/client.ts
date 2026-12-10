import Cookies from "js-cookie";
import { SUPPORTED_LANGUAGES, type SupportedLanguage } from "@/i18n/config";
import { getSearchParamOnClient } from "@/common/lib/search-params/client";

function supportedLanguage(
  lang: string | null | undefined,
): SupportedLanguage | undefined {
  if (lang && (SUPPORTED_LANGUAGES as readonly string[]).includes(lang)) {
    return lang as SupportedLanguage;
  }
}

/** Read the user's saved choice independently of the current history entry. */
export function getSavedLanguageOnClient(): SupportedLanguage | undefined {
  try {
    const saved = supportedLanguage(localStorage.getItem("i18nextLng"));
    if (saved) return saved;
  } catch {
    // Browsers can block local storage while still allowing this cookie.
  }
  return supportedLanguage(Cookies.get("i18nextLng"));
}

/** An explicit URL takes precedence on a new visit or reload. */
export function detectLanguageOnClient(): SupportedLanguage {
  return (
    supportedLanguage(getSearchParamOnClient("lang")) ??
    supportedLanguage(Cookies.get("i18nextLng")) ??
    "en"
  );
}
