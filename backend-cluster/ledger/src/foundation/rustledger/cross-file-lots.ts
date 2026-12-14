import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import { numberValue } from "./check-closing";
import { readCrossFileSource } from "./cross-file-order";
import { isDocumentValidationError } from "./document-validation";
import { BALANCE } from "./duplicate-balances";
import {
  DATED_HEADER,
  DIRECTIVE_SORT_ORDER,
  headerType,
} from "./entry-sort-order";
import { PAD_HEADER } from "./pad-tolerance";
import { withDeclarationsRecovered } from "./parseable-files";
import { scanDirectives } from "./plugins/collect-plugins";
import { SOURCE_DATE, sourceDateOf } from "./source-date";
import {
  loadedFiles,
  type PushScope,
  PushScopes,
  splitIntoBlocks,
  stockLoadOrder,
} from "./source-slice";
import { withStockLines } from "./stock-lines";
import { withStrayQuotesMasked } from "./stray-quotes";

/**
 * Same-day lots, pads and balances in two files (w31-routine/178, w31-routine/331, w31-routine/375).
 *
 * Stock sorts a day's entries by type and then by line number alone, with no
 * file name in the key (`entry_sortkey`), and books them in that order. The
 * engine sorts and books inside `Ledger.fromFiles` in load order: the entry
 * point's entries first, then each include's, depth first. Two purchases into
 * one account on one day, written in two files, are therefore booked in the
 * other order whenever the file loaded later has its purchase on a lower
 * line, and a later FIFO or LIFO sale takes another lot than stock (w31-routine/176).
 * Of two pads of one account on one day, stock's pad plugin pads from the one
 * on the later line and the engine from the one it loads last, so with two
 * source accounts the padding posted to the other one (w31-routine/331). Of two
 * balances of a padded account on one day, stock's pad plugin fills the pad
 * for the one it meets first and the engine for the one it loads first, so
 * with two amounts the padding, the account's balance up to the next pad and
 * the balance reported as failing were the other one's (w31-routine/375).
 *
 * In one file load order is line order, so the engine books a file written in
 * stock's order as stock does. A ledger that needs it is booked a second
 * time from such a file: every dated entry of every loaded file, byte for byte,
 * in stock's order. Each transaction's booked postings, the padding and the
 * prices `implicit_prices` draws from them (w31-routine/369) then replace the ones the
 * engine booked from the files as written, and the checks of every dated
 * entry come from that second run too, placed back on the line they came
 * from. Everything else (the directives' order, tags and metadata,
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
function crossFileLotDays(
  files: FileMap,
  read: (file: string) => string,
): Set<string> {
  const days = new Set<string>();
  const withCost = Object.entries(files).filter(([, source]) =>
    source.includes("{"),
  );
  if (withCost.length < 2) return days;
  const fileOf = new Map<string, string>();
  for (const [file] of withCost) {
    const text = read(file);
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
const PAD_HEADERS = withStockLines(new RegExp(PAD_HEADER.source, "gmu"));

/**
 * The days on which two files pad one account. Cheap and loose like
 * {@link crossFileLotDays}: a pad-shaped line inside a string only costs the
 * order check below.
 */
function crossFilePadDays(
  files: FileMap,
  read: (file: string) => string,
): Set<string> {
  const days = new Set<string>();
  const fileOf = new Map<string, string>();
  for (const [file, source] of Object.entries(files)) {
    if (!source.includes("pad")) continue;
    for (const [, date, account] of read(file).matchAll(PAD_HEADERS)) {
      const day = sourceDateOf(date!)!;
      const key = `${day}|${account}`;
      const first = fileOf.get(key);
      if (first === undefined) fileOf.set(key, file);
      else if (first !== file) days.add(day);
    }
  }
  return days;
}

/** A balance keyword, where a line may hold a balance header (spaced or date-glued). */
const BALANCE_KEYWORD = /[\d \t\r]balance[ \t\r]/gu;

/** A balance header's date, account, and the rest of its line. */
const BALANCE_HEADER = withStockLines(
  new RegExp(
    String.raw`^(${SOURCE_DATE})[ \t\r]*balance[ \t\r]+(\S+)(.*)$`,
    "u",
  ),
);
/** A trailing comment. */
const COMMENT = withStockLines(/;.*$/u);

/**
 * The days on which two files assert one account's balance, written two ways.
 * Cheap and loose like {@link crossFilePadDays}: one amount written two ways
 * (`80` and `80.00`, another tolerance or comment) only costs the order check
 * below, and twins written alike, a statement's balance copied into the
 * ledger, stay off it.
 */
function crossFileBalanceDays(
  files: FileMap,
  read: (file: string) => string,
): Set<string> {
  // Each day and account's first balance, and whether another file, and
  // another spelling, asserts it too.
  const seen = new Map<
    string,
    { file: string; written: string; files: boolean; spellings: boolean }
  >();
  const days = new Set<string>();
  for (const [file, source] of Object.entries(files)) {
    if (!source.includes("balance")) continue;
    const text = read(file);
    for (const { index } of text.matchAll(BALANCE_KEYWORD)) {
      const start = text.lastIndexOf("\n", index) + 1;
      const end = text.indexOf("\n", index);
      const line = text.slice(start, end === -1 ? text.length : end);
      const header = BALANCE_HEADER.exec(line.replace(/\r$/u, ""));
      if (header === null) continue;
      const [, date, account, rest] = header;
      const day = sourceDateOf(date!)!;
      const key = `${day}|${account}`;
      const written = rest!.replace(COMMENT, "").trim().replace(/\s+/gu, " ");
      const first = seen.get(key);
      if (first === undefined) {
        seen.set(key, { file, written, files: false, spellings: false });
        continue;
      }
      first.files ||= first.file !== file;
      first.spellings ||= first.written !== written;
      if (first.files && first.spellings) days.add(day);
    }
  }
  return days;
}

/** One dated entry of a loaded file. */
interface DatedBlock {
  file: string;
  /**
   * The file's place in the order stock's loader reads the files, breadth
   * first (`stockLoadOrder`), which breaks a tie on one line of two files.
   */
  stockRank: number;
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

/**
 * Stock's order: date, type rank, line number, then for a tie the order its
 * loader read the files in (w31-routine/374, w31-routine/375), which differs from the engine's
 * depth-first load order under nested includes.
 */
function stockOrder(left: DatedBlock, right: DatedBlock): number {
  if (left.date !== right.date) return left.date < right.date ? -1 : 1;
  const rank =
    (DIRECTIVE_SORT_ORDER[left.type as DirectiveJson["type"]] ?? 0) -
    (DIRECTIVE_SORT_ORDER[right.type as DirectiveJson["type"]] ?? 0);
  if (rank !== 0) return rank;
  if (left.startLine !== right.startLine)
    return left.startLine - right.startLine;
  return left.stockRank - right.stockRank;
}

/**
 * Whether the engine fills a pad for another of one account's same-day
 * balances in one currency than stock. `balances` are those balances in load
 * order, each with its amount. Stock's pad plugin pads for the first it meets
 * (the next, when that one passes), the engine for the first it loads
 * (w31-routine/375); twins pad alike in any order.
 */
function balancesInAnotherOrder(
  balances: ReadonlyArray<[DatedBlock, string]>,
): boolean {
  const asStock = [...balances].sort((left, right) =>
    stockOrder(left[0], right[0]),
  );
  return balances.some(([, amount], index) => amount !== asStock[index]![1]);
}

/** A balance's amount, `80` and `80.00` alike. */
function balanceAmount(written: string): string {
  return numberValue(written)?.toFixed() ?? written.trim();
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
 * engine from the last it loads (w31-routine/331).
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
 * two files has its transactions in another order than stock's, a day two
 * files pad one account on is padded from another source than stock's, or a
 * padded account's balances on a day two files assert it on come in another
 * order than stock's; `undefined` when the engine's order already is stock's.
 */
function reorderedEntries(
  files: FileMap,
  entryPoint: string,
): LoadedEntries | undefined {
  const normalized = new Map<string, string>();
  const read = (file: string): string => {
    let text = normalized.get(file);
    if (text === undefined) {
      text = readCrossFileSource(files[file] ?? "");
      normalized.set(file, text);
    }
    return text;
  };
  const days = crossFileLotDays(files, read);
  const padDays = crossFilePadDays(files, read);
  const balanceDays = crossFileBalanceDays(files, read);
  if (days.size === 0 && padDays.size === 0 && balanceDays.size === 0) {
    return undefined;
  }
  const blocks: DatedBlock[] = [];
  const loadOrder = new Map<string, DatedBlock[]>();
  // Each account's pads on such a day, in load order, with their sources.
  const pads = new Map<string, Array<[DatedBlock, string]>>();
  // Each account's first pad day.
  const firstPads = new Map<string, string>();
  // Each account and currency's balances on such a day, in load order, with
  // their amounts.
  const balances = new Map<
    string,
    { account: string; date: string; list: Array<[DatedBlock, string]> }
  >();
  const stockRanks = new Map(
    stockLoadOrder(files, entryPoint).map((file, rank) => [file, rank]),
  );
  loadedFiles(files, entryPoint).forEach((file) => {
    const scopes = new PushScopes();
    for (const block of splitIntoBlocks(read(file))) {
      if (scopes.apply(block.text)) continue;
      if (!block.isDated) continue;
      const keyword = DATED_HEADER.exec(block.text)?.[1];
      const date = sourceDateOf(block.text);
      if (keyword === undefined || date === undefined) continue;
      const entry = {
        file,
        stockRank: stockRanks.get(file)!,
        startLine: block.startLine,
        headerEndLine: block.headerEndLine,
        text: block.text,
        date,
        type: headerType(keyword),
        scope: scopes.snapshot(),
      };
      blocks.push(entry);
      if (entry.type === "pad") {
        const [, , account, source] = PAD_HEADER.exec(block.text) ?? [];
        if (account === undefined) continue;
        const first = firstPads.get(account);
        if (first === undefined || date < first) firstPads.set(account, date);
        if (!padDays.has(date)) continue;
        const key = `${date}|${account}`;
        const day = pads.get(key);
        if (day) day.push([entry, source!]);
        else pads.set(key, [[entry, source!]]);
        continue;
      }
      if (entry.type === "balance" && balanceDays.has(date)) {
        const header = block.text.split("\n", 1)[0]!.replace(/\r$/u, "");
        const [, account, amount, currency] = BALANCE.exec(header) ?? [];
        if (account === undefined) continue;
        const key = `${date}|${account}|${currency}`;
        const day = balances.get(key);
        const balance: [DatedBlock, string] = [entry, balanceAmount(amount!)];
        if (day) day.list.push(balance);
        else balances.set(key, { account, date, list: [balance] });
        continue;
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
    }) ||
    [...pads.values()].some(padsFromAnotherSource) ||
    [...balances.values()].some(({ account, date, list }) => {
      // A pad on the day itself comes after its balances.
      const pad = firstPads.get(account);
      return pad !== undefined && pad < date && balancesInAnotherOrder(list);
    });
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
 * engine books a day's lots from two of them in another order, pads an
 * account from another source, or for another of its same-day balances
 * (`reorderedEntries`); `undefined` otherwise.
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
  const entryPointSource = files[entryPoint] ?? "";
  if (
    entryPointSource.includes("option") ||
    entryPointSource.includes("plugin")
  ) {
    const { ranges } = scanDirectives(entryPointSource);
    if (ranges.length > 0) {
      const body = entryPointSource.startsWith("\uFEFF")
        ? entryPointSource.slice(1)
        : entryPointSource;
      const entryLines = withDeclarationsRecovered(
        withStrayQuotesMasked(body),
      ).split("\n");
      for (const { line, endLine } of ranges) {
        for (let at = line; at <= endLine; at += 1) {
          const raw = entryLines[at - 1] ?? "";
          write(at === line ? raw.replace(/^[ \t]+/u, "") : raw, {
            file: entryPoint,
            line: at,
          });
        }
      }
    }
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
type Price = Extract<DirectiveJson, { type: "price" }>;

/** A price as the engine writes it: two parses of one source write it alike. */
const priceKey = (price: Price) =>
  [price.date, price.currency, price.amount.number, price.amount.currency].join(
    "\u0000",
  );

/** How many times each price is listed. */
function priceCounts(directives: readonly DirectiveJson[]) {
  const counts = new Map<string, number>();
  for (const directive of directives) {
    if (directive.type !== "price") continue;
    const key = priceKey(directive);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/**
 * `directives` with the prices `stock` lists. The engine's `implicit_prices`
 * draws from the postings as it booked them, so the files as written drew the
 * prices of the engine's order (w31-routine/369): a sale `{} @ 120 USD` in
 * `main.bean` that it booked before the same-day buy in an included file that
 * it sells from failed and drew no price, and a sale at the lot's cost booked
 * first opened a short lot, which the buy then reduced and drew no cost. Both
 * parses list each written price, so only drawn ones differ.
 *
 * A price both list stays where `directives` lists it, a written one ahead of
 * the drawn ones, so `restoreEntrySortOrder` still reads the written ones in
 * load order. One that only `directives` lists goes, its last listing first.
 * One that only `stock` lists closes its day's entries, before the day's
 * documents and closes, where the engine lists the prices it draws.
 */
function withStockBookedPrices(
  directives: DirectiveJson[],
  stock: readonly DirectiveJson[],
): DirectiveJson[] {
  const wanted = priceCounts(stock);
  const own = priceCounts(directives);
  const missing = new Map<string, number>();
  for (const [key, count] of wanted) {
    const more = count - (own.get(key) ?? 0);
    if (more > 0) missing.set(key, more);
  }
  if (
    missing.size === 0 &&
    [...own].every(([key, count]) => wanted.get(key) === count)
  ) {
    return directives;
  }
  // The prices only `stock` lists: its last listings of each, in its order.
  const added: Price[] = [];
  for (let at = stock.length - 1; at >= 0; at -= 1) {
    const price = stock[at]!;
    if (price.type !== "price") continue;
    const key = priceKey(price);
    const more = missing.get(key) ?? 0;
    if (more === 0) continue;
    missing.set(key, more - 1);
    added.push(price);
  }
  added.reverse();
  const result: DirectiveJson[] = [];
  let next = 0;
  for (const directive of directives) {
    while (
      next < added.length &&
      (added[next]!.date < directive.date ||
        (added[next]!.date === directive.date &&
          (DIRECTIVE_SORT_ORDER[directive.type] ?? 0) > 0))
    ) {
      result.push(added[next]!);
      next += 1;
    }
    if (directive.type === "price") {
      const key = priceKey(directive);
      const count = wanted.get(key) ?? 0;
      if (count === 0) continue;
      wanted.set(key, count - 1);
    }
    result.push(directive);
  }
  result.push(...added.slice(next));
  return result;
}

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
 * postings, the padding, the prices drawn from them and every check of a
 * dated entry taken from `stock`, its parse of {@link stockOrderedSource}. A day's transactions come in load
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
    directives: withStockBookedPrices(directives, stock.directives),
    errors,
    paddingTransactions: stock.paddingTransactions,
  };
}
