import type { BeancountError, FileMap } from "@rustledger/wasm";
import {
  extractIncludeDeclarations,
  IncludeWalk,
  isGlob,
  isUrlIncludeTarget,
} from "./file-map-loader";
import { scanDirectives } from "./plugins/collect-plugins";

/** A line of a file of the ledger. */
interface Place {
  file: string;
  line: number;
  /** The day of the entry of a posting marked `closing:`, to sort by. */
  day?: string;
}

/** The place of an error: that line, or no file. */
export const placedAt = (place?: Place) => ({
  file: place?.file ?? null,
  line: place?.line ?? null,
  column: null,
  end_line: null,
  end_column: null,
});

/** A file included again, which the engine places on that file's first line. */
const REPEATED_FILE = /^Duplicate filename parsed: "(.*)"$/su;
/** A plugin the engine does not have, by its own kind of name. */
const NO_PLUGIN = /^Plugin not found: "(.*?)"(?:$|: beancount )/su;
/** One by a module's name, with advice to install the engine's program. */
const FOREIGN_PLUGIN =
  /^(?:Python|WASM) plugin ["'](.*)["'] requires the \w+-plugins feature, /su;
/**
 * A posting marked `closing:` that leaves some, in a file the engine makes up,
 * or in none once a Fava plugin has run.
 */
const NOT_CLOSED = /^Balance failed for (\S+): expected 0 (\S+), got /u;
const CHECK_CLOSING = "<check_closing>";

/** What an error with no place, or a wrong one, is about. */
function subjectOf({ file, message }: BeancountError): string | undefined {
  const [, account, currency] =
    ((file ?? CHECK_CLOSING) === CHECK_CLOSING && NOT_CLOSED.exec(message)) ||
    [];
  if (account !== undefined) return `closing ${account} ${currency}`;
  const repeated = REPEATED_FILE.exec(message);
  if (repeated) return `file ${repeated[1]}`;
  const plugin = NO_PLUGIN.exec(message) ?? FOREIGN_PLUGIN.exec(message);
  return plugin ? `plugin ${plugin[1]}` : undefined;
}

const METADATA_LINE = /^[ \t]+(?:[a-z][\w-]*[ \t]*:|;)/u;
/** A mark, but for a value the plugin reads as none. */
const CLOSING_LINE = /^[ \t]+closing[ \t]*:[ \t]*(?!FALSE|NULL|0|"")[^\s;]/u;
const ENTRY_DATE = /^(\d{4})[-/](\d+)[-/](\d+)/u;
/** A posting's account and, unless its amount is left out, its currency. */
const POSTING_LINE =
  /^[ \t]+(?:\S[ \t]+)?([^\s:]+:\S+)(?:[ \t][^{@;A-Z]*([A-Z][^\s{@;]*))?/u;

/**
 * The places of what `subjects` name in the files the entry point loads, in
 * the order the engine loads them: depth first, a pattern's files sorted.
 */
function placesOf(
  subjects: Iterable<string>,
  files: FileMap,
  entryPoint: string,
): ReadonlyMap<string, Place[]> {
  const places = new Map<string, Place[]>();
  for (const subject of subjects) places.set(subject, []);
  const walk = new IncludeWalk(files, entryPoint);
  const loaded = new Set<string>();
  const open = new Set<string>();
  const declared = new Set<string>();

  const load = (file: string): void => {
    const text = files[file]!;
    const found = (subject: string, line: number, day?: string) =>
      places.get(subject)?.push({ file, line, day });
    loaded.add(file);
    open.add(file);
    if (text.includes("plugin")) {
      const own = scanDirectives(text).plugins.map((plugin) => ({
        ...plugin,
        key: `${plugin.name}\0${plugin.config}`,
      }));
      for (const { name, line, key } of own) {
        // The engine leaves out one that an earlier file declares alike.
        if (!declared.has(key)) found(`plugin ${name}`, line);
      }
      for (const { key } of own) declared.add(key);
    }
    if (text.includes("closing")) {
      let day = "";
      let posting = 0;
      let posted: RegExpExecArray | null = null;
      text.split("\n").forEach((row, index) => {
        if (!METADATA_LINE.test(row)) {
          posting = index + 1;
          posted = POSTING_LINE.exec(row);
          const date = ENTRY_DATE.exec(row)?.slice(1);
          if (date) day = date.map((part) => part.padStart(4, "0")).join("");
        } else if (posted !== null && CLOSING_LINE.test(row)) {
          const mark = `closing ${posted[1]} `;
          if (posted[2]) found(`${mark}${posted[2]}`, posting, day);
          else
            for (const subject of places.keys())
              if (subject.startsWith(mark)) found(subject, posting, day);
        }
      });
    }
    for (const { target, line } of extractIncludeDeclarations(text)) {
      const path = walk.resolve(file, target);
      // The engine takes `[` in a folder's own name as it is written.
      const reached =
        isGlob(text) && isGlob(path) && !isUrlIncludeTarget(target)
          ? walk.matches(file, target)
          : [path];
      for (const next of reached) {
        // A cycle is an error of its own, on its include.
        if (!Object.hasOwn(files, next) || open.has(next)) continue;
        if (loaded.has(next)) found(`file ${next}`, line);
        else load(next);
      }
    }
    open.delete(file);
  };
  load(entryPoint);
  return places;
}

/**
 * `errors`, each on the line that causes it where the engine gives none or
 * another, and none in a file the ledger does not have (w23-routine/539):
 *
 * - a file included again, on the later include, a pattern's too;
 * - a plugin the engine cannot run, on its `plugin` line;
 * - a posting `check_closing` finds not closed, on that posting. The error has
 *   no date, so it has no place where some of the postings marked in its
 *   account and currency are closed and some are not.
 *
 * The sources are read again only for a ledger with such an error.
 */
export function withErrorPlaces(
  errors: BeancountError[],
  files: FileMap,
  entryPoint: string,
): BeancountError[] {
  const subjects = errors.map(subjectOf);
  const messages = new Map<string, Set<string>>();
  subjects.forEach((subject, index) => {
    if (subject === undefined) return;
    const known = messages.get(subject) ?? new Set();
    messages.set(subject, known.add(errors[index]!.message));
  });
  const places =
    messages.size > 0
      ? placesOf(messages.keys(), files, entryPoint)
      : new Map<string, Place[]>();
  const left = new Map<string, Place[]>();
  for (const [subject, at] of places) {
    const known = [...messages.get(subject)!];
    const closing = subject.startsWith("closing ");
    // Each mark has one message, so as many of both are each other's, by day.
    if (closing && at.length !== known.length) continue;
    if (closing) at.sort((a, b) => (a.day! < b.day! ? -1 : 1));
    known.forEach((message, index) =>
      left.set(message, closing ? [at[index]!] : at),
    );
  }
  return errors.map((error, index) => {
    const at = subjects[index] ? left.get(error.message) : undefined;
    const place = at && at.length > 1 ? at.shift() : at?.[0];
    const foreign = FOREIGN_PLUGIN.exec(error.message)?.[1];
    const isKnown = error.file == null || Object.hasOwn(files, error.file);
    return {
      ...error,
      ...((place !== undefined || !isKnown) && placedAt(place)),
      ...(foreign !== undefined && {
        message: `Plugin "${foreign}" is not one Beancount.io can run, so it was skipped: check its name or remove the line.`,
      }),
    };
  });
}
