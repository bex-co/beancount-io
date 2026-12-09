import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import {
  headerNarration,
  indexBlocks,
  transactionPostings,
} from "./block-index";
import { entryKey } from "./book-errors";
import { elided } from "./interpolation-rounding";
import { isUnbookedDirective } from "./plugins/provenance";
import { postingDecimals } from "./posting-syntax-errors";
import { sourceDateOf } from "./source-date";
import {
  includeTraversalOrder,
  isTransactionBlock,
  type SourceBlock,
} from "./source-slice";

/**
 * The engine's words for a posting to an account that is not open on the
 * posting's date, each naming the account: never opened, opened later, or
 * closed before.
 */
const INACTIVE_POSTING = [
  /^Account (\S+) was never opened$/u,
  /^Account (\S+) used on \S+ but not opened until \S+$/u,
  /^Posting to inactive account (\S+) on /u,
];

/** The account an error of {@link INACTIVE_POSTING} names. */
const inactiveAccount = (error: BeancountError): string | undefined =>
  INACTIVE_POSTING.map((pattern) => pattern.exec(error.message)?.[1]).find(
    (match) => match !== undefined,
  );

/**
 * One error per account an entry names while the account is not open. Stock's
 * `validate_active_accounts` reads an entry's accounts as a set
 * (`getters.get_entry_accounts`), so a transaction that posts to an unopened
 * or closed account twice is one error. The engine checks each posting, so
 * hosted read the same error once per posting, and a write's preview listed
 * it twice (w31-routine/338). The first error of a code that names an account on an
 * entry's line stays; the engine's "used on … but not opened until …" and its
 * "never opened" for an interpolated posting are one error, as
 * `reportPreOpenUses` words both alike.
 *
 * Read where each entry has a line of its own: the engine's errors over the
 * source, or over the stream a plugin transformed, before its lines are read
 * back as the source's. A copy `amortize_over` makes shares its original's
 * line there, and stock reports the account once for each copy. An error
 * with no line is kept: nothing tells its entry apart.
 */
export function oncePerAccountPerEntry(
  errors: readonly BeancountError[],
): BeancountError[] {
  const seen = new Set<string>();
  return errors.filter((error) => {
    if (!error.file || !error.line) return true;
    const account = inactiveAccount(error);
    if (account === undefined) return true;
    const key = `${error.code}\0${error.file}\0${error.line}\0${account}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;

/** A transaction block's date and narration, as the stream's entry has them. */
function blockKey(block: SourceBlock): string | undefined {
  const date = sourceDateOf(block.text);
  const narration = headerNarration(block);
  return date === undefined || narration === undefined
    ? undefined
    : entryKey(date, narration);
}

/**
 * The errors without each of {@link INACTIVE_POSTING} that only a blank
 * posting stock drops raises. Stock fills a posting left with no amount from
 * its currency group's residual, and drops it where that residual is zero
 * (`interpolate_group`, `booking_full.py`): a tip leg left blank beside two
 * legs that already balance names no account in the booked entry, so
 * `validate_active_accounts` and Fava read it clean. The engine checks the
 * transaction as written, so its account read never opened, closed or not
 * yet opened, and a write that added such a leg was refused (w31-routine/356).
 *
 * An error goes where every line of its entry that names the account is a
 * blank posting, and the entry booked without a posting to it. The entry is
 * the stream's transaction with the block's date and narration; where blocks
 * and transactions sharing them differ in number (a header over several
 * lines, a plugin's copy), or one of them failed to book or posts to the
 * account, the error stays. Read in the source as written, before the
 * ledger fills an elided leg with stock's number.
 */
export function withoutDroppedBlankPostingErrors(
  errors: readonly BeancountError[],
  directives: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
): BeancountError[] {
  if (!errors.some((error) => inactiveAccount(error) !== undefined)) {
    return [...errors];
  }
  const index = indexBlocks(files);
  let twins: Map<string, Transaction[]> | undefined;
  let blocks: Map<string, number> | undefined;
  const dropped = (error: BeancountError): boolean => {
    const account = inactiveAccount(error);
    if (account === undefined || !error.file || !error.line) return false;
    const block = index.at(error.file, error.line);
    if (block === undefined) return false;
    const key = blockKey(block);
    const legs = (transactionPostings(block, postingDecimals) ?? []).filter(
      ({ read }) => read.account === account,
    );
    if (
      key === undefined ||
      legs.length === 0 ||
      !legs.every(({ read }) => elided(read))
    ) {
      return false;
    }
    if (twins === undefined) {
      twins = new Map();
      for (const directive of directives) {
        if (directive.type !== "transaction") continue;
        const twin = entryKey(directive.date, directive.narration ?? "");
        const list = twins.get(twin);
        if (list === undefined) twins.set(twin, [directive]);
        else list.push(directive);
      }
    }
    if (blocks === undefined) {
      blocks = new Map();
      for (const file of includeTraversalOrder(files, entryPoint)) {
        for (const written of index.blocks(file)) {
          if (!isTransactionBlock(written)) continue;
          const at = blockKey(written);
          if (at !== undefined) blocks.set(at, (blocks.get(at) ?? 0) + 1);
        }
      }
    }
    const entries = twins.get(key) ?? [];
    return (
      entries.length > 0 &&
      entries.length === blocks.get(key) &&
      entries.every(
        (entry) =>
          !isUnbookedDirective(entry) &&
          !entry.postings.some((posting) => posting.account === account),
      )
    );
  };
  return errors.filter((error) => !dropped(error));
}
