import BigNumber from "bignumber.js";
import type { DirectiveJson } from "@rustledger/wasm";
import type { BeancountErrorPublic } from "@/foundation/ledger-api-types";
import {
  bookedCostPerUnit,
  getDirectiveSourceLocation,
  isGeneratedDirective,
  type LedgerSnapshot,
  type ReplacedSourceRange,
} from "@/foundation/rustledger";
import {
  indexBlocks,
  transactionPostings,
} from "@/foundation/rustledger/block-index";
import { writtenScale } from "@/foundation/rustledger/decimal-context";
import { getPostingSourceLine } from "@/foundation/rustledger/plugins/provenance";
import {
  POSTING_HEAD,
  postingAmounts,
} from "@/foundation/rustledger/posting-syntax-errors";
import {
  legsOf,
  MOST_TYPED,
  moneyPlacesOf,
  sumOf,
  weightOf,
  type Leg,
  type Transaction,
} from "./lot-legs";
import { UNNAMED_LOT_CODE } from "./unnamed-lots";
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
 * A posting whose cost or price is in the currency of its own units
 * (w31-routine/810).
 *
 * Beancount balances a posting by its weight and books its units. `100.00 USD @
 * 1.08 USD` takes 108.00 from the card and adds 100.00 to the expense, so the
 * books stop summing to zero, and bean-check calls that valid. An agent gets
 * there from `100.00 EUR @ 1.08 USD`, which is refused where the account is
 * opened for USD only: it puts the currency right and leaves the price. `bea`
 * refuses such a posting (`self_rate_tail`), and here it is a new error, which
 * `allowInvalid` records. So is `@ 1 USD`, which changes no amount, but is a
 * price of USD in USD to the `implicit_prices` plugin.
 *
 * What is read is the entry as it is booked, so a cost of `{}` that booking
 * fills in from the other postings is found as well. One that booking refused
 * is read as it is written: to stock, dollars at a cost that leave an account
 * with plain ones find no lot, and the cost is why.
 */
export const SELF_PRICED_CODE = "SELF_PRICED";

/** A quotient of 28 digits is off by less than this many decimals show. */
const EXACT_PLACES = 12;

/**
 * Whether a posting is balanced in its own currency by a cost or a price. Stock
 * refuses a negative price, and a cost and a price in two currencies. An entry
 * that booking refused may lack the number of either.
 */
function isSelfPriced({ posting, currency }: Leg): boolean {
  if (posting.cost) return bookedCostPerUnit(posting)?.currency === currency;
  const { number, currency: pricedIn } = posting.price ?? {};
  return Boolean(number) && !number!.startsWith("-") && pricedIn === currency;
}

/** A line whose posting is priced in its own currency, which may take two lots. */
interface SelfPriced {
  line: number;
  account: string;
  currency: string;
  /** What it adds to the account, and what it is balanced as. */
  units: BigNumber;
  weight: BigNumber;
  /** Its units with the decimals they are typed with. */
  typed: string;
  isAtCost: boolean;
  isPriced: boolean;
}

/** `number` with at least `places` decimals. */
const padded = (number: BigNumber, places: number) =>
  number.toFixed(Math.max(places, number.dp()!));

function selfPricedIn(legs: readonly Leg[], lineno: number): SelfPriced[] {
  const alike = Map.groupBy(
    legs.filter(isSelfPriced),
    ({ posting }) => getPostingSourceLine(posting) ?? posting,
  );
  return [...alike.values()].map((parts) => {
    const { account, currency, posting } = parts[0]!;
    const units = sumOf(parts.map((part) => part.units));
    const weight = sumOf(parts.map((part) => weightOf(part).number));
    return {
      line: getPostingSourceLine(posting) ?? lineno,
      account,
      currency,
      units,
      weight: weight.dp(EXACT_PLACES),
      typed: padded(units, writtenScale(posting.units!.number!)),
      isAtCost: Boolean(posting.cost),
      isPriced: Boolean(posting.price),
    };
  });
}

/**
 * The amounts to send in place of each posting of `alike`, in one currency,
 * with no cost and no price.
 *
 * The `others` of the entry tell, where none of them is left open: a card that
 * is typed at the weight was charged that, and one that is typed at the units
 * was charged those, so the price is a slip. Where one is open, or agrees with
 * neither, it may be either. But a commodity that is no money is mostly priced
 * in the wrong currency then, as in `5 ACME @ 120 ACME`, and gets no amount.
 */
function amountsOf(
  alike: readonly SelfPriced[],
  others: readonly Leg[],
  isLeftOpen: boolean,
): string[][] {
  const { currency } = alike[0]!;
  const beside = others.filter((leg) => weightOf(leg).currency === currency);
  const left = sumOf(beside.map((leg) => weightOf(leg).number)).negated();
  const typed = isLeftOpen
    ? []
    : beside
        .filter((leg) => leg.currency === currency)
        .map(({ posting }) => writtenScale(posting.units!.number!))
        .filter((places) => places <= MOST_TYPED);
  const own = alike.map(
    ({ weight }) =>
      moneyPlacesOf(currency) ?? Math.min(weight.dp()!, MOST_TYPED),
  );
  const places = Math.max(...own, ...typed);
  // Stock allows what the amount with the fewest decimals does.
  const fewest = Math.min(
    places,
    ...[...typed, ...alike.map((one) => writtenScale(one.typed))].filter(
      (its) => its > 0,
    ),
  );
  const most = new BigNumber(alike.length).shiftedBy(-fewest);
  const offBy = (amounts: readonly BigNumber[]) =>
    left.minus(sumOf(amounts)).dp(places);
  const isMet = (amounts: readonly BigNumber[]) =>
    !isLeftOpen && offBy(amounts).abs().lte(most);

  const weights = alike.map(({ weight }) => weight.dp(places));
  const isCharged = isMet(weights);
  const isSlip = !isCharged && isMet(alike.map(({ units }) => units));
  if (isCharged) {
    // Each weight is rounded by itself, and the last takes what that leaves.
    const last = alike.findLastIndex(({ units, weight }) => !weight.eq(units));
    if (last >= 0) weights[last] = weights[last]!.plus(offBy(weights));
  }
  return alike.map(({ units, weight, typed: its }, at) => {
    // With its cents, or it would round a posting with no amount.
    const sent = writtenScale(its) > 0 ? padded(units, places) : its;
    if (isSlip || weight.eq(units) || weight.isZero()) return [sent];
    const amount = padded(weights[at]!, places);
    if (isCharged) return [amount];
    return moneyPlacesOf(currency) === undefined ? [] : [amount, sent];
  });
}

/** The posting on `line` as it is written, without its flag and its comment. */
function writtenAs(line: string): string | undefined {
  const head = POSTING_HEAD.exec(line);
  if (!head) return undefined;
  const rest = line.slice(head[0].length);
  const [amounts] = /^(?:"(?:[^"\\]|\\[^])*"|[^";])*/u.exec(rest)!;
  return `${head[1]} ${amounts.trim().replace(/\s+/gu, " ")}`;
}

/** The errors of the entries `judged` with such a posting, but for `errors`. */
function readSelfPriced(
  { directives }: LedgerSnapshot,
  { files }: LedgerFiles,
  judged: (entry: Transaction) => boolean,
  errors: readonly BeancountErrorPublic[] = [],
): EntryError[] {
  const blocks = indexBlocks(files);
  const found: EntryError[] = [];
  /** The `open` of each account that allows some currencies only. */
  const opens = new Map<string, Extract<DirectiveJson, { type: "open" }>>();

  const messageOf = (
    { account, currency, units, weight, typed, isAtCost, isPriced }: SelfPriced,
    written: string,
    amounts: readonly string[],
  ): string => {
    const rate = isAtCost ? "cost" : "price";
    const what = `${written} is ${isAtCost ? "held at a cost" : "priced"} in its own currency`;
    const [send, orSend] = amounts.map(
      (amount) => `\`${account} ${amount} ${currency}\``,
    );
    if (found.length > 0) {
      const forms = [send, orSend].filter((form) => form !== undefined);
      return `${what} too: ${forms.length > 0 ? `send ${forms.join(" or ")}, or ` : ""}name the other currency`;
    }
    const why = weight.eq(units)
      ? `which changes no amount, but values ${currency} in ${currency}`
      : `so Beancount would balance it as ${padded(weight, writtenScale(typed))} ${currency} but book ${typed} ${currency} to the account, and the books would no longer sum to zero`;
    if (send === undefined) {
      return `${what}, ${why}. Name the currency that the ${rate} is in, in place of ${currency}`;
    }
    const none = isAtCost && isPriced ? "no cost and no price" : `no ${rate}`;
    const slip = orSend ? `, or ${orSend} if the ${rate} is a slip` : "";
    const open = opens.get(account);
    const only = open
      ? `. ${account} is opened for ${open.currencies.join(", ")} only, so add any other currency to its \`open\` of ${open.date} first`
      : "";
    return `${what}, ${why}. In ${currency}, send it with ${none}: ${send}${slip}. If ${typed} or the ${rate} is in another currency, name that one${only}`;
  };

  for (const entry of directives) {
    if (entry.type === "open" && entry.currencies.length > 0) {
      opens.set(entry.account, entry);
    }
    if (entry.type !== "transaction" || !judged(entry)) continue;
    if (isGeneratedDirective(entry)) continue;
    const at = getDirectiveSourceLocation(entry);
    const legs = legsOf(entry);
    if (!at || !legs.some(isSelfPriced)) continue;
    const block = blocks.at(at.filename, at.lineno);
    const read = block && transactionPostings(block, postingAmounts);
    const isLeftOpen = read?.some((one) => isOpenPosting(one.read)) ?? false;
    const others = legs.filter((leg) => !isSelfPriced(leg));
    const all = selfPricedIn(legs, at.lineno);
    for (const alike of Map.groupBy(all, ({ currency }) => currency).values()) {
      const amounts = amountsOf(alike, others, isLeftOpen);
      alike.forEach((one, index) => {
        // A sale that names no lot is told its price with the lot.
        const isTold = errors.some(
          ({ code, source }) =>
            code === UNNAMED_LOT_CODE &&
            source?.filename === at.filename &&
            source.lineno === one.line,
        );
        if (isTold) return;
        const { currency, units, weight } = one;
        const line = block?.text.split("\n")[one.line - at.lineno] ?? "";
        const written =
          writtenAs(line) ?? `${one.account} ${one.typed} ${currency}`;
        found.push({
          key: [SELF_PRICED_CODE, currency, units, weight].join("\u0000"),
          error: {
            message: messageOf(one, written, amounts[index]),
            code: SELF_PRICED_CODE,
            severity: "error",
            source: { filename: at.filename, lineno: one.line },
          },
        });
      });
    }
  }
  return found;
}

/**
 * `errors` of the ledger a write would leave, with the postings that it brings
 * and that are priced in their own currency first.
 *
 * `written` are the lines of the entries the write brings. `replaced` is the
 * ledger that it finds, with the lines of those that it rewrites: an entry that
 * had the same posting there has no new error, whatever its account is now.
 */
export async function withSelfPriceErrors(
  errors: readonly BeancountErrorPublic[],
  ledger: LedgerFiles,
  written: readonly ReplacedSourceRange[],
  replaced?: ReplacedEntries,
): Promise<BeancountErrorPublic[]> {
  const days = daysWith(ledger, written, (line) => /^\s[^]*[{@]/u.test(line));
  if (days.size === 0) return [...errors];
  // Most prices are in another currency, and need no parse that places them.
  const { directives } = await parseUnplaced(ledger);
  const mayHave = directives.some(
    (entry) =>
      entry.type === "transaction" &&
      days.has(entry.date) &&
      legsOf(entry).some(isSelfPriced),
  );
  if (!mayHave) return [...errors];

  let found = readSelfPriced(
    await parsePlaced(ledger),
    ledger,
    startsIn(written),
    errors,
  );
  if (found.length > 0 && replaced && replaced.lines.length > 0) {
    const was = await parsePlaced(replaced.ledger);
    const isReplaced = startsIn(replaced.lines);
    found = notHad(found, readSelfPriced(was, replaced.ledger, isReplaced));
  }
  return [...found.map(({ error }) => error), ...errors];
}
