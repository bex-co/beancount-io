import BigNumber from "bignumber.js";
import type { BeancountErrorPublic } from "@/foundation/ledger-api-types";
import {
  getDirectiveSourceLocation,
  isGeneratedDirective,
  isUnbookedDirective,
  type LedgerSnapshot,
  type ReplacedSourceRange,
} from "@/foundation/rustledger";
import {
  indexBlocks,
  transactionPostings,
} from "@/foundation/rustledger/block-index";
import { writtenScale } from "@/foundation/rustledger/decimal-context";
import { getPostingSourceLine } from "@/foundation/rustledger/plugins/provenance";
import { postingAmounts } from "@/foundation/rustledger/posting-syntax-errors";
import {
  scanInferredToleranceDefaults,
  scanInferToleranceFromCost,
} from "@/foundation/rustledger/tolerance-options";
import {
  legsOf,
  leftBy,
  listed,
  moneyPlacesOf,
  MOST_TYPED,
  sumOf,
  weightOf,
  type Amount,
  type Leg,
  type Transaction,
} from "./lot-legs";
import { SELF_PRICED_CODE } from "./self-prices";
import { UNNAMED_LOT_CODE } from "./unnamed-lots";
import { UNTAKEN_GAIN_CODE } from "./untaken-gains";
import {
  daysWith,
  isOpenPosting,
  notHad,
  parsePlaced,
  parseUnplaced,
  startsIn,
  type EntryError,
  type LedgerFiles,
  type ReplacedEntries,
} from "./written-entries";

/**
 * A posting with no amount that Beancount rounds cents off (w31-routine/809).
 *
 * Beancount fills such a posting with what the others leave, rounded to the
 * decimals of the amount that has the fewest in its currency. `12.34 USD` and
 * `2.5 USD` take 14.8 from the card, not 14.84, and the same tolerance lets the
 * 0.04 that is left over pass. Most languages print 2.50 as `2.5`, so an agent
 * gets there easily. `bea` says so when it writes one (`rounded_legs.py`). Here
 * it is a new error, which `allowInvalid` records, as a write has nowhere to
 * put a remark and the books are wrong until the amount is corrected.
 *
 * What is refused is money lost: the amount is not the one that the others
 * leave, to the cent. That leaves alone a rate rounded to cents, the residue of
 * a total, and a third of a bill typed as `33.333 USD`, where the cent is what
 * the bank takes and `bea` remarks on the rest. In a commodity that is no money
 * the finest amount of the entry decides.
 */
export const ROUNDED_AMOUNT_CODE = "ROUNDED_AMOUNT";

/** The errors that give an entry other amounts: it is judged with those. */
const CORRECTING: ReadonlySet<string> = new Set([
  UNNAMED_LOT_CODE,
  UNTAKEN_GAIN_CODE,
  SELF_PRICED_CODE,
]);

/** A quotient of 28 digits is off by less than this many decimals show. */
const EXACT_PLACES = 12;
/** What a cost or a price tells of the decimals its currency is kept to. */
const RATE_PLACES = 2;

const isRated = ({ posting }: Leg) =>
  Boolean(posting.cost) || Boolean(posting.price);

/** The decimals that the amounts of `currency` are typed with. */
const typedPlaces = (legs: readonly Leg[], currency: string): number[] =>
  legs
    .filter((leg) => leg.currency === currency)
    .map(({ posting }) => writtenScale(posting.units!.number!));

/** The decimals that count in `currency`: its cents, or the finest typed. */
function placesIn(legs: readonly Leg[], currency: string): number {
  const rated = legs.some(
    (leg) => isRated(leg) && weightOf(leg).currency === currency,
  );
  return (
    moneyPlacesOf(currency) ??
    Math.min(
      Math.max(rated ? RATE_PLACES : 0, ...typedPlaces(legs, currency)),
      MOST_TYPED,
    )
  );
}

/** What the postings of an entry leave over that counts, in each currency. */
const lostBy = (legs: readonly Leg[]): Amount[] =>
  leftBy(legs.map(weightOf))
    .map(({ number, currency }) => ({
      number: number.dp(EXACT_PLACES),
      currency,
    }))
    .filter(({ number, currency }) =>
      number.abs().gt(new BigNumber(0.5).shiftedBy(-placesIn(legs, currency))),
    );

/** What an entry's posting with no amount gets in one currency. */
interface Filled {
  currency: string;
  booked: BigNumber;
  /** What the other postings leave for it, and the decimals to write it with. */
  exact: string;
  places: number;
  /** Whether the two differ by what counts. */
  isOff: boolean;
}

/** What the posting of `own` gets beside the `others`, whose sums are off by `losses`. */
function filledWith(
  own: readonly Leg[],
  others: readonly Leg[],
  losses: readonly Amount[],
): Filled[] {
  const all = [...own, ...losses].map(({ currency }) => currency);
  return [...new Set(all)].map((currency) => {
    const lost = losses.find((loss) => loss.currency === currency)?.number;
    const booked = sumOf(
      own.filter((leg) => leg.currency === currency).map(({ units }) => units),
    );
    const typed = typedPlaces(others, currency);
    const places = Math.max(
      placesIn(others, currency),
      ...typed.filter((its) => its <= MOST_TYPED),
    );
    const exact = booked
      .plus(lost ?? 0)
      .dp(places, BigNumber.ROUND_HALF_EVEN)
      .toFixed(places);
    return { currency, booked, exact, places, isOff: lost !== undefined };
  });
}

/** The errors of the entries `judged` whose posting with no amount is off. */
function readRounded(
  { directives }: LedgerSnapshot,
  { files, entryPoint }: LedgerFiles,
  judged: (entry: Transaction) => boolean,
  errors: readonly BeancountErrorPublic[] = [],
): EntryError[] {
  const blocks = indexBlocks(files);
  const source = [files[entryPoint] ?? ""];
  const allowed = scanInferredToleranceDefaults(source);
  const isFromCost = scanInferToleranceFromCost(source);
  const found: EntryError[] = [];

  /** The error of the posting to `account`, which gets all of `filled`. */
  const messageOf = (
    account: string,
    { currency, booked, exact, places }: Filled,
    filled: readonly Filled[],
    others: readonly Leg[],
  ): string => {
    const [coarsest] = others
      .filter((leg) => leg.currency === currency)
      .map(({ posting }) => posting.units!.number!)
      .filter((number) => writtenScale(number) > 0)
      .sort((a, b) => writtenScale(a) - writtenScale(b));
    // A cost or a price may set the tolerance too, and is not written finer.
    const coarse =
      coarsest !== undefined &&
      writtenScale(coarsest) < places &&
      !(isFromCost && others.some(isRated))
        ? coarsest
        : undefined;
    const gets = `${booked.toFixed()} ${currency}`;
    const decimals = coarse === undefined ? 0 : writtenScale(coarse);
    const why =
      coarse === undefined
        ? "the ledger's tolerance options round it"
        : `${coarse} ${currency} is written with ${decimals} decimal${decimals === 1 ? "" : "s"}`;
    const what =
      found.length === 0
        ? `${account} states no amount, and Beancount would book ${gets} to it, not the ${exact} ${currency} that the other postings leave, because ${why}`
        : `${account} states no amount either, and would get ${gets}, not ${exact} ${currency}, because ${why}`;
    const forms = filled.map(
      (one) => `${account} ${one.exact} ${one.currency}`,
    );
    const give = `ive the posting its amount: ${listed(forms)}`;
    return coarse === undefined
      ? `${what}. G${give}`
      : `${what}. Write amounts in ${currency} with at least ${places} decimals, as \`${new BigNumber(coarse).toFixed(places)} ${currency}\`, or g${give}`;
  };

  for (const entry of directives) {
    if (entry.type !== "transaction" || !judged(entry)) continue;
    if (isGeneratedDirective(entry) || isUnbookedDirective(entry)) continue;
    const legs = legsOf(entry);
    const lost = lostBy(legs);
    const at = getDirectiveSourceLocation(entry);
    const block =
      lost.length > 0 && at ? blocks.at(at.filename, at.lineno) : undefined;
    if (!at || !block) continue;
    const blank = transactionPostings(block, postingAmounts)?.find(({ read }) =>
      isOpenPosting(read),
    );
    if (!blank) continue;
    const end = at.lineno + block.text.split("\n").length;
    const isCorrected = errors.some(
      ({ code, source: of }) =>
        code != null &&
        CORRECTING.has(code) &&
        of?.filename === at.filename &&
        of.lineno >= at.lineno &&
        of.lineno < end,
    );
    if (isCorrected) continue;

    const own = legs.filter(
      ({ posting }) => getPostingSourceLine(posting) === blank.line,
    );
    const others = legs.filter((leg) => !own.includes(leg));
    // A default tolerance that covers it is the ledger's own wish. The one of
    // `*` is for a currency that has no amount with decimals.
    const losses = lost.filter(({ number, currency }) => {
      const isTyped = typedPlaces(others, currency).some(
        (places) => places > 0,
      );
      const any = isTyped ? undefined : allowed.get("*");
      return number.abs().gt(allowed.get(currency) ?? any ?? 0);
    });
    const filled = filledWith(own, others, losses);
    for (const one of filled.filter(({ isOff }) => isOff)) {
      const { currency, booked, exact } = one;
      found.push({
        key: [ROUNDED_AMOUNT_CODE, currency, booked, exact].join("\u0000"),
        error: {
          message: messageOf(blank.read.account, one, filled, others),
          code: ROUNDED_AMOUNT_CODE,
          severity: "error",
          source: { filename: at.filename, lineno: blank.line },
        },
      });
    }
  }
  return found;
}

/**
 * `errors` of the ledger a write would leave, with the postings with no amount
 * that it brings and that Beancount rounds off first.
 *
 * `written` are the lines of the entries the write brings. `replaced` is the
 * ledger that it finds, with the lines of those that it rewrites: an entry that
 * was rounded the same there has no new error.
 */
export async function withRoundingErrors(
  errors: readonly BeancountErrorPublic[],
  ledger: LedgerFiles,
  written: readonly ReplacedSourceRange[],
  replaced?: ReplacedEntries,
): Promise<BeancountErrorPublic[]> {
  const days = daysWith(ledger, written, (line) => {
    const read = /^\s/u.test(line) ? postingAmounts(line) : undefined;
    return read !== undefined && isOpenPosting(read);
  });
  if (days.size === 0) return [...errors];
  // Most entries leave nothing over, and need no parse that places them.
  const { directives } = await parseUnplaced(ledger);
  const mayLose = directives.some(
    (entry) =>
      entry.type === "transaction" &&
      days.has(entry.date) &&
      lostBy(legsOf(entry)).length > 0,
  );
  if (!mayLose) return [...errors];

  let found = readRounded(
    await parsePlaced(ledger),
    ledger,
    startsIn(written),
    errors,
  );
  if (found.length > 0 && replaced && replaced.lines.length > 0) {
    const was = await parsePlaced(replaced.ledger);
    const isReplaced = startsIn(replaced.lines);
    found = notHad(found, readRounded(was, replaced.ledger, isReplaced));
  }
  return [...found.map(({ error }) => error), ...errors];
}
