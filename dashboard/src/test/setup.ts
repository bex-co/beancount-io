import "@testing-library/jest-dom/vitest";
import { afterAll, beforeEach, vi } from "vitest";
import { noteToaster, settleDeferredUnmount } from "./settle-deferred-unmount";
// All of English, as the server has it: a component renders here without the
// page module that registers its feature's English in the browser (w1/m51).
import "@/i18n/english-everywhere";

// Apollo's development build registers every client with its browser devtools,
// and the first client of a file queues a 10 s timer that suggests installing
// them. The timer reads `window`, so a file ending about 10 s after its first
// client had it fire after jsdom was torn down, failing `yarn test` with every
// test green. No test uses the devtools, so the hookup is switched off when a
// file first loads Apollo; a static import here would make every test file pay
// for loading it (apollo-devtools-timer.test.tsx).
vi.mock("@apollo/client", async (importOriginal) => {
  const apollo = await importOriginal<typeof import("@apollo/client")>();
  Object.assign(apollo.ApolloClient.prototype, { connectToDevTools() {} });
  return apollo;
});
// MockedProvider builds its client without going through the mock above.
vi.mock("@apollo/client/testing/react", async (importOriginal) => {
  await import("@apollo/client");
  return importOriginal();
});

// Start's compiler picks an isomorphic function's server or client side, and
// does not run here. Neither side is right for every test, so the function
// answers nothing; a test that needs one mocks the function that calls it.
vi.mock("@tanstack/react-start", () => {
  const isomorphicFn = (): unknown =>
    Object.assign(() => undefined, {
      server: isomorphicFn,
      client: isomorphicFn,
    });
  return { createIsomorphicFn: isomorphicFn };
});

// The real sonner, for a file that does not mock it: settleDeferredUnmount()
// waits for the last toast where a Toaster was shown.
vi.mock("sonner", async (importOriginal) =>
  noteToaster(await importOriginal<typeof import("sonner")>()),
);

// Components that load their code on demand render at once in tests, as they
// do once their chunk has arrived (w1/m51).
beforeEach(async () => {
  const { loadLazyComponents } = await import("@/common/lib/lazy-component");
  await loadLazyComponents();
});

// Mock DOM-specific globals only in DOM environments
if (typeof window !== "undefined") {
  // Radix queues a timer when a dialog or popover unmounts, and sonner when a
  // toast closes; let them fire before the file's jsdom goes away, not after
  // (see the helper).
  afterAll(settleDeferredUnmount);

  // Mock localStorage with proper typing
  const localStorageMock: Storage = {
    getItem: vi.fn(),
    setItem: vi.fn(),
    removeItem: vi.fn(),
    clear: vi.fn(),
    key: vi.fn(),
    length: 0,
  };

  global.localStorage = localStorageMock;

  // Mock ResizeObserver
  global.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };

  // Mock scrollIntoView
  if (typeof Element !== "undefined") {
    Element.prototype.scrollIntoView = vi.fn();
  }
}

// Mock SEO components (metadata-only, no functional impact on tests)
vi.mock("@/common/components/seo/ledger-page-seo", () => ({
  LedgerPageSEO: () => null,
}));

// Mock monaco-editor
vi.mock("monaco-editor", () => ({
  default: {},
  languages: {
    FoldingRangeKind: {
      Region: 1,
    },
  },
  editor: {},
}));

// Global translation mock - returns English translations with parameter replacement
vi.mock("@/common/hooks/use-translations", async () => {
  const { default: en } = await import("@/i18n/locales/en");

  return {
    useTranslations: () => ({
      t: (key: string, params?: Record<string, string | number>) => {
        // Get the translation entry from English translations; a plural key
        // exists only as its variants, chosen from `count` as i18next would.
        const count = params?.count;
        const entry =
          en[key] ??
          (typeof count === "number"
            ? en[`${key}_${new Intl.PluralRules("en").select(count)}`]
            : undefined);

        // Extract message from structured format or use key as fallback
        let text: string;
        if (typeof entry === "object" && entry !== null && "message" in entry) {
          text = (entry as { message: string }).message;
        } else if (typeof entry === "string") {
          text = entry;
        } else {
          text = key;
        }

        // Handle parameter replacement for dynamic strings (single braces)
        if (params) {
          Object.entries(params).forEach(([param, value]) => {
            text = text.replace(
              new RegExp(`\\{${param}\\}`, "g"),
              String(value),
            );
          });
        }
        return text;
      },
      i18n: mockI18n,
    }),
  };
});

// Mock i18n instance
const mockI18n = {
  language: "en",
  changeLanguage: vi.fn((lang: string) => {
    mockI18n.language = lang;
    return Promise.resolve();
  }),
  // Real i18next exposes this, and the app reads it for the document's and
  // Radix's reading direction. Persian is the only right-to-left locale here.
  dir: (lng?: string) => ((lng ?? mockI18n.language) === "fa" ? "rtl" : "ltr"),
  on: vi.fn(),
  off: vi.fn(),
  options: {
    supportedLngs: [
      "en",
      "zh",
      "es",
      "fr",
      "de",
      "pt",
      "ru",
      "nl",
      "bg",
      "ca",
      "fa",
      "sk",
      "uk",
    ],
  },
};

// Mock the i18n module
vi.mock("@/i18n", () => ({
  default: mockI18n,
  SUPPORTED_LANGUAGES: [
    "en",
    "zh",
    "es",
    "fr",
    "de",
    "pt",
    "ru",
    "nl",
    "bg",
    "ca",
    "fa",
    "sk",
    "uk",
  ],
  LANGUAGE_NAMES: {
    en: "English",
    zh: "中文",
    es: "Español",
    fr: "Français",
    de: "Deutsch",
    pt: "Português",
    ru: "Русский",
    nl: "Nederlands",
    bg: "Български",
    ca: "Català",
    fa: "فارسی",
    sk: "Slovenčina",
    uk: "Українська",
  },
}));

// Mock react-i18next for components using useTranslation
vi.mock("react-i18next", async () => {
  const { default: en } = await import("@/i18n/locales/en");

  return {
    useTranslation: () => ({
      t: (key: string, params?: Record<string, string | number>) => {
        // Get the translation entry from English translations
        const entry = en[key];

        // Extract message from structured format or use key as fallback
        let text: string;
        if (typeof entry === "object" && entry !== null && "message" in entry) {
          text = (entry as { message: string }).message;
        } else if (typeof entry === "string") {
          text = entry;
        } else {
          text = key;
        }

        // Handle parameter replacement for dynamic strings (single braces)
        if (params) {
          Object.entries(params).forEach(([param, value]) => {
            text = text.replace(
              new RegExp(`\\{${param}\\}`, "g"),
              String(value),
            );
          });
        }
        return text;
      },
      i18n: mockI18n,
    }),
    Trans: ({ children }: { children: React.ReactNode }) => children,
    I18nextProvider: ({ children }: { children: React.ReactNode }) => children,
    initReactI18next: {
      type: "3rdParty",
      init: vi.fn(),
    },
  };
});
