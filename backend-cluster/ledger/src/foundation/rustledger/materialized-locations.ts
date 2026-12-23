import type { QueryResult } from "@rustledger/wasm";
import { blankCommentsAndStrings } from "./bql-guard-scans";
import type { DirectiveSourceLocation } from "./plugins/provenance";

/**
 * BQL's `filename` and `lineno` over the rewritten copy of a ledger (w6/m14).
 *
 * The engine reads an entry's file and line from where its text sits in the
 * files it parsed. Since 0.25 that is the source's own place for a ledger
 * queried as written, as stock's `filename` and `lineno` read. But a ledger
 * BQL reads as the snapshot booked it (a `pad`, a plugin the service runs,
 * a line the engine could not parse, …: `queryLedgerFilesResultInProcess`)
 * is queried over one rewritten file, so each would name that file,
 * `__plugin_transformed__.bean`, and a line of it, and
 * `WHERE filename ~ 'ledger'` would match no row. 0.24 read both as NULL.
 * The snapshot keeps each entry's file and line, but not the line of each
 * posting, which is the one stock's postings table reads. So a query there
 * that reads either, or `location`, their join, is refused, and the two keys
 * leave the `meta` cells and their text, where 0.24 had neither. The columns
 * a `SELECT *` lists them under (`#entries` alone has them) hold an entry's,
 * so there each is the entry's own ({@link withoutMaterializedLocations}). A value
 * holding them read whole other than as a cell (`str(meta)`, `str(entry)`,
 * `WHERE str(meta) ~ 'x'`) is refused too: the engine writes its text. A
 * meta key named `location` (`entry_meta('location')`) is the user's own and
 * is read as written.
 */
const NAMES = ["filename", "lineno", "location"] as const;
const NAME = /^(?:filename|lineno|location)$/u;
/**
 * The meta keys the copy writes. `location` is a column, never a key the
 * engine writes, so `entry_meta('location')` reads the user's own key.
 */
const LOCATION_KEY = /^(?:filename|lineno)$/u;
/** `entry_meta('lineno')`, `getitem(meta, 'filename')`, `meta['lineno']` and their kin, up to the key. */
const META_CALL_BEFORE_KEY =
  /(?<![\w$])(?:(?:entry_meta|meta|any_meta|getitem)\s*\([^()]*|(?:entry\s*\.\s*)?meta\s*\[\s*)$/iu;
/** A column whose value holds an entry's `meta`: `meta`, `entry`, `entry.meta`. */
const WHOLE_META = /(?<![\w$.#])(?:entry\s*\.\s*meta|entry|meta)(?![\w$])/giu;
/** The clause keywords; the last before a name says which clause holds it. */
const CLAUSE = /\b(?:select|from|where|group|order|having|pivot|limit)\b/giu;
/** The first top-level `ORDER BY`, `GROUP BY` or `HAVING`: past it, an alias names its item. */
const ALIAS_CLAUSE = /\b(?:(?:order|group)\s+by|having)\b/giu;

/**
 * `query` with comments and strings blanked, every offset kept, and a
 * double-quoted name (`"lineno"`, `AS "lineno"`) written bare, as stock and
 * the engine read it; and whether a quoted location name is the key of a meta
 * lookup.
 */
function scanned(query: string): { text: string; readsKey: boolean } {
  let text = blankCommentsAndStrings(query, true);
  let readsKey = false;
  for (let at = text.indexOf("'"); at !== -1;) {
    const close = text.indexOf("'", at + 1);
    if (close === -1) break;
    const content = query.slice(at + 1, close);
    if (NAME.test(content)) {
      if (
        LOCATION_KEY.test(content) &&
        META_CALL_BEFORE_KEY.test(text.slice(0, at))
      ) {
        readsKey = true;
      } else if (query[at] === '"') {
        text = `${text.slice(0, at)} ${content} ${text.slice(close + 1)}`;
      }
    }
    at = text.indexOf("'", close + 1);
  }
  return { text, readsKey };
}

/** The offset of the first `ORDER BY`, `GROUP BY` or `HAVING` outside parentheses, or the end. */
function aliasClauseStart(text: string): number {
  for (const match of text.matchAll(ALIAS_CLAUSE)) {
    let depth = 0;
    for (let at = 0; at < match.index; at += 1) {
      if (text[at] === "(") depth += 1;
      else if (text[at] === ")") depth -= 1;
    }
    if (depth === 0) return match.index;
  }
  return text.length;
}

/**
 * Whether the `meta`, `entry` or `entry.meta` at `[start, end)` of the
 * scanned `text` is read whole other than as a SELECT item of its own, whose
 * cell {@link withoutMaterializedLocations} cleans: in a call, a comparison,
 * an ordering. A field (`entry.date`), a key (`meta('k')`, `meta['k']`,
 * `getitem(meta, 'k')`, checked by name), a subquery's item, `count(meta)`
 * and `meta IS NULL` are not.
 */
function readsWholeMeta(text: string, start: number, end: number): boolean {
  const word = text.slice(start, end).toLowerCase();
  const after = text.slice(end);
  if (/^\s*[([]/u.test(after)) return false;
  if (word === "entry" && /^\s*\./u.test(after)) return false;
  // Whether there is one, or how many, reads no key: 0.24 answered both.
  if (/^\s*is\s+(?:not\s+)?null(?![\w$])/iu.test(after)) return false;
  const before = text.slice(0, start);
  if (/(?<![\w$])count\s*\(\s*$/iu.test(before) && /^\s*\)/u.test(after)) {
    return false;
  }
  if (/\bgetitem\s*\(\s*$/iu.test(before)) return false;
  let depth = 0;
  for (let at = start - 1; at >= 0; at -= 1) {
    if (text[at] === ")") depth += 1;
    else if (text[at] === "(" && depth-- === 0) {
      if (!/^\(\s*select\b/iu.test(text.slice(at))) return true;
      break;
    }
  }
  const clause = [...before.matchAll(CLAUSE)].at(-1)?.[0].toLowerCase();
  return !(
    clause === "select" &&
    /(?:\bselect|\bdistinct|,)\s*$/iu.test(before) &&
    /^\s*(?:,|\)|\b(?:as|from|where|group|order|having|pivot|limit)\b|$)/iu.test(
      after,
    )
  );
}

/**
 * Whether `query` reads an entry's or a posting's file or line. Each name is
 * read on its own: `AS lineno` names another item, and past the first
 * `ORDER BY`, `GROUP BY` or `HAVING` a name an alias took is that item; any
 * other mention reads the column, so `SELECT date AS lineno, filename` and
 * `SELECT 1 AS filename WHERE filename ~ 'x'` read `filename`. Over
 * `#documents`, `filename` is the document's path, not a location.
 */
export function readsLocation(query: string): boolean {
  const { text, readsKey } = scanned(query);
  if (readsKey) return true;
  const aliases = new Set(
    [...text.matchAll(/\bas\s+([A-Za-z_][\w$]*)/giu)].map((match) =>
      match[1]!.toLowerCase(),
    ),
  );
  const unaliased = text.replace(/\bas\s+[A-Za-z_][\w$]*/giu, (match) =>
    " ".repeat(match.length),
  );
  const clauses = aliasClauseStart(unaliased);
  const froms = [...unaliased.matchAll(/\bfrom\s+(#?[A-Za-z_][\w$]*|\()/giu)];
  const documentsOnly =
    froms.some((match) => /^#?documents$/iu.test(match[1]!)) &&
    froms.every((match) => /^(?:#?documents|\()$/iu.test(match[1]!));
  const readsAlias = (name: string, at: number) =>
    aliases.has(name) && at >= clauses;
  for (const match of unaliased.matchAll(WHOLE_META)) {
    const name = match[0].toLowerCase();
    if (readsAlias(name, match.index)) continue;
    if (readsWholeMeta(unaliased, match.index, match.index + match[0].length)) {
      return true;
    }
  }
  return NAMES.some((name) => {
    if (name === "filename" && documentsOnly) return false;
    const mention = new RegExp(`(?<![\\w$.#])${name}(?![\\w$])`, "giu");
    return [...unaliased.matchAll(mention)].some(
      (match) => !readsAlias(name, match.index),
    );
  });
}

/**
 * Whether `query` may list an entry's file and line unnamed, in a `*` over
 * `#entries`, the one table whose `*` has them: the copy's source map then
 * needs each entry's own.
 */
export function mayListEntryLocations(query: string): boolean {
  return query.includes("*") && /\bentries\b/iu.test(query);
}

/** The query error for `filename` or `lineno` over the rewritten copy. */
export function materializedLocationError(
  query: string,
): QueryResult | undefined {
  if (!readsLocation(query)) return undefined;
  return {
    columns: [],
    rows: [],
    errors: [
      {
        message:
          "`filename` and `lineno` are not available in BQL on this ledger: it is queried over a copy of its entries as Beancount books them (for a pad, a plugin, or a line that does not parse), so they would name the copy, not the ledger's files.",
        code: null,
        phase: "query",
        hint: "Select the entries without `filename` and `lineno`: the ledger's journal and entry listings give each entry's file and line.",
        file: null,
        line: null,
        column: null,
        end_line: null,
        end_column: null,
        severity: "error",
      },
    ],
  };
}

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function withoutLocationKeys(
  cell: unknown,
  copy: string,
  text: RegExp,
): unknown {
  if (typeof cell === "string") return cell.replace(text, "");
  if (cell === null || typeof cell !== "object" || Array.isArray(cell)) {
    return cell;
  }
  const record = cell as Record<string, unknown>;
  if (record.filename === copy) {
    const { filename: _file, lineno: _line, ...rest } = record;
    return rest;
  }
  // The `entry` column's object holds its entry's `meta`.
  if (record.meta !== null && typeof record.meta === "object") {
    return { ...record, meta: withoutLocationKeys(record.meta, copy, text) };
  }
  return cell;
}

/**
 * `result`, read over the rewritten copy `copy`, without the copy's
 * `filename` and `lineno` in its cells: a `meta` dict, the `entry` column's
 * `meta`, and the postings table's `meta` text (`filename: "…", lineno: 6,
 * pm: 2`). The `filename` and `lineno` of a `SELECT *` over `#entries` take
 * the place `sourceByLine` gives the entry on that line of the copy, NULL for
 * an entry written in no file.
 */
export function withoutMaterializedLocations(
  result: QueryResult,
  copy: string,
  sourceByLine: ReadonlyMap<number, DirectiveSourceLocation>,
): QueryResult {
  if (result.rows.length === 0) return result;
  const pairs = result.columns.flatMap((column, at) =>
    column === "filename" && result.columns[at + 1] === "lineno" ? [at] : [],
  );
  const placed = (row: readonly unknown[]) => {
    const cells = [...row];
    for (const at of pairs) {
      if (cells[at] !== copy) continue;
      const source = sourceByLine.get(Number(cells[at + 1]));
      cells[at] = source?.filename ?? null;
      cells[at + 1] = source?.lineno ?? null;
    }
    return cells;
  };
  const text = new RegExp(
    `filename: "${escaped(copy)}", lineno: \\d+(?:, )?`,
    "gu",
  );
  return {
    ...result,
    rows: result.rows.map((row) =>
      placed(row).map((cell) => withoutLocationKeys(cell, copy, text)),
    ) as QueryResult["rows"],
  };
}
