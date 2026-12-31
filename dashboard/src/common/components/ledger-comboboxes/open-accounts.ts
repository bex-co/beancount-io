import type { GetLedgerAccountsQueryVariables } from "@/graphql/definitions";

/**
 * What an `AccountCombobox` without a `date` asks `GetLedgerAccounts` for. The
 * layout reads it ahead of the field, and only the same variables share an
 * answer.
 */
export const openAccountsVariables = (
  ledgerId: string,
): GetLedgerAccountsQueryVariables => ({ ledgerId, status: "open" });
