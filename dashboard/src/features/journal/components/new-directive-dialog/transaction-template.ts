import { CombinedGraphQLErrors } from "@apollo/client/errors";
import {
  parseDecimalNumber,
  sumDecimalNumbers,
} from "@/common/lib/beancount/decimal-number";
import {
  isZeroDecimal,
  type TransactionPostingDraft,
} from "./transaction-auto-balance";

/** A posting of a payee's or narration's last transaction, as read. */
export type TemplatePosting = {
  account: string;
  amount: string;
  commodity: string;
  price: string | null;
};

export function isMissingTransactionMarkers(error: unknown): boolean {
  return (
    CombinedGraphQLErrors.is(error) &&
    error.errors.some(
      ({ extensions, message }) =>
        extensions?.code === "GRAPHQL_VALIDATION_FAILED" &&
        /^Cannot query field "(?:tags|links)" on type "Transaction"\./.test(
          message,
        ),
    )
  );
}

export function narrationFromTemplate(template: {
  narration: string | null;
  tags?: string[] | null;
  links?: string[] | null;
}) {
  const narration = template.narration?.trim() ?? "";
  const tags = template.tags?.length ? template.tags : undefined;
  const links = template.links?.length ? template.links : undefined;
  const displayed = [
    narration,
    ...(tags ?? []).map((tag) => `#${tag}`),
    ...(links ?? []).map((link) => `^${link}`),
  ]
    .filter(Boolean)
    .join(" ");
  return { displayed, values: { narration, tags, links } };
}

/**
 * The postings New Entry fills from a payee's or narration's last
 * transaction, as Fava's form does (w5/1270).
 *
 * The form has no cost or price, so an amount it could not book as written is
 * left blank, with its account and currency filled: every amount in a
 * currency where a posting has a price, or whose amounts do not sum to zero
 * (the lookup carries no cost, so a purchase at cost shows as one). An
 * account the ledger would refuse on the entry's date is left out with its
 * amount, as the native app does (w21/045); the amount is inferred again once
 * the reader names another account.
 */
export function postingsFromTemplate(
  postings: readonly TemplatePosting[],
  primaryCurrency: string,
  canName: (account: string) => boolean,
): TransactionPostingDraft[] {
  const amounts = new Map<string, string[] | null>();
  for (const posting of postings) {
    const amount = parseDecimalNumber(posting.amount);
    const group = amounts.get(posting.commodity);
    amounts.set(
      posting.commodity,
      group === null || posting.price !== null || amount === null
        ? null
        : [...(group ?? []), amount],
    );
  }
  const balanced = (commodity: string) => {
    const group = amounts.get(commodity);
    return Boolean(group) && isZeroDecimal(sumDecimalNumbers(group ?? []));
  };

  const rows = postings.map((posting) => {
    const currency = posting.commodity || primaryCurrency;
    if (!canName(posting.account)) return { account: "", amount: "", currency };
    return {
      account: posting.account,
      amount: balanced(posting.commodity)
        ? (parseDecimalNumber(posting.amount) ?? "")
        : "",
      currency,
    };
  });
  while (rows.length < 2) {
    rows.push({ account: "", amount: "", currency: primaryCurrency });
  }
  return rows;
}
