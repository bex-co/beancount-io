import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import { isDocumentValidationError } from "./document-validation";
import {
  DATED_HEADER,
  DIRECTIVE_SORT_ORDER,
  headerType,
} from "./entry-sort-order";
import { PAD_HEADER } from "./pad-tolerance";
import { sourceDateOf } from "./source-date";
import {
  loadedFiles,
  type PushScope,
  PushScopes,
  splitIntoBlocks,
} from "./source-slice";

/**
 * Same-day lots and pads in two files (w31/178, w31/331).
 *
 * Stock sorts a day's entries by type and then by line number alone, with no
 * file name in the key (`entry_sortkey`), and books them in that order. The
 * engine sorts and books inside `Ledger.fromFiles` in load order: the entry
 * point's entries first, then each include's, depth first. Two purchases into
 * one account on one day, written in two files, are therefore booked in the
 * other order whenever the file loaded later has its purchase on a lower
 * line, and a later FIFO or LIFO sale takes another lot than stock (w31/176).
 * Of two pads of one account on one day, stock's pad plugin pads from the one
 * on the later line and the engine from the one it loads last, so with two
 * source accounts the padding posted to the other one (w31/331).
 *
 * In one file load order is line order, so the engine books a file written in
 * stock's order as stock does. A ledger that needs it is booked a second
 * time from such a file: every dated entry of every loaded file, byte for byte,
 * in stock's order. Each transaction's booked postings and the padding then
 * replace the ones the engine booked from the files as written, and the checks
 * of every dated entry come from that second run too, placed back on the line
 * they came from. Everything else (the directives' order, tags and metadata,
 * and the errors of options, includes and pushes) stays as the files as
 * written give it, so every file and line the service reports is unchanged.
 */

/** The entry point of the stock-ordered file. */
export const STOCK_ORDER_ENTRY_POINT = "__stock_order__.bean";

/**
 * A posting line up to its first `{`: its account (the first token with a
 * `:`, after an optional flag) and the commodity written right before it.
 */
const COST_POSTING =
  /^[ \t]+(?:\S[ \t]+)?([^\s;"]*:[^\s;"]*)[ \t]+[^;"]*?([A-Z][A-Z0-9'._-]*)[ \t]*\{$/u;

/** A leading byte-order mark would keep line 1 from starting with its date. */
function withoutBom(source: string): string {
  return source.charCodeAt(0) === 0xfeff ? source.slice(1) : source;
}

/**
 * The header of the entry whose indented line starts at `index`: the nearest
 * unindented line above it, unless a blank line comes first.
 */
function headerAbove(source: string, index: number): string | undefined {
  let end = index - 1;
  while (end > 0) {
    const start = source.lastIndexOf("\n", end - 1) + 1;
    const line = source.slice(start, end).replace(/\r$/u, "");
    if (line.trim() === "") return undefined;
    if (line[0] !== " " && line[0] !== "\t") return line;
    end = start - 1;
  }
  return undefined;
}

/**
 * The days on which two files post one commodity at cost to one account.
 * Cheap and loose: a file with no `{` is skipped, and a false positive (a
 * cost-shaped line inside a string) only costs the order check below.
 */
function crossFileLotDays(files: FileMap): Set<string> {
  const days = new Set<string>();
  const withCost = Object.entries(files).filter(([, source]) =>
    source.includes("{"),
  );
  if (withCost.length < 2) return days;
  const fileOf = new Map<string, string>();
  for (const [file, source] of withCost) {
    const text = withoutBom(source);
    // Each line's first `{`, then the next line: braces are rare in a ledger.
    for (let at = text.indexOf("{"); at !== -1; at = text.indexOf("{", at)) {
      const start = text.lastIndexOf("\n", at - 1) + 1;
      const posting = COST_POSTING.exec(text.slice(start, at + 1));
      const next = text.indexOf("\n", at);
      at = next === -1 ? text.length : next;
      if (posting === null) continue;
      const header = headerAbove(text, start);
      const keyword =
        header === undefined ? undefined : DATED_HEADER.exec(header)?.[1];
      if (keyword === undefined || headerType(keyword) !== "transaction")
        continue;
      const day = sourceDateOf(header!)!;
      const key = `${day}|${posting[1]}|${posting[2]}`;
      const first = fileOf.get(key);
      if (first === undefined) fileOf.set(key, file);
      else if (first !== file) days.add(day);
    }
  }
  return days;
}

/** Every pad header of a file. */
const PAD_HEADERS = new RegExp(PAD_HEADER.source, "gmu");

/**
 * The days on which two files pad one account. Cheap and loose like
 * {@link crossFileLotDays}: a pad-shaped line inside a string only costs the
 * order check below.
 */
function crossFilePadDays(files: FileMap): Set<string> {
  const days = new Set<string>();
  const fileOf = new Map<string, string>();
  for (const [file, source] of Object.entries(files)) {
    if (!source.includes("pad")) continue;
    for (const [, date, account] of withoutBom(source).matchAll(PAD_HEADERS)) {
      const day = sourceDateOf(date!)!;
      const key = `${day}|${account}`;
      const first = fileOf.get(key);
      if (first === undefined) fileOf.set(key, file);
      else if (first !== file) days.add(day);
    }
  }
  return days;
}

/** One dated entry of a loaded file. */
interface DatedBlock {
  file: string;
  /** The file's place in load order. */
  fileIndex: number;
  /** 0-based first line. */
  startLine: number;
  /** 0-based line on which the header ends. */
  headerEndLine: number;
  text: string;
  date: string;
  type: string;
  /** The `pushtag` and `pushmeta` stacks open at the entry. */
  scope: PushScope;
}

/** Stock's order: date, type rank, line number, then load order for a tie. */
function stockOrder(left: DatedBlock, right: DatedBlock): number {
  if (left.date !== right.date) return left.date < right.date ? -1 : 1;
  const rank =
    (DIRECTIVE_SORT_ORDER[left.type as DirectiveJson["type"]] ?? 0) -
    (DIRECTIVE_SORT_ORDER[right.type as DirectiveJson["type"]] ?? 0);
  if (rank !== 0) return rank;
  if (left.startLine !== right.startLine)
    return left.startLine - right.startLine;
  return left.fileIndex - right.fileIndex;
}

/** The dated entries of the files an entry point loads. */
interface LoadedEntries {
  /** Every one, in load order. */
  blocks: DatedBlock[];
  /** Each day's transactions, in load order: the engine's own. */
  loadOrder: Map<string, DatedBlock[]>;
}

/**
 * Whether the engine pads one account on one day from another source account
 * than stock. `pads` are that account's pads that day, in load order, each with
 * its source. Stock's pad plugin pads from the last in stock's order, the
 * engine from the last it loads (w31/331).
 */
function padsFromAnotherSource(
  pads: ReadonlyArray<[DatedBlock, string]>,
): boolean {
  const stocksLast = pads.reduce((last, pad) =>
    stockOrder(pad[0], last[0]) > 0 ? pad : last,
  );
  return stocksLast[1] !== pads[pads.length - 1]![1];
}

/**
 * The dated entries of the files `entryPoint` loads, when a day with lots in
 * two files has its transactions in another order than stock's, or a day two
 * files pad one account on is padded from another source than stock's;
 * `undefined` when the engine's order already is stock's.
 */
function reorderedEntries(
  files: FileMap,
  entryPoint: string,
): LoadedEntries | undefined {
  const days = crossFileLotDays(files);
  const padDays = crossFilePadDays(files);
  if (days.size === 0 && padDays.size === 0) return undefined;
  const blocks: DatedBlock[] = [];
  const loadOrder = new Map<string, DatedBlock[]>();
  // Each account's pads on such a day, in load order, with their sources.
  const pads = new Map<string, Array<[DatedBlock, string]>>();
  loadedFiles(files, entryPoint).forEach((file, fileIndex) => {
    const scopes = new PushScopes();
    for (const block of splitIntoBlocks(withoutBom(files[file]!))) {
      if (scopes.apply(block.text)) continue;
      if (!block.isDated) continue;
      const keyword = DATED_HEADER.exec(block.text)?.[1];
      const date = sourceDateOf(block.text);
      if (keyword === undefined || date === undefined) continue;
      const entry = {
        file,
        fileIndex,
        startLine: block.startLine,
        headerEndLine: block.headerEndLine,
        text: block.text,
        date,
        type: headerType(keyword),
        scope: scopes.snapshot(),
      };
      blocks.push(entry);
      if (entry.type === "pad" && padDays.has(date)) {
        const [, , account, source] = PAD_HEADER.exec(block.text) ?? [];
        if (account === undefined) continue;
        const key = `${date}|${account}`;
        const day = pads.get(key);
        if (day) day.push([entry, source!]);
        else pads.set(key, [[entry, source!]]);
      }
      if (entry.type !== "transaction") continue;
      const day = loadOrder.get(date);
      if (day) day.push(entry);
      else loadOrder.set(date, [entry]);
    }
  });
  const reordered =
    [...days].some((day) => {
      const asLoaded = loadOrder.get(day) ?? [];
      const asStock = [...asLoaded].sort(stockOrder);
      return asLoaded.some((block, index) => block !== asStock[index]);
    }) || [...pads.values()].some(padsFromAnotherSource);
  return reordered ? { blocks, loadOrder } : undefined;
}

/** A line of the stock-ordered file: where it came from. */
interface Origin {
  file: string;
  /** 1-based. */
  line: number;
}

/** The files as one file in stock's order, and how to read its results back. */
export interface StockOrderedSource {
  files: FileMap;
  /** Each line's origin, by 1-based line of the stock-ordered file. */
  origins: ReadonlyArray<Origin | undefined>;
  markerKey: string;
  /** Each transaction's entry, by the marker written under its header. */
  transactions: readonly DatedBlock[];
  /** Each day's transaction entries, in load order: the engine's own. */
  loadOrder: ReadonlyMap<string, readonly DatedBlock[]>;
  /** The 1-based lines a dated entry covers, per file. */
  entryLines: ReadonlyMap<string, ReadonlySet<number>>;
}

/**
 * The files `entryPoint` loads written as one file in stock's order, when the
 * engine books a day's lots from two of them in another order, or pads an
 * account from another source (`reorderedEntries`); `undefined` otherwise.
 * The entry point's options and plugins come first. Then each dated entry, as
 * written, inside the pushes open at its place, a marker under each
 * transaction's header saying which entry it is. Includes, comments and the
 * push statements themselves are left out.
 */
export function stockOrderedSource(
  files: FileMap,
  entryPoint: string,
): StockOrderedSource | undefined {
  const entries = reorderedEntries(files, entryPoint);
  if (entries === undefined) return undefined;
  let markerKey = "bcio_stock_order";
  while (Object.values(files).some((source) => source.includes(markerKey))) {
    markerKey += "_x";
  }

  const lines: string[] = [];
  const origins: Array<Origin | undefined> = [];
  const write = (text: string, origin?: Origin) => {
    lines.push(text);
    origins.push(origin);
  };
  const entryPointSource = withoutBom(files[entryPoint] ?? "");
  for (const block of splitIntoBlocks(entryPointSource)) {
    if (!/^(?:option|plugin)\s/u.test(block.text)) continue;
    block.text
      .split("\n")
      .forEach((text, offset) =>
        write(text, { file: entryPoint, line: block.startLine + 1 + offset }),
      );
  }

  const transactions: DatedBlock[] = [];
  const entryLines = new Map<string, Set<number>>();
  for (const block of [...entries.blocks].sort(stockOrder)) {
    write("");
    block.scope.tags.forEach((tag) => write(`pushtag #${tag}`));
    block.scope.meta.forEach(([key, value]) =>
      write(`pushmeta ${key}:${value === "" ? "" : ` ${value}`}`),
    );
    const covered = entryLines.get(block.file) ?? new Set<number>();
    entryLines.set(block.file, covered);
    block.text.split("\n").forEach((text, offset) => {
      const origin = { file: block.file, line: block.startLine + 1 + offset };
      covered.add(origin.line);
      write(text, origin);
      if (
        block.type === "transaction" &&
        block.startLine + offset === block.headerEndLine
      ) {
        write(`  ${markerKey}: "${transactions.length}"`, origin);
        transactions.push(block);
      }
    });
    [...block.scope.meta]
      .reverse()
      .forEach(([key]) => write(`popmeta ${key}:`));
    [...block.scope.tags].reverse().forEach((tag) => write(`poptag #${tag}`));
  }

  return {
    files: { [STOCK_ORDER_ENTRY_POINT]: `${lines.join("\n")}\n` },
    origins,
    markerKey,
    transactions,
    loadOrder: entries.loadOrder,
    entryLines,
  };
}

/** What the engine reports about one ledger. */
interface Booked {
  directives: DirectiveJson[];
  errors: BeancountError[];
  paddingTransactions: DirectiveJson[];
}

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;

/** Whether two parses of one transaction agree on everything but booking. */
function sameEntry(left: Transaction, right: Transaction): boolean {
  return (
    left.date === right.date &&
    left.flag === right.flag &&
    left.payee === right.payee &&
    left.narration === right.narration
  );
}

/**
 * `raw`, the engine's parse of the files as written, with each transaction's
 * postings, the padding and every check of a dated entry taken from `stock`,
 * its parse of {@link stockOrderedSource}. A day's transactions come in load
 * order in `raw` and are matched with their entries in that order; the
 * stock-ordered ones carry their entry's marker. `undefined` when the two
 * cannot be matched entry for entry (a plugin added a transaction, or the
 * stock-ordered file did not parse), and the caller keeps `raw`.
 *
 * The checks taken from `stock` are its `BOOK` errors, which the engine
 * reports by date and narration with no place, and every other check placed
 * on a dated entry, moved back to the file and line it came from. A
 * document's file check stays `raw`'s: a document's path is read from the
 * file that declares it.
 */
export function rebookInStockOrder<T extends Booked>(
  raw: T,
  stock: Booked,
  ordered: StockOrderedSource,
): T | undefined {
  if (stock.errors.some((error) => error.phase === "parse")) return undefined;
  const bookedFor = new Map<DatedBlock, Transaction>();
  for (const directive of stock.directives) {
    if (directive.type !== "transaction") continue;
    const marker = directive.meta?.[ordered.markerKey];
    if (typeof marker !== "string") continue;
    const block = ordered.transactions[Number(marker)];
    if (block === undefined || bookedFor.has(block)) return undefined;
    bookedFor.set(block, directive);
  }

  const taken = new Map<string, number>();
  const directives: DirectiveJson[] = [];
  for (const directive of raw.directives) {
    if (directive.type !== "transaction") {
      directives.push(directive);
      continue;
    }
    const index = taken.get(directive.date) ?? 0;
    taken.set(directive.date, index + 1);
    const block = ordered.loadOrder.get(directive.date)?.[index];
    const booked = block === undefined ? undefined : bookedFor.get(block);
    if (booked === undefined || !sameEntry(directive, booked)) return undefined;
    directives.push({ ...directive, postings: booked.postings });
  }
  for (const [day, blocks] of ordered.loadOrder) {
    if ((taken.get(day) ?? 0) !== blocks.length) return undefined;
  }

  const onEntry = (error: BeancountError, at: Origin | undefined) =>
    error.code === "BOOK" ||
    (at !== undefined &&
      error.phase !== "parse" &&
      !isDocumentValidationError(error) &&
      ordered.entryLines.get(at.file)?.has(at.line) === true);
  const placed = (error: BeancountError): Origin | undefined =>
    error.file != null && error.line != null
      ? { file: error.file, line: error.line }
      : undefined;
  const origin = (error: BeancountError, line: number | null) =>
    error.file === STOCK_ORDER_ENTRY_POINT && line !== null
      ? ordered.origins[line - 1]
      : undefined;
  const errors = [
    ...raw.errors.filter((error) => !onEntry(error, placed(error))),
    ...stock.errors.flatMap((error): BeancountError[] => {
      const at = origin(error, error.line);
      if (!onEntry(error, at)) return [];
      if (at === undefined) return [error];
      return [
        {
          ...error,
          file: at.file,
          line: at.line,
          end_line: origin(error, error.end_line)?.line ?? null,
        },
      ];
    }),
  ];
  return {
    ...raw,
    directives,
    errors,
    paddingTransactions: stock.paddingTransactions,
  };
}
