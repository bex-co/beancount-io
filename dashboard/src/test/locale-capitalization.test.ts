import { describe, expect, it } from "vitest";
import ca from "@/i18n/locales/ca";
import de from "@/i18n/locales/de";
import en from "@/i18n/locales/en";
import es from "@/i18n/locales/es";
import fr from "@/i18n/locales/fr";
import nl from "@/i18n/locales/nl";
import pt from "@/i18n/locales/pt";
import sk from "@/i18n/locales/sk";
import {
  KEY_NAMES,
  offenderLines,
  PRODUCT_NAMES,
  untranslatedAgainstEnglish,
} from "./locale-scan";

/**
 * Each language capitalizes its own way, not in English Title Case (w5/m16).
 * Spanish Bank Sync read "Cuentas conectadas" above "¿Por Qué Conectar Tu
 * Banco?", French Income Statement's tab said "Compte de Résultat" over the
 * heading "Compte de résultat", and German said "Jetzt Starten" and "Bank
 * Verbinden": copied capitals that read as unedited machine output.
 *
 * - Spanish, Portuguese, French, Catalan, Dutch and Slovak capitalize the
 *   first word of a heading, label or sentence and proper names only.
 * - German capitalizes nouns (nominalized verbs included: "beim Laden") and
 *   the formal _Sie/Ihr_, never a verb, participle, adjective or adverb.
 */

/**
 * Names that keep their capitals in every language: the brands and keys the
 * stray-English scan allows, plus product and plan names, the Git term the
 * Dutch catalog keeps (see `IDENTICAL_BY_DESIGN`) and the declined forms
 * Slovak writes (`Beancountu`, `Gitu`, `Telegrame`).
 */
const PROPER_NAMES = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:${[
    "Beancount Mobile",
    "Beancount Dashboard",
    "Open Ledger",
    "Pull Request",
    "(?:Beancount|Git|Telegram)\\p{Ll}{0,2}",
    "Premium",
    "Markdown",
    ...PRODUCT_NAMES,
    ...KEY_NAMES,
  ].join("|")})(?![\\p{L}\\p{N}])`,
  "gu",
);

/**
 * Keys whose later capital is the name of a page, written as the sidebar
 * spells it ("Abrir {file} en Archivos"). Proper names of the product's own
 * pages keep their capital the way "Facturación" or "Configuración" do in
 * longer hints.
 */
const NAMES_A_PAGE = new Set(["journal.openDocumentInFiles"]);

/** French and Catalan elision: the capital of `l'Importation` is the `I`. */
const ELISION = /^(?:[dlnsjmtc]|qu)['’]/iu;
/** A run that starts a new heading inside one message: `A · B`, `A / B`. */
const SEPARATOR = /^[-–—/·]$/u;
/** A quoted label is its own heading: `Pulsa «Guardar»`. */
const OPENING_QUOTE = /^["“„«‘'‹]/u;
/** A sentence or a label ends here, so the next word may open with a capital. */
const SEGMENT_END = /[.!?…:]$/u;

/**
 * The message split into the runs that each start with a capital of their
 * own: sentences, the halves of `A / B` and `A · B`, quoted labels. A
 * `{placeholder}` or proper name stays in its run as `_`, a word too short to
 * judge, so it can still be a run's first word.
 */
function segments(message: string): string[][] {
  const runs: string[][] = [];
  let run: string[] = [];
  const tokens = message
    .replace(/\{[^}]*\}/gu, "_")
    .replace(PROPER_NAMES, "_")
    .split(/\s+/u);
  for (const token of tokens) {
    if (!token) continue;
    const startsRun = SEPARATOR.test(token) || OPENING_QUOTE.test(token);
    if (startsRun && run.length) {
      runs.push(run);
      run = [];
    }
    if (/[\p{L}_]/u.test(token)) run.push(token);
    if (SEGMENT_END.test(token) && run.length) {
      runs.push(run);
      run = [];
    }
  }
  if (run.length) runs.push(run);
  return runs;
}

/** A token's letters, apostrophes kept (`Funktioniert's`, `l'Importation`). */
const bareWord = (token: string) =>
  token.replace(/^[^\p{L}]+|[^\p{L}'’]+$/gu, "").replace(/’/gu, "'");

/** The word as its letters, or null when its capital proves nothing. */
function judgedWord(token: string): string | null {
  const word = bareWord(token).replace(ELISION, "");
  const head = word.split("-")[0];
  if ((word.match(/\p{L}/gu) ?? []).length < 4) return null;
  // Numbers, account paths (`Assets:Bank`), acronyms (`SSH-sleutel`) and
  // camel-cased names (`WebP`, `iPhone`, `GitHub`).
  if (/[\p{N}:]/u.test(token)) return null;
  if (head.length > 1 && head === head.toUpperCase()) return null;
  if (/\p{Ll}\p{Lu}/u.test(word)) return null;
  return word;
}

/** A heading, button or label: Title Case in English, never a sentence. */
const SHORT_RUN = 4;

/**
 * The words of a run that copy English Title Case, or an empty array. A run
 * counts when every word of four or more letters after its first starts with
 * a capital: "Optimiza Tu Flujo de Trabajo Contable", or "Actividad Reciente"
 * in a run of up to four words. A longer run with a single capital is a
 * sentence naming a page or setting ("Cancela una en Facturación"). Shorter
 * words prove nothing either way (`Nombre (A–Z)`, `de`, `vs`).
 */
function englishTitleCase(message: string): string[] {
  return segments(message).flatMap((run) => {
    const later = run
      .slice(1)
      .map(judgedWord)
      .filter((word) => word !== null);
    const titled =
      later.length > 1 || (later.length === 1 && run.length <= SHORT_RUN);
    return titled && later.every((word) => /^\p{Lu}/u.test(word)) ? later : [];
  });
}

/**
 * Verbs, participles, adjectives and adverbs German catalogs used to
 * capitalize after English sources (w5/m16/t004), lower-cased.
 */
const GERMAN_NON_NOUNS = new Set([
  "abgelaufen",
  "abgeschlossen",
  "anzeigen",
  "ausgewählt",
  "erforderlich",
  "erstellen",
  "fehlgeschlagen",
  "festlegen",
  "funktioniert's",
  "gespeichert",
  "getrennt",
  "gültig",
  "hochladen",
  "neu",
  "optional",
  "starten",
  "trennen",
  "übermittelt",
  "verbinden",
  "verbunden",
  "verifizieren",
  "verlassen",
  "zuerst",
  "zurücksetzen",
]);

/** After these a verb is a noun and keeps its capital: "beim Verlassen". */
const GERMAN_NOMINALIZERS = new Set([
  ...["zum", "beim", "vom", "im", "ins", "ans", "aufs", "fürs"],
  ...["das", "dem", "des", "ohne"],
]);

/**
 * The capitalized verbs, participles, adjectives and adverbs of a German
 * message, or an empty array. Nouns, nominalized verbs and _Sie/Ihr_ pass.
 */
function capitalizedGermanNonNouns(message: string): string[] {
  return segments(message).flatMap((run) => {
    const words = run.map(bareWord);
    return words.filter(
      (word, index) =>
        index > 0 &&
        /^\p{Lu}/u.test(word) &&
        GERMAN_NON_NOUNS.has(word.toLowerCase()) &&
        !GERMAN_NOMINALIZERS.has(words[index - 1].toLowerCase()),
    );
  });
}

/** The sentence-case locales and German, each with its catalog and check. */
const CHECKED = {
  ca: { catalog: ca, check: englishTitleCase },
  es: { catalog: es, check: englishTitleCase },
  fr: { catalog: fr, check: englishTitleCase },
  nl: { catalog: nl, check: englishTitleCase },
  pt: { catalog: pt, check: englishTitleCase },
  sk: { catalog: sk, check: englishTitleCase },
  de: { catalog: de, check: capitalizedGermanNonNouns },
};

/**
 * One line per offending message, naming the locale, the key, the message
 * and the words to lower-case, so a translator can act on the failure alone.
 */
function capitalizationOffenders(
  locale: keyof typeof CHECKED,
  messages: Readonly<Record<string, string>>,
  english: Readonly<Record<string, string>> = en,
): string[] {
  const offenders = untranslatedAgainstEnglish(
    messages,
    english,
    CHECKED[locale].check,
    (key) => NAMES_A_PAGE.has(key),
  );
  return offenderLines(locale, offenders);
}

describe("each locale capitalizes the way its language does", () => {
  it.each(Object.entries(CHECKED))(
    "%s copies no English capitals",
    (locale, { catalog }) => {
      expect(Object.keys(catalog).length).toBeGreaterThan(1000);
      expect(
        capitalizationOffenders(locale as keyof typeof CHECKED, catalog),
      ).toEqual([]);
    },
  );
});

describe("report list and chart messages", () => {
  const sections = ["assets", "liabilities", "equity", "income", "expenses"];
  const activities = ["operating", "investing", "financing"];
  const messages = [
    ...[...sections, ...activities].flatMap((section) => [
      `page.reports.${section}ListTitle`,
      `page.reports.${section}ListDescription`,
    ]),
    ...sections.map(
      (section) => `page.trialBalance.${section}HierarchyDescription`,
    ),
  ];

  it("retires the templates that interpolated a capitalized section name", () => {
    for (const key of [
      "page.reports.hierarchyListTitle",
      "page.reports.hierarchyListDescription",
      "page.reports.hierarchyVisualizationDescription",
    ]) {
      expect(Object.keys(en)).not.toContain(key);
    }
  });

  it.each(Object.entries(CHECKED))(
    "%s writes complete report phrases with the language's capitalization",
    (locale, { catalog }) => {
      const dictionary: Readonly<Record<string, string>> = catalog;
      for (const key of messages) {
        const message = dictionary[key];
        expect(message, key).toBeDefined();
        expect(message, key).not.toContain("{sectionName}");
        const capitals =
          locale === "de"
            ? capitalizedGermanNonNouns(message)
            : segments(message).flatMap((run) =>
                run
                  .slice(1)
                  .map(judgedWord)
                  .filter((word) => word && /^\p{Lu}/u.test(word)),
              );
        expect(capitals, `${locale}/${key}: ${message}`).toEqual([]);
      }
    },
  );
});

describe("englishTitleCase", () => {
  it.each([
    ["Optimiza Tu Flujo de Trabajo Contable", ["Flujo", "Trabajo", "Contable"]],
    // Romance Title Case keeps short words lower: only the floor of four
    // letters keeps `de` and `por` from hiding it.
    ["Conteo de Entradas por Tipo", ["Entradas", "Tipo"]],
    ["Actividad Reciente", ["Reciente"]],
    ["Toon Meer", ["Meer"]],
    ["Descripción (Opcional)", ["Opcional"]],
    ["Compte de Résultat - {ledgerName}", ["Résultat"]],
    ["{count} Válidas", ["Válidas"]],
    ["Commencer l'Importation", ["Importation"]],
    ["✓ Conectado Exitosamente", ["Exitosamente"]],
  ])("flags %j", (message, words) => {
    expect(englishTitleCase(message)).toEqual(words);
  });

  it.each([
    "Optimiza tu flujo de trabajo contable",
    "¿Por qué conectar tu banco?",
    "Compte de résultat - {ledgerName}",
    "{count} válidas",
    "Commencer l'importation",
    // Proper names, acronyms, camel-cased names and notation
    "¿Permitir Beancount Mobile?",
    "Prihlásiť sa do Beancountu",
    "Eliminar clave SSH",
    "Nieuwe SSH-sleutel",
    "Admite PDF, PNG, JPG, JPEG, WebP — máx. 5MB",
    "Cuenta (e.g., Assets:Bank:Checking)",
    "Pull Request #{prNumber} - {ledgerName}",
    "Nombre (A–Z)",
    // Each run opens with its own capital
    "Entradas: {entries} · Tipos: {types}",
    "Imprimer / Enregistrer en PDF",
    "Pulsa «Guardar»",
    'Druk op Enter om "{value}" te gebruiken',
    // A sentence naming a page or setting
    "Estás pagando dos veces. Cancela una en Facturación o en tu iPhone.",
  ])("passes %j", (message) => {
    expect(englishTitleCase(message)).toEqual([]);
  });
});

describe("capitalizedGermanNonNouns", () => {
  it.each([
    ["Bank Verbinden", ["Verbinden"]],
    ["Warum Ihre Bank Verbinden?", ["Verbinden"]],
    ["So Funktioniert's", ["Funktioniert's"]],
    ["Keine Banken Verbunden", ["Verbunden"]],
    ["Beschreibung (Optional)", ["Optional"]],
  ])("flags %j", (message, words) => {
    expect(capitalizedGermanNonNouns(message)).toEqual(words);
  });

  it.each([
    "Bank verbinden",
    "Keine Banken verbunden",
    // Nouns and the formal address keep their capitals
    "Erstellen Sie Ihr Konto",
    "Datenschutz zuerst",
    "Intelligenter Import",
    // Nominalized verbs are nouns
    "Fehler beim Verlassen des Hauptbuchs",
    "Keine Daten zum Anzeigen",
    // A new sentence or heading opens with a capital
    "Bank getrennt. Verbinden Sie sie erneut.",
    "Anmelden / Registrieren",
  ])("passes %j", (message) => {
    expect(capitalizedGermanNonNouns(message)).toEqual([]);
  });
});

describe("capitalizationOffenders", () => {
  it("names the locale, key, message and words to lower-case", () => {
    const english = {
      "a.title": "Recent Activity",
      "journal.openDocumentInFiles": "Open {file} in Files",
    };
    expect(
      capitalizationOffenders(
        "es",
        {
          "a.title": "Actividad Reciente",
          // Names the Files page, as the sidebar spells it.
          "journal.openDocumentInFiles": "Abrir {file} en Archivos",
        },
        english,
      ),
    ).toEqual(["es/a.title: Actividad Reciente -> Reciente"]);
    expect(
      capitalizationOffenders("de", { "a.title": "Bank Verbinden" }, english),
    ).toEqual(["de/a.title: Bank Verbinden -> Verbinden"]);
  });
});
