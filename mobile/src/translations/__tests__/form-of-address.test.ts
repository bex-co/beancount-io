import { ca } from "../ca";
import { de } from "../de";
import { es } from "../es";
import { nl } from "../nl";
import { zh } from "../zh";

/**
 * One form of address per locale (w21/012): German *Sie*, Dutch *je*,
 * Spanish *tú*, Catalan *vós* and Chinese 你 as the dashboard records them
 * (w5/m14, w0/m12/t004, `dashboard/AGENTS.md`). German Settings said
 * "Teilen Sie …" two rows above "Gefällt es dir? Hinterlasse …", which reads
 * as unedited machine output.
 * Each pattern names the other register's pronouns and the imperatives this
 * catalog has used in it; a new string in the wrong register fails here.
 */
const strings = (catalog: Record<string, unknown>): [string, string][] =>
  Object.entries(catalog).flatMap(([key, value]) =>
    typeof value === "string"
      ? [[key, value] as [string, string]]
      : value && typeof value === "object"
        ? strings(value as Record<string, unknown>).map(
            ([k, v]) => [`${key}.${k}`, v] as [string, string],
          )
        : [],
  );

const offenders = (
  catalog: Record<string, unknown>,
  wrong: { test(value: string): boolean },
) =>
  strings(catalog)
    .filter(([, value]) => wrong.test(value))
    .map(([key]) => key);

/** Whole words: `\b` is ASCII-only, so it cannot bound `estàs` or `introdueix`. */
const words = (...alternatives: string[]) =>
  new RegExp(
    `(?<![\\p{L}\\p{N}_'’·-])(?:${alternatives.join("|")})(?![\\p{L}\\p{N}_])`,
    "u",
  );

/** `teu` matches "teu" and "Teu": mid-sentence or opening one. */
const anyCase = (...list: string[]) =>
  list.map((w) => `[${w[0].toUpperCase()}${w[0]}]${w.slice(1)}`).join("|");

/**
 * Catalan commands (buttons, menu items, placeholders, titles) read "Torna-ho
 * a provar", "Afegeix el vostre primer pressupost" under the *vós* convention
 * too: the verb names the command. So a *tu* imperative counts only inside a
 * sentence addressed to the reader, at the start of a clause; the third person
 * ("Canvia el {{date}}") is why the verbs are listed rather than matched by
 * ending.
 */
const CATALAN_TU_ANYWHERE = [
  words(
    anyCase("teu", "teva", "teus", "teves", "tu", "et", "ets", "pots", "vols"),
    anyCase("has", "estàs", "tens", "saps", "poses", "afegeixis"),
    "\\p{L}+ràs|vulguis|puguis|estiguis|tinguis|siguis|facis|diguis|hagis|vegis",
  ),
  /(?<![\p{L}\p{N}_])[Tt]['’](?=\p{L})/u, // T'agrada
  /(?<=\p{L})(?:-te|['’]t)(?![\p{L}\p{N}_·])/u, // connectar-te, mostrar-te
];
/** A sentence: a full stop, question or exclamation mark, not an ellipsis. */
const SENTENCE = /(?<!\.)[.!?](?:\s|$)/u;
const CATALAN_TU_IMPERATIVE = [
  // Torna-ho, Edita'l, Tria'n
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
      ...["desa", "prova", "tria", "comparteix", "edita", "sagna", "canvia"],
      ...["defineix", "llisca", "estira", "crea", "evita", "espera", "deixa"],
      ...["importa", "pregunta", "activa"],
    )})(?![\\p{L}\\p{N}_·])`,
    "u",
  ),
];

describe("form of address", () => {
  it("addresses German users as Sie", () => {
    expect(
      offenders(
        de,
        /\b(du|Du|dein\w*|Dein\w*|dir|dich|Prüfe|Versuche|versuche|Gib|Wähle|wähle|Entdecke|Erkunde|Speichere|Verbinde|Verwende|Frag|Öffne|Hinterlasse|Lege)\b/u,
      ),
    ).toEqual([]);
  });

  it("addresses Chinese users as 你", () => {
    // w23-routine/322: the empty Transactions screen said 您 above a 你 line.
    expect(offenders(zh, /您/u)).toEqual([]);
  });

  it("addresses Dutch users as je", () => {
    expect(offenders(nl, /\b(u|U|uw|Uw)\b/u)).toEqual([]);
  });

  it("addresses Spanish users as tú", () => {
    expect(
      offenders(
        es,
        /\b(usted|Usted|ingrese|Ingrese|Agregue|Vuelva|Registre|Establezca|Explique|Añada|distinga|verifique|entienda)\b/u,
      ),
    ).toEqual([]);
  });

  it("addresses Catalan users as vós", () => {
    expect(
      offenders(ca, {
        test: (value) =>
          CATALAN_TU_ANYWHERE.some((pattern) => pattern.test(value)) ||
          (SENTENCE.test(value) &&
            CATALAN_TU_IMPERATIVE.some((pattern) => pattern.test(value))),
      }),
    ).toEqual([]);
  });
});
