import { describe, expect, it } from "vitest";
import * as locales from "@/i18n/locales";
import { IDENTICAL_BY_DESIGN } from "./locale-scan";

/**
 * Each language names a ledger one way. German says "Hauptbuch" and Chinese
 * "账本" across the dashboard, yet the plan-limit message read "Ledger-Limit
 * … weitere Ledger" and "分类账" beside them (w0/050), and German's star toasts
 * said "Ledger" too. A second word for the product's central object reads as
 * a second thing.
 */

const ALL = locales as unknown as Record<string, Record<string, string>>;

/** The word each language must not use for a ledger, beside the one it does. */
const AVOIDED: Record<string, { term: RegExp; use: string }> = {
  // "Ledger" as a word or in a compound ("Ledger-Limit", "Star-Ledger").
  de: { term: /(?<![A-Za-z])Ledger(?![a-z])/, use: "Hauptbuch" },
  zh: { term: /分类账/, use: "账本" },
};

describe("one word for a ledger per language", () => {
  it.each(Object.entries(AVOIDED))("%s", (locale, { term, use }) => {
    const offenders = Object.entries(ALL[locale] ?? {})
      // A proper name such as "Open Ledger" is allowlisted as identical.
      .filter(([key]) => !(`${locale}/${key}` in IDENTICAL_BY_DESIGN))
      .filter(([, message]) => term.test(message))
      .map(([key, message]) => `${key}: ${message} (use "${use}")`);
    expect(offenders).toEqual([]);
  });

  it("has the catalogs it checks", () => {
    for (const locale of Object.keys(AVOIDED)) {
      expect(Object.keys(ALL[locale] ?? {}).length).toBeGreaterThan(1000);
    }
  });
});

/**
 * Beancount's `*` flag marks a cleared transaction: confirmed, not erased.
 * Fourteen catalogs once read "Cleared" as clear = erase ("Gelöscht",
 * "Effacé", "Borrado", "삭제됨", "已清除") beside every such entry (w5/1222).
 */
const ERASED: Record<string, RegExp> = {
  bg: /изчист/i,
  ca: /esborra/i,
  de: /lösch/i,
  es: /borra/i,
  fa: /پاک/,
  fr: /effac/i,
  ja: /クリア/,
  ko: /삭제/,
  nl: /gewist/i,
  pt: /limp/i,
  ru: /очи[сщ]/i,
  sk: /vymaz/i,
  uk: /очищ/i,
  zh: /清除/,
};

describe("cleared names a confirmed transaction", () => {
  it.each(Object.entries(ERASED))(
    "never an erased one in %s",
    (locale, erased) => {
      for (const key of [
        "journal.clearedStatus",
        "journal.clearedTransactions",
      ]) {
        expect(ALL[locale]?.[key], key).toMatch(/\S/);
        expect(ALL[locale]?.[key], key).not.toMatch(erased);
      }
    },
  );

  it.each(Object.entries(locales))(
    "puts the visible word inside the filter's name in %s",
    (_language, labels) => {
      // The Status filter shows the status word and is named by its tooltip;
      // the word's stem, without an inflected ending, must be in that name.
      // Russian print may spell ё as е ("Проведена", "Проведённые").
      const fold = (text: string) => text.toLowerCase().replaceAll("ё", "е");
      const word = fold(labels["journal.clearedStatus"]);
      const stem = word.slice(0, Math.max(2, word.length - 2));
      expect(fold(labels["journal.clearedTransactions"])).toContain(stem);
    },
  );
});

it("uses Saldenbilanz across the German trial balance surfaces", () => {
  const german = locales.de;
  for (const key of [
    "common.trialBalance",
    "page.trialBalance.overviewTitle",
    "common.relatedLinks.trialBalance",
    "common.pageDescription.trialBalance",
    "seo.ledgerTrialBalance.title",
    "seo.ledgerTrialBalance.description",
  ] as const) {
    expect(german[key], key).toContain("Saldenbilanz");
  }
});

describe("actions column labels (w5/1164)", () => {
  it.each(Object.entries(locales))(
    "names row actions in %s",
    (language, labels) => {
      // Japanese already uses an appropriate synonym in non-import tables.
      const actions =
        language === "ja" ? "アクション" : labels["importer.preview.actions"];
      expect(actions).toBeTruthy();
      expect(labels["common.actions"]).toBe(actions);
    },
  );
});

/**
 * A page has one name wherever it is named: its sidebar link and heading, the
 * Related Pages links that lead to it, and its browser tab. Japanese called the
 * Journal "ジャーナル" in the sidebar but "仕訳帳" in the tab and the links, and
 * Russian gave Trial Balance two different accounting terms (w5/1139,
 * w5/1279).
 */
function expectPageTitle(language: string, title: string, heading: string) {
  // A sentence-case title can lowercase the first letter after another word.
  const sentenceCase =
    heading.charAt(0).toLocaleLowerCase(language) + heading.slice(1);
  expect(
    title.includes(heading) || title.includes(sentenceCase),
    `"${title}" names "${heading}"`,
  ).toBe(true);
}

describe.each([
  ["overview", "common.overview", "ledgerOverview"],
  ["journal", "journal.journal", "ledgerJournal"],
  ["incomeStatement", "common.incomeStatement", "ledgerIncomeStatement"],
  ["balanceSheet", "common.balanceSheet", "ledgerBalanceSheet"],
  ["cashFlow", "common.cashFlow", "ledgerCashFlow"],
  ["trialBalance", "common.trialBalance", "ledgerTrialBalance"],
  ["holdings", "page.holdings.holdings", "ledgerHoldings"],
  ["statistics", "page.statistics.statistics", "ledgerStatistics"],
  ["query", "page.bql.query", "ledgerQuery"],
  ["commodities", "page.commodities.commodities", "ledgerCommodities"],
  ["documents", "page.documents.documents", "ledgerDocuments"],
  ["events", "page.events.events", "ledgerEvents"],
  ["errors", "page.errors.errors", "ledgerErrors"],
  ["files", "ledgerEditor.files", "ledgerFiles"],
] as const)("%s terminology", (page, headingKey, metadata) => {
  it.each(Object.entries(locales))(
    "is consistent in %s",
    (language, labels) => {
      const heading = labels[headingKey];
      expect(heading).toBeTruthy();
      expect(labels[`common.relatedLinks.${page}`]).toBe(heading);
      expectPageTitle(language, labels[`seo.${metadata}.title`], heading);
    },
  );
});

describe.each([
  ["accounts", "page.accounts.accounts", "seo.ledgerAccounts.title"],
  ["receipt", "receipt.page.title", "seo.ledgerReceipt.title"],
  ["connected accounts", "plaid.pageTitle", "seo.plaidSettings.title"],
  ["smart import", "page.importer.title", "seo.ledgerImport.title"],
] as const)("%s browser title", (_page, headingKey, titleKey) => {
  it.each(Object.entries(locales))(
    "includes the page heading in %s",
    (language, labels) => {
      const heading = labels[headingKey];
      expect(heading).toBeTruthy();
      expectPageTitle(language, labels[titleKey], heading);
    },
  );
});

it.each(Object.entries(locales))(
  "uses the same page name in the import navigation and headings in %s",
  (_language, labels) => {
    expect(labels["common.uploadReceipt"]).toBe(labels["receipt.page.title"]);
    expect(labels["common.smartImport"]).toBe(labels["page.importer.title"]);
  },
);

/**
 * The ledger's sidebar landmark is named for the ledger. Russian and Ukrainian
 * named it "Журнал", so a screen reader announced "Журнал, navigation" and then
 * the Journal link inside it with the same word (w5/1279).
 */
it.each(Object.entries(locales))(
  "names the ledger landmark apart from the Journal in %s",
  (_language, labels) => {
    expect(labels["common.ledgerNavigation"]).toBeTruthy();
    expect(labels["common.ledgerNavigation"]).not.toBe(
      labels["journal.journal"],
    );
  },
);

it.each(["bg", "ru"] as const)(
  "distinguishes the Holdings page from the Assets root in %s",
  (language) => {
    expect(locales[language]["page.holdings.holdings"]).not.toBe(
      locales[language]["common.assets"],
    );
  },
);

describe("Catalan ledger pages name their own content", () => {
  it.each([
    ["page.holdings.holdings", /^Participacions$/],
    ["page.holdings.holdingsByCostCurrency", /moneda de cost/i],
    ["page.holdings.holdingsByCurrency", /per moneda$/i],
    ["page.holdings.queryResult", /^Resultat de la consulta$/],
    ["page.holdings.rowCount_one", /^\{count\} fila$/],
    ["page.holdings.unknownResultType", /tipus de resultat desconegut/i],
    ["page.statistics.statistics", /^Estadístiques$/],
    ["page.statistics.lastEntryDate", /data.*últim.*assentament/i],
    ["page.statistics.percentage", /^Percentatge$/],
    ["page.statistics.noDataAvailableForQuery", /dades disponibles/i],
    [
      "page.statistics.loadingEntryStatistics",
      /carregant.*estadístiques d'entrades/i,
    ],
    [
      "page.statistics.loadingQueryResults",
      /carregant.*resultats de la consulta/i,
    ],
    [
      "page.statistics.failedToLoadEntriesStatistics",
      /carregar.*estadístiques d'entrades/i,
    ],
    ["page.statistics.failedToLoadPostingsData", /carregar.*registres/i],
    ["page.commodities.failedToLoadCommodities", /carregar.*monedes/i],
    ["page.documents.noDocumentsFound", /cap document/i],
    ["page.errors.noErrorsFound", /no s'han trobat errors/i],
    ["page.errors.unknownFile", /^Fitxer desconegut$/],
    ["page.bql.queryResult", /^Resultat de la consulta$/],
    ["page.bql.unknownResultType", /tipus de resultat desconegut/i],
    ["ledgerEditor.uploadFiles", /^Pujar fitxers$/],
  ] as const)("%s matches its English concept", (key, pattern) => {
    expect(locales.ca[key]).toMatch(pattern);
  });
});
