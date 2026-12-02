import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import {
  headerNarration,
  indexBlocks,
  transactionPostings,
} from "./block-index";
import {
  bookErrorEntryKey,
  entryKey,
  transactionEntryKey,
} from "./book-errors";
import { postingCurrencies } from "./posting-syntax-errors";
import type { SourceBlock } from "./source-slice";
import { sourceDateOf } from "./source-date";

/**
 * A transaction with more than one auto posting (w31/216).
 *
 * Stock's `categorize_by_currency` allows one posting with no amount (the
 * account alone, an auto posting) per transaction, whatever its currencies.
 * It reports `You may not have more than one auto-posting per currency` on
 * the last one, and `_book` leaves the whole transaction out of its entries
 * (`booking_full.py:164-167`, `450-459`): no balance, BQL row or assertion
 * sees any of its postings.
 *
 * The engine reports `E3002` "Transaction has 2 postings with missing
 * amounts" on the transaction's first line instead. In one currency it fails
 * the booking too, a second error for one mistake (`BOOK` "cannot infer
 * currency", or "(2 unknowns)" beside a residual). In two currencies it
 * books each auto posting against one currency's residual and marks nothing,
 * so every balance counted the transaction and a later assertion that
 * relied on it passed.
 */

/** Stock's error for a transaction's second auto posting. */
const AUTO_POSTINGS =
  "You may not have more than one auto-posting per currency";

/** The engine's error for a transaction with more than one elided posting. */
const MISSING_AMOUNTS = /^Transaction has \d+ postings with missing amounts;/u;

/** A transaction stock refuses for its auto postings, on its first line. */
interface Refusal {
  file: string;
  line: number;
  /** Its postings' accounts, in order. */
  accounts: string;
  error: BeancountError;
}

/**
 * Whether the engine reported a transaction with more than one posting it
 * has no amount for, which stock may refuse whole: most ledgers never do.
 */
export function reportsMissingAmounts(
  errors: readonly BeancountError[],
): boolean {
  return errors.some(
    (error) => error.code === "E3002" && MISSING_AMOUNTS.test(error.message),
  );
}

const placed = (
  error: BeancountError,
): error is BeancountError & { file: string; line: number } =>
  typeof error.file === "string" && typeof error.line === "number";

const placeOf = (file: string, line: number) => `${file}\u0000${line}`;

const accountsOf = (accounts: readonly { account: string }[]) =>
  accounts.map(({ account }) => account).join("\u0000");

/** A source block's postings, and the date and narration it is keyed by. */
function readBlock(block: SourceBlock) {
  const narration = headerNarration(block);
  const date = sourceDateOf(block.text);
  const postings = transactionPostings(block, postingCurrencies);
  if (narration === undefined || date === undefined || postings === null) {
    return undefined;
  }
  return { key: entryKey(date, narration), postings };
}

/**
 * The transactions stock refuses for a second auto posting, found by the
 * engine's `E3002` on each one's first line, in `directives` (a booking of
 * `files`) and its `errors`. Each comes with stock's one error, on its last
 * auto posting's line, and `replaces` tells the engine's errors that stock
 * does not report beside it: every error on the transaction's first line but
 * a parse error, and each `BOOK` error that names its date and narration.
 *
 * The auto postings are read off the text, as stock's parser reads a posting:
 * `E3002` also counts a posting with a currency and no number, or a price and
 * no units, which stock refuses otherwise. A transaction is told by its date
 * and narration, as `unbookedTransactions` tells it. Of twins that share them,
 * a refused one is taken when they are all refused, or else by its accounts
 * in order, when no other twin's text writes them and one transaction in the
 * stream has them. One whose header runs over several lines, or whose text
 * does not read, is left as the engine booked it.
 */
export function autoPostingRefusals(
  directives: readonly DirectiveJson[],
  errors: readonly BeancountError[],
  files: FileMap,
): {
  refused: DirectiveJson[];
  errors: BeancountError[];
  replaces: (error: BeancountError) => boolean;
} {
  const found = {
    refused: [] as DirectiveJson[],
    errors: [] as BeancountError[],
    replaces: (_error: BeancountError) => false,
  };
  const reported = errors
    .filter(placed)
    .filter(
      (error) => error.code === "E3002" && MISSING_AMOUNTS.test(error.message),
    );
  if (reported.length === 0) return found;

  const index = indexBlocks(files);
  const byKey = new Map<string, Refusal[]>();
  const seen = new Set<string>();
  for (const { file, line } of reported) {
    if (seen.has(placeOf(file, line))) continue;
    seen.add(placeOf(file, line));
    const block = index.at(file, line);
    const read = block && readBlock(block);
    const autos = read?.postings.filter((posting) => posting.read.auto);
    if (read === undefined || autos === undefined || autos.length < 2) {
      continue;
    }
    const list = byKey.get(read.key) ?? [];
    list.push({
      file,
      line,
      accounts: accountsOf(read.postings.map(({ read }) => read)),
      error: {
        message: AUTO_POSTINGS,
        code: "BOOK",
        phase: "validate",
        hint: null,
        file,
        line: autos[autos.length - 1]!.line,
        column: 1,
        end_line: null,
        end_column: null,
        severity: "error",
      },
    });
    byKey.set(read.key, list);
  }
  if (byKey.size === 0) return found;

  const transactions = new Map<string, DirectiveJson[]>();
  for (const directive of directives) {
    if (directive.type !== "transaction") continue;
    const key = transactionEntryKey(directive);
    if (!byKey.has(key)) continue;
    const list = transactions.get(key) ?? [];
    list.push(directive);
    transactions.set(key, list);
  }
  // The accounts each twin's text writes, read only for twins not all refused.
  let written: Map<string, string[]> | undefined;
  const writtenAccounts = (key: string): string[] => {
    if (written === undefined) {
      written = new Map();
      for (const file of Object.keys(files)) {
        for (const block of index.blocks(file)) {
          const read = readBlock(block);
          if (read === undefined || !byKey.has(read.key)) continue;
          const list = written.get(read.key) ?? [];
          list.push(accountsOf(read.postings.map(({ read }) => read)));
          written.set(read.key, list);
        }
      }
    }
    return written.get(key) ?? [];
  };
  const keys = new Set<string>();
  const places = new Set<string>();
  const take = (key: string, directive: DirectiveJson, refusal: Refusal) => {
    keys.add(key);
    places.add(placeOf(refusal.file, refusal.line));
    found.refused.push(directive);
    found.errors.push(refusal.error);
  };
  for (const [key, refusals] of byKey) {
    const list = transactions.get(key) ?? [];
    if (list.length === refusals.length) {
      list.forEach((directive, at) => take(key, directive, refusals[at]!));
      continue;
    }
    for (const refusal of refusals) {
      const matches = list.filter(
        (directive) =>
          directive.type === "transaction" &&
          accountsOf(directive.postings) === refusal.accounts,
      );
      const rivals = writtenAccounts(key).filter(
        (accounts) => accounts === refusal.accounts,
      );
      if (matches.length === 1 && rivals.length === 1) {
        take(key, matches[0]!, refusal);
      }
    }
  }
  // A `BOOK` error names a transaction by its date and narration alone: it
  // is dropped only when every transaction it may name is refused.
  const named = new Set(
    [...keys].filter((key) =>
      (transactions.get(key) ?? []).every((directive) =>
        found.refused.includes(directive),
      ),
    ),
  );
  found.replaces = (error) => {
    if (error.severity !== "error" || error.phase === "parse") return false;
    if (placed(error) && places.has(placeOf(error.file, error.line))) {
      return true;
    }
    const key = bookErrorEntryKey(error);
    return key !== undefined && named.has(key);
  };
  return found;
}
