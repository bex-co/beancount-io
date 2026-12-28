import {
  isCompleteAccountToken,
  isLedgerAccountName,
} from "@/common/lib/beancount/account-token";
import { beancountString } from "@/common/lib/beancount/quoted-string";
import type { LedgerTransactionInput } from "@/graphql/definitions";
import { formatPostingAmount, type PostingAmount } from "./posting-amount";

export type PreparedPosting = {
  account: string;
  amount: PostingAmount | null;
  currency: string;
};

const MARKER = /^[A-Za-z0-9_./-]+$/;

function oneLineString(text: string) {
  return beancountString(text).replaceAll("\r", "\\r").replaceAll("\n", "\\n");
}

/** The text command preserves brace forms the structured cost cannot express. */
export function transactionSource(
  entry: LedgerTransactionInput,
  postings: readonly PreparedPosting[],
  accountsToOpen: readonly string[],
): string | undefined {
  const { date, flag, payee, narration, tags = [], links = [] } = entry;
  if (
    accountsToOpen.some((account) => !isCompleteAccountToken(account)) ||
    postings.some(({ account }) => !isLedgerAccountName(account)) ||
    [...(tags ?? []), ...(links ?? [])].some((marker) => !MARKER.test(marker))
  )
    return undefined;

  const lines = accountsToOpen.map((account) => `${date} open ${account}`);
  const header = [date, flag];
  if (payee) header.push(oneLineString(payee));
  header.push(oneLineString(narration ?? ""));
  header.push(
    ...(tags ?? []).map((tag) => `#${tag}`),
    ...(links ?? []).map((link) => `^${link}`),
  );
  lines.push(header.join(" "));
  for (const { account, amount, currency } of postings) {
    lines.push(
      `  ${account}${amount ? `  ${formatPostingAmount(amount, currency)}` : ""}`,
    );
  }
  return `${lines.join("\n")}\n`;
}
