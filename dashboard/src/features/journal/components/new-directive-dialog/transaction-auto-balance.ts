import {
  multiplyDecimalNumbers,
  negateDecimalNumber,
  sumDecimalNumbers,
} from "@/common/lib/beancount/decimal-number";
import { parsePostingAmount } from "./posting-amount";

export type TransactionPostingDraft = {
  account: string;
  amount: string;
  currency: string;
  currencyChosen?: boolean;
};

/** An inferred balancing amount, as the plain decimal that is submitted. */
export type AutoBalanceEntry = { amount: string; currency: string };

/**
 * A blank posting nothing can be inferred for, and why: it shares the blank
 * with another (`shared`), or nothing is left over in `currency` for it to
 * take (`nothing`).
 */
export type MissingAmount =
  | { index: number; reason: "shared" }
  | { index: number; reason: "nothing"; currency: string };

export type AutoBalanceResult = {
  /** Inferred amount for a single empty eligible posting index. */
  balances: Map<number, AutoBalanceEntry>;
  /** Blank eligible postings left without an amount, in posting order. */
  missing: MissingAmount[];
  /** A lone blank whose multiple residuals will be booked by the ledger. */
  elided?: { index: number; residuals: AutoBalanceEntry[] };
};

export function isEligiblePosting(posting: TransactionPostingDraft): boolean {
  return posting.account.trim() !== "";
}

/**
 * A row that holds an amount, an explicit `0` too, but no account. It is not
 * sent, so saving dropped its amount from an entry that still balanced and
 * passed every ledger check (w5/1300); the form refuses it instead. A row
 * with neither (the automatic extra row, which starts with a currency) is
 * unused and still ignored.
 */
export function isAmountWithoutAccount(
  posting: TransactionPostingDraft,
): boolean {
  return !isEligiblePosting(posting) && posting.amount.trim() !== "";
}

/**
 * The unit a posting is balanced and submitted in: its own, or the ledger's
 * primary currency when left blank. Inference, the balance check and the
 * request all read it here, so a blank currency is never balanced as USD
 * and then sent as "" (w4/339).
 */
export function postingCurrency(
  posting: TransactionPostingDraft,
  primaryCurrency: string,
): string {
  return (
    parsePostingAmount(posting.amount)?.currency ||
    posting.currency.trim() ||
    primaryCurrency
  );
}

export const isZeroDecimal = (value: string) => /^-?[0.]*$/.test(value);

/**
 * Infer at most one missing amount per currency among postings that will be
 * written (non-empty account). Unused trailing/blank-account rows are ignored.
 * The residual is summed in decimal, so `0.1` and `0.2` balance to `-0.3`
 * rather than a double's `-0.30000000000000004`. A currency holding an amount
 * that is not a number yet (an ambiguous `4.500` the reader has to settle, an
 * unfinished `1e`) infers nothing: any figure would change once it is read.
 *
 * A blank posting in the ledger's currency, the one every row starts in, with
 * no amount of its own currency to balance takes what is left over in another
 * one, as Beancount interpolates an amount-less posting: `10 EUR` and a blank
 * row on a USD ledger infer `-10 EUR` (w5/1221). When several currencies
 * have a residual, only one eligible posting can be elided, and it must
 * still be in the ledger's currency with no currency chosen by the reader.
 */
export function computeAutoBalance(
  postings: TransactionPostingDraft[],
  primaryCurrency: string,
): AutoBalanceResult {
  const currencyGroups = new Map<
    string,
    { filled: string[]; emptyIndexes: number[]; unread: boolean }
  >();
  let needsBooking = false;

  postings.forEach((posting, index) => {
    if (!isEligiblePosting(posting)) return;

    const parsed = parsePostingAmount(posting.amount);
    const cost = parsed?.cost;
    if (cost?.kind === "empty") {
      needsBooking = true;
      return;
    }
    const total =
      cost?.kind === "total" ? cost : cost ? undefined : parsed?.totalPrice;
    const perUnit =
      cost?.kind === "unit" ? cost : cost ? undefined : parsed?.price;
    const valuation = total ?? perUnit;
    const currency =
      valuation?.currency ?? postingCurrency(posting, primaryCurrency);
    let group = currencyGroups.get(currency);
    if (!group) {
      group = { filled: [], emptyIndexes: [], unread: false };
      currencyGroups.set(currency, group);
    }

    if (parsed) {
      const { number } = parsed;
      const weight = total
        ? number.startsWith("-")
          ? negateDecimalNumber(total.number)
          : total.number
        : perUnit
          ? multiplyDecimalNumbers(number, perUnit.number)
          : number;
      group.filled.push(weight);
    } else if (posting.amount.trim() === "") {
      group.emptyIndexes.push(index);
    } else {
      group.unread = true;
    }
  });

  const balances = new Map<number, AutoBalanceEntry>();
  const missing: MissingAmount[] = [];
  const blankIndexes = [...currencyGroups.values()].flatMap(
    ({ emptyIndexes }) => emptyIndexes,
  );
  // The selected lot may weigh in another currency or split across lots.
  // A lone blank goes to the ledger without a guessed preview.
  if (needsBooking) {
    return {
      balances,
      missing:
        blankIndexes.length > 1
          ? blankIndexes
              .sort((a, b) => a - b)
              .map((index) => ({ index, reason: "shared" }))
          : missing,
      elided:
        blankIndexes.length === 1
          ? { index: blankIndexes[0], residuals: [] }
          : undefined,
    };
  }
  // Blank postings with no amount of their own currency to balance.
  const unmatched: { index: number; currency: string }[] = [];
  // Currencies whose amounts no blank posting of theirs balances.
  const leftOver: AutoBalanceEntry[] = [];
  let unread = false;

  currencyGroups.forEach((group, currency) => {
    if (group.unread) {
      unread = true;
      return;
    }
    if (group.emptyIndexes.length === 0) {
      const sum = sumDecimalNumbers(group.filled);
      if (!isZeroDecimal(sum)) leftOver.push({ amount: sum, currency });
      return;
    }
    if (group.filled.length === 0) {
      unmatched.push(
        ...group.emptyIndexes.map((index) => ({ index, currency })),
      );
      return;
    }
    if (group.emptyIndexes.length === 1) {
      balances.set(group.emptyIndexes[0], {
        amount: negateDecimalNumber(sumDecimalNumbers(group.filled)),
        currency,
      });
      return;
    }
    missing.push(
      ...group.emptyIndexes.map((index) => ({
        index,
        reason: "shared" as const,
      })),
    );
  });

  if (!unread && blankIndexes.length === 1) {
    const [index] = blankIndexes;
    const blank = postings[index];
    if (
      !blank.currencyChosen &&
      postingCurrency(blank, primaryCurrency) === primaryCurrency
    ) {
      const residuals = leftOver.map(({ amount, currency }) => ({
        amount: negateDecimalNumber(amount),
        currency,
      }));
      const ownBalance = balances.get(index);
      if (ownBalance && !isZeroDecimal(ownBalance.amount)) {
        residuals.push(ownBalance);
      }
      if (residuals.length > 1) {
        balances.delete(index);
        return { balances, missing, elided: { index, residuals } };
      }
    }
  }

  // What is left over is not known while an amount is unread; that amount's
  // own refusal comes first.
  if (!unread) {
    if (unmatched.length === 1) {
      const only = unmatched[0];
      if (only.currency === primaryCurrency && leftOver.length === 1) {
        balances.set(only.index, {
          amount: negateDecimalNumber(leftOver[0].amount),
          currency: leftOver[0].currency,
        });
      } else {
        missing.push({ ...only, reason: "nothing" });
      }
    } else {
      missing.push(
        ...unmatched.map(({ index }) => ({
          index,
          reason: "shared" as const,
        })),
      );
    }
  }

  missing.sort((a, b) => a.index - b.index);
  return { balances, missing };
}

export function applyAutoBalanceToPostings(
  postings: TransactionPostingDraft[],
  balances: Map<number, AutoBalanceEntry>,
): TransactionPostingDraft[] {
  return postings.map((posting, index) => {
    const autoBalance = balances.get(index);
    if (
      autoBalance &&
      isEligiblePosting(posting) &&
      posting.amount.trim() === ""
    ) {
      return {
        ...posting,
        amount: autoBalance.amount,
        currency: autoBalance.currency,
      };
    }
    return posting;
  });
}
