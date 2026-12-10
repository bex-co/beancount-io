import { describe, expect, it } from "vitest";
import type { SupportedLanguage } from "@/i18n/config";
import bg from "@/i18n/locales/bg";
import ca from "@/i18n/locales/ca";
import de from "@/i18n/locales/de";
import es from "@/i18n/locales/es";
import nl from "@/i18n/locales/nl";
import pt from "@/i18n/locales/pt";
import ru from "@/i18n/locales/ru";
import sk from "@/i18n/locales/sk";
import uk from "@/i18n/locales/uk";
import zh from "@/i18n/locales/zh";

/**
 * One form of address per locale (w5/m14), as in the native app (w21/012).
 * German Accounts said "Negative Salden sind Ihre Schulden" above "… füge eine
 * close-Direktive … hinzu", and Dutch and Catalan mixed the same way on one
 * page, which reads as unedited machine output.
 *
 * - German *Sie*, Dutch *je*, Spanish *tú*: the native app's choices.
 * - Catalan *vós*: the majority of the catalog's forms when it was unified
 *   (about 296 messages against 146 in *tu*) and the convention TERMCAT and
 *   the IEC describe for software addressing its user.
 * - Chinese 你, never 您.
 * - Slovak vy, Ukrainian ви, Bulgarian вие, Russian вы, Portuguese você.
 *
 * Each pattern names the other register's pronouns and the verb forms these
 * catalogs used in it, so a new string in the wrong register fails here.
 */

/** Whole words: `\b` is ASCII-only, so it cannot bound `Öffne` or `añade`. */
const words = (...alternatives: string[]) =>
  new RegExp(
    `(?<![\\p{L}\\p{N}_'’·-])(?:${alternatives.join("|")})(?![\\p{L}\\p{N}_])`,
    "u",
  );

/** `du` matches "du" and "Du": mid-sentence or opening one. */
const anyCase = (...list: string[]) =>
  list.map((w) => `[${w[0].toUpperCase()}${w[0]}]${w.slice(1)}`).join("|");

/**
 * Catalan commands (buttons, menu items, placeholders) read "Torna-ho a
 * provar", "Crea el vostre compte" under the *vós* convention too: the verb
 * describes the command. So a *tu* imperative counts only inside a sentence
 * addressed to the reader, at the start of a clause; the third person ("Shift+
 * Enter afegeix una línia", "Comença avui") is why the verbs are listed rather
 * than matched by ending.
 */
const CATALAN_TU_ANYWHERE = [
  words(
    anyCase("teu", "teva", "teus", "teves", "tu", "et", "ets", "pots", "vols"),
    anyCase("has", "estàs", "tens", "saps"),
    "\\p{L}+ràs|vulguis|puguis|estiguis|tinguis|siguis|facis|diguis|hagis|vegis",
  ),
  /(?<![\p{L}\p{N}_])[Tt]['’](?=\p{L})/u, // t'enviarem
  /(?<=\p{L})(?:-te|['’]t)(?![\p{L}\p{N}_·])/u, // connectar-te, desplaça't
];
/** A sentence: a full stop, question or exclamation mark, not an ellipsis. */
const SENTENCE = /(?<!\.)[.!?](?:\s|$)/u;
const CATALAN_TU_IMPERATIVE = [
  // Torna-ho, Gestiona'l
  words(
    "\\p{L}+(?:a|eix)(?:-(?:ho|lo|la|los|les|ne|hi)|['’](?:l|ls|n|ns|hi|ho))",
  ),
  new RegExp(
    `(?:^|(?<=[.!?:;,—]\\s))(?:${anyCase(
      ...["torna", "afegeix", "introdueix", "comprova", "revisa", "utilitza"],
      ...["selecciona", "inicia", "esborra", "actualitza", "consulta"],
      ...["connecta", "gestiona", "segueix", "explora", "descobreix", "troba"],
      ...["cerca", "puja", "arrossega", "fes", "obre", "paga", "estalvia"],
      ...["registra", "personalitza", "limita", "copia", "elimina", "escriu"],
      ...["desa", "prova", "tria", "conserves", "passes", "segueixes"],
    )})(?![\\p{L}\\p{N}_·])`,
    "u",
  ),
];

const BULGARIAN_INFORMAL = words(
  anyCase("ти", "теб", "тебе", "тво[йяетои]\\p{L}*"),
  anyCase("имаш", "можеш", "искаш", "закриеш", "продължиш"),
);
// Command labels such as "Запази" use the singular imperative. In prose
// match just the start of a clause, since "Beancount добави" is third person.
const BULGARIAN_INFORMAL_COMMAND = new RegExp(
  `(?:^|(?<=[.!?:;,—]\\s))(?:${anyCase(
    "добави",
    "избери",
    "запази",
    "опитай",
    "въведи",
  )})(?![\\p{L}\\p{N}_])`,
  "u",
);

const WRONG_REGISTER = {
  de: {
    catalog: de,
    wrong: words(
      anyCase("du", "dein\\p{L}*", "dir", "dich"),
      "kannst|hast|bist|möchtest|willst|musst|brauchst|erhältst",
      anyCase("füge", "versuche", "gib", "wähle", "verwende", "öffne"),
      anyCase("melde", "verknüpfe"),
      // Capitalized only: "Frage", "Suche" and "Liste" are nouns, and the
      // rest open a sentence when they are commands.
      "Frag|Lege|Erstelle|Beginne|Speichere|Gehe|Fasse|Zeige|Prüfe",
      "Entdecke|Hinterlasse|Verbinde",
    ),
  },
  nl: { catalog: nl, wrong: words(anyCase("u", "uw"), "uzelf|alstublieft") },
  es: {
    catalog: es,
    wrong: words(
      anyCase("usted", "ustedes", "desea", "se está acercando", "que busca"),
      anyCase("le ayude", "si sale"),
      "¿Está segur[oa]",
      // *su* alone is also the third person ("el libro y todos sus datos"), so
      // only the reader's own things count.
      `${anyCase("sus?")} (?:nueva )?contraseña`,
      `${anyCase("sus?")} (?:contabilidad|datos financieros|sesión|inicio de sesión|navegador|suscripción|bandeja|correo electrónico|dirección de correo|filtros|edición|cambios|claves|información|archivo beancount|libros?(?: mayor(?:es)?)?|cuenta(?! de destino))`,
      anyCase(
        ...["ingrese", "introduzca", "agregue", "añada", "seleccione", "elija"],
        ...["intente", "inténtelo", "pruebe", "busque", "revise", "asegúrese"],
        ...["verifique", "compruebe", "confirme", "cree", "use", "utilice"],
        ...["escriba", "espere", "vuelva", "pulse", "presione", "arrastre"],
        ...["copie", "cópiela", "pegue", "guárdela", "cargue", "actualice"],
        ...["defina", "sume", "solicite", "pida", "desvincule", "evite"],
        ...["descubra", "explore", "navegue", "vea", "lea", "haga clic"],
        ...["restablezca", "gestione", "administre", "consulte", "corrija"],
        ...["comience", "suba", "analice", "visualice", "solucione", "realice"],
        ...["filtre", "autorice", "compare", "organice", "personalice"],
        ...["controle", "quite", "combine", "manténgase", "sustitúyalos"],
        ...["documéntelos", "acórtela"],
      ),
      // Capitalized only: "Puede que siga siendo válido", "que se ejecute" and
      // "que identifique dónde" are third person.
      "Siga|Ejecute|Identifique",
    ),
  },
  ca: {
    catalog: ca,
    wrong: {
      test: (message: string) =>
        CATALAN_TU_ANYWHERE.some((pattern) => pattern.test(message)) ||
        (SENTENCE.test(message) &&
          CATALAN_TU_IMPERATIVE.some((pattern) => pattern.test(message))),
    },
  },
  zh: { catalog: zh, wrong: /您/u },
  sk: {
    catalog: sk,
    wrong: words(
      anyCase("ty", "teba", "tebe", "tebou", "tvoj\\p{L}*"),
      anyCase("chceš", "môžeš", "máš", "pridaj"),
    ),
  },
  uk: {
    catalog: uk,
    wrong: words(
      anyCase(
        "ти",
        "тобі",
        "тебе",
        "тобою",
        "твій",
        "тво[єїюя]\\p{L}*",
        "твого",
      ),
      anyCase("можеш", "хочеш", "маєш", "додай", "обери"),
    ),
  },
  bg: {
    catalog: bg,
    wrong: {
      test: (message: string) =>
        BULGARIAN_INFORMAL.test(message) ||
        (SENTENCE.test(message) && BULGARIAN_INFORMAL_COMMAND.test(message)),
    },
  },
  ru: {
    catalog: ru,
    wrong: words(
      anyCase("ты", "тебя", "тебе", "тобой", "тво[йеёяюи]\\p{L}*"),
      anyCase("можешь", "хочешь", "добавь", "выбери"),
    ),
  },
  pt: {
    catalog: pt,
    wrong: words(
      anyCase(
        "tu",
        "teu",
        "tua",
        "teus",
        "tuas",
        "podes",
        "queres",
        "tens",
        "estás",
      ),
    ),
  },
} satisfies Partial<
  Record<
    SupportedLanguage,
    {
      catalog: Record<string, string>;
      wrong: { test(message: string): boolean };
    }
  >
>;

describe("one form of address per locale", () => {
  it("allows Bulgarian command labels and past-tense prose with the same verb", () => {
    const { wrong } = WRONG_REGISTER.bg;
    expect(wrong.test("Опитай отново")).toBe(false);
    expect(wrong.test("Beancount добави директива.")).toBe(false);
    expect(wrong.test("Опитай отново след проверката.")).toBe(true);
  });

  it.each(Object.entries(WRONG_REGISTER))(
    "%s addresses the reader in one register",
    (_locale, { catalog, wrong }) => {
      expect(Object.keys(catalog).length).toBeGreaterThan(1000);
      const offenders = Object.entries(catalog)
        .filter(([, message]) => wrong.test(message))
        .map(([key, message]) => `${key}: ${message}`);
      expect(offenders).toEqual([]);
    },
  );
});
