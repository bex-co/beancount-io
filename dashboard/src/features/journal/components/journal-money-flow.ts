import type {
  JournalPosting,
  JournalTransaction,
} from "@/common/types/journal";
import type { CurrencyAmount } from "@/common/lib/beancount/currency-amount";
import { makeAccountMatcher } from "@/common/lib/beancount/transaction-summary";
import { accountMatchesJournalSelection } from "../lib/derive-account-units";
import type { JournalRegister, JournalTableItem } from "./journal-register";

export type MoneyFlow = {
  accounts: string[];
  directed: boolean;
  more: number;
};

const postingSign = (posting: JournalPosting) =>
  Math.sign(Number(posting.units?.number));

// Beancount balances in the cost currency first, then the price, then units.
const weightCurrency = (posting: JournalPosting) =>
  posting.cost?.currency ?? posting.price?.currency ?? posting.units?.currency;

/** Names the first distinct source and destination, or lists the accounts when a direction is unavailable. */
export function moneyFlow(
  transaction: JournalTransaction,
  scope?: {
    accountFilter: string;
    change: CurrencyAmount | undefined;
    register?: JournalRegister;
    registerChange?: JournalTableItem["change"];
  },
): MoneyFlow | null {
  const postings = transaction.postings ?? [];
  const touched = [...new Set(postings.map((posting) => posting.account))];
  if (touched.length === 0) return null;
  const show = (accounts: string[], directed = false): MoneyFlow => ({
    accounts,
    directed,
    more: touched.length - accounts.length,
  });
  if (touched.length === 1) return show(touched);

  const from = new Set<string>();
  const to = new Set<string>();
  for (const posting of postings) {
    const side = postingSign(posting) < 0 ? from : to;
    side.add(posting.account);
  }

  if (scope?.register || scope?.accountFilter) {
    const { register } = scope;
    const matches = register
      ? (account: string) =>
          accountMatchesJournalSelection(
            account,
            register.account,
            register.withChildren,
          )
      : makeAccountMatcher(scope.accountFilter);
    const selected = touched.find(matches);
    const outside = touched.find((account) => !matches(account));
    if (selected && outside) {
      // Follow the first displayed change when the row holds multiple units.
      const change =
        register && scope.registerChange
          ? Object.entries(scope.registerChange)
              .map(([currency, amount]) => ({
                currency,
                value: Number(amount),
              }))
              .find(({ value }) => value > 0 || value < 0)
          : scope.change;
      if (change?.value) {
        const incoming = change.value > 0;
        const direction = incoming ? 1 : -1;
        const scopedSide = incoming ? to : from;
        const otherSide = incoming ? from : to;
        const scopedPostings = postings.filter(
          (posting) =>
            postingSign(posting) === direction && matches(posting.account),
        );
        const changedPosting =
          scopedPostings.find(
            (posting) => posting.units?.currency === change.currency,
          ) ??
          scopedPostings.find(
            (posting) => weightCurrency(posting) === change.currency,
          ) ??
          scopedPostings[0];
        const weight = changedPosting && weightCurrency(changedPosting);
        const preferred = weight
          ? postings.find(
              (posting) =>
                postingSign(posting) === -direction &&
                !matches(posting.account) &&
                weightCurrency(posting) === weight,
            )?.account
          : undefined;
        const scopedAccount =
          changedPosting?.account ?? [...scopedSide].find(matches);
        const other =
          preferred ?? [...otherSide].find((account) => !matches(account));
        if (scopedAccount && other) {
          return show(
            incoming ? [other, scopedAccount] : [scopedAccount, other],
            true,
          );
        }
      }
      return show([selected, outside]);
    }
  }

  const [firstFrom] = from;
  const toAccount = [...to].find((account) => account !== firstFrom);
  if (firstFrom && toAccount) return show([firstFrom, toAccount], true);
  const [firstTo] = to;
  const fromAccount = [...from].find((account) => account !== firstTo);
  if (fromAccount && firstTo) return show([fromAccount, firstTo], true);
  return show(touched.slice(0, 2));
}

/**
 * The shortest suffix that distinguishes each account in this group.
 * Compare paths at the same depth so every colliding leaf is qualified.
 */
export function shortAccountNames(accounts: readonly string[]): string[] {
  const paths = accounts.map((account) => account.split(":"));
  return paths.map((path, index) => {
    const account = accounts[index];
    for (let count = 1; count < path.length; count++) {
      const suffix = path.slice(-count).join(":");
      const matchesAnother = paths.some(
        (other, otherIndex) =>
          accounts[otherIndex] !== account &&
          other.slice(-count).join(":") === suffix,
      );
      if (!matchesAnother) return suffix;
    }
    return account;
  });
}
