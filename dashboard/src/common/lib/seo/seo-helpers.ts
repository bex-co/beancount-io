import type { i18n } from "i18next";
import { getOgLocale } from "./locale-map";
import { NOINDEX_ROBOTS_CONTENT } from "./indexability";
import { SOCIAL_IMAGE } from "./social-image";

interface SEOMetadata {
  title: string;
  description: string;
}

interface SEOOptions {
  /**
   * Optional custom description that overrides the i18n description
   * Useful for dynamic content like ledger descriptions
   */
  customDescription?: string | null;
}

/**
 * Get SEO metadata (title and description) from i18n keys
 * @param titleKey - Full translation key for the title (e.g., "common.seo.login.title")
 * @param descriptionKey - Full translation key for the description (e.g., "common.seo.login.description")
 * @param params - Optional parameters for interpolation (e.g., { ledgerName: "My Ledger" })
 * @param options - Optional SEO configuration
 * @returns SEO metadata object with title and description
 */
export function getSEOMetadata(
  i18n: i18n,
  titleKey: string,
  descriptionKey: string,
  params?: Record<string, string>,
  options?: SEOOptions,
): SEOMetadata {
  const title = params ? i18n.t(titleKey, params) : i18n.t(titleKey);

  // Use custom description if provided, otherwise fall back to i18n
  let description: string;
  if (options?.customDescription) {
    description = options.customDescription;
  } else {
    description = params
      ? i18n.t(descriptionKey, params)
      : i18n.t(descriptionKey);
  }

  return {
    title: title,
    description,
  };
}

interface HeadMetaOptions {
  /**
   * Explicit language code (e.g. "en", "de") to use for og:locale resolution.
   * If not provided, falls back to the provided request-scoped instance.
   * For SSR, pass the request-scoped language from I18nextProvider.
   */
  language?: string;
  /**
   * When true, emit robots noindex (see `./indexability.ts` policy).
   * Default false — public ledger overview / user profile stay indexable.
   */
  noIndex?: boolean;
  /** Include the Open Graph and Twitter preview fields for a shareable page. */
  socialPreview?: boolean;
}

/**
 * Create head meta configuration for TanStack Router
 * @param metadata - SEO metadata with title and description
 * @param options - Optional configuration allowing an explicit language and noIndex
 * @returns Head configuration object for route's head property
 */
export function createHeadMeta(
  i18n: i18n,
  metadata: SEOMetadata,
  options?: HeadMetaOptions,
) {
  // Use explicit language if provided, otherwise use the provided instance
  const resolvedLanguage = options?.language ?? i18n.language;
  const ogLocale = getOgLocale(resolvedLanguage);

  const meta: Array<Record<string, string>> = [
    {
      title: metadata.title,
    },
    {
      name: "description",
      content: metadata.description,
    },
    {
      property: "og:locale",
      content: ogLocale,
    },
  ];

  if (options?.noIndex) {
    meta.push({
      name: "robots",
      content: NOINDEX_ROBOTS_CONTENT,
    });
  }

  if (options?.socialPreview) {
    const { title, description } = metadata;
    meta.push(
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:image", content: SOCIAL_IMAGE.url },
      { property: "og:image:type", content: SOCIAL_IMAGE.type },
      { property: "og:image:width", content: SOCIAL_IMAGE.width },
      { property: "og:image:height", content: SOCIAL_IMAGE.height },
      { property: "og:image:alt", content: SOCIAL_IMAGE.alt },
      { name: "twitter:card", content: SOCIAL_IMAGE.card },
      { name: "twitter:title", content: title },
      { name: "twitter:description", content: description },
      { name: "twitter:image", content: SOCIAL_IMAGE.url },
      { name: "twitter:image:alt", content: SOCIAL_IMAGE.alt },
    );
  }

  return { meta };
}

/** Add noindex to routes that have no dedicated translated SEO metadata. */
export function createNoIndexHead() {
  return {
    meta: [{ name: "robots", content: NOINDEX_ROBOTS_CONTENT }],
  };
}

export { NOINDEX_ROBOTS_CONTENT } from "./indexability";
