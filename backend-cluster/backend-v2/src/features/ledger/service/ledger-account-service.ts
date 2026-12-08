import type { Identity } from "@/server/api/identity";
import {
  authorizeLedger,
  AuthorizedLedgerService,
} from "@/features/ledger/utils/authorize-ledger";
import { createLedgerId } from "@/shared/str";
import {
  type SerializableTreeNodePublic,
  unwrapFavaResponse,
} from "@/foundation/fava";
import {
  getAllOpenEntries,
  getAllCloseEntries,
  getAccountEntryCounts,
  getAccountReferenceCounts,
} from "@/features/ledger/utils/account-entries";
import {
  ledgerClosesUnder,
  ledgerOpensUnder,
  type BudgetClose,
  type BudgetOpen,
} from "@/features/ledger/utils/budget-account-check";
import { logger } from "@/shared/logger";
import { AUTHORIZATION_ACTIONS } from "@/server/api/authorization/authorization-contract";

export type LedgerAccountDetail = {
  account: string;
  closeDate?: string | null;
  meta?: Record<string, string | number | boolean | null> | null;
  upToDateStatus?: string | null;
  balanceString?: string | null;
  lastEntry?: { date: string; entryHash: string } | null;
};

export type LedgerAccountDirectiveItem = {
  account: string;
  openedAt: string;
  closedAt?: string;
  balance?: Record<string, string>;
  entryCount: number;
  referenceCount: number | null;
  entryHash: string;
  closeEntryHash?: string;
  /** The `open` directive's metadata (e.g. `cash-flow-role`), when any. */
  meta?: Record<string, string | number | boolean | null>;
  /**
   * The currencies the `open` directive allows, in its order; empty when it
   * names none and the account takes any currency (w0/m13).
   */
  currencies: string[];
};

export interface ILedgerAccountService {
  getAccounts(
    ledgerOwner: string,
    ledgerName: string,
    status?: string,
    identity?: Identity,
  ): Promise<string[]>;
  getAccountsDetail(
    ledgerOwner: string,
    ledgerName: string,
    identity?: Identity,
  ): Promise<LedgerAccountDetail[]>;
  getAccountDirectives(
    ledgerOwner: string,
    ledgerName: string,
    identity?: Identity,
  ): Promise<LedgerAccountDirectiveItem[]>;
  /**
   * The `open` directives at or under `account`, with the currencies each
   * names and where it is: what a budget there can match (w1/444).
   */
  getOpensUnder(
    ledgerOwner: string,
    ledgerName: string,
    account: string,
    identity?: Identity,
  ): Promise<BudgetOpen[]>;
  /**
   * The `close` directives at or under `account`, with each one's date and
   * where it is: what ends the accounts a budget there can match (w1/468).
   */
  getClosesUnder(
    ledgerOwner: string,
    ledgerName: string,
    account: string,
    identity?: Identity,
  ): Promise<BudgetClose[]>;
}

export class LedgerAccountService
  extends AuthorizedLedgerService
  implements ILedgerAccountService
{
  private readonly logger = logger.child({ module: "ledger-account-service" });
  async getAccounts(
    ledgerOwner: string,
    ledgerName: string,
    status?: string,
    identity?: Identity,
  ): Promise<string[]> {
    const items = await this.getAccountsDetail(
      ledgerOwner,
      ledgerName,
      identity,
    );
    if (status === "open") {
      return items.filter((a) => a.closeDate == null).map((a) => a.account);
    }
    if (status === "closed") {
      return items.filter((a) => a.closeDate != null).map((a) => a.account);
    }
    return items.map((a) => a.account);
  }

  async getAccountsDetail(
    ledgerOwner: string,
    ledgerName: string,
    identity?: Identity,
  ): Promise<LedgerAccountDetail[]> {
    const ledgerId = createLedgerId(ledgerOwner, ledgerName);
    await authorizeLedger(
      identity,
      ledgerId,
      AUTHORIZATION_ACTIONS.LEDGER_ACCOUNTS_READ,
      this.authDeps,
    );
    const favaApiClient = await this.favaClientFactory.getPublicApiClient(
      ledgerId,
      identity?.userId,
    );
    const accounts = await unwrapFavaResponse(
      favaApiClient.reports.getLedgerAccounts(ledgerOwner, ledgerName),
      "get ledger accounts",
    );
    return Object.entries(accounts).map(([account, data]) => ({
      account,
      closeDate: data.close_date,
      meta: data.meta,
      upToDateStatus: data.uptodate_status,
      balanceString: data.balance_string,
      lastEntry: data.last_entry
        ? { date: data.last_entry.date, entryHash: data.last_entry.entry_hash }
        : null,
    }));
  }

  async getAccountDirectives(
    ledgerOwner: string,
    ledgerName: string,
    identity?: Identity,
  ): Promise<LedgerAccountDirectiveItem[]> {
    const ledgerId = createLedgerId(ledgerOwner, ledgerName);
    await authorizeLedger(
      identity,
      ledgerId,
      AUTHORIZATION_ACTIONS.LEDGER_ACCOUNTS_READ,
      this.authDeps,
    );
    const favaApiClient = await this.favaClientFactory.getPublicApiClient(
      ledgerId,
      identity?.userId,
    );

    this.logger.debug("Fetching account directives", {
      ledgerOwner,
      ledgerName,
    });

    const [
      openItems,
      closeItems,
      lastEntriesResponse,
      countMap,
      referenceCounts,
    ] = await Promise.all([
      getAllOpenEntries(favaApiClient, ledgerOwner, ledgerName),
      getAllCloseEntries(favaApiClient, ledgerOwner, ledgerName),
      favaApiClient.reports.getLedgerAccountLastEntries(
        ledgerOwner,
        ledgerName,
      ),
      getAccountEntryCounts(favaApiClient, ledgerOwner, ledgerName),
      getAccountReferenceCounts(favaApiClient, ledgerOwner, ledgerName),
    ]);

    const closeMap = new Map<string, { date: string; entry_hash: string }>(
      closeItems.map((item) => [
        item.account,
        { date: item.date, entry_hash: item.entry_hash },
      ]),
    );

    const balanceMap = new Map<string, Record<string, string>>(
      (lastEntriesResponse.data?.data ?? []).map((entry) => [
        entry.account,
        entry.balance,
      ]),
    );

    // Statistics omits accounts whose last entry is a close. Read their own
    // units from the configured asset and liability trees.
    if (closeItems.some(({ account }) => !balanceMap.has(account))) {
      const sheet = await unwrapFavaResponse(
        favaApiClient.reports.getLedgerBalanceSheet(ledgerOwner, ledgerName, {
          conversion: "units",
        }),
        "get closed account balances",
      );
      const collectClosedBalances = (node: SerializableTreeNodePublic) => {
        if (closeMap.has(node.account) && !balanceMap.has(node.account)) {
          balanceMap.set(node.account, node.balance);
        }
        node.children.forEach(collectClosedBalances);
      };
      collectClosedBalances(sheet.assets_hierarchy_data);
      collectClosedBalances(sheet.liabilities_hierarchy_data);
    }

    return openItems.map((item) => ({
      account: item.account,
      openedAt: item.date,
      closedAt: closeMap.get(item.account)?.date,
      closeEntryHash: closeMap.get(item.account)?.entry_hash,
      balance: balanceMap.get(item.account),
      entryCount: countMap.get(item.account) ?? 0,
      referenceCount: referenceCounts
        ? (referenceCounts[item.account] ?? 0)
        : null,
      entryHash: item.entry_hash,
      meta: item.meta ?? undefined,
      currencies: item.currencies ?? [],
    }));
  }

  async getOpensUnder(
    ledgerOwner: string,
    ledgerName: string,
    account: string,
    identity?: Identity,
  ): Promise<BudgetOpen[]> {
    const ledgerId = createLedgerId(ledgerOwner, ledgerName);
    await authorizeLedger(
      identity,
      ledgerId,
      AUTHORIZATION_ACTIONS.LEDGER_ACCOUNTS_READ,
      this.authDeps,
    );
    const favaApiClient = await this.favaClientFactory.getPublicApiClient(
      ledgerId,
      identity?.userId,
    );
    return ledgerOpensUnder(favaApiClient, ledgerOwner, ledgerName, account);
  }

  async getClosesUnder(
    ledgerOwner: string,
    ledgerName: string,
    account: string,
    identity?: Identity,
  ): Promise<BudgetClose[]> {
    const ledgerId = createLedgerId(ledgerOwner, ledgerName);
    await authorizeLedger(
      identity,
      ledgerId,
      AUTHORIZATION_ACTIONS.LEDGER_ACCOUNTS_READ,
      this.authDeps,
    );
    const favaApiClient = await this.favaClientFactory.getPublicApiClient(
      ledgerId,
      identity?.userId,
    );
    return ledgerClosesUnder(favaApiClient, ledgerOwner, ledgerName, account);
  }
}
