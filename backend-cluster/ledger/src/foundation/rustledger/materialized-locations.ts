import type { QueryResult } from "@rustledger/wasm";
import {
  blankCommentsAndStrings,
  withQuotedColumnsBare,
} from "./bql-guard-scans";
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
const NAMES: ReadonlySet<string> = new Set(["filename", "lineno", "location"]);
/**
 * The meta keys the copy writes. `location` is a column, never a key the
 * engine writes, so `entry_meta('location')` reads the user's own key.
 */
const LOCATION_KEY = /^(?:filename|lineno)$/u;
/** At the `(` of `entry_meta('lineno')`, `getitem(meta, 'filename')` and their kin. */
const KEY_CALL = /(?<=(?<![\w$])(?:entry_meta|meta|any_meta|getitem)\s*)\(/iuy;
/** At the key of `meta['lineno']` or `entry.meta['lineno']`. */
const KEY = /(?<=(?<![\w$])meta\s*\[\s*)'/iuy;
/** The first top-level `ORDER BY`, `GROUP BY` or `HAVING`: past it, an alias names its item. */
const ALIAS_CLAUSE = /[()]|\b(?:(?:order|group)\s+by|having)\b/giu;
/**
 * A parenthesis, a clause keyword (the last before a name says which clause
 * holds it), or a column whose value holds an entry's `meta`: `meta`, `entry`,
 * `entry.meta`.
 */
const WHOLE_META =
  /[()]|\b(?:select|from|where|group|order|having|pivot|limit)\b|(?<![\w$.#])(?<column>entry\s*\.\s*meta|entry|meta)(?![\w$])/giu;
/** At the `(` of a subquery. */
const SUBQUERY = /\(\s*select\b/iuy;
/**
 * Past a column that is not read whole: its key or argument, a field of
 * `entry`, or whether there is one, which reads no key and 0.24 answered.
 */
const PART = /\s*(?:[([]|is\s+(?:not\s+)?null(?![\w$]))|(?<=entry)\s*\./iuy;
/** At a column: the argument of `count(`, closed by {@link CLOSE}; 0.24 answered it too. */
const COUNTED = /(?<=(?<![\w$])count\s*\(\s*)/iuy;
const CLOSE = /\s*\)/uy;
/** At a column: the first argument of `getitem(meta, 'k')`. */
const GETITEM = /(?<=\bgetitem\s*\(\s*)/iuy;
/** At and past a column that is a SELECT item of its own. */
const ITEM_START = /(?<=(?:\bselect|\bdistinct|,)\s*)/iuy;
const ITEM_END =
  /\s*(?:,|\)|\b(?:as|from|where|group|order|having|pivot|limit)\b|$)/iuy;

/** Whether the sticky `pattern` matches `text` at `at`. */
function matchesAt(pattern: RegExp, text: string, at: number): boolean {
  pattern.lastIndex = at;
  return pattern.test(text);
}

/** Whether a quoted location name is the key of a meta lookup in `query`. */
function readsLocationKey(query: string): boolean {
  const text = blankCommentsAndStrings(query, true);
  // Whether the last parenthesis opens a meta lookup's arguments.
  let inKeyCall = false;
  let open: number | undefined;
  for (const { 0: mark, index } of text.matchAll(/[()']/gu)) {
    if (mark !== "'") {
      inKeyCall = matchesAt(KEY_CALL, text, index);
    } else if (open === undefined) {
      open = index;
    } else {
      const isKey = inKeyCall || matchesAt(KEY, text, open);
      if (isKey && LOCATION_KEY.test(query.slice(open + 1, index))) return true;
      open = undefined;
    }
  }
  return false;
}

/** The offset of the first `ORDER BY`, `GROUP BY` or `HAVING` outside parentheses, or the end. */
function aliasClauseStart(text: string): number {
  let depth = 0;
  for (const { 0: found, index } of text.matchAll(ALIAS_CLAUSE)) {
    if (found === "(") depth += 1;
    else if (found === ")") depth -= 1;
    else if (depth === 0) return index;
  }
  return text.length;
}

/**
 * Whether `text`, its strings blanked, reads a `meta`, `entry` or `entry.meta`
 * that `isAlias` does not take, whole and other than as a SELECT item of its
 * own, whose cell {@link withoutMaterializedLocations} cleans: in a call, a
 * comparison, an ordering. A field (`entry.date`), a key (`meta('k')`,
 * `meta['k']`, `getitem(meta, 'k')`, checked by name), a subquery's item,
 * `count(meta)` and `meta IS NULL` are not.
 */
function readsWholeMeta(
  text: string,
  isAlias: (name: string, at: number) => boolean,
): boolean {
  // Whether each parenthesis open here holds a subquery.
  const subqueries: boolean[] = [];
  let clause: string | undefined;
  for (const { 0: found, index, groups } of text.matchAll(WHOLE_META)) {
    if (found === "(") {
      subqueries.push(matchesAt(SUBQUERY, text, index));
    } else if (found === ")") {
      subqueries.pop();
    } else if (groups?.column === undefined) {
      clause = found.toLowerCase();
    } else if (!isAlias(found.toLowerCase(), index)) {
      const end = index + found.length;
      const isItem =
        subqueries.at(-1) !== false &&
        clause === "select" &&
        matchesAt(ITEM_START, text, index) &&
        matchesAt(ITEM_END, text, end);
      if (
        !isItem &&
        !matchesAt(PART, text, end) &&
        !(matchesAt(COUNTED, text, index) && matchesAt(CLOSE, text, end)) &&
        !matchesAt(GETITEM, text, index)
      ) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Whether `query` reads an entry's or a posting's file or line. Each name is
 * read on its own: `AS lineno` names another item, and past the first
 * `ORDER BY`, `GROUP BY` or `HAVING` a name an alias took is that item; any
 * other mention reads the column, so `SELECT date AS lineno, filename` and
 * `SELECT 1 AS filename WHERE filename ~ 'x'` read `filename`. Over
 * `#documents`, `filename` is the document's path, not a location.
 */
function readsLocation(query: string): boolean {
  if (readsLocationKey(query)) return true;
  // A double-quoted name (`"lineno"`, `AS "lineno"`) is read bare, as stock and
  // the engine read it.
  const text = blankCommentsAndStrings(
    withQuotedColumnsBare(query, NAMES),
    true,
  );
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
  if (readsWholeMeta(unaliased, readsAlias)) return true;
  return [...NAMES].some((name) => {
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
