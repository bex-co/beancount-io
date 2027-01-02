import type { PostingJson } from "@rustledger/wasm";
import { keyOf } from "./lot-holding";
import type { Leg, Transaction } from "./lot-legs";
import { notHad } from "./written-entries";

/**
 * Lots that a write takes from under an entry it does not touch
 * (w31-routine/803).
 *
 * A purchase that is moved to another broker, dated later, given another
 * ticker or deleted leaves the sale below it as it was. Where the account has
 * nothing else of the commodity, Beancount books that sale as a short opened
 * at its cost: bean-check passes, and `capital-gains` loses it. `bea` refuses
 * an update that does so (`stranded_by` in its `unheld_lots.py`), and so do the
 * edits, deletions and moves here.
 *
 * An entry that is added with an earlier date does the same where it takes all
 * that the account has left of the commodity (w31-routine/805). `bea` writes it
 * with a warning, as a transfer that is recorded late is right and the sale can
 * name the new account only after it. Here it is an error, which `allowInvalid`
 * records: a write has nowhere to put a warning, and one that leaves the sale a
 * part of its units was refused already, by booking.
 *
 * The entry is not judged by how it reads, as one that a write brings is
 * (`unheld-lots.ts`): it took a lot before the write, and takes none after it.
 * So what the ledger had already is left alone.
 */

/** A posting that gives up units at a cost, with no lot known to be there. */
export interface Lack {
  posting: PostingJson;
  /** What tells it in the ledger before and after a write ({@link lackKey}). */
  key: string;
  /**
   * `unknown` where the ledger does not tell (`isTold` in `unheld-lots.ts`): no
   * write is blamed for it, before or after. `later` where an entry below it on its day brings
   * the units. Of the others, `short` reads as a short being opened, and
   * `unheld` does not.
   */
  kind: "unknown" | "later" | "unheld" | "short";
}

/** A posting by what a write elsewhere leaves alone: not its lot, nor its line. */
export const lackKey = (
  { date, payee, narration }: Transaction,
  leg: Leg,
): string =>
  [date, payee ?? "", narration ?? "", keyOf(leg), leg.units.toFixed()].join(
    "\u0000",
  );

/** The postings with no lot `after` a write that had one `before` it. */
export function strandedBy(
  before: readonly Lack[],
  after: readonly Lack[],
): ReadonlySet<PostingJson> {
  const lost = [
    ...notHad(after, before),
    // One above its purchase of the day can lose it too. It may also be a short
    // that the day covered, and this tells them apart by how they read.
    ...notHad(
      after.filter(({ kind }) => kind === "unheld"),
      before.filter(({ kind }) => kind !== "later"),
    ),
  ];
  return new Set(lost.map(({ posting }) => posting));
}
