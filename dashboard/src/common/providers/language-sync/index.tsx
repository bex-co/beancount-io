import { useEffect } from "react";
import { useRouter, ClientOnly } from "@tanstack/react-router";
import { SUPPORTED_LANGUAGES, type SupportedLanguage } from "@/i18n";
import { useLocalization } from "@/i18n/context";
import { getSavedLanguageOnClient } from "@/i18n/detect-language/client";
import { persistLanguage } from "@/i18n/funcs";
import { syncLanguageInUrl } from "@/i18n/sync-language-search-param";
import { useChangeLanguage } from "@/common/hooks/use-change-language";

function getUrlLanguage(search: string): SupportedLanguage | undefined {
  const lang = new URLSearchParams(search).get("lang");
  if (lang && (SUPPORTED_LANGUAGES as readonly string[]).includes(lang)) {
    return lang as SupportedLanguage;
  }
}

const LanguageSyncImpl = () => {
  const { history } = useRouter();
  const localization = useLocalization();
  const { i18n } = localization;
  const { changeLanguage } = useChangeLanguage();

  useEffect(() => {
    let active = true;

    function applyUrlLanguage(lang: SupportedLanguage) {
      if (i18n.language !== lang) {
        void changeLanguage(lang);
      } else {
        persistLanguage(lang);
      }
    }

    function restoreSavedLanguage(urlLanguage: SupportedLanguage) {
      const saved = getSavedLanguageOnClient();
      if (!saved) return false;

      const entry = history.location;
      const updateUrl = () => {
        if (active && history.location === entry && saved !== urlLanguage) {
          syncLanguageInUrl(saved);
        }
      };
      if (i18n.language === saved) {
        updateUrl();
      } else {
        void localization
          .changeLanguage(saved)
          .then((changed) => {
            if (changed) updateUrl();
          })
          .catch(() => undefined);
      }
      return true;
    }

    const initialLanguage = getUrlLanguage(history.location.search);
    if (initialLanguage) {
      const navigation = window.performance.getEntriesByType?.(
        "navigation",
      )[0] as PerformanceNavigationTiming | undefined;
      if (
        navigation?.type !== "back_forward" ||
        !restoreSavedLanguage(initialLanguage)
      ) {
        applyUrlLanguage(initialLanguage);
      }
    }

    const unsubscribe = history.subscribe(({ location, action }) => {
      const lang = getUrlLanguage(location.search);
      if (!lang) return;
      if (action.type === "PUSH") {
        applyUrlLanguage(lang);
        return;
      }
      if (i18n.language === lang) return;
      if (action.type === "REPLACE") {
        applyUrlLanguage(lang);
        return;
      }

      // Let the router finish notifying subscribers before replacing the
      // traversed entry in place. A blocked pop can leave the browser and
      // router briefly pointing at different entries.
      queueMicrotask(() => {
        const { pathname, search, hash } = window.location;
        if (
          history.location === location &&
          location.href === pathname + search + hash
        ) {
          syncLanguageInUrl(i18n.language as SupportedLanguage);
        }
      });
    });

    function restoreCachedPage(event: PageTransitionEvent) {
      if (!event.persisted) return;
      const lang = getUrlLanguage(history.location.search);
      if (lang) restoreSavedLanguage(lang);
    }
    window.addEventListener("pageshow", restoreCachedPage);
    return () => {
      active = false;
      unsubscribe();
      window.removeEventListener("pageshow", restoreCachedPage);
    };
  }, [history, i18n, localization, changeLanguage]);

  // Sync document.documentElement.lang whenever i18n language changes
  useEffect(() => {
    const update = (lng: string) => {
      document.documentElement.lang = lng;
    };
    update(i18n.language);
    i18n.on("languageChanged", update);
    return () => {
      i18n.off("languageChanged", update);
    };
  }, [i18n]);

  return null;
};

export const LanguageSync = () => (
  <ClientOnly>
    <LanguageSyncImpl />
  </ClientOnly>
);
