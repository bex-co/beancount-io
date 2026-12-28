import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { isLedgerAccountName } from "@/common/lib/beancount/account-token";
import type { JournalTransaction } from "@/common/types/journal";
import {
  parseDecimalNumber,
  sumDecimalNumbers,
} from "@/common/lib/beancount/decimal-number";
import { servedEntryText } from "@/common/lib/beancount/served-entry-text";
import {
  isZeroDecimal,
  type TransactionPostingDraft,
} from "./transaction-auto-balance";
import {
  formatPostingAmount,
  parsePostingAmount,
  type PostingAmount,
} from "./posting-amount";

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
  narration?: string | null;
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
 * This fallback lookup omits cost and price currency, so an amount it could
 * not book as written is left blank, with its account and currency filled.
 * A currency group has those missing valuations when a posting has a price
 * or its amounts do not sum to zero. An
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

/** The journal filter accepts regular expressions in a quoted value. */
export function transactionTemplateFilter(
  field: "payee" | "narration",
  value: string,
): string {
  const literal = value
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replaceAll('"', "\\x22")
    .replaceAll("\n", "\\n")
    .replaceAll("\r", "\\r");
  return `${field}:"^${literal}$"`;
}

export type JournalTemplate = JournalTransaction & {
  source?: { text?: string } | null;
};

function sourcePostings(source: string | undefined) {
  const lines = servedEntryText(source ?? "").split(/\r?\n/);
  return lines.flatMap((line) => {
    // The flag as the ledger's grammar reads a posting head
    // (`POSTING_HEAD`): * ! & # ? %, or one capital letter such as P.
    const match = /^\s+(?:[*!&#?%][ \t]*|[A-Z][ \t]+)?(\S+)(?:\s+(.*))?$/.exec(
      line,
    );
    if (!match || !isLedgerAccountName(match[1])) return [];
    const literal =
      /^(?:[^";]|"(?:[^"\\]|\\.)*")*/.exec(match[2] ?? "")?.[0] ?? "";
    return [{ account: match[1], amount: parsePostingAmount(literal) }];
  });
}

/** Use the source's lot and price expressions, including an inferred cost. */
export function postingsFromJournalTemplate(
  transaction: JournalTemplate,
  primaryCurrency: string,
  canName: (account: string) => boolean,
): TransactionPostingDraft[] {
  const { postings, source } = transaction;
  const original = sourcePostings(source?.text);
  const sourceMatches =
    original.length === postings.length &&
    postings.every(
      (posting, index) => posting.account === original[index]?.account,
    );
  const amounts = postings.map<PostingAmount | null>((posting, index) => {
    const fromSource = sourceMatches ? original[index].amount : null;
    if (fromSource?.cost || fromSource?.price || fromSource?.totalPrice)
      return fromSource;
    if (!posting.units) return null;
    const { units, cost, price } = posting;
    return {
      number: units.number,
      currency: units.currency,
      ...(cost && {
        cost: {
          kind: "unit",
          number: cost.number,
          currency: cost.currency,
          // The engine assigns a cost date to a new lot when its source did
          // not name one. Reusing that date would attach a later buy to it.
          ...(cost.date &&
            (units.number.startsWith("-") ||
              cost.date !== transaction.date) && { date: cost.date }),
          label: cost.label,
        },
      }),
      ...(price && { price }),
    };
  });
  if (
    !amounts.some(
      (amount) => amount?.cost || amount?.price || amount?.totalPrice,
    )
  ) {
    return postingsFromTemplate(
      postings.map(({ account, units }) => ({
        account,
        amount: units?.number ?? "",
        commodity: units?.currency ?? "",
        price: null,
      })),
      primaryCurrency,
      canName,
    );
  }
  const rows = postings.map((posting, index) => {
    const amount = amounts[index];
    const currency =
      amount?.currency || posting.units?.currency || primaryCurrency;
    if (!canName(posting.account)) return { account: "", amount: "", currency };
    return {
      account: posting.account,
      amount:
        amount?.cost || amount?.price || amount?.totalPrice
          ? formatPostingAmount(amount, currency)
          : (amount?.number ?? ""),
      currency,
    };
  });
  while (rows.length < 2)
    rows.push({ account: "", amount: "", currency: primaryCurrency });
  return rows;
}
