/** Internal type. DO NOT USE DIRECTLY. */
type Exact<T extends { [key: string]: unknown }> = { [K in keyof T]: T[K] };
/** Internal type. DO NOT USE DIRECTLY. */
export type Incremental<T> = T | { [P in keyof T]?: P extends ' $fragmentName' | '__typename' ? T[P] : never };
import type * as Types from './types';

import { gql } from '@apollo/client';
import * as Apollo from '@apollo/client';
export * from "./types";
const defaultOptions = {} as const;
export type AccountDeletionBillingQueryVariables = Exact<{ [key: string]: never; }>;


export type AccountDeletionBillingQuery = { subscriptionStatus: { billing: { source: Types.BillingSource, store: { provider: Types.BillingSource, willRenew: boolean } | null } } };

export type AccountJournalQueryVariables = Exact<{
  ledgerId: string;
  query: Types.AccountJournalQueryInput;
}>;


export type AccountJournalQuery = { getLedgerAccountJournal: { account: string, total: number, with_children: boolean, items: Array<{ entry: Record<string, number | string>, change: Record<string, number | string>, balance: Record<string, number | string> }> } };

export type AccountReportQueryVariables = Exact<{
  ledgerId: string;
  accountName: string;
  interval?: string | null | undefined;
  time?: string | null | undefined;
  conversion: string;
}>;


export type AccountReportQuery = { getLedgerAccountReport: { linechartData: Array<{ date: string, balance: Record<string, number | string> }>, accountBalanceData: Array<{ date: string, balance: Record<string, number | string> }> } };

export type AddEntriesMutationVariables = Exact<{
  entriesInput: Array<Types.EntryInput> | Types.EntryInput;
  ledgerId?: string | null | undefined;
  requestId?: string | null | undefined;
}>;


export type AddEntriesMutation = { addEntries: { data: string | null, success: boolean } };

export type BalanceSheetQueryVariables = Exact<{
  ledgerId: string;
  time?: string | null | undefined;
  conversion: string;
}>;


export type BalanceSheetQuery = { getLedgerBalanceSheet: { netWorthData: Array<{ date: string, balance: Record<string, number | string> }>, assetsData: Array<{ date: string, balance: Record<string, number | string> }>, liabilitiesData: Array<{ date: string, balance: Record<string, number | string> }>, assetsHierarchyData: { account: string, balance: Record<string, number | string>, balanceChildren: Record<string, number | string>, children: Array<Record<string, number | string>>, hasTxns: boolean }, liabilitiesHierarchyData: { account: string, balance: Record<string, number | string>, balanceChildren: Record<string, number | string>, children: Array<Record<string, number | string>>, hasTxns: boolean } } };

export type BalanceSheetBasisQueryVariables = Exact<{
  ledgerId: string;
  costConversion: string;
  unitsConversion: string;
  byCostConversion: string;
}>;


export type BalanceSheetBasisQuery = { cost: { netWorthData: Array<{ date: string, balance: Record<string, number | string> }>, assetsData: Array<{ date: string, balance: Record<string, number | string> }>, liabilitiesData: Array<{ date: string, balance: Record<string, number | string> }> }, units: { netWorthData: Array<{ date: string, balance: Record<string, number | string> }>, assetsData: Array<{ date: string, balance: Record<string, number | string> }>, liabilitiesData: Array<{ date: string, balance: Record<string, number | string> }> }, byCost: { netWorthData: Array<{ date: string, balance: Record<string, number | string> }>, assetsData: Array<{ date: string, balance: Record<string, number | string> }>, liabilitiesData: Array<{ date: string, balance: Record<string, number | string> }> } };

export type BalanceSheetOnDayQueryVariables = Exact<{
  ledgerId: string;
  day: string;
  conversion: string;
  costConversion: string;
  unitsConversion: string;
  byCostConversion: string;
}>;


export type BalanceSheetOnDayQuery = { market: { netWorthData: Array<{ date: string, balance: Record<string, number | string> }>, assetsData: Array<{ date: string, balance: Record<string, number | string> }>, liabilitiesData: Array<{ date: string, balance: Record<string, number | string> }> }, cost: { netWorthData: Array<{ date: string, balance: Record<string, number | string> }>, assetsData: Array<{ date: string, balance: Record<string, number | string> }>, liabilitiesData: Array<{ date: string, balance: Record<string, number | string> }> }, units: { netWorthData: Array<{ date: string, balance: Record<string, number | string> }>, assetsData: Array<{ date: string, balance: Record<string, number | string> }>, liabilitiesData: Array<{ date: string, balance: Record<string, number | string> }> }, byCost: { netWorthData: Array<{ date: string, balance: Record<string, number | string> }>, assetsData: Array<{ date: string, balance: Record<string, number | string> }>, liabilitiesData: Array<{ date: string, balance: Record<string, number | string> }> } };

export type BulkEntriesMutationVariables = Exact<{
  entries: Array<Types.AddEntryInput> | Types.AddEntryInput;
  ledgerId: string;
  requestId?: string | null | undefined;
}>;


export type BulkEntriesMutation = { bulkEntries: { success: boolean, message: string | null } };

export type ConfirmStorePurchaseMutationVariables = Exact<{
  input: Types.ConfirmStorePurchaseInput;
}>;


export type ConfirmStorePurchaseMutation = { confirmStorePurchase: { provider: Types.StoreProvider, productId: string, status: string, grantsPlan: boolean } };

export type CreateLedgerMutationVariables = Exact<{
  name: string;
  private?: boolean | null | undefined;
  description?: string | null | undefined;
  template?: Types.LedgerTemplate | null | undefined;
}>;


export type CreateLedgerMutation = { createLedger: { id: string, name: string, fullName: string, description: string | null, private: boolean, empty: boolean, size: number, createdAt: string, permissions: { admin: boolean, pull: boolean, push: boolean } | null } };

export type CreateLedgerFileMutationVariables = Exact<{
  ledgerId: string;
  path: string;
  content: string;
  message?: string | null | undefined;
}>;


export type CreateLedgerFileMutation = { createLedgerFile: { name: string, path: string, sha: string, size: number, type: string } };

export type CreateLedgerInCurrencyMutationVariables = Exact<{
  name: string;
  private?: boolean | null | undefined;
  description?: string | null | undefined;
  currency: string;
}>;


export type CreateLedgerInCurrencyMutation = { createLedger: { id: string, name: string, fullName: string, description: string | null, private: boolean, empty: boolean, size: number, createdAt: string, permissions: { admin: boolean, pull: boolean, push: boolean } | null } };

export type CreateLedgerOnceMutationVariables = Exact<{
  name: string;
  private?: boolean | null | undefined;
  description?: string | null | undefined;
  template?: Types.LedgerTemplate | null | undefined;
  currency?: string | null | undefined;
  requestId: string;
}>;


export type CreateLedgerOnceMutation = { createLedger: { id: string, name: string, fullName: string, description: string | null, private: boolean, empty: boolean, size: number, createdAt: string, permissions: { admin: boolean, pull: boolean, push: boolean } | null } };

export type CurrentUserFieldsFragment = { id: string, email: string, firstName: string | null, lastName: string | null, username: string | null };

export type CurrentUserQueryVariables = Exact<{ [key: string]: never; }>;


export type CurrentUserQuery = { userProfile: { id: string, email: string, firstName: string | null, lastName: string | null, username: string | null } | null };

export type CurrentUserAvatarQueryVariables = Exact<{ [key: string]: never; }>;


export type CurrentUserAvatarQuery = { userProfile: { id: string, avatarUrl: string | null } | null };

export type UpdateProfileMutationVariables = Exact<{
  firstName: string;
  lastName: string;
}>;


export type UpdateProfileMutation = { updateProfile: { id: string, email: string, firstName: string | null, lastName: string | null, username: string | null } };

export type UpdateUsernameMutationVariables = Exact<{
  username: string;
}>;


export type UpdateUsernameMutation = { updateUsername: { id: string, email: string, firstName: string | null, lastName: string | null, username: string | null } };

export type CurrentUserDefaultCurrencyQueryVariables = Exact<{ [key: string]: never; }>;


export type CurrentUserDefaultCurrencyQuery = { userProfile: { id: string, defaultCurrency: string | null } | null };

export type DeleteAccountMutationVariables = Exact<{ [key: string]: never; }>;


export type DeleteAccountMutation = { deleteAccount: boolean };

export type DeleteLedgerEntrySourceSliceMutationVariables = Exact<{
  input: Types.DeleteSourceSliceInput;
  ledgerId: string;
}>;


export type DeleteLedgerEntrySourceSliceMutation = { deleteLedgerEntrySourceSlice: { entryHash: string, message: string } };

export type DeleteLedgerFileMutationVariables = Exact<{
  ledgerId: string;
  path: string;
  sha: string;
  message?: string | null | undefined;
  removeIncludes?: boolean | null | undefined;
}>;


export type DeleteLedgerFileMutation = { deleteLedgerFile: { path: string } };

export type GenerateTempAssetUploadUrlMutationVariables = Exact<{
  mimeType?: string | null | undefined;
  filename?: string | null | undefined;
}>;


export type GenerateTempAssetUploadUrlMutation = { generateTempAssetUploadUrl: { uploadUrl: string, objectKey: string, expiresIn: number } };

export type GetCommitDetailsQueryVariables = Exact<{
  ledgerId: string;
  sha: string;
}>;


export type GetCommitDetailsQuery = { getCommitDetails: { message: string, diff: string | null, author: { name: string, date: string }, stats: { additions: number, deletions: number, total: number }, files: Array<{ filename: string, additions: number, deletions: number }> } };

export type GetFeedQueryVariables = Exact<{
  offset?: number | null | undefined;
  limit?: number | null | undefined;
  locale?: string | null | undefined;
}>;


export type GetFeedQuery = { getFeed: { hasMore: boolean, items: Array<{ id: string, title: string, summary: string | null, link: string, publishedAt: unknown, author: string | null, source: Types.FeedSource }> } };

export type GetLedgerQueryVariables = Exact<{
  ledgerId: string;
}>;


export type GetLedgerQuery = { getLedger: { id: string, name: string, fullName: string, private: boolean, empty: boolean, size: number, createdAt: string, description: string | null, permissions: { admin: boolean, pull: boolean, push: boolean } | null } };

export type GetLedgerDirContentQueryVariables = Exact<{
  ledgerId: string;
  dirPath?: string | null | undefined;
}>;


export type GetLedgerDirContentQuery = { getLedgerDirContent: Array<{ name: string, path: string, type: string, size: number, sha: string, lastCommitSha: string | null }> };

export type GetLedgerEntryContextQueryVariables = Exact<{
  entryHash: string;
  ledgerId: string;
}>;


export type GetLedgerEntryContextQuery = { getLedgerEntryContext: { slice: string, sha256sum: string, entry: Record<string, number | string>, balances_before: Record<string, number | string> | null, balances_after: Record<string, number | string> | null } };

export type GetLedgerErrorsQueryVariables = Exact<{
  ledgerId: string;
}>;


export type GetLedgerErrorsQuery = { getLedgerErrors: Array<{ filename: string | null, lineno: number | null, message: string, code: string | null, hint: string | null }> };

export type GetLedgerErrorsBasicQueryVariables = Exact<{
  ledgerId: string;
}>;


export type GetLedgerErrorsBasicQuery = { getLedgerErrors: Array<{ filename: string | null, lineno: number | null, message: string }> };

export type GetLedgerFileQueryVariables = Exact<{
  ledgerId: string;
  path: string;
}>;


export type GetLedgerFileQuery = { getLedgerFile: { content: string | null, encoding: string | null, name: string, path: string, sha: string, size: number, type: string } | null };

export type GetLedgerJournalQueryVariables = Exact<{
  ledgerId: string;
  query?: Types.JournalQueryInput | null | undefined;
}>;


export type GetLedgerJournalQuery = { getLedgerJournal: { total: number, data: Array<Record<string, number | string>> } };

export type GetLedgerNarrationsQueryVariables = Exact<{
  ledgerId: string;
}>;


export type GetLedgerNarrationsQuery = { getLedgerNarrations: Array<string> };

export type GetLedgerPayeesQueryVariables = Exact<{
  ledgerId: string;
}>;


export type GetLedgerPayeesQuery = { getLedgerPayees: Array<string> };

export type GetLedgerTransactionContextQueryVariables = Exact<{
  entryHash: string;
  ledgerId: string;
}>;


export type GetLedgerTransactionContextQuery = { getLedgerEntryContext: { slice: string, sha256sum: string, entry: Record<string, number | string>, balances_before: Record<string, number | string> | null, balances_after: Record<string, number | string> | null, generated_from: string | null } };

export type IncomeStatementQueryVariables = Exact<{
  ledgerId: string;
  time?: string | null | undefined;
  interval?: string | null | undefined;
  conversion?: string | null | undefined;
}>;


export type IncomeStatementQuery = { getLedgerIncomeStatement: { expensesData: Array<{ date: string, balance: Record<string, number | string>, accountBalances: Record<string, number | string> }>, incomeData: Array<{ date: string, balance: Record<string, number | string>, accountBalances: Record<string, number | string> }>, netProfitData: Array<{ date: string, balance: Record<string, number | string> }> } };

export type GetLedgerIntervalTotalsQueryVariables = Exact<{
  ledgerId: string;
  accountName: string;
  interval: string;
  conversion: string;
  time?: string | null | undefined;
}>;


export type GetLedgerIntervalTotalsQuery = { getLedgerIntervalTotals: Array<{ date: string, balance: Record<string, number | string> }> };

export type LedgerAccountCloseDatesQueryVariables = Exact<{
  ledgerId: string;
}>;


export type LedgerAccountCloseDatesQuery = { getLedgerAccountDirectives: Array<{ account: string, closedAt: string | null, openedAt: string }> };

export type LedgerAccountCurrenciesQueryVariables = Exact<{
  ledgerId: string;
}>;


export type LedgerAccountCurrenciesQuery = { getLedgerAccountDirectives: Array<{ account: string, currencies: Array<string> }> };

export type LedgerDirectoryQueryVariables = Exact<{
  page: number;
  limit: number;
}>;


export type LedgerDirectoryQuery = { listLedgers: Array<{ id: string, name: string, fullName: string, description: string | null, private: boolean }> };

export type DiscoveryLedgerFragment = { id: string, fullName: string, description: string | null, private: boolean, isStarred: boolean | null, permissions: { pull: boolean, push: boolean, admin: boolean } | null };

export type DiscoverLedgersQueryVariables = Exact<{
  q: string;
  page: number;
  limit: number;
}>;


export type DiscoverLedgersQuery = { searchLedgers: Array<{ id: string, fullName: string, description: string | null, private: boolean, isStarred: boolean | null, permissions: { pull: boolean, push: boolean, admin: boolean } | null }> };

export type MyDiscoveryLedgersQueryVariables = Exact<{
  page: number;
  limit: number;
}>;


export type MyDiscoveryLedgersQuery = { listLedgers: Array<{ id: string, fullName: string, description: string | null, private: boolean, isStarred: boolean | null, permissions: { pull: boolean, push: boolean, admin: boolean } | null }> };

export type StarredDiscoveryLedgersQueryVariables = Exact<{
  username: string;
  page: number;
  limit: number;
}>;


export type StarredDiscoveryLedgersQuery = { getUserStarredRepos: { total: number, repositories: Array<{ fullName: string, description: string | null, isPrivate: boolean }> } };

export type DiscoveryIdentityQueryVariables = Exact<{
  userId: string;
}>;


export type DiscoveryIdentityQuery = { userProfile: { username: string | null } | null };

export type StarDiscoveryLedgerMutationVariables = Exact<{
  ledgerId: string;
}>;


export type StarDiscoveryLedgerMutation = { starLedger: { success: boolean, isStarred: boolean, message: string | null } };

export type UnstarDiscoveryLedgerMutationVariables = Exact<{
  ledgerId: string;
}>;


export type UnstarDiscoveryLedgerMutation = { unstarLedger: { success: boolean, isStarred: boolean, message: string | null } };

export type LedgerFiscalYearEndQueryVariables = Exact<{
  ledgerId: string;
}>;


export type LedgerFiscalYearEndQuery = { getLedger: { id: string, favaOptions: { fiscalYearEnd: { month: number, day: number } } } };

export type LedgerManagedPricesQueryVariables = Exact<{
  ledgerId: string;
}>;


export type LedgerManagedPricesQuery = { getLedgerManagedPrices: Array<{ commodity: string | null, quote: string | null, freshness: string, observedAt: string | null }> };

export type LedgerMetaQueryVariables = Exact<{
  userId: string;
  ledgerId?: string | null | undefined;
}>;


export type LedgerMetaQuery = { ledgerMeta: { success: boolean, data: { accounts: Array<string>, currencies: Array<string>, errors: number, options: { name_assets: string, name_equity: string, name_expenses: string, name_income: string, name_liabilities: string, operating_currency: Array<string> } } } };

export type LedgerPricesQueryVariables = Exact<{
  ledgerId: string;
}>;


export type LedgerPricesQuery = { getLedgerCommodities: Array<{ base: string, quote: string, prices: Array<{ date: string }> }> };

export type LedgerReadContextQueryVariables = Exact<{
  ledgerId: string;
}>;


export type LedgerReadContextQuery = { getLedger: { id: string, private: boolean, attributes: { accounts: Array<string>, currencies: Array<string> }, options: { nameAssets: string, nameExpenses: string, nameIncome: string, nameLiabilities: string, nameEquity: string, operatingCurrency: Array<string> } } };

export type LedgerSourceFilesQueryVariables = Exact<{
  ledgerId: string;
}>;


export type LedgerSourceFilesQuery = { getLedgerSourceFiles: Array<string> };

export type ListCommitsQueryVariables = Exact<{
  ledgerId: string;
  branch: string;
  page: number;
  limit: number;
}>;


export type ListCommitsQuery = { listCommits: Array<{ sha: string, shortSha: string | null, message: string, author: { name: string, date: string } }> };

export type ListLedgersQueryVariables = Exact<{
  limit?: number | null | undefined;
  page?: number | null | undefined;
}>;


export type ListLedgersQuery = { listLedgers: Array<{ id: string, name: string, fullName: string, private: boolean, empty: boolean, size: number, createdAt: string, description: string | null, permissions: { admin: boolean, pull: boolean, push: boolean } | null }> };

export type LogoutMutationVariables = Exact<{ [key: string]: never; }>;


export type LogoutMutation = { logout: { success: boolean } };

export type ParseReceiptMutationVariables = Exact<{
  s3ObjectKey: string;
  ledgerId: string;
}>;


export type ParseReceiptMutation = { parseReceipt: { date: string | null, payee: string, description: string, amount: number, sourceAccount: string | null, targetAccount: string | null } };

export type ParseReceiptWithCurrencyMutationVariables = Exact<{
  s3ObjectKey: string;
  ledgerId: string;
}>;


export type ParseReceiptWithCurrencyMutation = { parseReceipt: { date: string | null, payee: string, description: string, amount: number, currency: string | null, sourceAccount: string | null, targetAccount: string | null } };

export type PlanOfferQueryVariables = Exact<{ [key: string]: never; }>;


export type PlanOfferQuery = { featureFlags: Record<string, number | string>, userProfile: { id: string, tier: string } | null, subscriptionStatus: { billing: { stripeRenews: boolean, store: { provider: Types.BillingSource, tier: string | null, interval: string | null, willRenew: boolean } | null } } };

export type PlanScreenQueryVariables = Exact<{ [key: string]: never; }>;


export type PlanScreenQuery = { featureFlags: Record<string, number | string>, userProfile: { id: string, tier: string } | null, subscriptionStatus: { hasActiveSubscription: boolean, subscriptions: Array<{ id: string, status: string, cancelAt: unknown, cancelAtPeriodEnd: boolean, currentPeriodEnd: unknown, items: Array<{ id: string, price: { id: string, interval: string } }>, scheduledChange: { effectiveAt: unknown, tier: string | null, interval: string | null } | null }>, billing: { source: Types.BillingSource, stripeRenews: boolean, store: { provider: Types.BillingSource, productId: string, tier: string | null, interval: string | null, accessEndsAt: unknown, willRenew: boolean, scheduledChange: { tier: string } | null } | null } }, allTierQuotas: Array<{ tier: string, maxLedgers: number, maxCollaboratorsPerLedger: number, maxDirectives: number, aiCfoTokensMax: number }> };

export type PlanSheetQueryVariables = Exact<{ [key: string]: never; }>;


export type PlanSheetQuery = { featureFlags: Record<string, number | string>, userProfile: { id: string, tier: string } | null, subscriptionStatus: { hasActiveSubscription: boolean, subscriptions: Array<{ id: string, status: string, cancelAt: unknown, cancelAtPeriodEnd: boolean, currentPeriodEnd: unknown, items: Array<{ id: string, price: { id: string, interval: string } }>, scheduledChange: { effectiveAt: unknown } | null }>, billing: { source: Types.BillingSource, stripeRenews: boolean, store: { provider: Types.BillingSource, productId: string, tier: string | null, interval: string | null, accessEndsAt: unknown, willRenew: boolean, scheduledChange: { tier: string } | null } | null } }, allTierQuotas: Array<{ tier: string, maxLedgers: number, maxCollaboratorsPerLedger: number, maxDirectives: number, aiCfoTokensMax: number }> };

export type PlanSizeLimitsQueryVariables = Exact<{ [key: string]: never; }>;


export type PlanSizeLimitsQuery = { allTierQuotas: Array<{ tier: string, maxRepoSizeKb: number }> };

export type PlanStoreBillingQueryVariables = Exact<{ [key: string]: never; }>;


export type PlanStoreBillingQuery = { subscriptionStatus: { billing: { duplicateBilling: boolean, stripeRenews: boolean, store: { provider: Types.BillingSource, productId: string, status: string } | null } } };

export type PlanStoreBillingChangeQueryVariables = Exact<{ [key: string]: never; }>;


export type PlanStoreBillingChangeQuery = { subscriptionStatus: { billing: { duplicateBilling: boolean, stripeRenews: boolean, store: { provider: Types.BillingSource, productId: string, status: string, scheduledChange: { tier: string, interval: string } | null } | null } } };

export type PlanStoreStatusQueryVariables = Exact<{ [key: string]: never; }>;


export type PlanStoreStatusQuery = { subscriptionStatus: { billing: { store: { provider: Types.BillingSource, productId: string, status: string } | null } } };

export type QueryShellQueryVariables = Exact<{
  ledgerId: string;
  query: string;
}>;


export type QueryShellQuery = { queryShell: { table: { rows: Array<Array<unknown>>, types: Array<{ name: string, dtype: string }> } | null } | null };

export type StorePurchaseIdentityQueryVariables = Exact<{ [key: string]: never; }>;


export type StorePurchaseIdentityQuery = { storeBillingIdentity: { appleAppAccountToken: string, googleObfuscatedAccountId: string } };

export type SubscriptionStatusQueryVariables = Exact<{ [key: string]: never; }>;


export type SubscriptionStatusQuery = { userProfile: { id: string, tier: string } | null, subscriptionStatus: { hasActiveSubscription: boolean, subscriptions: Array<{ id: string, status: string, cancelAt: unknown, cancelAtPeriodEnd: boolean, currentPeriodEnd: unknown, items: Array<{ id: string, price: { id: string, interval: string } }>, scheduledChange: { effectiveAt: unknown } | null }>, billing: { source: Types.BillingSource, store: { provider: Types.BillingSource, tier: string | null, interval: string | null, accessEndsAt: unknown, willRenew: boolean, scheduledChange: { tier: string } | null } | null } } };

export type TrialBalanceQueryVariables = Exact<{
  ledgerId: string;
  time?: string | null | undefined;
  conversion: string;
}>;


export type TrialBalanceQuery = { getLedgerTrialBalance: { assetsHierarchyData: { account: string, balance: Record<string, number | string>, balanceChildren: Record<string, number | string>, children: Array<Record<string, number | string>>, hasTxns: boolean }, liabilitiesHierarchyData: { account: string, balance: Record<string, number | string>, balanceChildren: Record<string, number | string>, children: Array<Record<string, number | string>>, hasTxns: boolean }, equityHierarchyData: { account: string, balance: Record<string, number | string>, balanceChildren: Record<string, number | string>, children: Array<Record<string, number | string>>, hasTxns: boolean }, incomeHierarchyData: { account: string, balance: Record<string, number | string>, balanceChildren: Record<string, number | string>, children: Array<Record<string, number | string>>, hasTxns: boolean }, expensesHierarchyData: { account: string, balance: Record<string, number | string>, balanceChildren: Record<string, number | string>, children: Array<Record<string, number | string>>, hasTxns: boolean } } };

export type UpdateLedgerEntrySourceSliceMutationVariables = Exact<{
  input: Types.UpdateSourceSliceInput;
  ledgerId: string;
}>;


export type UpdateLedgerEntrySourceSliceMutation = { updateLedgerEntrySourceSlice: { entryHash: string, message: string, newSha256sum: string } };

export type UpdateLedgerFileMutationVariables = Exact<{
  ledgerId: string;
  path: string;
  content: string;
  sha: string;
  message?: string | null | undefined;
}>;


export type UpdateLedgerFileMutation = { updateLedgerFile: { content: string | null, name: string, path: string, sha: string, size: number, type: string } };

export const CurrentUserFieldsFragmentDoc = gql`
    fragment CurrentUserFields on UserProfileResponse {
  id
  email
  firstName
  lastName
  username
}
    `;
export const DiscoveryLedgerFragmentDoc = gql`
    fragment DiscoveryLedger on Ledger {
  id
  fullName
  description
  private
  isStarred
  permissions {
    pull
    push
    admin
  }
}
    `;
export const AccountDeletionBillingDocument = gql`
    query AccountDeletionBilling {
  subscriptionStatus {
    billing {
      source
      store {
        provider
        willRenew
      }
    }
  }
}
    `;

/**
 * __useAccountDeletionBillingQuery__
 *
 * To run a query within a React component, call `useAccountDeletionBillingQuery` and pass it any options that fit your needs.
 * When your component renders, `useAccountDeletionBillingQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useAccountDeletionBillingQuery({
 *   variables: {
 *   },
 * });
 */
export function useAccountDeletionBillingQuery(baseOptions?: Apollo.QueryHookOptions<AccountDeletionBillingQuery, AccountDeletionBillingQueryVariables>) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<AccountDeletionBillingQuery, AccountDeletionBillingQueryVariables>(AccountDeletionBillingDocument, options);
      }
export function useAccountDeletionBillingLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<AccountDeletionBillingQuery, AccountDeletionBillingQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<AccountDeletionBillingQuery, AccountDeletionBillingQueryVariables>(AccountDeletionBillingDocument, options);
        }
// @ts-ignore
export function useAccountDeletionBillingSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<AccountDeletionBillingQuery, AccountDeletionBillingQueryVariables>): Apollo.UseSuspenseQueryResult<AccountDeletionBillingQuery, AccountDeletionBillingQueryVariables>;
export function useAccountDeletionBillingSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<AccountDeletionBillingQuery, AccountDeletionBillingQueryVariables>): Apollo.UseSuspenseQueryResult<AccountDeletionBillingQuery | undefined, AccountDeletionBillingQueryVariables>;
export function useAccountDeletionBillingSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<AccountDeletionBillingQuery, AccountDeletionBillingQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<AccountDeletionBillingQuery, AccountDeletionBillingQueryVariables>(AccountDeletionBillingDocument, options);
        }
export type AccountDeletionBillingQueryHookResult = ReturnType<typeof useAccountDeletionBillingQuery>;
export type AccountDeletionBillingLazyQueryHookResult = ReturnType<typeof useAccountDeletionBillingLazyQuery>;
export type AccountDeletionBillingSuspenseQueryHookResult = ReturnType<typeof useAccountDeletionBillingSuspenseQuery>;
export type AccountDeletionBillingQueryResult = Apollo.QueryResult<AccountDeletionBillingQuery, AccountDeletionBillingQueryVariables>;
export const AccountJournalDocument = gql`
    query AccountJournal($ledgerId: String!, $query: AccountJournalQueryInput!) {
  getLedgerAccountJournal(ledgerId: $ledgerId, query: $query) {
    account
    total
    with_children
    items {
      entry
      change
      balance
    }
  }
}
    `;

/**
 * __useAccountJournalQuery__
 *
 * To run a query within a React component, call `useAccountJournalQuery` and pass it any options that fit your needs.
 * When your component renders, `useAccountJournalQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useAccountJournalQuery({
 *   variables: {
 *      ledgerId: // value for 'ledgerId'
 *      query: // value for 'query'
 *   },
 * });
 */
export function useAccountJournalQuery(baseOptions: Apollo.QueryHookOptions<AccountJournalQuery, AccountJournalQueryVariables> & ({ variables: AccountJournalQueryVariables; skip?: boolean; } | { skip: boolean; }) ) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<AccountJournalQuery, AccountJournalQueryVariables>(AccountJournalDocument, options);
      }
export function useAccountJournalLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<AccountJournalQuery, AccountJournalQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<AccountJournalQuery, AccountJournalQueryVariables>(AccountJournalDocument, options);
        }
// @ts-ignore
export function useAccountJournalSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<AccountJournalQuery, AccountJournalQueryVariables>): Apollo.UseSuspenseQueryResult<AccountJournalQuery, AccountJournalQueryVariables>;
export function useAccountJournalSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<AccountJournalQuery, AccountJournalQueryVariables>): Apollo.UseSuspenseQueryResult<AccountJournalQuery | undefined, AccountJournalQueryVariables>;
export function useAccountJournalSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<AccountJournalQuery, AccountJournalQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<AccountJournalQuery, AccountJournalQueryVariables>(AccountJournalDocument, options);
        }
export type AccountJournalQueryHookResult = ReturnType<typeof useAccountJournalQuery>;
export type AccountJournalLazyQueryHookResult = ReturnType<typeof useAccountJournalLazyQuery>;
export type AccountJournalSuspenseQueryHookResult = ReturnType<typeof useAccountJournalSuspenseQuery>;
export type AccountJournalQueryResult = Apollo.QueryResult<AccountJournalQuery, AccountJournalQueryVariables>;
export const AccountReportDocument = gql`
    query AccountReport($ledgerId: String!, $accountName: String!, $interval: String, $time: String, $conversion: String!) {
  getLedgerAccountReport(
    ledgerId: $ledgerId
    accountName: $accountName
    interval: $interval
    time: $time
    conversion: $conversion
  ) {
    linechartData {
      date
      balance
    }
    accountBalanceData {
      date
      balance
    }
  }
}
    `;

/**
 * __useAccountReportQuery__
 *
 * To run a query within a React component, call `useAccountReportQuery` and pass it any options that fit your needs.
 * When your component renders, `useAccountReportQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useAccountReportQuery({
 *   variables: {
 *      ledgerId: // value for 'ledgerId'
 *      accountName: // value for 'accountName'
 *      interval: // value for 'interval'
 *      time: // value for 'time'
 *      conversion: // value for 'conversion'
 *   },
 * });
 */
export function useAccountReportQuery(baseOptions: Apollo.QueryHookOptions<AccountReportQuery, AccountReportQueryVariables> & ({ variables: AccountReportQueryVariables; skip?: boolean; } | { skip: boolean; }) ) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<AccountReportQuery, AccountReportQueryVariables>(AccountReportDocument, options);
      }
export function useAccountReportLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<AccountReportQuery, AccountReportQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<AccountReportQuery, AccountReportQueryVariables>(AccountReportDocument, options);
        }
// @ts-ignore
export function useAccountReportSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<AccountReportQuery, AccountReportQueryVariables>): Apollo.UseSuspenseQueryResult<AccountReportQuery, AccountReportQueryVariables>;
export function useAccountReportSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<AccountReportQuery, AccountReportQueryVariables>): Apollo.UseSuspenseQueryResult<AccountReportQuery | undefined, AccountReportQueryVariables>;
export function useAccountReportSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<AccountReportQuery, AccountReportQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<AccountReportQuery, AccountReportQueryVariables>(AccountReportDocument, options);
        }
export type AccountReportQueryHookResult = ReturnType<typeof useAccountReportQuery>;
export type AccountReportLazyQueryHookResult = ReturnType<typeof useAccountReportLazyQuery>;
export type AccountReportSuspenseQueryHookResult = ReturnType<typeof useAccountReportSuspenseQuery>;
export type AccountReportQueryResult = Apollo.QueryResult<AccountReportQuery, AccountReportQueryVariables>;
export const AddEntriesDocument = gql`
    mutation addEntries($entriesInput: [EntryInput!]!, $ledgerId: String, $requestId: String) {
  addEntries(
    entriesInput: $entriesInput
    ledgerId: $ledgerId
    requestId: $requestId
  ) {
    data
    success
  }
}
    `;
export type AddEntriesMutationFn = Apollo.MutationFunction<AddEntriesMutation, AddEntriesMutationVariables>;

/**
 * __useAddEntriesMutation__
 *
 * To run a mutation, you first call `useAddEntriesMutation` within a React component and pass it any options that fit your needs.
 * When your component renders, `useAddEntriesMutation` returns a tuple that includes:
 * - A mutate function that you can call at any time to execute the mutation
 * - An object with fields that represent the current status of the mutation's execution
 *
 * @param baseOptions options that will be passed into the mutation, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options-2;
 *
 * @example
 * const [addEntriesMutation, { data, loading, error }] = useAddEntriesMutation({
 *   variables: {
 *      entriesInput: // value for 'entriesInput'
 *      ledgerId: // value for 'ledgerId'
 *      requestId: // value for 'requestId'
 *   },
 * });
 */
export function useAddEntriesMutation(baseOptions?: Apollo.MutationHookOptions<AddEntriesMutation, AddEntriesMutationVariables>) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useMutation<AddEntriesMutation, AddEntriesMutationVariables>(AddEntriesDocument, options);
      }
export type AddEntriesMutationHookResult = ReturnType<typeof useAddEntriesMutation>;
export type AddEntriesMutationResult = Apollo.MutationResult<AddEntriesMutation>;
export type AddEntriesMutationOptions = Apollo.BaseMutationOptions<AddEntriesMutation, AddEntriesMutationVariables>;
export const BalanceSheetDocument = gql`
    query BalanceSheet($ledgerId: String!, $time: String, $conversion: String!) {
  getLedgerBalanceSheet(ledgerId: $ledgerId, time: $time, conversion: $conversion) {
    netWorthData {
      date
      balance
    }
    assetsData {
      date
      balance
    }
    liabilitiesData {
      date
      balance
    }
    assetsHierarchyData {
      account
      balance
      balanceChildren
      children
      hasTxns
    }
    liabilitiesHierarchyData {
      account
      balance
      balanceChildren
      children
      hasTxns
    }
  }
}
    `;

/**
 * __useBalanceSheetQuery__
 *
 * To run a query within a React component, call `useBalanceSheetQuery` and pass it any options that fit your needs.
 * When your component renders, `useBalanceSheetQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useBalanceSheetQuery({
 *   variables: {
 *      ledgerId: // value for 'ledgerId'
 *      time: // value for 'time'
 *      conversion: // value for 'conversion'
 *   },
 * });
 */
export function useBalanceSheetQuery(baseOptions: Apollo.QueryHookOptions<BalanceSheetQuery, BalanceSheetQueryVariables> & ({ variables: BalanceSheetQueryVariables; skip?: boolean; } | { skip: boolean; }) ) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<BalanceSheetQuery, BalanceSheetQueryVariables>(BalanceSheetDocument, options);
      }
export function useBalanceSheetLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<BalanceSheetQuery, BalanceSheetQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<BalanceSheetQuery, BalanceSheetQueryVariables>(BalanceSheetDocument, options);
        }
// @ts-ignore
export function useBalanceSheetSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<BalanceSheetQuery, BalanceSheetQueryVariables>): Apollo.UseSuspenseQueryResult<BalanceSheetQuery, BalanceSheetQueryVariables>;
export function useBalanceSheetSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<BalanceSheetQuery, BalanceSheetQueryVariables>): Apollo.UseSuspenseQueryResult<BalanceSheetQuery | undefined, BalanceSheetQueryVariables>;
export function useBalanceSheetSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<BalanceSheetQuery, BalanceSheetQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<BalanceSheetQuery, BalanceSheetQueryVariables>(BalanceSheetDocument, options);
        }
export type BalanceSheetQueryHookResult = ReturnType<typeof useBalanceSheetQuery>;
export type BalanceSheetLazyQueryHookResult = ReturnType<typeof useBalanceSheetLazyQuery>;
export type BalanceSheetSuspenseQueryHookResult = ReturnType<typeof useBalanceSheetSuspenseQuery>;
export type BalanceSheetQueryResult = Apollo.QueryResult<BalanceSheetQuery, BalanceSheetQueryVariables>;
export const BalanceSheetBasisDocument = gql`
    query BalanceSheetBasis($ledgerId: String!, $costConversion: String!, $unitsConversion: String!, $byCostConversion: String!) {
  cost: getLedgerBalanceSheet(ledgerId: $ledgerId, conversion: $costConversion) {
    netWorthData {
      date
      balance
    }
    assetsData {
      date
      balance
    }
    liabilitiesData {
      date
      balance
    }
  }
  units: getLedgerBalanceSheet(ledgerId: $ledgerId, conversion: $unitsConversion) {
    netWorthData {
      date
      balance
    }
    assetsData {
      date
      balance
    }
    liabilitiesData {
      date
      balance
    }
  }
  byCost: getLedgerBalanceSheet(
    ledgerId: $ledgerId
    conversion: $byCostConversion
  ) {
    netWorthData {
      date
      balance
    }
    assetsData {
      date
      balance
    }
    liabilitiesData {
      date
      balance
    }
  }
}
    `;

/**
 * __useBalanceSheetBasisQuery__
 *
 * To run a query within a React component, call `useBalanceSheetBasisQuery` and pass it any options that fit your needs.
 * When your component renders, `useBalanceSheetBasisQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useBalanceSheetBasisQuery({
 *   variables: {
 *      ledgerId: // value for 'ledgerId'
 *      costConversion: // value for 'costConversion'
 *      unitsConversion: // value for 'unitsConversion'
 *      byCostConversion: // value for 'byCostConversion'
 *   },
 * });
 */
export function useBalanceSheetBasisQuery(baseOptions: Apollo.QueryHookOptions<BalanceSheetBasisQuery, BalanceSheetBasisQueryVariables> & ({ variables: BalanceSheetBasisQueryVariables; skip?: boolean; } | { skip: boolean; }) ) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<BalanceSheetBasisQuery, BalanceSheetBasisQueryVariables>(BalanceSheetBasisDocument, options);
      }
export function useBalanceSheetBasisLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<BalanceSheetBasisQuery, BalanceSheetBasisQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<BalanceSheetBasisQuery, BalanceSheetBasisQueryVariables>(BalanceSheetBasisDocument, options);
        }
// @ts-ignore
export function useBalanceSheetBasisSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<BalanceSheetBasisQuery, BalanceSheetBasisQueryVariables>): Apollo.UseSuspenseQueryResult<BalanceSheetBasisQuery, BalanceSheetBasisQueryVariables>;
export function useBalanceSheetBasisSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<BalanceSheetBasisQuery, BalanceSheetBasisQueryVariables>): Apollo.UseSuspenseQueryResult<BalanceSheetBasisQuery | undefined, BalanceSheetBasisQueryVariables>;
export function useBalanceSheetBasisSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<BalanceSheetBasisQuery, BalanceSheetBasisQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<BalanceSheetBasisQuery, BalanceSheetBasisQueryVariables>(BalanceSheetBasisDocument, options);
        }
export type BalanceSheetBasisQueryHookResult = ReturnType<typeof useBalanceSheetBasisQuery>;
export type BalanceSheetBasisLazyQueryHookResult = ReturnType<typeof useBalanceSheetBasisLazyQuery>;
export type BalanceSheetBasisSuspenseQueryHookResult = ReturnType<typeof useBalanceSheetBasisSuspenseQuery>;
export type BalanceSheetBasisQueryResult = Apollo.QueryResult<BalanceSheetBasisQuery, BalanceSheetBasisQueryVariables>;
export const BalanceSheetOnDayDocument = gql`
    query BalanceSheetOnDay($ledgerId: String!, $day: String!, $conversion: String!, $costConversion: String!, $unitsConversion: String!, $byCostConversion: String!) {
  market: getLedgerBalanceSheet(
    ledgerId: $ledgerId
    time: $day
    conversion: $conversion
  ) {
    netWorthData {
      date
      balance
    }
    assetsData {
      date
      balance
    }
    liabilitiesData {
      date
      balance
    }
  }
  cost: getLedgerBalanceSheet(
    ledgerId: $ledgerId
    time: $day
    conversion: $costConversion
  ) {
    netWorthData {
      date
      balance
    }
    assetsData {
      date
      balance
    }
    liabilitiesData {
      date
      balance
    }
  }
  units: getLedgerBalanceSheet(
    ledgerId: $ledgerId
    time: $day
    conversion: $unitsConversion
  ) {
    netWorthData {
      date
      balance
    }
    assetsData {
      date
      balance
    }
    liabilitiesData {
      date
      balance
    }
  }
  byCost: getLedgerBalanceSheet(
    ledgerId: $ledgerId
    time: $day
    conversion: $byCostConversion
  ) {
    netWorthData {
      date
      balance
    }
    assetsData {
      date
      balance
    }
    liabilitiesData {
      date
      balance
    }
  }
}
    `;

/**
 * __useBalanceSheetOnDayQuery__
 *
 * To run a query within a React component, call `useBalanceSheetOnDayQuery` and pass it any options that fit your needs.
 * When your component renders, `useBalanceSheetOnDayQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useBalanceSheetOnDayQuery({
 *   variables: {
 *      ledgerId: // value for 'ledgerId'
 *      day: // value for 'day'
 *      conversion: // value for 'conversion'
 *      costConversion: // value for 'costConversion'
 *      unitsConversion: // value for 'unitsConversion'
 *      byCostConversion: // value for 'byCostConversion'
 *   },
 * });
 */
export function useBalanceSheetOnDayQuery(baseOptions: Apollo.QueryHookOptions<BalanceSheetOnDayQuery, BalanceSheetOnDayQueryVariables> & ({ variables: BalanceSheetOnDayQueryVariables; skip?: boolean; } | { skip: boolean; }) ) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<BalanceSheetOnDayQuery, BalanceSheetOnDayQueryVariables>(BalanceSheetOnDayDocument, options);
      }
export function useBalanceSheetOnDayLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<BalanceSheetOnDayQuery, BalanceSheetOnDayQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<BalanceSheetOnDayQuery, BalanceSheetOnDayQueryVariables>(BalanceSheetOnDayDocument, options);
        }
// @ts-ignore
export function useBalanceSheetOnDaySuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<BalanceSheetOnDayQuery, BalanceSheetOnDayQueryVariables>): Apollo.UseSuspenseQueryResult<BalanceSheetOnDayQuery, BalanceSheetOnDayQueryVariables>;
export function useBalanceSheetOnDaySuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<BalanceSheetOnDayQuery, BalanceSheetOnDayQueryVariables>): Apollo.UseSuspenseQueryResult<BalanceSheetOnDayQuery | undefined, BalanceSheetOnDayQueryVariables>;
export function useBalanceSheetOnDaySuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<BalanceSheetOnDayQuery, BalanceSheetOnDayQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<BalanceSheetOnDayQuery, BalanceSheetOnDayQueryVariables>(BalanceSheetOnDayDocument, options);
        }
export type BalanceSheetOnDayQueryHookResult = ReturnType<typeof useBalanceSheetOnDayQuery>;
export type BalanceSheetOnDayLazyQueryHookResult = ReturnType<typeof useBalanceSheetOnDayLazyQuery>;
export type BalanceSheetOnDaySuspenseQueryHookResult = ReturnType<typeof useBalanceSheetOnDaySuspenseQuery>;
export type BalanceSheetOnDayQueryResult = Apollo.QueryResult<BalanceSheetOnDayQuery, BalanceSheetOnDayQueryVariables>;
export const BulkEntriesDocument = gql`
    mutation BulkEntries($entries: [AddEntryInput!]!, $ledgerId: String!, $requestId: String) {
  bulkEntries(entries: $entries, ledgerId: $ledgerId, requestId: $requestId) {
    success
    message
  }
}
    `;
export type BulkEntriesMutationFn = Apollo.MutationFunction<BulkEntriesMutation, BulkEntriesMutationVariables>;

/**
 * __useBulkEntriesMutation__
 *
 * To run a mutation, you first call `useBulkEntriesMutation` within a React component and pass it any options that fit your needs.
 * When your component renders, `useBulkEntriesMutation` returns a tuple that includes:
 * - A mutate function that you can call at any time to execute the mutation
 * - An object with fields that represent the current status of the mutation's execution
 *
 * @param baseOptions options that will be passed into the mutation, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options-2;
 *
 * @example
 * const [bulkEntriesMutation, { data, loading, error }] = useBulkEntriesMutation({
 *   variables: {
 *      entries: // value for 'entries'
 *      ledgerId: // value for 'ledgerId'
 *      requestId: // value for 'requestId'
 *   },
 * });
 */
export function useBulkEntriesMutation(baseOptions?: Apollo.MutationHookOptions<BulkEntriesMutation, BulkEntriesMutationVariables>) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useMutation<BulkEntriesMutation, BulkEntriesMutationVariables>(BulkEntriesDocument, options);
      }
export type BulkEntriesMutationHookResult = ReturnType<typeof useBulkEntriesMutation>;
export type BulkEntriesMutationResult = Apollo.MutationResult<BulkEntriesMutation>;
export type BulkEntriesMutationOptions = Apollo.BaseMutationOptions<BulkEntriesMutation, BulkEntriesMutationVariables>;
export const ConfirmStorePurchaseDocument = gql`
    mutation ConfirmStorePurchase($input: ConfirmStorePurchaseInput!) {
  confirmStorePurchase(input: $input) {
    provider
    productId
    status
    grantsPlan
  }
}
    `;
export type ConfirmStorePurchaseMutationFn = Apollo.MutationFunction<ConfirmStorePurchaseMutation, ConfirmStorePurchaseMutationVariables>;

/**
 * __useConfirmStorePurchaseMutation__
 *
 * To run a mutation, you first call `useConfirmStorePurchaseMutation` within a React component and pass it any options that fit your needs.
 * When your component renders, `useConfirmStorePurchaseMutation` returns a tuple that includes:
 * - A mutate function that you can call at any time to execute the mutation
 * - An object with fields that represent the current status of the mutation's execution
 *
 * @param baseOptions options that will be passed into the mutation, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options-2;
 *
 * @example
 * const [confirmStorePurchaseMutation, { data, loading, error }] = useConfirmStorePurchaseMutation({
 *   variables: {
 *      input: // value for 'input'
 *   },
 * });
 */
export function useConfirmStorePurchaseMutation(baseOptions?: Apollo.MutationHookOptions<ConfirmStorePurchaseMutation, ConfirmStorePurchaseMutationVariables>) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useMutation<ConfirmStorePurchaseMutation, ConfirmStorePurchaseMutationVariables>(ConfirmStorePurchaseDocument, options);
      }
export type ConfirmStorePurchaseMutationHookResult = ReturnType<typeof useConfirmStorePurchaseMutation>;
export type ConfirmStorePurchaseMutationResult = Apollo.MutationResult<ConfirmStorePurchaseMutation>;
export type ConfirmStorePurchaseMutationOptions = Apollo.BaseMutationOptions<ConfirmStorePurchaseMutation, ConfirmStorePurchaseMutationVariables>;
export const CreateLedgerDocument = gql`
    mutation CreateLedger($name: String!, $private: Boolean, $description: String, $template: LedgerTemplate) {
  createLedger(
    name: $name
    private: $private
    description: $description
    template: $template
  ) {
    id
    name
    fullName
    description
    private
    empty
    size
    createdAt
    permissions {
      admin
      pull
      push
    }
  }
}
    `;
export type CreateLedgerMutationFn = Apollo.MutationFunction<CreateLedgerMutation, CreateLedgerMutationVariables>;

/**
 * __useCreateLedgerMutation__
 *
 * To run a mutation, you first call `useCreateLedgerMutation` within a React component and pass it any options that fit your needs.
 * When your component renders, `useCreateLedgerMutation` returns a tuple that includes:
 * - A mutate function that you can call at any time to execute the mutation
 * - An object with fields that represent the current status of the mutation's execution
 *
 * @param baseOptions options that will be passed into the mutation, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options-2;
 *
 * @example
 * const [createLedgerMutation, { data, loading, error }] = useCreateLedgerMutation({
 *   variables: {
 *      name: // value for 'name'
 *      private: // value for 'private'
 *      description: // value for 'description'
 *      template: // value for 'template'
 *   },
 * });
 */
export function useCreateLedgerMutation(baseOptions?: Apollo.MutationHookOptions<CreateLedgerMutation, CreateLedgerMutationVariables>) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useMutation<CreateLedgerMutation, CreateLedgerMutationVariables>(CreateLedgerDocument, options);
      }
export type CreateLedgerMutationHookResult = ReturnType<typeof useCreateLedgerMutation>;
export type CreateLedgerMutationResult = Apollo.MutationResult<CreateLedgerMutation>;
export type CreateLedgerMutationOptions = Apollo.BaseMutationOptions<CreateLedgerMutation, CreateLedgerMutationVariables>;
export const CreateLedgerFileDocument = gql`
    mutation createLedgerFile($ledgerId: String!, $path: String!, $content: String!, $message: String) {
  createLedgerFile(
    ledgerId: $ledgerId
    path: $path
    content: $content
    message: $message
  ) {
    name
    path
    sha
    size
    type
  }
}
    `;
export type CreateLedgerFileMutationFn = Apollo.MutationFunction<CreateLedgerFileMutation, CreateLedgerFileMutationVariables>;

/**
 * __useCreateLedgerFileMutation__
 *
 * To run a mutation, you first call `useCreateLedgerFileMutation` within a React component and pass it any options that fit your needs.
 * When your component renders, `useCreateLedgerFileMutation` returns a tuple that includes:
 * - A mutate function that you can call at any time to execute the mutation
 * - An object with fields that represent the current status of the mutation's execution
 *
 * @param baseOptions options that will be passed into the mutation, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options-2;
 *
 * @example
 * const [createLedgerFileMutation, { data, loading, error }] = useCreateLedgerFileMutation({
 *   variables: {
 *      ledgerId: // value for 'ledgerId'
 *      path: // value for 'path'
 *      content: // value for 'content'
 *      message: // value for 'message'
 *   },
 * });
 */
export function useCreateLedgerFileMutation(baseOptions?: Apollo.MutationHookOptions<CreateLedgerFileMutation, CreateLedgerFileMutationVariables>) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useMutation<CreateLedgerFileMutation, CreateLedgerFileMutationVariables>(CreateLedgerFileDocument, options);
      }
export type CreateLedgerFileMutationHookResult = ReturnType<typeof useCreateLedgerFileMutation>;
export type CreateLedgerFileMutationResult = Apollo.MutationResult<CreateLedgerFileMutation>;
export type CreateLedgerFileMutationOptions = Apollo.BaseMutationOptions<CreateLedgerFileMutation, CreateLedgerFileMutationVariables>;
export const CreateLedgerInCurrencyDocument = gql`
    mutation CreateLedgerInCurrency($name: String!, $private: Boolean, $description: String, $currency: String!) {
  createLedger(
    name: $name
    private: $private
    description: $description
    currency: $currency
  ) {
    id
    name
    fullName
    description
    private
    empty
    size
    createdAt
    permissions {
      admin
      pull
      push
    }
  }
}
    `;
export type CreateLedgerInCurrencyMutationFn = Apollo.MutationFunction<CreateLedgerInCurrencyMutation, CreateLedgerInCurrencyMutationVariables>;

/**
 * __useCreateLedgerInCurrencyMutation__
 *
 * To run a mutation, you first call `useCreateLedgerInCurrencyMutation` within a React component and pass it any options that fit your needs.
 * When your component renders, `useCreateLedgerInCurrencyMutation` returns a tuple that includes:
 * - A mutate function that you can call at any time to execute the mutation
 * - An object with fields that represent the current status of the mutation's execution
 *
 * @param baseOptions options that will be passed into the mutation, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options-2;
 *
 * @example
 * const [createLedgerInCurrencyMutation, { data, loading, error }] = useCreateLedgerInCurrencyMutation({
 *   variables: {
 *      name: // value for 'name'
 *      private: // value for 'private'
 *      description: // value for 'description'
 *      currency: // value for 'currency'
 *   },
 * });
 */
export function useCreateLedgerInCurrencyMutation(baseOptions?: Apollo.MutationHookOptions<CreateLedgerInCurrencyMutation, CreateLedgerInCurrencyMutationVariables>) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useMutation<CreateLedgerInCurrencyMutation, CreateLedgerInCurrencyMutationVariables>(CreateLedgerInCurrencyDocument, options);
      }
export type CreateLedgerInCurrencyMutationHookResult = ReturnType<typeof useCreateLedgerInCurrencyMutation>;
export type CreateLedgerInCurrencyMutationResult = Apollo.MutationResult<CreateLedgerInCurrencyMutation>;
export type CreateLedgerInCurrencyMutationOptions = Apollo.BaseMutationOptions<CreateLedgerInCurrencyMutation, CreateLedgerInCurrencyMutationVariables>;
export const CreateLedgerOnceDocument = gql`
    mutation CreateLedgerOnce($name: String!, $private: Boolean, $description: String, $template: LedgerTemplate, $currency: String, $requestId: String!) {
  createLedger(
    name: $name
    private: $private
    description: $description
    template: $template
    currency: $currency
    requestId: $requestId
  ) {
    id
    name
    fullName
    description
    private
    empty
    size
    createdAt
    permissions {
      admin
      pull
      push
    }
  }
}
    `;
export type CreateLedgerOnceMutationFn = Apollo.MutationFunction<CreateLedgerOnceMutation, CreateLedgerOnceMutationVariables>;

/**
 * __useCreateLedgerOnceMutation__
 *
 * To run a mutation, you first call `useCreateLedgerOnceMutation` within a React component and pass it any options that fit your needs.
 * When your component renders, `useCreateLedgerOnceMutation` returns a tuple that includes:
 * - A mutate function that you can call at any time to execute the mutation
 * - An object with fields that represent the current status of the mutation's execution
 *
 * @param baseOptions options that will be passed into the mutation, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options-2;
 *
 * @example
 * const [createLedgerOnceMutation, { data, loading, error }] = useCreateLedgerOnceMutation({
 *   variables: {
 *      name: // value for 'name'
 *      private: // value for 'private'
 *      description: // value for 'description'
 *      template: // value for 'template'
 *      currency: // value for 'currency'
 *      requestId: // value for 'requestId'
 *   },
 * });
 */
export function useCreateLedgerOnceMutation(baseOptions?: Apollo.MutationHookOptions<CreateLedgerOnceMutation, CreateLedgerOnceMutationVariables>) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useMutation<CreateLedgerOnceMutation, CreateLedgerOnceMutationVariables>(CreateLedgerOnceDocument, options);
      }
export type CreateLedgerOnceMutationHookResult = ReturnType<typeof useCreateLedgerOnceMutation>;
export type CreateLedgerOnceMutationResult = Apollo.MutationResult<CreateLedgerOnceMutation>;
export type CreateLedgerOnceMutationOptions = Apollo.BaseMutationOptions<CreateLedgerOnceMutation, CreateLedgerOnceMutationVariables>;
export const CurrentUserDocument = gql`
    query CurrentUser {
  userProfile {
    ...CurrentUserFields
  }
}
    ${CurrentUserFieldsFragmentDoc}`;

/**
 * __useCurrentUserQuery__
 *
 * To run a query within a React component, call `useCurrentUserQuery` and pass it any options that fit your needs.
 * When your component renders, `useCurrentUserQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useCurrentUserQuery({
 *   variables: {
 *   },
 * });
 */
export function useCurrentUserQuery(baseOptions?: Apollo.QueryHookOptions<CurrentUserQuery, CurrentUserQueryVariables>) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<CurrentUserQuery, CurrentUserQueryVariables>(CurrentUserDocument, options);
      }
export function useCurrentUserLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<CurrentUserQuery, CurrentUserQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<CurrentUserQuery, CurrentUserQueryVariables>(CurrentUserDocument, options);
        }
// @ts-ignore
export function useCurrentUserSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<CurrentUserQuery, CurrentUserQueryVariables>): Apollo.UseSuspenseQueryResult<CurrentUserQuery, CurrentUserQueryVariables>;
export function useCurrentUserSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<CurrentUserQuery, CurrentUserQueryVariables>): Apollo.UseSuspenseQueryResult<CurrentUserQuery | undefined, CurrentUserQueryVariables>;
export function useCurrentUserSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<CurrentUserQuery, CurrentUserQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<CurrentUserQuery, CurrentUserQueryVariables>(CurrentUserDocument, options);
        }
export type CurrentUserQueryHookResult = ReturnType<typeof useCurrentUserQuery>;
export type CurrentUserLazyQueryHookResult = ReturnType<typeof useCurrentUserLazyQuery>;
export type CurrentUserSuspenseQueryHookResult = ReturnType<typeof useCurrentUserSuspenseQuery>;
export type CurrentUserQueryResult = Apollo.QueryResult<CurrentUserQuery, CurrentUserQueryVariables>;
export const CurrentUserAvatarDocument = gql`
    query CurrentUserAvatar {
  userProfile {
    id
    avatarUrl
  }
}
    `;

/**
 * __useCurrentUserAvatarQuery__
 *
 * To run a query within a React component, call `useCurrentUserAvatarQuery` and pass it any options that fit your needs.
 * When your component renders, `useCurrentUserAvatarQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useCurrentUserAvatarQuery({
 *   variables: {
 *   },
 * });
 */
export function useCurrentUserAvatarQuery(baseOptions?: Apollo.QueryHookOptions<CurrentUserAvatarQuery, CurrentUserAvatarQueryVariables>) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<CurrentUserAvatarQuery, CurrentUserAvatarQueryVariables>(CurrentUserAvatarDocument, options);
      }
export function useCurrentUserAvatarLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<CurrentUserAvatarQuery, CurrentUserAvatarQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<CurrentUserAvatarQuery, CurrentUserAvatarQueryVariables>(CurrentUserAvatarDocument, options);
        }
// @ts-ignore
export function useCurrentUserAvatarSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<CurrentUserAvatarQuery, CurrentUserAvatarQueryVariables>): Apollo.UseSuspenseQueryResult<CurrentUserAvatarQuery, CurrentUserAvatarQueryVariables>;
export function useCurrentUserAvatarSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<CurrentUserAvatarQuery, CurrentUserAvatarQueryVariables>): Apollo.UseSuspenseQueryResult<CurrentUserAvatarQuery | undefined, CurrentUserAvatarQueryVariables>;
export function useCurrentUserAvatarSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<CurrentUserAvatarQuery, CurrentUserAvatarQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<CurrentUserAvatarQuery, CurrentUserAvatarQueryVariables>(CurrentUserAvatarDocument, options);
        }
export type CurrentUserAvatarQueryHookResult = ReturnType<typeof useCurrentUserAvatarQuery>;
export type CurrentUserAvatarLazyQueryHookResult = ReturnType<typeof useCurrentUserAvatarLazyQuery>;
export type CurrentUserAvatarSuspenseQueryHookResult = ReturnType<typeof useCurrentUserAvatarSuspenseQuery>;
export type CurrentUserAvatarQueryResult = Apollo.QueryResult<CurrentUserAvatarQuery, CurrentUserAvatarQueryVariables>;
export const UpdateProfileDocument = gql`
    mutation UpdateProfile($firstName: String!, $lastName: String!) {
  updateProfile(firstName: $firstName, lastName: $lastName) {
    ...CurrentUserFields
  }
}
    ${CurrentUserFieldsFragmentDoc}`;
export type UpdateProfileMutationFn = Apollo.MutationFunction<UpdateProfileMutation, UpdateProfileMutationVariables>;

/**
 * __useUpdateProfileMutation__
 *
 * To run a mutation, you first call `useUpdateProfileMutation` within a React component and pass it any options that fit your needs.
 * When your component renders, `useUpdateProfileMutation` returns a tuple that includes:
 * - A mutate function that you can call at any time to execute the mutation
 * - An object with fields that represent the current status of the mutation's execution
 *
 * @param baseOptions options that will be passed into the mutation, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options-2;
 *
 * @example
 * const [updateProfileMutation, { data, loading, error }] = useUpdateProfileMutation({
 *   variables: {
 *      firstName: // value for 'firstName'
 *      lastName: // value for 'lastName'
 *   },
 * });
 */
export function useUpdateProfileMutation(baseOptions?: Apollo.MutationHookOptions<UpdateProfileMutation, UpdateProfileMutationVariables>) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useMutation<UpdateProfileMutation, UpdateProfileMutationVariables>(UpdateProfileDocument, options);
      }
export type UpdateProfileMutationHookResult = ReturnType<typeof useUpdateProfileMutation>;
export type UpdateProfileMutationResult = Apollo.MutationResult<UpdateProfileMutation>;
export type UpdateProfileMutationOptions = Apollo.BaseMutationOptions<UpdateProfileMutation, UpdateProfileMutationVariables>;
export const UpdateUsernameDocument = gql`
    mutation UpdateUsername($username: String!) {
  updateUsername(username: $username) {
    ...CurrentUserFields
  }
}
    ${CurrentUserFieldsFragmentDoc}`;
export type UpdateUsernameMutationFn = Apollo.MutationFunction<UpdateUsernameMutation, UpdateUsernameMutationVariables>;

/**
 * __useUpdateUsernameMutation__
 *
 * To run a mutation, you first call `useUpdateUsernameMutation` within a React component and pass it any options that fit your needs.
 * When your component renders, `useUpdateUsernameMutation` returns a tuple that includes:
 * - A mutate function that you can call at any time to execute the mutation
 * - An object with fields that represent the current status of the mutation's execution
 *
 * @param baseOptions options that will be passed into the mutation, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options-2;
 *
 * @example
 * const [updateUsernameMutation, { data, loading, error }] = useUpdateUsernameMutation({
 *   variables: {
 *      username: // value for 'username'
 *   },
 * });
 */
export function useUpdateUsernameMutation(baseOptions?: Apollo.MutationHookOptions<UpdateUsernameMutation, UpdateUsernameMutationVariables>) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useMutation<UpdateUsernameMutation, UpdateUsernameMutationVariables>(UpdateUsernameDocument, options);
      }
export type UpdateUsernameMutationHookResult = ReturnType<typeof useUpdateUsernameMutation>;
export type UpdateUsernameMutationResult = Apollo.MutationResult<UpdateUsernameMutation>;
export type UpdateUsernameMutationOptions = Apollo.BaseMutationOptions<UpdateUsernameMutation, UpdateUsernameMutationVariables>;
export const CurrentUserDefaultCurrencyDocument = gql`
    query CurrentUserDefaultCurrency {
  userProfile {
    id
    defaultCurrency
  }
}
    `;

/**
 * __useCurrentUserDefaultCurrencyQuery__
 *
 * To run a query within a React component, call `useCurrentUserDefaultCurrencyQuery` and pass it any options that fit your needs.
 * When your component renders, `useCurrentUserDefaultCurrencyQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useCurrentUserDefaultCurrencyQuery({
 *   variables: {
 *   },
 * });
 */
export function useCurrentUserDefaultCurrencyQuery(baseOptions?: Apollo.QueryHookOptions<CurrentUserDefaultCurrencyQuery, CurrentUserDefaultCurrencyQueryVariables>) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<CurrentUserDefaultCurrencyQuery, CurrentUserDefaultCurrencyQueryVariables>(CurrentUserDefaultCurrencyDocument, options);
      }
export function useCurrentUserDefaultCurrencyLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<CurrentUserDefaultCurrencyQuery, CurrentUserDefaultCurrencyQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<CurrentUserDefaultCurrencyQuery, CurrentUserDefaultCurrencyQueryVariables>(CurrentUserDefaultCurrencyDocument, options);
        }
// @ts-ignore
export function useCurrentUserDefaultCurrencySuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<CurrentUserDefaultCurrencyQuery, CurrentUserDefaultCurrencyQueryVariables>): Apollo.UseSuspenseQueryResult<CurrentUserDefaultCurrencyQuery, CurrentUserDefaultCurrencyQueryVariables>;
export function useCurrentUserDefaultCurrencySuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<CurrentUserDefaultCurrencyQuery, CurrentUserDefaultCurrencyQueryVariables>): Apollo.UseSuspenseQueryResult<CurrentUserDefaultCurrencyQuery | undefined, CurrentUserDefaultCurrencyQueryVariables>;
export function useCurrentUserDefaultCurrencySuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<CurrentUserDefaultCurrencyQuery, CurrentUserDefaultCurrencyQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<CurrentUserDefaultCurrencyQuery, CurrentUserDefaultCurrencyQueryVariables>(CurrentUserDefaultCurrencyDocument, options);
        }
export type CurrentUserDefaultCurrencyQueryHookResult = ReturnType<typeof useCurrentUserDefaultCurrencyQuery>;
export type CurrentUserDefaultCurrencyLazyQueryHookResult = ReturnType<typeof useCurrentUserDefaultCurrencyLazyQuery>;
export type CurrentUserDefaultCurrencySuspenseQueryHookResult = ReturnType<typeof useCurrentUserDefaultCurrencySuspenseQuery>;
export type CurrentUserDefaultCurrencyQueryResult = Apollo.QueryResult<CurrentUserDefaultCurrencyQuery, CurrentUserDefaultCurrencyQueryVariables>;
export const DeleteAccountDocument = gql`
    mutation deleteAccount {
  deleteAccount
}
    `;
export type DeleteAccountMutationFn = Apollo.MutationFunction<DeleteAccountMutation, DeleteAccountMutationVariables>;

/**
 * __useDeleteAccountMutation__
 *
 * To run a mutation, you first call `useDeleteAccountMutation` within a React component and pass it any options that fit your needs.
 * When your component renders, `useDeleteAccountMutation` returns a tuple that includes:
 * - A mutate function that you can call at any time to execute the mutation
 * - An object with fields that represent the current status of the mutation's execution
 *
 * @param baseOptions options that will be passed into the mutation, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options-2;
 *
 * @example
 * const [deleteAccountMutation, { data, loading, error }] = useDeleteAccountMutation({
 *   variables: {
 *   },
 * });
 */
export function useDeleteAccountMutation(baseOptions?: Apollo.MutationHookOptions<DeleteAccountMutation, DeleteAccountMutationVariables>) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useMutation<DeleteAccountMutation, DeleteAccountMutationVariables>(DeleteAccountDocument, options);
      }
export type DeleteAccountMutationHookResult = ReturnType<typeof useDeleteAccountMutation>;
export type DeleteAccountMutationResult = Apollo.MutationResult<DeleteAccountMutation>;
export type DeleteAccountMutationOptions = Apollo.BaseMutationOptions<DeleteAccountMutation, DeleteAccountMutationVariables>;
export const DeleteLedgerEntrySourceSliceDocument = gql`
    mutation deleteLedgerEntrySourceSlice($input: DeleteSourceSliceInput!, $ledgerId: String!) {
  deleteLedgerEntrySourceSlice(input: $input, ledgerId: $ledgerId) {
    entryHash
    message
  }
}
    `;
export type DeleteLedgerEntrySourceSliceMutationFn = Apollo.MutationFunction<DeleteLedgerEntrySourceSliceMutation, DeleteLedgerEntrySourceSliceMutationVariables>;

/**
 * __useDeleteLedgerEntrySourceSliceMutation__
 *
 * To run a mutation, you first call `useDeleteLedgerEntrySourceSliceMutation` within a React component and pass it any options that fit your needs.
 * When your component renders, `useDeleteLedgerEntrySourceSliceMutation` returns a tuple that includes:
 * - A mutate function that you can call at any time to execute the mutation
 * - An object with fields that represent the current status of the mutation's execution
 *
 * @param baseOptions options that will be passed into the mutation, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options-2;
 *
 * @example
 * const [deleteLedgerEntrySourceSliceMutation, { data, loading, error }] = useDeleteLedgerEntrySourceSliceMutation({
 *   variables: {
 *      input: // value for 'input'
 *      ledgerId: // value for 'ledgerId'
 *   },
 * });
 */
export function useDeleteLedgerEntrySourceSliceMutation(baseOptions?: Apollo.MutationHookOptions<DeleteLedgerEntrySourceSliceMutation, DeleteLedgerEntrySourceSliceMutationVariables>) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useMutation<DeleteLedgerEntrySourceSliceMutation, DeleteLedgerEntrySourceSliceMutationVariables>(DeleteLedgerEntrySourceSliceDocument, options);
      }
export type DeleteLedgerEntrySourceSliceMutationHookResult = ReturnType<typeof useDeleteLedgerEntrySourceSliceMutation>;
export type DeleteLedgerEntrySourceSliceMutationResult = Apollo.MutationResult<DeleteLedgerEntrySourceSliceMutation>;
export type DeleteLedgerEntrySourceSliceMutationOptions = Apollo.BaseMutationOptions<DeleteLedgerEntrySourceSliceMutation, DeleteLedgerEntrySourceSliceMutationVariables>;
export const DeleteLedgerFileDocument = gql`
    mutation deleteLedgerFile($ledgerId: String!, $path: String!, $sha: String!, $message: String, $removeIncludes: Boolean) {
  deleteLedgerFile(
    ledgerId: $ledgerId
    path: $path
    sha: $sha
    message: $message
    removeIncludes: $removeIncludes
  ) {
    path
  }
}
    `;
export type DeleteLedgerFileMutationFn = Apollo.MutationFunction<DeleteLedgerFileMutation, DeleteLedgerFileMutationVariables>;

/**
 * __useDeleteLedgerFileMutation__
 *
 * To run a mutation, you first call `useDeleteLedgerFileMutation` within a React component and pass it any options that fit your needs.
 * When your component renders, `useDeleteLedgerFileMutation` returns a tuple that includes:
 * - A mutate function that you can call at any time to execute the mutation
 * - An object with fields that represent the current status of the mutation's execution
 *
 * @param baseOptions options that will be passed into the mutation, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options-2;
 *
 * @example
 * const [deleteLedgerFileMutation, { data, loading, error }] = useDeleteLedgerFileMutation({
 *   variables: {
 *      ledgerId: // value for 'ledgerId'
 *      path: // value for 'path'
 *      sha: // value for 'sha'
 *      message: // value for 'message'
 *      removeIncludes: // value for 'removeIncludes'
 *   },
 * });
 */
export function useDeleteLedgerFileMutation(baseOptions?: Apollo.MutationHookOptions<DeleteLedgerFileMutation, DeleteLedgerFileMutationVariables>) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useMutation<DeleteLedgerFileMutation, DeleteLedgerFileMutationVariables>(DeleteLedgerFileDocument, options);
      }
export type DeleteLedgerFileMutationHookResult = ReturnType<typeof useDeleteLedgerFileMutation>;
export type DeleteLedgerFileMutationResult = Apollo.MutationResult<DeleteLedgerFileMutation>;
export type DeleteLedgerFileMutationOptions = Apollo.BaseMutationOptions<DeleteLedgerFileMutation, DeleteLedgerFileMutationVariables>;
export const GenerateTempAssetUploadUrlDocument = gql`
    mutation GenerateTempAssetUploadUrl($mimeType: String, $filename: String) {
  generateTempAssetUploadUrl(mimeType: $mimeType, filename: $filename) {
    uploadUrl
    objectKey
    expiresIn
  }
}
    `;
export type GenerateTempAssetUploadUrlMutationFn = Apollo.MutationFunction<GenerateTempAssetUploadUrlMutation, GenerateTempAssetUploadUrlMutationVariables>;

/**
 * __useGenerateTempAssetUploadUrlMutation__
 *
 * To run a mutation, you first call `useGenerateTempAssetUploadUrlMutation` within a React component and pass it any options that fit your needs.
 * When your component renders, `useGenerateTempAssetUploadUrlMutation` returns a tuple that includes:
 * - A mutate function that you can call at any time to execute the mutation
 * - An object with fields that represent the current status of the mutation's execution
 *
 * @param baseOptions options that will be passed into the mutation, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options-2;
 *
 * @example
 * const [generateTempAssetUploadUrlMutation, { data, loading, error }] = useGenerateTempAssetUploadUrlMutation({
 *   variables: {
 *      mimeType: // value for 'mimeType'
 *      filename: // value for 'filename'
 *   },
 * });
 */
export function useGenerateTempAssetUploadUrlMutation(baseOptions?: Apollo.MutationHookOptions<GenerateTempAssetUploadUrlMutation, GenerateTempAssetUploadUrlMutationVariables>) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useMutation<GenerateTempAssetUploadUrlMutation, GenerateTempAssetUploadUrlMutationVariables>(GenerateTempAssetUploadUrlDocument, options);
      }
export type GenerateTempAssetUploadUrlMutationHookResult = ReturnType<typeof useGenerateTempAssetUploadUrlMutation>;
export type GenerateTempAssetUploadUrlMutationResult = Apollo.MutationResult<GenerateTempAssetUploadUrlMutation>;
export type GenerateTempAssetUploadUrlMutationOptions = Apollo.BaseMutationOptions<GenerateTempAssetUploadUrlMutation, GenerateTempAssetUploadUrlMutationVariables>;
export const GetCommitDetailsDocument = gql`
    query getCommitDetails($ledgerId: String!, $sha: String!) {
  getCommitDetails(ledgerId: $ledgerId, sha: $sha) {
    message
    author {
      name
      date
    }
    stats {
      additions
      deletions
      total
    }
    files {
      filename
      additions
      deletions
    }
    diff
  }
}
    `;

/**
 * __useGetCommitDetailsQuery__
 *
 * To run a query within a React component, call `useGetCommitDetailsQuery` and pass it any options that fit your needs.
 * When your component renders, `useGetCommitDetailsQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useGetCommitDetailsQuery({
 *   variables: {
 *      ledgerId: // value for 'ledgerId'
 *      sha: // value for 'sha'
 *   },
 * });
 */
export function useGetCommitDetailsQuery(baseOptions: Apollo.QueryHookOptions<GetCommitDetailsQuery, GetCommitDetailsQueryVariables> & ({ variables: GetCommitDetailsQueryVariables; skip?: boolean; } | { skip: boolean; }) ) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<GetCommitDetailsQuery, GetCommitDetailsQueryVariables>(GetCommitDetailsDocument, options);
      }
export function useGetCommitDetailsLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<GetCommitDetailsQuery, GetCommitDetailsQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<GetCommitDetailsQuery, GetCommitDetailsQueryVariables>(GetCommitDetailsDocument, options);
        }
// @ts-ignore
export function useGetCommitDetailsSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<GetCommitDetailsQuery, GetCommitDetailsQueryVariables>): Apollo.UseSuspenseQueryResult<GetCommitDetailsQuery, GetCommitDetailsQueryVariables>;
export function useGetCommitDetailsSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<GetCommitDetailsQuery, GetCommitDetailsQueryVariables>): Apollo.UseSuspenseQueryResult<GetCommitDetailsQuery | undefined, GetCommitDetailsQueryVariables>;
export function useGetCommitDetailsSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<GetCommitDetailsQuery, GetCommitDetailsQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<GetCommitDetailsQuery, GetCommitDetailsQueryVariables>(GetCommitDetailsDocument, options);
        }
export type GetCommitDetailsQueryHookResult = ReturnType<typeof useGetCommitDetailsQuery>;
export type GetCommitDetailsLazyQueryHookResult = ReturnType<typeof useGetCommitDetailsLazyQuery>;
export type GetCommitDetailsSuspenseQueryHookResult = ReturnType<typeof useGetCommitDetailsSuspenseQuery>;
export type GetCommitDetailsQueryResult = Apollo.QueryResult<GetCommitDetailsQuery, GetCommitDetailsQueryVariables>;
export const GetFeedDocument = gql`
    query GetFeed($offset: Float, $limit: Float, $locale: String) {
  getFeed(offset: $offset, limit: $limit, locale: $locale) {
    items {
      id
      title
      summary
      link
      publishedAt
      author
      source
    }
    hasMore
  }
}
    `;

/**
 * __useGetFeedQuery__
 *
 * To run a query within a React component, call `useGetFeedQuery` and pass it any options that fit your needs.
 * When your component renders, `useGetFeedQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useGetFeedQuery({
 *   variables: {
 *      offset: // value for 'offset'
 *      limit: // value for 'limit'
 *      locale: // value for 'locale'
 *   },
 * });
 */
export function useGetFeedQuery(baseOptions?: Apollo.QueryHookOptions<GetFeedQuery, GetFeedQueryVariables>) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<GetFeedQuery, GetFeedQueryVariables>(GetFeedDocument, options);
      }
export function useGetFeedLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<GetFeedQuery, GetFeedQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<GetFeedQuery, GetFeedQueryVariables>(GetFeedDocument, options);
        }
// @ts-ignore
export function useGetFeedSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<GetFeedQuery, GetFeedQueryVariables>): Apollo.UseSuspenseQueryResult<GetFeedQuery, GetFeedQueryVariables>;
export function useGetFeedSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<GetFeedQuery, GetFeedQueryVariables>): Apollo.UseSuspenseQueryResult<GetFeedQuery | undefined, GetFeedQueryVariables>;
export function useGetFeedSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<GetFeedQuery, GetFeedQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<GetFeedQuery, GetFeedQueryVariables>(GetFeedDocument, options);
        }
export type GetFeedQueryHookResult = ReturnType<typeof useGetFeedQuery>;
export type GetFeedLazyQueryHookResult = ReturnType<typeof useGetFeedLazyQuery>;
export type GetFeedSuspenseQueryHookResult = ReturnType<typeof useGetFeedSuspenseQuery>;
export type GetFeedQueryResult = Apollo.QueryResult<GetFeedQuery, GetFeedQueryVariables>;
export const GetLedgerDocument = gql`
    query GetLedger($ledgerId: String!) {
  getLedger(ledgerId: $ledgerId) {
    id
    name
    fullName
    private
    empty
    size
    createdAt
    description
    permissions {
      admin
      pull
      push
    }
  }
}
    `;

/**
 * __useGetLedgerQuery__
 *
 * To run a query within a React component, call `useGetLedgerQuery` and pass it any options that fit your needs.
 * When your component renders, `useGetLedgerQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useGetLedgerQuery({
 *   variables: {
 *      ledgerId: // value for 'ledgerId'
 *   },
 * });
 */
export function useGetLedgerQuery(baseOptions: Apollo.QueryHookOptions<GetLedgerQuery, GetLedgerQueryVariables> & ({ variables: GetLedgerQueryVariables; skip?: boolean; } | { skip: boolean; }) ) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<GetLedgerQuery, GetLedgerQueryVariables>(GetLedgerDocument, options);
      }
export function useGetLedgerLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<GetLedgerQuery, GetLedgerQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<GetLedgerQuery, GetLedgerQueryVariables>(GetLedgerDocument, options);
        }
// @ts-ignore
export function useGetLedgerSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<GetLedgerQuery, GetLedgerQueryVariables>): Apollo.UseSuspenseQueryResult<GetLedgerQuery, GetLedgerQueryVariables>;
export function useGetLedgerSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<GetLedgerQuery, GetLedgerQueryVariables>): Apollo.UseSuspenseQueryResult<GetLedgerQuery | undefined, GetLedgerQueryVariables>;
export function useGetLedgerSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<GetLedgerQuery, GetLedgerQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<GetLedgerQuery, GetLedgerQueryVariables>(GetLedgerDocument, options);
        }
export type GetLedgerQueryHookResult = ReturnType<typeof useGetLedgerQuery>;
export type GetLedgerLazyQueryHookResult = ReturnType<typeof useGetLedgerLazyQuery>;
export type GetLedgerSuspenseQueryHookResult = ReturnType<typeof useGetLedgerSuspenseQuery>;
export type GetLedgerQueryResult = Apollo.QueryResult<GetLedgerQuery, GetLedgerQueryVariables>;
export const GetLedgerDirContentDocument = gql`
    query getLedgerDirContent($ledgerId: String!, $dirPath: String) {
  getLedgerDirContent(ledgerId: $ledgerId, dirPath: $dirPath) {
    name
    path
    type
    size
    sha
    lastCommitSha
  }
}
    `;

/**
 * __useGetLedgerDirContentQuery__
 *
 * To run a query within a React component, call `useGetLedgerDirContentQuery` and pass it any options that fit your needs.
 * When your component renders, `useGetLedgerDirContentQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useGetLedgerDirContentQuery({
 *   variables: {
 *      ledgerId: // value for 'ledgerId'
 *      dirPath: // value for 'dirPath'
 *   },
 * });
 */
export function useGetLedgerDirContentQuery(baseOptions: Apollo.QueryHookOptions<GetLedgerDirContentQuery, GetLedgerDirContentQueryVariables> & ({ variables: GetLedgerDirContentQueryVariables; skip?: boolean; } | { skip: boolean; }) ) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<GetLedgerDirContentQuery, GetLedgerDirContentQueryVariables>(GetLedgerDirContentDocument, options);
      }
export function useGetLedgerDirContentLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<GetLedgerDirContentQuery, GetLedgerDirContentQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<GetLedgerDirContentQuery, GetLedgerDirContentQueryVariables>(GetLedgerDirContentDocument, options);
        }
// @ts-ignore
export function useGetLedgerDirContentSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<GetLedgerDirContentQuery, GetLedgerDirContentQueryVariables>): Apollo.UseSuspenseQueryResult<GetLedgerDirContentQuery, GetLedgerDirContentQueryVariables>;
export function useGetLedgerDirContentSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<GetLedgerDirContentQuery, GetLedgerDirContentQueryVariables>): Apollo.UseSuspenseQueryResult<GetLedgerDirContentQuery | undefined, GetLedgerDirContentQueryVariables>;
export function useGetLedgerDirContentSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<GetLedgerDirContentQuery, GetLedgerDirContentQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<GetLedgerDirContentQuery, GetLedgerDirContentQueryVariables>(GetLedgerDirContentDocument, options);
        }
export type GetLedgerDirContentQueryHookResult = ReturnType<typeof useGetLedgerDirContentQuery>;
export type GetLedgerDirContentLazyQueryHookResult = ReturnType<typeof useGetLedgerDirContentLazyQuery>;
export type GetLedgerDirContentSuspenseQueryHookResult = ReturnType<typeof useGetLedgerDirContentSuspenseQuery>;
export type GetLedgerDirContentQueryResult = Apollo.QueryResult<GetLedgerDirContentQuery, GetLedgerDirContentQueryVariables>;
export const GetLedgerEntryContextDocument = gql`
    query GetLedgerEntryContext($entryHash: String!, $ledgerId: String!) {
  getLedgerEntryContext(entryHash: $entryHash, ledgerId: $ledgerId) {
    slice
    sha256sum
    entry
    balances_before
    balances_after
  }
}
    `;

/**
 * __useGetLedgerEntryContextQuery__
 *
 * To run a query within a React component, call `useGetLedgerEntryContextQuery` and pass it any options that fit your needs.
 * When your component renders, `useGetLedgerEntryContextQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useGetLedgerEntryContextQuery({
 *   variables: {
 *      entryHash: // value for 'entryHash'
 *      ledgerId: // value for 'ledgerId'
 *   },
 * });
 */
export function useGetLedgerEntryContextQuery(baseOptions: Apollo.QueryHookOptions<GetLedgerEntryContextQuery, GetLedgerEntryContextQueryVariables> & ({ variables: GetLedgerEntryContextQueryVariables; skip?: boolean; } | { skip: boolean; }) ) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<GetLedgerEntryContextQuery, GetLedgerEntryContextQueryVariables>(GetLedgerEntryContextDocument, options);
      }
export function useGetLedgerEntryContextLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<GetLedgerEntryContextQuery, GetLedgerEntryContextQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<GetLedgerEntryContextQuery, GetLedgerEntryContextQueryVariables>(GetLedgerEntryContextDocument, options);
        }
// @ts-ignore
export function useGetLedgerEntryContextSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<GetLedgerEntryContextQuery, GetLedgerEntryContextQueryVariables>): Apollo.UseSuspenseQueryResult<GetLedgerEntryContextQuery, GetLedgerEntryContextQueryVariables>;
export function useGetLedgerEntryContextSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<GetLedgerEntryContextQuery, GetLedgerEntryContextQueryVariables>): Apollo.UseSuspenseQueryResult<GetLedgerEntryContextQuery | undefined, GetLedgerEntryContextQueryVariables>;
export function useGetLedgerEntryContextSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<GetLedgerEntryContextQuery, GetLedgerEntryContextQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<GetLedgerEntryContextQuery, GetLedgerEntryContextQueryVariables>(GetLedgerEntryContextDocument, options);
        }
export type GetLedgerEntryContextQueryHookResult = ReturnType<typeof useGetLedgerEntryContextQuery>;
export type GetLedgerEntryContextLazyQueryHookResult = ReturnType<typeof useGetLedgerEntryContextLazyQuery>;
export type GetLedgerEntryContextSuspenseQueryHookResult = ReturnType<typeof useGetLedgerEntryContextSuspenseQuery>;
export type GetLedgerEntryContextQueryResult = Apollo.QueryResult<GetLedgerEntryContextQuery, GetLedgerEntryContextQueryVariables>;
export const GetLedgerErrorsDocument = gql`
    query getLedgerErrors($ledgerId: String!) {
  getLedgerErrors(ledgerId: $ledgerId) {
    filename
    lineno
    message
    code
    hint
  }
}
    `;

/**
 * __useGetLedgerErrorsQuery__
 *
 * To run a query within a React component, call `useGetLedgerErrorsQuery` and pass it any options that fit your needs.
 * When your component renders, `useGetLedgerErrorsQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useGetLedgerErrorsQuery({
 *   variables: {
 *      ledgerId: // value for 'ledgerId'
 *   },
 * });
 */
export function useGetLedgerErrorsQuery(baseOptions: Apollo.QueryHookOptions<GetLedgerErrorsQuery, GetLedgerErrorsQueryVariables> & ({ variables: GetLedgerErrorsQueryVariables; skip?: boolean; } | { skip: boolean; }) ) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<GetLedgerErrorsQuery, GetLedgerErrorsQueryVariables>(GetLedgerErrorsDocument, options);
      }
export function useGetLedgerErrorsLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<GetLedgerErrorsQuery, GetLedgerErrorsQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<GetLedgerErrorsQuery, GetLedgerErrorsQueryVariables>(GetLedgerErrorsDocument, options);
        }
// @ts-ignore
export function useGetLedgerErrorsSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<GetLedgerErrorsQuery, GetLedgerErrorsQueryVariables>): Apollo.UseSuspenseQueryResult<GetLedgerErrorsQuery, GetLedgerErrorsQueryVariables>;
export function useGetLedgerErrorsSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<GetLedgerErrorsQuery, GetLedgerErrorsQueryVariables>): Apollo.UseSuspenseQueryResult<GetLedgerErrorsQuery | undefined, GetLedgerErrorsQueryVariables>;
export function useGetLedgerErrorsSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<GetLedgerErrorsQuery, GetLedgerErrorsQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<GetLedgerErrorsQuery, GetLedgerErrorsQueryVariables>(GetLedgerErrorsDocument, options);
        }
export type GetLedgerErrorsQueryHookResult = ReturnType<typeof useGetLedgerErrorsQuery>;
export type GetLedgerErrorsLazyQueryHookResult = ReturnType<typeof useGetLedgerErrorsLazyQuery>;
export type GetLedgerErrorsSuspenseQueryHookResult = ReturnType<typeof useGetLedgerErrorsSuspenseQuery>;
export type GetLedgerErrorsQueryResult = Apollo.QueryResult<GetLedgerErrorsQuery, GetLedgerErrorsQueryVariables>;
export const GetLedgerErrorsBasicDocument = gql`
    query getLedgerErrorsBasic($ledgerId: String!) {
  getLedgerErrors(ledgerId: $ledgerId) {
    filename
    lineno
    message
  }
}
    `;

/**
 * __useGetLedgerErrorsBasicQuery__
 *
 * To run a query within a React component, call `useGetLedgerErrorsBasicQuery` and pass it any options that fit your needs.
 * When your component renders, `useGetLedgerErrorsBasicQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useGetLedgerErrorsBasicQuery({
 *   variables: {
 *      ledgerId: // value for 'ledgerId'
 *   },
 * });
 */
export function useGetLedgerErrorsBasicQuery(baseOptions: Apollo.QueryHookOptions<GetLedgerErrorsBasicQuery, GetLedgerErrorsBasicQueryVariables> & ({ variables: GetLedgerErrorsBasicQueryVariables; skip?: boolean; } | { skip: boolean; }) ) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<GetLedgerErrorsBasicQuery, GetLedgerErrorsBasicQueryVariables>(GetLedgerErrorsBasicDocument, options);
      }
export function useGetLedgerErrorsBasicLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<GetLedgerErrorsBasicQuery, GetLedgerErrorsBasicQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<GetLedgerErrorsBasicQuery, GetLedgerErrorsBasicQueryVariables>(GetLedgerErrorsBasicDocument, options);
        }
// @ts-ignore
export function useGetLedgerErrorsBasicSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<GetLedgerErrorsBasicQuery, GetLedgerErrorsBasicQueryVariables>): Apollo.UseSuspenseQueryResult<GetLedgerErrorsBasicQuery, GetLedgerErrorsBasicQueryVariables>;
export function useGetLedgerErrorsBasicSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<GetLedgerErrorsBasicQuery, GetLedgerErrorsBasicQueryVariables>): Apollo.UseSuspenseQueryResult<GetLedgerErrorsBasicQuery | undefined, GetLedgerErrorsBasicQueryVariables>;
export function useGetLedgerErrorsBasicSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<GetLedgerErrorsBasicQuery, GetLedgerErrorsBasicQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<GetLedgerErrorsBasicQuery, GetLedgerErrorsBasicQueryVariables>(GetLedgerErrorsBasicDocument, options);
        }
export type GetLedgerErrorsBasicQueryHookResult = ReturnType<typeof useGetLedgerErrorsBasicQuery>;
export type GetLedgerErrorsBasicLazyQueryHookResult = ReturnType<typeof useGetLedgerErrorsBasicLazyQuery>;
export type GetLedgerErrorsBasicSuspenseQueryHookResult = ReturnType<typeof useGetLedgerErrorsBasicSuspenseQuery>;
export type GetLedgerErrorsBasicQueryResult = Apollo.QueryResult<GetLedgerErrorsBasicQuery, GetLedgerErrorsBasicQueryVariables>;
export const GetLedgerFileDocument = gql`
    query getLedgerFile($ledgerId: String!, $path: String!) {
  getLedgerFile(ledgerId: $ledgerId, path: $path) {
    content
    encoding
    name
    path
    sha
    size
    type
  }
}
    `;

/**
 * __useGetLedgerFileQuery__
 *
 * To run a query within a React component, call `useGetLedgerFileQuery` and pass it any options that fit your needs.
 * When your component renders, `useGetLedgerFileQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useGetLedgerFileQuery({
 *   variables: {
 *      ledgerId: // value for 'ledgerId'
 *      path: // value for 'path'
 *   },
 * });
 */
export function useGetLedgerFileQuery(baseOptions: Apollo.QueryHookOptions<GetLedgerFileQuery, GetLedgerFileQueryVariables> & ({ variables: GetLedgerFileQueryVariables; skip?: boolean; } | { skip: boolean; }) ) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<GetLedgerFileQuery, GetLedgerFileQueryVariables>(GetLedgerFileDocument, options);
      }
export function useGetLedgerFileLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<GetLedgerFileQuery, GetLedgerFileQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<GetLedgerFileQuery, GetLedgerFileQueryVariables>(GetLedgerFileDocument, options);
        }
// @ts-ignore
export function useGetLedgerFileSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<GetLedgerFileQuery, GetLedgerFileQueryVariables>): Apollo.UseSuspenseQueryResult<GetLedgerFileQuery, GetLedgerFileQueryVariables>;
export function useGetLedgerFileSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<GetLedgerFileQuery, GetLedgerFileQueryVariables>): Apollo.UseSuspenseQueryResult<GetLedgerFileQuery | undefined, GetLedgerFileQueryVariables>;
export function useGetLedgerFileSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<GetLedgerFileQuery, GetLedgerFileQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<GetLedgerFileQuery, GetLedgerFileQueryVariables>(GetLedgerFileDocument, options);
        }
export type GetLedgerFileQueryHookResult = ReturnType<typeof useGetLedgerFileQuery>;
export type GetLedgerFileLazyQueryHookResult = ReturnType<typeof useGetLedgerFileLazyQuery>;
export type GetLedgerFileSuspenseQueryHookResult = ReturnType<typeof useGetLedgerFileSuspenseQuery>;
export type GetLedgerFileQueryResult = Apollo.QueryResult<GetLedgerFileQuery, GetLedgerFileQueryVariables>;
export const GetLedgerJournalDocument = gql`
    query GetLedgerJournal($ledgerId: String!, $query: JournalQueryInput) {
  getLedgerJournal(ledgerId: $ledgerId, query: $query) {
    total
    data
  }
}
    `;

/**
 * __useGetLedgerJournalQuery__
 *
 * To run a query within a React component, call `useGetLedgerJournalQuery` and pass it any options that fit your needs.
 * When your component renders, `useGetLedgerJournalQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useGetLedgerJournalQuery({
 *   variables: {
 *      ledgerId: // value for 'ledgerId'
 *      query: // value for 'query'
 *   },
 * });
 */
export function useGetLedgerJournalQuery(baseOptions: Apollo.QueryHookOptions<GetLedgerJournalQuery, GetLedgerJournalQueryVariables> & ({ variables: GetLedgerJournalQueryVariables; skip?: boolean; } | { skip: boolean; }) ) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<GetLedgerJournalQuery, GetLedgerJournalQueryVariables>(GetLedgerJournalDocument, options);
      }
export function useGetLedgerJournalLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<GetLedgerJournalQuery, GetLedgerJournalQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<GetLedgerJournalQuery, GetLedgerJournalQueryVariables>(GetLedgerJournalDocument, options);
        }
// @ts-ignore
export function useGetLedgerJournalSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<GetLedgerJournalQuery, GetLedgerJournalQueryVariables>): Apollo.UseSuspenseQueryResult<GetLedgerJournalQuery, GetLedgerJournalQueryVariables>;
export function useGetLedgerJournalSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<GetLedgerJournalQuery, GetLedgerJournalQueryVariables>): Apollo.UseSuspenseQueryResult<GetLedgerJournalQuery | undefined, GetLedgerJournalQueryVariables>;
export function useGetLedgerJournalSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<GetLedgerJournalQuery, GetLedgerJournalQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<GetLedgerJournalQuery, GetLedgerJournalQueryVariables>(GetLedgerJournalDocument, options);
        }
export type GetLedgerJournalQueryHookResult = ReturnType<typeof useGetLedgerJournalQuery>;
export type GetLedgerJournalLazyQueryHookResult = ReturnType<typeof useGetLedgerJournalLazyQuery>;
export type GetLedgerJournalSuspenseQueryHookResult = ReturnType<typeof useGetLedgerJournalSuspenseQuery>;
export type GetLedgerJournalQueryResult = Apollo.QueryResult<GetLedgerJournalQuery, GetLedgerJournalQueryVariables>;
export const GetLedgerNarrationsDocument = gql`
    query getLedgerNarrations($ledgerId: String!) {
  getLedgerNarrations(ledgerId: $ledgerId)
}
    `;

/**
 * __useGetLedgerNarrationsQuery__
 *
 * To run a query within a React component, call `useGetLedgerNarrationsQuery` and pass it any options that fit your needs.
 * When your component renders, `useGetLedgerNarrationsQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useGetLedgerNarrationsQuery({
 *   variables: {
 *      ledgerId: // value for 'ledgerId'
 *   },
 * });
 */
export function useGetLedgerNarrationsQuery(baseOptions: Apollo.QueryHookOptions<GetLedgerNarrationsQuery, GetLedgerNarrationsQueryVariables> & ({ variables: GetLedgerNarrationsQueryVariables; skip?: boolean; } | { skip: boolean; }) ) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<GetLedgerNarrationsQuery, GetLedgerNarrationsQueryVariables>(GetLedgerNarrationsDocument, options);
      }
export function useGetLedgerNarrationsLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<GetLedgerNarrationsQuery, GetLedgerNarrationsQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<GetLedgerNarrationsQuery, GetLedgerNarrationsQueryVariables>(GetLedgerNarrationsDocument, options);
        }
// @ts-ignore
export function useGetLedgerNarrationsSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<GetLedgerNarrationsQuery, GetLedgerNarrationsQueryVariables>): Apollo.UseSuspenseQueryResult<GetLedgerNarrationsQuery, GetLedgerNarrationsQueryVariables>;
export function useGetLedgerNarrationsSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<GetLedgerNarrationsQuery, GetLedgerNarrationsQueryVariables>): Apollo.UseSuspenseQueryResult<GetLedgerNarrationsQuery | undefined, GetLedgerNarrationsQueryVariables>;
export function useGetLedgerNarrationsSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<GetLedgerNarrationsQuery, GetLedgerNarrationsQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<GetLedgerNarrationsQuery, GetLedgerNarrationsQueryVariables>(GetLedgerNarrationsDocument, options);
        }
export type GetLedgerNarrationsQueryHookResult = ReturnType<typeof useGetLedgerNarrationsQuery>;
export type GetLedgerNarrationsLazyQueryHookResult = ReturnType<typeof useGetLedgerNarrationsLazyQuery>;
export type GetLedgerNarrationsSuspenseQueryHookResult = ReturnType<typeof useGetLedgerNarrationsSuspenseQuery>;
export type GetLedgerNarrationsQueryResult = Apollo.QueryResult<GetLedgerNarrationsQuery, GetLedgerNarrationsQueryVariables>;
export const GetLedgerPayeesDocument = gql`
    query getLedgerPayees($ledgerId: String!) {
  getLedgerPayees(ledgerId: $ledgerId)
}
    `;

/**
 * __useGetLedgerPayeesQuery__
 *
 * To run a query within a React component, call `useGetLedgerPayeesQuery` and pass it any options that fit your needs.
 * When your component renders, `useGetLedgerPayeesQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useGetLedgerPayeesQuery({
 *   variables: {
 *      ledgerId: // value for 'ledgerId'
 *   },
 * });
 */
export function useGetLedgerPayeesQuery(baseOptions: Apollo.QueryHookOptions<GetLedgerPayeesQuery, GetLedgerPayeesQueryVariables> & ({ variables: GetLedgerPayeesQueryVariables; skip?: boolean; } | { skip: boolean; }) ) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<GetLedgerPayeesQuery, GetLedgerPayeesQueryVariables>(GetLedgerPayeesDocument, options);
      }
export function useGetLedgerPayeesLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<GetLedgerPayeesQuery, GetLedgerPayeesQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<GetLedgerPayeesQuery, GetLedgerPayeesQueryVariables>(GetLedgerPayeesDocument, options);
        }
// @ts-ignore
export function useGetLedgerPayeesSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<GetLedgerPayeesQuery, GetLedgerPayeesQueryVariables>): Apollo.UseSuspenseQueryResult<GetLedgerPayeesQuery, GetLedgerPayeesQueryVariables>;
export function useGetLedgerPayeesSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<GetLedgerPayeesQuery, GetLedgerPayeesQueryVariables>): Apollo.UseSuspenseQueryResult<GetLedgerPayeesQuery | undefined, GetLedgerPayeesQueryVariables>;
export function useGetLedgerPayeesSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<GetLedgerPayeesQuery, GetLedgerPayeesQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<GetLedgerPayeesQuery, GetLedgerPayeesQueryVariables>(GetLedgerPayeesDocument, options);
        }
export type GetLedgerPayeesQueryHookResult = ReturnType<typeof useGetLedgerPayeesQuery>;
export type GetLedgerPayeesLazyQueryHookResult = ReturnType<typeof useGetLedgerPayeesLazyQuery>;
export type GetLedgerPayeesSuspenseQueryHookResult = ReturnType<typeof useGetLedgerPayeesSuspenseQuery>;
export type GetLedgerPayeesQueryResult = Apollo.QueryResult<GetLedgerPayeesQuery, GetLedgerPayeesQueryVariables>;
export const GetLedgerTransactionContextDocument = gql`
    query GetLedgerTransactionContext($entryHash: String!, $ledgerId: String!) {
  getLedgerEntryContext(entryHash: $entryHash, ledgerId: $ledgerId) {
    slice
    sha256sum
    entry
    balances_before
    balances_after
    generated_from
  }
}
    `;

/**
 * __useGetLedgerTransactionContextQuery__
 *
 * To run a query within a React component, call `useGetLedgerTransactionContextQuery` and pass it any options that fit your needs.
 * When your component renders, `useGetLedgerTransactionContextQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useGetLedgerTransactionContextQuery({
 *   variables: {
 *      entryHash: // value for 'entryHash'
 *      ledgerId: // value for 'ledgerId'
 *   },
 * });
 */
export function useGetLedgerTransactionContextQuery(baseOptions: Apollo.QueryHookOptions<GetLedgerTransactionContextQuery, GetLedgerTransactionContextQueryVariables> & ({ variables: GetLedgerTransactionContextQueryVariables; skip?: boolean; } | { skip: boolean; }) ) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<GetLedgerTransactionContextQuery, GetLedgerTransactionContextQueryVariables>(GetLedgerTransactionContextDocument, options);
      }
export function useGetLedgerTransactionContextLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<GetLedgerTransactionContextQuery, GetLedgerTransactionContextQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<GetLedgerTransactionContextQuery, GetLedgerTransactionContextQueryVariables>(GetLedgerTransactionContextDocument, options);
        }
// @ts-ignore
export function useGetLedgerTransactionContextSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<GetLedgerTransactionContextQuery, GetLedgerTransactionContextQueryVariables>): Apollo.UseSuspenseQueryResult<GetLedgerTransactionContextQuery, GetLedgerTransactionContextQueryVariables>;
export function useGetLedgerTransactionContextSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<GetLedgerTransactionContextQuery, GetLedgerTransactionContextQueryVariables>): Apollo.UseSuspenseQueryResult<GetLedgerTransactionContextQuery | undefined, GetLedgerTransactionContextQueryVariables>;
export function useGetLedgerTransactionContextSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<GetLedgerTransactionContextQuery, GetLedgerTransactionContextQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<GetLedgerTransactionContextQuery, GetLedgerTransactionContextQueryVariables>(GetLedgerTransactionContextDocument, options);
        }
export type GetLedgerTransactionContextQueryHookResult = ReturnType<typeof useGetLedgerTransactionContextQuery>;
export type GetLedgerTransactionContextLazyQueryHookResult = ReturnType<typeof useGetLedgerTransactionContextLazyQuery>;
export type GetLedgerTransactionContextSuspenseQueryHookResult = ReturnType<typeof useGetLedgerTransactionContextSuspenseQuery>;
export type GetLedgerTransactionContextQueryResult = Apollo.QueryResult<GetLedgerTransactionContextQuery, GetLedgerTransactionContextQueryVariables>;
export const IncomeStatementDocument = gql`
    query IncomeStatement($ledgerId: String!, $time: String, $interval: String, $conversion: String) {
  getLedgerIncomeStatement(
    ledgerId: $ledgerId
    time: $time
    interval: $interval
    conversion: $conversion
  ) {
    expensesData {
      date
      balance
      accountBalances
    }
    incomeData {
      date
      balance
      accountBalances
    }
    netProfitData {
      date
      balance
    }
  }
}
    `;

/**
 * __useIncomeStatementQuery__
 *
 * To run a query within a React component, call `useIncomeStatementQuery` and pass it any options that fit your needs.
 * When your component renders, `useIncomeStatementQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useIncomeStatementQuery({
 *   variables: {
 *      ledgerId: // value for 'ledgerId'
 *      time: // value for 'time'
 *      interval: // value for 'interval'
 *      conversion: // value for 'conversion'
 *   },
 * });
 */
export function useIncomeStatementQuery(baseOptions: Apollo.QueryHookOptions<IncomeStatementQuery, IncomeStatementQueryVariables> & ({ variables: IncomeStatementQueryVariables; skip?: boolean; } | { skip: boolean; }) ) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<IncomeStatementQuery, IncomeStatementQueryVariables>(IncomeStatementDocument, options);
      }
export function useIncomeStatementLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<IncomeStatementQuery, IncomeStatementQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<IncomeStatementQuery, IncomeStatementQueryVariables>(IncomeStatementDocument, options);
        }
// @ts-ignore
export function useIncomeStatementSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<IncomeStatementQuery, IncomeStatementQueryVariables>): Apollo.UseSuspenseQueryResult<IncomeStatementQuery, IncomeStatementQueryVariables>;
export function useIncomeStatementSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<IncomeStatementQuery, IncomeStatementQueryVariables>): Apollo.UseSuspenseQueryResult<IncomeStatementQuery | undefined, IncomeStatementQueryVariables>;
export function useIncomeStatementSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<IncomeStatementQuery, IncomeStatementQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<IncomeStatementQuery, IncomeStatementQueryVariables>(IncomeStatementDocument, options);
        }
export type IncomeStatementQueryHookResult = ReturnType<typeof useIncomeStatementQuery>;
export type IncomeStatementLazyQueryHookResult = ReturnType<typeof useIncomeStatementLazyQuery>;
export type IncomeStatementSuspenseQueryHookResult = ReturnType<typeof useIncomeStatementSuspenseQuery>;
export type IncomeStatementQueryResult = Apollo.QueryResult<IncomeStatementQuery, IncomeStatementQueryVariables>;
export const GetLedgerIntervalTotalsDocument = gql`
    query GetLedgerIntervalTotals($ledgerId: String!, $accountName: String!, $interval: String!, $conversion: String!, $time: String) {
  getLedgerIntervalTotals(
    ledgerId: $ledgerId
    accountName: $accountName
    interval: $interval
    conversion: $conversion
    time: $time
  ) {
    date
    balance
  }
}
    `;

/**
 * __useGetLedgerIntervalTotalsQuery__
 *
 * To run a query within a React component, call `useGetLedgerIntervalTotalsQuery` and pass it any options that fit your needs.
 * When your component renders, `useGetLedgerIntervalTotalsQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useGetLedgerIntervalTotalsQuery({
 *   variables: {
 *      ledgerId: // value for 'ledgerId'
 *      accountName: // value for 'accountName'
 *      interval: // value for 'interval'
 *      conversion: // value for 'conversion'
 *      time: // value for 'time'
 *   },
 * });
 */
export function useGetLedgerIntervalTotalsQuery(baseOptions: Apollo.QueryHookOptions<GetLedgerIntervalTotalsQuery, GetLedgerIntervalTotalsQueryVariables> & ({ variables: GetLedgerIntervalTotalsQueryVariables; skip?: boolean; } | { skip: boolean; }) ) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<GetLedgerIntervalTotalsQuery, GetLedgerIntervalTotalsQueryVariables>(GetLedgerIntervalTotalsDocument, options);
      }
export function useGetLedgerIntervalTotalsLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<GetLedgerIntervalTotalsQuery, GetLedgerIntervalTotalsQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<GetLedgerIntervalTotalsQuery, GetLedgerIntervalTotalsQueryVariables>(GetLedgerIntervalTotalsDocument, options);
        }
// @ts-ignore
export function useGetLedgerIntervalTotalsSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<GetLedgerIntervalTotalsQuery, GetLedgerIntervalTotalsQueryVariables>): Apollo.UseSuspenseQueryResult<GetLedgerIntervalTotalsQuery, GetLedgerIntervalTotalsQueryVariables>;
export function useGetLedgerIntervalTotalsSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<GetLedgerIntervalTotalsQuery, GetLedgerIntervalTotalsQueryVariables>): Apollo.UseSuspenseQueryResult<GetLedgerIntervalTotalsQuery | undefined, GetLedgerIntervalTotalsQueryVariables>;
export function useGetLedgerIntervalTotalsSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<GetLedgerIntervalTotalsQuery, GetLedgerIntervalTotalsQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<GetLedgerIntervalTotalsQuery, GetLedgerIntervalTotalsQueryVariables>(GetLedgerIntervalTotalsDocument, options);
        }
export type GetLedgerIntervalTotalsQueryHookResult = ReturnType<typeof useGetLedgerIntervalTotalsQuery>;
export type GetLedgerIntervalTotalsLazyQueryHookResult = ReturnType<typeof useGetLedgerIntervalTotalsLazyQuery>;
export type GetLedgerIntervalTotalsSuspenseQueryHookResult = ReturnType<typeof useGetLedgerIntervalTotalsSuspenseQuery>;
export type GetLedgerIntervalTotalsQueryResult = Apollo.QueryResult<GetLedgerIntervalTotalsQuery, GetLedgerIntervalTotalsQueryVariables>;
export const LedgerAccountCloseDatesDocument = gql`
    query LedgerAccountCloseDates($ledgerId: String!) {
  getLedgerAccountDirectives(ledgerId: $ledgerId) {
    account
    closedAt
    openedAt
  }
}
    `;

/**
 * __useLedgerAccountCloseDatesQuery__
 *
 * To run a query within a React component, call `useLedgerAccountCloseDatesQuery` and pass it any options that fit your needs.
 * When your component renders, `useLedgerAccountCloseDatesQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useLedgerAccountCloseDatesQuery({
 *   variables: {
 *      ledgerId: // value for 'ledgerId'
 *   },
 * });
 */
export function useLedgerAccountCloseDatesQuery(baseOptions: Apollo.QueryHookOptions<LedgerAccountCloseDatesQuery, LedgerAccountCloseDatesQueryVariables> & ({ variables: LedgerAccountCloseDatesQueryVariables; skip?: boolean; } | { skip: boolean; }) ) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<LedgerAccountCloseDatesQuery, LedgerAccountCloseDatesQueryVariables>(LedgerAccountCloseDatesDocument, options);
      }
export function useLedgerAccountCloseDatesLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<LedgerAccountCloseDatesQuery, LedgerAccountCloseDatesQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<LedgerAccountCloseDatesQuery, LedgerAccountCloseDatesQueryVariables>(LedgerAccountCloseDatesDocument, options);
        }
// @ts-ignore
export function useLedgerAccountCloseDatesSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<LedgerAccountCloseDatesQuery, LedgerAccountCloseDatesQueryVariables>): Apollo.UseSuspenseQueryResult<LedgerAccountCloseDatesQuery, LedgerAccountCloseDatesQueryVariables>;
export function useLedgerAccountCloseDatesSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<LedgerAccountCloseDatesQuery, LedgerAccountCloseDatesQueryVariables>): Apollo.UseSuspenseQueryResult<LedgerAccountCloseDatesQuery | undefined, LedgerAccountCloseDatesQueryVariables>;
export function useLedgerAccountCloseDatesSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<LedgerAccountCloseDatesQuery, LedgerAccountCloseDatesQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<LedgerAccountCloseDatesQuery, LedgerAccountCloseDatesQueryVariables>(LedgerAccountCloseDatesDocument, options);
        }
export type LedgerAccountCloseDatesQueryHookResult = ReturnType<typeof useLedgerAccountCloseDatesQuery>;
export type LedgerAccountCloseDatesLazyQueryHookResult = ReturnType<typeof useLedgerAccountCloseDatesLazyQuery>;
export type LedgerAccountCloseDatesSuspenseQueryHookResult = ReturnType<typeof useLedgerAccountCloseDatesSuspenseQuery>;
export type LedgerAccountCloseDatesQueryResult = Apollo.QueryResult<LedgerAccountCloseDatesQuery, LedgerAccountCloseDatesQueryVariables>;
export const LedgerAccountCurrenciesDocument = gql`
    query LedgerAccountCurrencies($ledgerId: String!) {
  getLedgerAccountDirectives(ledgerId: $ledgerId) {
    account
    currencies
  }
}
    `;

/**
 * __useLedgerAccountCurrenciesQuery__
 *
 * To run a query within a React component, call `useLedgerAccountCurrenciesQuery` and pass it any options that fit your needs.
 * When your component renders, `useLedgerAccountCurrenciesQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useLedgerAccountCurrenciesQuery({
 *   variables: {
 *      ledgerId: // value for 'ledgerId'
 *   },
 * });
 */
export function useLedgerAccountCurrenciesQuery(baseOptions: Apollo.QueryHookOptions<LedgerAccountCurrenciesQuery, LedgerAccountCurrenciesQueryVariables> & ({ variables: LedgerAccountCurrenciesQueryVariables; skip?: boolean; } | { skip: boolean; }) ) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<LedgerAccountCurrenciesQuery, LedgerAccountCurrenciesQueryVariables>(LedgerAccountCurrenciesDocument, options);
      }
export function useLedgerAccountCurrenciesLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<LedgerAccountCurrenciesQuery, LedgerAccountCurrenciesQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<LedgerAccountCurrenciesQuery, LedgerAccountCurrenciesQueryVariables>(LedgerAccountCurrenciesDocument, options);
        }
// @ts-ignore
export function useLedgerAccountCurrenciesSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<LedgerAccountCurrenciesQuery, LedgerAccountCurrenciesQueryVariables>): Apollo.UseSuspenseQueryResult<LedgerAccountCurrenciesQuery, LedgerAccountCurrenciesQueryVariables>;
export function useLedgerAccountCurrenciesSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<LedgerAccountCurrenciesQuery, LedgerAccountCurrenciesQueryVariables>): Apollo.UseSuspenseQueryResult<LedgerAccountCurrenciesQuery | undefined, LedgerAccountCurrenciesQueryVariables>;
export function useLedgerAccountCurrenciesSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<LedgerAccountCurrenciesQuery, LedgerAccountCurrenciesQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<LedgerAccountCurrenciesQuery, LedgerAccountCurrenciesQueryVariables>(LedgerAccountCurrenciesDocument, options);
        }
export type LedgerAccountCurrenciesQueryHookResult = ReturnType<typeof useLedgerAccountCurrenciesQuery>;
export type LedgerAccountCurrenciesLazyQueryHookResult = ReturnType<typeof useLedgerAccountCurrenciesLazyQuery>;
export type LedgerAccountCurrenciesSuspenseQueryHookResult = ReturnType<typeof useLedgerAccountCurrenciesSuspenseQuery>;
export type LedgerAccountCurrenciesQueryResult = Apollo.QueryResult<LedgerAccountCurrenciesQuery, LedgerAccountCurrenciesQueryVariables>;
export const LedgerDirectoryDocument = gql`
    query LedgerDirectory($page: Float!, $limit: Float!) {
  listLedgers(page: $page, limit: $limit) {
    id
    name
    fullName
    description
    private
  }
}
    `;

/**
 * __useLedgerDirectoryQuery__
 *
 * To run a query within a React component, call `useLedgerDirectoryQuery` and pass it any options that fit your needs.
 * When your component renders, `useLedgerDirectoryQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useLedgerDirectoryQuery({
 *   variables: {
 *      page: // value for 'page'
 *      limit: // value for 'limit'
 *   },
 * });
 */
export function useLedgerDirectoryQuery(baseOptions: Apollo.QueryHookOptions<LedgerDirectoryQuery, LedgerDirectoryQueryVariables> & ({ variables: LedgerDirectoryQueryVariables; skip?: boolean; } | { skip: boolean; }) ) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<LedgerDirectoryQuery, LedgerDirectoryQueryVariables>(LedgerDirectoryDocument, options);
      }
export function useLedgerDirectoryLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<LedgerDirectoryQuery, LedgerDirectoryQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<LedgerDirectoryQuery, LedgerDirectoryQueryVariables>(LedgerDirectoryDocument, options);
        }
// @ts-ignore
export function useLedgerDirectorySuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<LedgerDirectoryQuery, LedgerDirectoryQueryVariables>): Apollo.UseSuspenseQueryResult<LedgerDirectoryQuery, LedgerDirectoryQueryVariables>;
export function useLedgerDirectorySuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<LedgerDirectoryQuery, LedgerDirectoryQueryVariables>): Apollo.UseSuspenseQueryResult<LedgerDirectoryQuery | undefined, LedgerDirectoryQueryVariables>;
export function useLedgerDirectorySuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<LedgerDirectoryQuery, LedgerDirectoryQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<LedgerDirectoryQuery, LedgerDirectoryQueryVariables>(LedgerDirectoryDocument, options);
        }
export type LedgerDirectoryQueryHookResult = ReturnType<typeof useLedgerDirectoryQuery>;
export type LedgerDirectoryLazyQueryHookResult = ReturnType<typeof useLedgerDirectoryLazyQuery>;
export type LedgerDirectorySuspenseQueryHookResult = ReturnType<typeof useLedgerDirectorySuspenseQuery>;
export type LedgerDirectoryQueryResult = Apollo.QueryResult<LedgerDirectoryQuery, LedgerDirectoryQueryVariables>;
export const DiscoverLedgersDocument = gql`
    query DiscoverLedgers($q: String!, $page: Float!, $limit: Float!) {
  searchLedgers(
    q: $q
    page: $page
    limit: $limit
    isPrivate: false
    includeDesc: true
  ) {
    ...DiscoveryLedger
  }
}
    ${DiscoveryLedgerFragmentDoc}`;

/**
 * __useDiscoverLedgersQuery__
 *
 * To run a query within a React component, call `useDiscoverLedgersQuery` and pass it any options that fit your needs.
 * When your component renders, `useDiscoverLedgersQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useDiscoverLedgersQuery({
 *   variables: {
 *      q: // value for 'q'
 *      page: // value for 'page'
 *      limit: // value for 'limit'
 *   },
 * });
 */
export function useDiscoverLedgersQuery(baseOptions: Apollo.QueryHookOptions<DiscoverLedgersQuery, DiscoverLedgersQueryVariables> & ({ variables: DiscoverLedgersQueryVariables; skip?: boolean; } | { skip: boolean; }) ) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<DiscoverLedgersQuery, DiscoverLedgersQueryVariables>(DiscoverLedgersDocument, options);
      }
export function useDiscoverLedgersLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<DiscoverLedgersQuery, DiscoverLedgersQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<DiscoverLedgersQuery, DiscoverLedgersQueryVariables>(DiscoverLedgersDocument, options);
        }
// @ts-ignore
export function useDiscoverLedgersSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<DiscoverLedgersQuery, DiscoverLedgersQueryVariables>): Apollo.UseSuspenseQueryResult<DiscoverLedgersQuery, DiscoverLedgersQueryVariables>;
export function useDiscoverLedgersSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<DiscoverLedgersQuery, DiscoverLedgersQueryVariables>): Apollo.UseSuspenseQueryResult<DiscoverLedgersQuery | undefined, DiscoverLedgersQueryVariables>;
export function useDiscoverLedgersSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<DiscoverLedgersQuery, DiscoverLedgersQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<DiscoverLedgersQuery, DiscoverLedgersQueryVariables>(DiscoverLedgersDocument, options);
        }
export type DiscoverLedgersQueryHookResult = ReturnType<typeof useDiscoverLedgersQuery>;
export type DiscoverLedgersLazyQueryHookResult = ReturnType<typeof useDiscoverLedgersLazyQuery>;
export type DiscoverLedgersSuspenseQueryHookResult = ReturnType<typeof useDiscoverLedgersSuspenseQuery>;
export type DiscoverLedgersQueryResult = Apollo.QueryResult<DiscoverLedgersQuery, DiscoverLedgersQueryVariables>;
export const MyDiscoveryLedgersDocument = gql`
    query MyDiscoveryLedgers($page: Float!, $limit: Float!) {
  listLedgers(page: $page, limit: $limit) {
    ...DiscoveryLedger
  }
}
    ${DiscoveryLedgerFragmentDoc}`;

/**
 * __useMyDiscoveryLedgersQuery__
 *
 * To run a query within a React component, call `useMyDiscoveryLedgersQuery` and pass it any options that fit your needs.
 * When your component renders, `useMyDiscoveryLedgersQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useMyDiscoveryLedgersQuery({
 *   variables: {
 *      page: // value for 'page'
 *      limit: // value for 'limit'
 *   },
 * });
 */
export function useMyDiscoveryLedgersQuery(baseOptions: Apollo.QueryHookOptions<MyDiscoveryLedgersQuery, MyDiscoveryLedgersQueryVariables> & ({ variables: MyDiscoveryLedgersQueryVariables; skip?: boolean; } | { skip: boolean; }) ) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<MyDiscoveryLedgersQuery, MyDiscoveryLedgersQueryVariables>(MyDiscoveryLedgersDocument, options);
      }
export function useMyDiscoveryLedgersLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<MyDiscoveryLedgersQuery, MyDiscoveryLedgersQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<MyDiscoveryLedgersQuery, MyDiscoveryLedgersQueryVariables>(MyDiscoveryLedgersDocument, options);
        }
// @ts-ignore
export function useMyDiscoveryLedgersSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<MyDiscoveryLedgersQuery, MyDiscoveryLedgersQueryVariables>): Apollo.UseSuspenseQueryResult<MyDiscoveryLedgersQuery, MyDiscoveryLedgersQueryVariables>;
export function useMyDiscoveryLedgersSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<MyDiscoveryLedgersQuery, MyDiscoveryLedgersQueryVariables>): Apollo.UseSuspenseQueryResult<MyDiscoveryLedgersQuery | undefined, MyDiscoveryLedgersQueryVariables>;
export function useMyDiscoveryLedgersSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<MyDiscoveryLedgersQuery, MyDiscoveryLedgersQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<MyDiscoveryLedgersQuery, MyDiscoveryLedgersQueryVariables>(MyDiscoveryLedgersDocument, options);
        }
export type MyDiscoveryLedgersQueryHookResult = ReturnType<typeof useMyDiscoveryLedgersQuery>;
export type MyDiscoveryLedgersLazyQueryHookResult = ReturnType<typeof useMyDiscoveryLedgersLazyQuery>;
export type MyDiscoveryLedgersSuspenseQueryHookResult = ReturnType<typeof useMyDiscoveryLedgersSuspenseQuery>;
export type MyDiscoveryLedgersQueryResult = Apollo.QueryResult<MyDiscoveryLedgersQuery, MyDiscoveryLedgersQueryVariables>;
export const StarredDiscoveryLedgersDocument = gql`
    query StarredDiscoveryLedgers($username: String!, $page: Float!, $limit: Float!) {
  getUserStarredRepos(username: $username, page: $page, limit: $limit) {
    total
    repositories {
      fullName
      description
      isPrivate
    }
  }
}
    `;

/**
 * __useStarredDiscoveryLedgersQuery__
 *
 * To run a query within a React component, call `useStarredDiscoveryLedgersQuery` and pass it any options that fit your needs.
 * When your component renders, `useStarredDiscoveryLedgersQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useStarredDiscoveryLedgersQuery({
 *   variables: {
 *      username: // value for 'username'
 *      page: // value for 'page'
 *      limit: // value for 'limit'
 *   },
 * });
 */
export function useStarredDiscoveryLedgersQuery(baseOptions: Apollo.QueryHookOptions<StarredDiscoveryLedgersQuery, StarredDiscoveryLedgersQueryVariables> & ({ variables: StarredDiscoveryLedgersQueryVariables; skip?: boolean; } | { skip: boolean; }) ) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<StarredDiscoveryLedgersQuery, StarredDiscoveryLedgersQueryVariables>(StarredDiscoveryLedgersDocument, options);
      }
export function useStarredDiscoveryLedgersLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<StarredDiscoveryLedgersQuery, StarredDiscoveryLedgersQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<StarredDiscoveryLedgersQuery, StarredDiscoveryLedgersQueryVariables>(StarredDiscoveryLedgersDocument, options);
        }
// @ts-ignore
export function useStarredDiscoveryLedgersSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<StarredDiscoveryLedgersQuery, StarredDiscoveryLedgersQueryVariables>): Apollo.UseSuspenseQueryResult<StarredDiscoveryLedgersQuery, StarredDiscoveryLedgersQueryVariables>;
export function useStarredDiscoveryLedgersSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<StarredDiscoveryLedgersQuery, StarredDiscoveryLedgersQueryVariables>): Apollo.UseSuspenseQueryResult<StarredDiscoveryLedgersQuery | undefined, StarredDiscoveryLedgersQueryVariables>;
export function useStarredDiscoveryLedgersSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<StarredDiscoveryLedgersQuery, StarredDiscoveryLedgersQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<StarredDiscoveryLedgersQuery, StarredDiscoveryLedgersQueryVariables>(StarredDiscoveryLedgersDocument, options);
        }
export type StarredDiscoveryLedgersQueryHookResult = ReturnType<typeof useStarredDiscoveryLedgersQuery>;
export type StarredDiscoveryLedgersLazyQueryHookResult = ReturnType<typeof useStarredDiscoveryLedgersLazyQuery>;
export type StarredDiscoveryLedgersSuspenseQueryHookResult = ReturnType<typeof useStarredDiscoveryLedgersSuspenseQuery>;
export type StarredDiscoveryLedgersQueryResult = Apollo.QueryResult<StarredDiscoveryLedgersQuery, StarredDiscoveryLedgersQueryVariables>;
export const DiscoveryIdentityDocument = gql`
    query DiscoveryIdentity($userId: String!) {
  userProfile(userId: $userId) {
    username
  }
}
    `;

/**
 * __useDiscoveryIdentityQuery__
 *
 * To run a query within a React component, call `useDiscoveryIdentityQuery` and pass it any options that fit your needs.
 * When your component renders, `useDiscoveryIdentityQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useDiscoveryIdentityQuery({
 *   variables: {
 *      userId: // value for 'userId'
 *   },
 * });
 */
export function useDiscoveryIdentityQuery(baseOptions: Apollo.QueryHookOptions<DiscoveryIdentityQuery, DiscoveryIdentityQueryVariables> & ({ variables: DiscoveryIdentityQueryVariables; skip?: boolean; } | { skip: boolean; }) ) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<DiscoveryIdentityQuery, DiscoveryIdentityQueryVariables>(DiscoveryIdentityDocument, options);
      }
export function useDiscoveryIdentityLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<DiscoveryIdentityQuery, DiscoveryIdentityQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<DiscoveryIdentityQuery, DiscoveryIdentityQueryVariables>(DiscoveryIdentityDocument, options);
        }
// @ts-ignore
export function useDiscoveryIdentitySuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<DiscoveryIdentityQuery, DiscoveryIdentityQueryVariables>): Apollo.UseSuspenseQueryResult<DiscoveryIdentityQuery, DiscoveryIdentityQueryVariables>;
export function useDiscoveryIdentitySuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<DiscoveryIdentityQuery, DiscoveryIdentityQueryVariables>): Apollo.UseSuspenseQueryResult<DiscoveryIdentityQuery | undefined, DiscoveryIdentityQueryVariables>;
export function useDiscoveryIdentitySuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<DiscoveryIdentityQuery, DiscoveryIdentityQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<DiscoveryIdentityQuery, DiscoveryIdentityQueryVariables>(DiscoveryIdentityDocument, options);
        }
export type DiscoveryIdentityQueryHookResult = ReturnType<typeof useDiscoveryIdentityQuery>;
export type DiscoveryIdentityLazyQueryHookResult = ReturnType<typeof useDiscoveryIdentityLazyQuery>;
export type DiscoveryIdentitySuspenseQueryHookResult = ReturnType<typeof useDiscoveryIdentitySuspenseQuery>;
export type DiscoveryIdentityQueryResult = Apollo.QueryResult<DiscoveryIdentityQuery, DiscoveryIdentityQueryVariables>;
export const StarDiscoveryLedgerDocument = gql`
    mutation StarDiscoveryLedger($ledgerId: String!) {
  starLedger(ledgerId: $ledgerId) {
    success
    isStarred
    message
  }
}
    `;
export type StarDiscoveryLedgerMutationFn = Apollo.MutationFunction<StarDiscoveryLedgerMutation, StarDiscoveryLedgerMutationVariables>;

/**
 * __useStarDiscoveryLedgerMutation__
 *
 * To run a mutation, you first call `useStarDiscoveryLedgerMutation` within a React component and pass it any options that fit your needs.
 * When your component renders, `useStarDiscoveryLedgerMutation` returns a tuple that includes:
 * - A mutate function that you can call at any time to execute the mutation
 * - An object with fields that represent the current status of the mutation's execution
 *
 * @param baseOptions options that will be passed into the mutation, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options-2;
 *
 * @example
 * const [starDiscoveryLedgerMutation, { data, loading, error }] = useStarDiscoveryLedgerMutation({
 *   variables: {
 *      ledgerId: // value for 'ledgerId'
 *   },
 * });
 */
export function useStarDiscoveryLedgerMutation(baseOptions?: Apollo.MutationHookOptions<StarDiscoveryLedgerMutation, StarDiscoveryLedgerMutationVariables>) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useMutation<StarDiscoveryLedgerMutation, StarDiscoveryLedgerMutationVariables>(StarDiscoveryLedgerDocument, options);
      }
export type StarDiscoveryLedgerMutationHookResult = ReturnType<typeof useStarDiscoveryLedgerMutation>;
export type StarDiscoveryLedgerMutationResult = Apollo.MutationResult<StarDiscoveryLedgerMutation>;
export type StarDiscoveryLedgerMutationOptions = Apollo.BaseMutationOptions<StarDiscoveryLedgerMutation, StarDiscoveryLedgerMutationVariables>;
export const UnstarDiscoveryLedgerDocument = gql`
    mutation UnstarDiscoveryLedger($ledgerId: String!) {
  unstarLedger(ledgerId: $ledgerId) {
    success
    isStarred
    message
  }
}
    `;
export type UnstarDiscoveryLedgerMutationFn = Apollo.MutationFunction<UnstarDiscoveryLedgerMutation, UnstarDiscoveryLedgerMutationVariables>;

/**
 * __useUnstarDiscoveryLedgerMutation__
 *
 * To run a mutation, you first call `useUnstarDiscoveryLedgerMutation` within a React component and pass it any options that fit your needs.
 * When your component renders, `useUnstarDiscoveryLedgerMutation` returns a tuple that includes:
 * - A mutate function that you can call at any time to execute the mutation
 * - An object with fields that represent the current status of the mutation's execution
 *
 * @param baseOptions options that will be passed into the mutation, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options-2;
 *
 * @example
 * const [unstarDiscoveryLedgerMutation, { data, loading, error }] = useUnstarDiscoveryLedgerMutation({
 *   variables: {
 *      ledgerId: // value for 'ledgerId'
 *   },
 * });
 */
export function useUnstarDiscoveryLedgerMutation(baseOptions?: Apollo.MutationHookOptions<UnstarDiscoveryLedgerMutation, UnstarDiscoveryLedgerMutationVariables>) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useMutation<UnstarDiscoveryLedgerMutation, UnstarDiscoveryLedgerMutationVariables>(UnstarDiscoveryLedgerDocument, options);
      }
export type UnstarDiscoveryLedgerMutationHookResult = ReturnType<typeof useUnstarDiscoveryLedgerMutation>;
export type UnstarDiscoveryLedgerMutationResult = Apollo.MutationResult<UnstarDiscoveryLedgerMutation>;
export type UnstarDiscoveryLedgerMutationOptions = Apollo.BaseMutationOptions<UnstarDiscoveryLedgerMutation, UnstarDiscoveryLedgerMutationVariables>;
export const LedgerFiscalYearEndDocument = gql`
    query LedgerFiscalYearEnd($ledgerId: String!) {
  getLedger(ledgerId: $ledgerId) {
    id
    favaOptions {
      fiscalYearEnd {
        month
        day
      }
    }
  }
}
    `;

/**
 * __useLedgerFiscalYearEndQuery__
 *
 * To run a query within a React component, call `useLedgerFiscalYearEndQuery` and pass it any options that fit your needs.
 * When your component renders, `useLedgerFiscalYearEndQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useLedgerFiscalYearEndQuery({
 *   variables: {
 *      ledgerId: // value for 'ledgerId'
 *   },
 * });
 */
export function useLedgerFiscalYearEndQuery(baseOptions: Apollo.QueryHookOptions<LedgerFiscalYearEndQuery, LedgerFiscalYearEndQueryVariables> & ({ variables: LedgerFiscalYearEndQueryVariables; skip?: boolean; } | { skip: boolean; }) ) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<LedgerFiscalYearEndQuery, LedgerFiscalYearEndQueryVariables>(LedgerFiscalYearEndDocument, options);
      }
export function useLedgerFiscalYearEndLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<LedgerFiscalYearEndQuery, LedgerFiscalYearEndQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<LedgerFiscalYearEndQuery, LedgerFiscalYearEndQueryVariables>(LedgerFiscalYearEndDocument, options);
        }
// @ts-ignore
export function useLedgerFiscalYearEndSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<LedgerFiscalYearEndQuery, LedgerFiscalYearEndQueryVariables>): Apollo.UseSuspenseQueryResult<LedgerFiscalYearEndQuery, LedgerFiscalYearEndQueryVariables>;
export function useLedgerFiscalYearEndSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<LedgerFiscalYearEndQuery, LedgerFiscalYearEndQueryVariables>): Apollo.UseSuspenseQueryResult<LedgerFiscalYearEndQuery | undefined, LedgerFiscalYearEndQueryVariables>;
export function useLedgerFiscalYearEndSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<LedgerFiscalYearEndQuery, LedgerFiscalYearEndQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<LedgerFiscalYearEndQuery, LedgerFiscalYearEndQueryVariables>(LedgerFiscalYearEndDocument, options);
        }
export type LedgerFiscalYearEndQueryHookResult = ReturnType<typeof useLedgerFiscalYearEndQuery>;
export type LedgerFiscalYearEndLazyQueryHookResult = ReturnType<typeof useLedgerFiscalYearEndLazyQuery>;
export type LedgerFiscalYearEndSuspenseQueryHookResult = ReturnType<typeof useLedgerFiscalYearEndSuspenseQuery>;
export type LedgerFiscalYearEndQueryResult = Apollo.QueryResult<LedgerFiscalYearEndQuery, LedgerFiscalYearEndQueryVariables>;
export const LedgerManagedPricesDocument = gql`
    query LedgerManagedPrices($ledgerId: String!) {
  getLedgerManagedPrices(ledgerId: $ledgerId) {
    commodity
    quote
    freshness
    observedAt
  }
}
    `;

/**
 * __useLedgerManagedPricesQuery__
 *
 * To run a query within a React component, call `useLedgerManagedPricesQuery` and pass it any options that fit your needs.
 * When your component renders, `useLedgerManagedPricesQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useLedgerManagedPricesQuery({
 *   variables: {
 *      ledgerId: // value for 'ledgerId'
 *   },
 * });
 */
export function useLedgerManagedPricesQuery(baseOptions: Apollo.QueryHookOptions<LedgerManagedPricesQuery, LedgerManagedPricesQueryVariables> & ({ variables: LedgerManagedPricesQueryVariables; skip?: boolean; } | { skip: boolean; }) ) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<LedgerManagedPricesQuery, LedgerManagedPricesQueryVariables>(LedgerManagedPricesDocument, options);
      }
export function useLedgerManagedPricesLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<LedgerManagedPricesQuery, LedgerManagedPricesQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<LedgerManagedPricesQuery, LedgerManagedPricesQueryVariables>(LedgerManagedPricesDocument, options);
        }
// @ts-ignore
export function useLedgerManagedPricesSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<LedgerManagedPricesQuery, LedgerManagedPricesQueryVariables>): Apollo.UseSuspenseQueryResult<LedgerManagedPricesQuery, LedgerManagedPricesQueryVariables>;
export function useLedgerManagedPricesSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<LedgerManagedPricesQuery, LedgerManagedPricesQueryVariables>): Apollo.UseSuspenseQueryResult<LedgerManagedPricesQuery | undefined, LedgerManagedPricesQueryVariables>;
export function useLedgerManagedPricesSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<LedgerManagedPricesQuery, LedgerManagedPricesQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<LedgerManagedPricesQuery, LedgerManagedPricesQueryVariables>(LedgerManagedPricesDocument, options);
        }
export type LedgerManagedPricesQueryHookResult = ReturnType<typeof useLedgerManagedPricesQuery>;
export type LedgerManagedPricesLazyQueryHookResult = ReturnType<typeof useLedgerManagedPricesLazyQuery>;
export type LedgerManagedPricesSuspenseQueryHookResult = ReturnType<typeof useLedgerManagedPricesSuspenseQuery>;
export type LedgerManagedPricesQueryResult = Apollo.QueryResult<LedgerManagedPricesQuery, LedgerManagedPricesQueryVariables>;
export const LedgerMetaDocument = gql`
    query ledgerMeta($userId: String!, $ledgerId: String) {
  ledgerMeta(userId: $userId, ledgerId: $ledgerId) {
    data {
      accounts
      currencies
      errors
      options {
        name_assets
        name_equity
        name_expenses
        name_income
        name_liabilities
        operating_currency
      }
    }
    success
  }
}
    `;

/**
 * __useLedgerMetaQuery__
 *
 * To run a query within a React component, call `useLedgerMetaQuery` and pass it any options that fit your needs.
 * When your component renders, `useLedgerMetaQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useLedgerMetaQuery({
 *   variables: {
 *      userId: // value for 'userId'
 *      ledgerId: // value for 'ledgerId'
 *   },
 * });
 */
export function useLedgerMetaQuery(baseOptions: Apollo.QueryHookOptions<LedgerMetaQuery, LedgerMetaQueryVariables> & ({ variables: LedgerMetaQueryVariables; skip?: boolean; } | { skip: boolean; }) ) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<LedgerMetaQuery, LedgerMetaQueryVariables>(LedgerMetaDocument, options);
      }
export function useLedgerMetaLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<LedgerMetaQuery, LedgerMetaQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<LedgerMetaQuery, LedgerMetaQueryVariables>(LedgerMetaDocument, options);
        }
// @ts-ignore
export function useLedgerMetaSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<LedgerMetaQuery, LedgerMetaQueryVariables>): Apollo.UseSuspenseQueryResult<LedgerMetaQuery, LedgerMetaQueryVariables>;
export function useLedgerMetaSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<LedgerMetaQuery, LedgerMetaQueryVariables>): Apollo.UseSuspenseQueryResult<LedgerMetaQuery | undefined, LedgerMetaQueryVariables>;
export function useLedgerMetaSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<LedgerMetaQuery, LedgerMetaQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<LedgerMetaQuery, LedgerMetaQueryVariables>(LedgerMetaDocument, options);
        }
export type LedgerMetaQueryHookResult = ReturnType<typeof useLedgerMetaQuery>;
export type LedgerMetaLazyQueryHookResult = ReturnType<typeof useLedgerMetaLazyQuery>;
export type LedgerMetaSuspenseQueryHookResult = ReturnType<typeof useLedgerMetaSuspenseQuery>;
export type LedgerMetaQueryResult = Apollo.QueryResult<LedgerMetaQuery, LedgerMetaQueryVariables>;
export const LedgerPricesDocument = gql`
    query LedgerPrices($ledgerId: String!) {
  getLedgerCommodities(ledgerId: $ledgerId) {
    base
    quote
    prices {
      date
    }
  }
}
    `;

/**
 * __useLedgerPricesQuery__
 *
 * To run a query within a React component, call `useLedgerPricesQuery` and pass it any options that fit your needs.
 * When your component renders, `useLedgerPricesQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useLedgerPricesQuery({
 *   variables: {
 *      ledgerId: // value for 'ledgerId'
 *   },
 * });
 */
export function useLedgerPricesQuery(baseOptions: Apollo.QueryHookOptions<LedgerPricesQuery, LedgerPricesQueryVariables> & ({ variables: LedgerPricesQueryVariables; skip?: boolean; } | { skip: boolean; }) ) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<LedgerPricesQuery, LedgerPricesQueryVariables>(LedgerPricesDocument, options);
      }
export function useLedgerPricesLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<LedgerPricesQuery, LedgerPricesQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<LedgerPricesQuery, LedgerPricesQueryVariables>(LedgerPricesDocument, options);
        }
// @ts-ignore
export function useLedgerPricesSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<LedgerPricesQuery, LedgerPricesQueryVariables>): Apollo.UseSuspenseQueryResult<LedgerPricesQuery, LedgerPricesQueryVariables>;
export function useLedgerPricesSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<LedgerPricesQuery, LedgerPricesQueryVariables>): Apollo.UseSuspenseQueryResult<LedgerPricesQuery | undefined, LedgerPricesQueryVariables>;
export function useLedgerPricesSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<LedgerPricesQuery, LedgerPricesQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<LedgerPricesQuery, LedgerPricesQueryVariables>(LedgerPricesDocument, options);
        }
export type LedgerPricesQueryHookResult = ReturnType<typeof useLedgerPricesQuery>;
export type LedgerPricesLazyQueryHookResult = ReturnType<typeof useLedgerPricesLazyQuery>;
export type LedgerPricesSuspenseQueryHookResult = ReturnType<typeof useLedgerPricesSuspenseQuery>;
export type LedgerPricesQueryResult = Apollo.QueryResult<LedgerPricesQuery, LedgerPricesQueryVariables>;
export const LedgerReadContextDocument = gql`
    query LedgerReadContext($ledgerId: String!) {
  getLedger(ledgerId: $ledgerId) {
    id
    private
    attributes {
      accounts
      currencies
    }
    options {
      nameAssets
      nameExpenses
      nameIncome
      nameLiabilities
      nameEquity
      operatingCurrency
    }
  }
}
    `;

/**
 * __useLedgerReadContextQuery__
 *
 * To run a query within a React component, call `useLedgerReadContextQuery` and pass it any options that fit your needs.
 * When your component renders, `useLedgerReadContextQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useLedgerReadContextQuery({
 *   variables: {
 *      ledgerId: // value for 'ledgerId'
 *   },
 * });
 */
export function useLedgerReadContextQuery(baseOptions: Apollo.QueryHookOptions<LedgerReadContextQuery, LedgerReadContextQueryVariables> & ({ variables: LedgerReadContextQueryVariables; skip?: boolean; } | { skip: boolean; }) ) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<LedgerReadContextQuery, LedgerReadContextQueryVariables>(LedgerReadContextDocument, options);
      }
export function useLedgerReadContextLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<LedgerReadContextQuery, LedgerReadContextQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<LedgerReadContextQuery, LedgerReadContextQueryVariables>(LedgerReadContextDocument, options);
        }
// @ts-ignore
export function useLedgerReadContextSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<LedgerReadContextQuery, LedgerReadContextQueryVariables>): Apollo.UseSuspenseQueryResult<LedgerReadContextQuery, LedgerReadContextQueryVariables>;
export function useLedgerReadContextSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<LedgerReadContextQuery, LedgerReadContextQueryVariables>): Apollo.UseSuspenseQueryResult<LedgerReadContextQuery | undefined, LedgerReadContextQueryVariables>;
export function useLedgerReadContextSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<LedgerReadContextQuery, LedgerReadContextQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<LedgerReadContextQuery, LedgerReadContextQueryVariables>(LedgerReadContextDocument, options);
        }
export type LedgerReadContextQueryHookResult = ReturnType<typeof useLedgerReadContextQuery>;
export type LedgerReadContextLazyQueryHookResult = ReturnType<typeof useLedgerReadContextLazyQuery>;
export type LedgerReadContextSuspenseQueryHookResult = ReturnType<typeof useLedgerReadContextSuspenseQuery>;
export type LedgerReadContextQueryResult = Apollo.QueryResult<LedgerReadContextQuery, LedgerReadContextQueryVariables>;
export const LedgerSourceFilesDocument = gql`
    query LedgerSourceFiles($ledgerId: String!) {
  getLedgerSourceFiles(ledgerId: $ledgerId)
}
    `;

/**
 * __useLedgerSourceFilesQuery__
 *
 * To run a query within a React component, call `useLedgerSourceFilesQuery` and pass it any options that fit your needs.
 * When your component renders, `useLedgerSourceFilesQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useLedgerSourceFilesQuery({
 *   variables: {
 *      ledgerId: // value for 'ledgerId'
 *   },
 * });
 */
export function useLedgerSourceFilesQuery(baseOptions: Apollo.QueryHookOptions<LedgerSourceFilesQuery, LedgerSourceFilesQueryVariables> & ({ variables: LedgerSourceFilesQueryVariables; skip?: boolean; } | { skip: boolean; }) ) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<LedgerSourceFilesQuery, LedgerSourceFilesQueryVariables>(LedgerSourceFilesDocument, options);
      }
export function useLedgerSourceFilesLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<LedgerSourceFilesQuery, LedgerSourceFilesQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<LedgerSourceFilesQuery, LedgerSourceFilesQueryVariables>(LedgerSourceFilesDocument, options);
        }
// @ts-ignore
export function useLedgerSourceFilesSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<LedgerSourceFilesQuery, LedgerSourceFilesQueryVariables>): Apollo.UseSuspenseQueryResult<LedgerSourceFilesQuery, LedgerSourceFilesQueryVariables>;
export function useLedgerSourceFilesSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<LedgerSourceFilesQuery, LedgerSourceFilesQueryVariables>): Apollo.UseSuspenseQueryResult<LedgerSourceFilesQuery | undefined, LedgerSourceFilesQueryVariables>;
export function useLedgerSourceFilesSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<LedgerSourceFilesQuery, LedgerSourceFilesQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<LedgerSourceFilesQuery, LedgerSourceFilesQueryVariables>(LedgerSourceFilesDocument, options);
        }
export type LedgerSourceFilesQueryHookResult = ReturnType<typeof useLedgerSourceFilesQuery>;
export type LedgerSourceFilesLazyQueryHookResult = ReturnType<typeof useLedgerSourceFilesLazyQuery>;
export type LedgerSourceFilesSuspenseQueryHookResult = ReturnType<typeof useLedgerSourceFilesSuspenseQuery>;
export type LedgerSourceFilesQueryResult = Apollo.QueryResult<LedgerSourceFilesQuery, LedgerSourceFilesQueryVariables>;
export const ListCommitsDocument = gql`
    query listCommits($ledgerId: String!, $branch: String!, $page: Int!, $limit: Int!) {
  listCommits(ledgerId: $ledgerId, branch: $branch, page: $page, limit: $limit) {
    sha
    shortSha
    message
    author {
      name
      date
    }
  }
}
    `;

/**
 * __useListCommitsQuery__
 *
 * To run a query within a React component, call `useListCommitsQuery` and pass it any options that fit your needs.
 * When your component renders, `useListCommitsQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useListCommitsQuery({
 *   variables: {
 *      ledgerId: // value for 'ledgerId'
 *      branch: // value for 'branch'
 *      page: // value for 'page'
 *      limit: // value for 'limit'
 *   },
 * });
 */
export function useListCommitsQuery(baseOptions: Apollo.QueryHookOptions<ListCommitsQuery, ListCommitsQueryVariables> & ({ variables: ListCommitsQueryVariables; skip?: boolean; } | { skip: boolean; }) ) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<ListCommitsQuery, ListCommitsQueryVariables>(ListCommitsDocument, options);
      }
export function useListCommitsLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<ListCommitsQuery, ListCommitsQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<ListCommitsQuery, ListCommitsQueryVariables>(ListCommitsDocument, options);
        }
// @ts-ignore
export function useListCommitsSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<ListCommitsQuery, ListCommitsQueryVariables>): Apollo.UseSuspenseQueryResult<ListCommitsQuery, ListCommitsQueryVariables>;
export function useListCommitsSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<ListCommitsQuery, ListCommitsQueryVariables>): Apollo.UseSuspenseQueryResult<ListCommitsQuery | undefined, ListCommitsQueryVariables>;
export function useListCommitsSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<ListCommitsQuery, ListCommitsQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<ListCommitsQuery, ListCommitsQueryVariables>(ListCommitsDocument, options);
        }
export type ListCommitsQueryHookResult = ReturnType<typeof useListCommitsQuery>;
export type ListCommitsLazyQueryHookResult = ReturnType<typeof useListCommitsLazyQuery>;
export type ListCommitsSuspenseQueryHookResult = ReturnType<typeof useListCommitsSuspenseQuery>;
export type ListCommitsQueryResult = Apollo.QueryResult<ListCommitsQuery, ListCommitsQueryVariables>;
export const ListLedgersDocument = gql`
    query ListLedgers($limit: Float, $page: Float) {
  listLedgers(limit: $limit, page: $page) {
    id
    name
    fullName
    private
    empty
    size
    createdAt
    description
    permissions {
      admin
      pull
      push
    }
  }
}
    `;

/**
 * __useListLedgersQuery__
 *
 * To run a query within a React component, call `useListLedgersQuery` and pass it any options that fit your needs.
 * When your component renders, `useListLedgersQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useListLedgersQuery({
 *   variables: {
 *      limit: // value for 'limit'
 *      page: // value for 'page'
 *   },
 * });
 */
export function useListLedgersQuery(baseOptions?: Apollo.QueryHookOptions<ListLedgersQuery, ListLedgersQueryVariables>) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<ListLedgersQuery, ListLedgersQueryVariables>(ListLedgersDocument, options);
      }
export function useListLedgersLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<ListLedgersQuery, ListLedgersQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<ListLedgersQuery, ListLedgersQueryVariables>(ListLedgersDocument, options);
        }
// @ts-ignore
export function useListLedgersSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<ListLedgersQuery, ListLedgersQueryVariables>): Apollo.UseSuspenseQueryResult<ListLedgersQuery, ListLedgersQueryVariables>;
export function useListLedgersSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<ListLedgersQuery, ListLedgersQueryVariables>): Apollo.UseSuspenseQueryResult<ListLedgersQuery | undefined, ListLedgersQueryVariables>;
export function useListLedgersSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<ListLedgersQuery, ListLedgersQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<ListLedgersQuery, ListLedgersQueryVariables>(ListLedgersDocument, options);
        }
export type ListLedgersQueryHookResult = ReturnType<typeof useListLedgersQuery>;
export type ListLedgersLazyQueryHookResult = ReturnType<typeof useListLedgersLazyQuery>;
export type ListLedgersSuspenseQueryHookResult = ReturnType<typeof useListLedgersSuspenseQuery>;
export type ListLedgersQueryResult = Apollo.QueryResult<ListLedgersQuery, ListLedgersQueryVariables>;
export const LogoutDocument = gql`
    mutation Logout {
  logout {
    success
  }
}
    `;
export type LogoutMutationFn = Apollo.MutationFunction<LogoutMutation, LogoutMutationVariables>;

/**
 * __useLogoutMutation__
 *
 * To run a mutation, you first call `useLogoutMutation` within a React component and pass it any options that fit your needs.
 * When your component renders, `useLogoutMutation` returns a tuple that includes:
 * - A mutate function that you can call at any time to execute the mutation
 * - An object with fields that represent the current status of the mutation's execution
 *
 * @param baseOptions options that will be passed into the mutation, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options-2;
 *
 * @example
 * const [logoutMutation, { data, loading, error }] = useLogoutMutation({
 *   variables: {
 *   },
 * });
 */
export function useLogoutMutation(baseOptions?: Apollo.MutationHookOptions<LogoutMutation, LogoutMutationVariables>) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useMutation<LogoutMutation, LogoutMutationVariables>(LogoutDocument, options);
      }
export type LogoutMutationHookResult = ReturnType<typeof useLogoutMutation>;
export type LogoutMutationResult = Apollo.MutationResult<LogoutMutation>;
export type LogoutMutationOptions = Apollo.BaseMutationOptions<LogoutMutation, LogoutMutationVariables>;
export const ParseReceiptDocument = gql`
    mutation ParseReceipt($s3ObjectKey: String!, $ledgerId: String!) {
  parseReceipt(s3ObjectKey: $s3ObjectKey, ledgerId: $ledgerId) {
    date
    payee
    description
    amount
    sourceAccount
    targetAccount
  }
}
    `;
export type ParseReceiptMutationFn = Apollo.MutationFunction<ParseReceiptMutation, ParseReceiptMutationVariables>;

/**
 * __useParseReceiptMutation__
 *
 * To run a mutation, you first call `useParseReceiptMutation` within a React component and pass it any options that fit your needs.
 * When your component renders, `useParseReceiptMutation` returns a tuple that includes:
 * - A mutate function that you can call at any time to execute the mutation
 * - An object with fields that represent the current status of the mutation's execution
 *
 * @param baseOptions options that will be passed into the mutation, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options-2;
 *
 * @example
 * const [parseReceiptMutation, { data, loading, error }] = useParseReceiptMutation({
 *   variables: {
 *      s3ObjectKey: // value for 's3ObjectKey'
 *      ledgerId: // value for 'ledgerId'
 *   },
 * });
 */
export function useParseReceiptMutation(baseOptions?: Apollo.MutationHookOptions<ParseReceiptMutation, ParseReceiptMutationVariables>) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useMutation<ParseReceiptMutation, ParseReceiptMutationVariables>(ParseReceiptDocument, options);
      }
export type ParseReceiptMutationHookResult = ReturnType<typeof useParseReceiptMutation>;
export type ParseReceiptMutationResult = Apollo.MutationResult<ParseReceiptMutation>;
export type ParseReceiptMutationOptions = Apollo.BaseMutationOptions<ParseReceiptMutation, ParseReceiptMutationVariables>;
export const ParseReceiptWithCurrencyDocument = gql`
    mutation ParseReceiptWithCurrency($s3ObjectKey: String!, $ledgerId: String!) {
  parseReceipt(s3ObjectKey: $s3ObjectKey, ledgerId: $ledgerId) {
    date
    payee
    description
    amount
    currency
    sourceAccount
    targetAccount
  }
}
    `;
export type ParseReceiptWithCurrencyMutationFn = Apollo.MutationFunction<ParseReceiptWithCurrencyMutation, ParseReceiptWithCurrencyMutationVariables>;

/**
 * __useParseReceiptWithCurrencyMutation__
 *
 * To run a mutation, you first call `useParseReceiptWithCurrencyMutation` within a React component and pass it any options that fit your needs.
 * When your component renders, `useParseReceiptWithCurrencyMutation` returns a tuple that includes:
 * - A mutate function that you can call at any time to execute the mutation
 * - An object with fields that represent the current status of the mutation's execution
 *
 * @param baseOptions options that will be passed into the mutation, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options-2;
 *
 * @example
 * const [parseReceiptWithCurrencyMutation, { data, loading, error }] = useParseReceiptWithCurrencyMutation({
 *   variables: {
 *      s3ObjectKey: // value for 's3ObjectKey'
 *      ledgerId: // value for 'ledgerId'
 *   },
 * });
 */
export function useParseReceiptWithCurrencyMutation(baseOptions?: Apollo.MutationHookOptions<ParseReceiptWithCurrencyMutation, ParseReceiptWithCurrencyMutationVariables>) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useMutation<ParseReceiptWithCurrencyMutation, ParseReceiptWithCurrencyMutationVariables>(ParseReceiptWithCurrencyDocument, options);
      }
export type ParseReceiptWithCurrencyMutationHookResult = ReturnType<typeof useParseReceiptWithCurrencyMutation>;
export type ParseReceiptWithCurrencyMutationResult = Apollo.MutationResult<ParseReceiptWithCurrencyMutation>;
export type ParseReceiptWithCurrencyMutationOptions = Apollo.BaseMutationOptions<ParseReceiptWithCurrencyMutation, ParseReceiptWithCurrencyMutationVariables>;
export const PlanOfferDocument = gql`
    query PlanOffer {
  userProfile {
    id
    tier
  }
  subscriptionStatus {
    billing {
      stripeRenews
      store {
        provider
        tier
        interval
        willRenew
      }
    }
  }
  featureFlags
}
    `;

/**
 * __usePlanOfferQuery__
 *
 * To run a query within a React component, call `usePlanOfferQuery` and pass it any options that fit your needs.
 * When your component renders, `usePlanOfferQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = usePlanOfferQuery({
 *   variables: {
 *   },
 * });
 */
export function usePlanOfferQuery(baseOptions?: Apollo.QueryHookOptions<PlanOfferQuery, PlanOfferQueryVariables>) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<PlanOfferQuery, PlanOfferQueryVariables>(PlanOfferDocument, options);
      }
export function usePlanOfferLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<PlanOfferQuery, PlanOfferQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<PlanOfferQuery, PlanOfferQueryVariables>(PlanOfferDocument, options);
        }
// @ts-ignore
export function usePlanOfferSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<PlanOfferQuery, PlanOfferQueryVariables>): Apollo.UseSuspenseQueryResult<PlanOfferQuery, PlanOfferQueryVariables>;
export function usePlanOfferSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<PlanOfferQuery, PlanOfferQueryVariables>): Apollo.UseSuspenseQueryResult<PlanOfferQuery | undefined, PlanOfferQueryVariables>;
export function usePlanOfferSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<PlanOfferQuery, PlanOfferQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<PlanOfferQuery, PlanOfferQueryVariables>(PlanOfferDocument, options);
        }
export type PlanOfferQueryHookResult = ReturnType<typeof usePlanOfferQuery>;
export type PlanOfferLazyQueryHookResult = ReturnType<typeof usePlanOfferLazyQuery>;
export type PlanOfferSuspenseQueryHookResult = ReturnType<typeof usePlanOfferSuspenseQuery>;
export type PlanOfferQueryResult = Apollo.QueryResult<PlanOfferQuery, PlanOfferQueryVariables>;
export const PlanScreenDocument = gql`
    query PlanScreen {
  userProfile {
    id
    tier
  }
  subscriptionStatus {
    hasActiveSubscription
    subscriptions {
      id
      status
      cancelAt
      cancelAtPeriodEnd
      currentPeriodEnd
      items {
        id
        price {
          id
          interval
        }
      }
      scheduledChange {
        effectiveAt
        tier
        interval
      }
    }
    billing {
      source
      stripeRenews
      store {
        provider
        productId
        tier
        interval
        accessEndsAt
        willRenew
        scheduledChange {
          tier
        }
      }
    }
  }
  allTierQuotas {
    tier
    maxLedgers
    maxCollaboratorsPerLedger
    maxDirectives
    aiCfoTokensMax
  }
  featureFlags
}
    `;

/**
 * __usePlanScreenQuery__
 *
 * To run a query within a React component, call `usePlanScreenQuery` and pass it any options that fit your needs.
 * When your component renders, `usePlanScreenQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = usePlanScreenQuery({
 *   variables: {
 *   },
 * });
 */
export function usePlanScreenQuery(baseOptions?: Apollo.QueryHookOptions<PlanScreenQuery, PlanScreenQueryVariables>) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<PlanScreenQuery, PlanScreenQueryVariables>(PlanScreenDocument, options);
      }
export function usePlanScreenLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<PlanScreenQuery, PlanScreenQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<PlanScreenQuery, PlanScreenQueryVariables>(PlanScreenDocument, options);
        }
// @ts-ignore
export function usePlanScreenSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<PlanScreenQuery, PlanScreenQueryVariables>): Apollo.UseSuspenseQueryResult<PlanScreenQuery, PlanScreenQueryVariables>;
export function usePlanScreenSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<PlanScreenQuery, PlanScreenQueryVariables>): Apollo.UseSuspenseQueryResult<PlanScreenQuery | undefined, PlanScreenQueryVariables>;
export function usePlanScreenSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<PlanScreenQuery, PlanScreenQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<PlanScreenQuery, PlanScreenQueryVariables>(PlanScreenDocument, options);
        }
export type PlanScreenQueryHookResult = ReturnType<typeof usePlanScreenQuery>;
export type PlanScreenLazyQueryHookResult = ReturnType<typeof usePlanScreenLazyQuery>;
export type PlanScreenSuspenseQueryHookResult = ReturnType<typeof usePlanScreenSuspenseQuery>;
export type PlanScreenQueryResult = Apollo.QueryResult<PlanScreenQuery, PlanScreenQueryVariables>;
export const PlanSheetDocument = gql`
    query PlanSheet {
  userProfile {
    id
    tier
  }
  subscriptionStatus {
    hasActiveSubscription
    subscriptions {
      id
      status
      cancelAt
      cancelAtPeriodEnd
      currentPeriodEnd
      items {
        id
        price {
          id
          interval
        }
      }
      scheduledChange {
        effectiveAt
      }
    }
    billing {
      source
      stripeRenews
      store {
        provider
        productId
        tier
        interval
        accessEndsAt
        willRenew
        scheduledChange {
          tier
        }
      }
    }
  }
  allTierQuotas {
    tier
    maxLedgers
    maxCollaboratorsPerLedger
    maxDirectives
    aiCfoTokensMax
  }
  featureFlags
}
    `;

/**
 * __usePlanSheetQuery__
 *
 * To run a query within a React component, call `usePlanSheetQuery` and pass it any options that fit your needs.
 * When your component renders, `usePlanSheetQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = usePlanSheetQuery({
 *   variables: {
 *   },
 * });
 */
export function usePlanSheetQuery(baseOptions?: Apollo.QueryHookOptions<PlanSheetQuery, PlanSheetQueryVariables>) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<PlanSheetQuery, PlanSheetQueryVariables>(PlanSheetDocument, options);
      }
export function usePlanSheetLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<PlanSheetQuery, PlanSheetQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<PlanSheetQuery, PlanSheetQueryVariables>(PlanSheetDocument, options);
        }
// @ts-ignore
export function usePlanSheetSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<PlanSheetQuery, PlanSheetQueryVariables>): Apollo.UseSuspenseQueryResult<PlanSheetQuery, PlanSheetQueryVariables>;
export function usePlanSheetSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<PlanSheetQuery, PlanSheetQueryVariables>): Apollo.UseSuspenseQueryResult<PlanSheetQuery | undefined, PlanSheetQueryVariables>;
export function usePlanSheetSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<PlanSheetQuery, PlanSheetQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<PlanSheetQuery, PlanSheetQueryVariables>(PlanSheetDocument, options);
        }
export type PlanSheetQueryHookResult = ReturnType<typeof usePlanSheetQuery>;
export type PlanSheetLazyQueryHookResult = ReturnType<typeof usePlanSheetLazyQuery>;
export type PlanSheetSuspenseQueryHookResult = ReturnType<typeof usePlanSheetSuspenseQuery>;
export type PlanSheetQueryResult = Apollo.QueryResult<PlanSheetQuery, PlanSheetQueryVariables>;
export const PlanSizeLimitsDocument = gql`
    query PlanSizeLimits {
  allTierQuotas {
    tier
    maxRepoSizeKb
  }
}
    `;

/**
 * __usePlanSizeLimitsQuery__
 *
 * To run a query within a React component, call `usePlanSizeLimitsQuery` and pass it any options that fit your needs.
 * When your component renders, `usePlanSizeLimitsQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = usePlanSizeLimitsQuery({
 *   variables: {
 *   },
 * });
 */
export function usePlanSizeLimitsQuery(baseOptions?: Apollo.QueryHookOptions<PlanSizeLimitsQuery, PlanSizeLimitsQueryVariables>) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<PlanSizeLimitsQuery, PlanSizeLimitsQueryVariables>(PlanSizeLimitsDocument, options);
      }
export function usePlanSizeLimitsLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<PlanSizeLimitsQuery, PlanSizeLimitsQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<PlanSizeLimitsQuery, PlanSizeLimitsQueryVariables>(PlanSizeLimitsDocument, options);
        }
// @ts-ignore
export function usePlanSizeLimitsSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<PlanSizeLimitsQuery, PlanSizeLimitsQueryVariables>): Apollo.UseSuspenseQueryResult<PlanSizeLimitsQuery, PlanSizeLimitsQueryVariables>;
export function usePlanSizeLimitsSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<PlanSizeLimitsQuery, PlanSizeLimitsQueryVariables>): Apollo.UseSuspenseQueryResult<PlanSizeLimitsQuery | undefined, PlanSizeLimitsQueryVariables>;
export function usePlanSizeLimitsSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<PlanSizeLimitsQuery, PlanSizeLimitsQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<PlanSizeLimitsQuery, PlanSizeLimitsQueryVariables>(PlanSizeLimitsDocument, options);
        }
export type PlanSizeLimitsQueryHookResult = ReturnType<typeof usePlanSizeLimitsQuery>;
export type PlanSizeLimitsLazyQueryHookResult = ReturnType<typeof usePlanSizeLimitsLazyQuery>;
export type PlanSizeLimitsSuspenseQueryHookResult = ReturnType<typeof usePlanSizeLimitsSuspenseQuery>;
export type PlanSizeLimitsQueryResult = Apollo.QueryResult<PlanSizeLimitsQuery, PlanSizeLimitsQueryVariables>;
export const PlanStoreBillingDocument = gql`
    query PlanStoreBilling {
  subscriptionStatus {
    billing {
      duplicateBilling
      stripeRenews
      store {
        provider
        productId
        status
      }
    }
  }
}
    `;

/**
 * __usePlanStoreBillingQuery__
 *
 * To run a query within a React component, call `usePlanStoreBillingQuery` and pass it any options that fit your needs.
 * When your component renders, `usePlanStoreBillingQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = usePlanStoreBillingQuery({
 *   variables: {
 *   },
 * });
 */
export function usePlanStoreBillingQuery(baseOptions?: Apollo.QueryHookOptions<PlanStoreBillingQuery, PlanStoreBillingQueryVariables>) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<PlanStoreBillingQuery, PlanStoreBillingQueryVariables>(PlanStoreBillingDocument, options);
      }
export function usePlanStoreBillingLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<PlanStoreBillingQuery, PlanStoreBillingQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<PlanStoreBillingQuery, PlanStoreBillingQueryVariables>(PlanStoreBillingDocument, options);
        }
// @ts-ignore
export function usePlanStoreBillingSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<PlanStoreBillingQuery, PlanStoreBillingQueryVariables>): Apollo.UseSuspenseQueryResult<PlanStoreBillingQuery, PlanStoreBillingQueryVariables>;
export function usePlanStoreBillingSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<PlanStoreBillingQuery, PlanStoreBillingQueryVariables>): Apollo.UseSuspenseQueryResult<PlanStoreBillingQuery | undefined, PlanStoreBillingQueryVariables>;
export function usePlanStoreBillingSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<PlanStoreBillingQuery, PlanStoreBillingQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<PlanStoreBillingQuery, PlanStoreBillingQueryVariables>(PlanStoreBillingDocument, options);
        }
export type PlanStoreBillingQueryHookResult = ReturnType<typeof usePlanStoreBillingQuery>;
export type PlanStoreBillingLazyQueryHookResult = ReturnType<typeof usePlanStoreBillingLazyQuery>;
export type PlanStoreBillingSuspenseQueryHookResult = ReturnType<typeof usePlanStoreBillingSuspenseQuery>;
export type PlanStoreBillingQueryResult = Apollo.QueryResult<PlanStoreBillingQuery, PlanStoreBillingQueryVariables>;
export const PlanStoreBillingChangeDocument = gql`
    query PlanStoreBillingChange {
  subscriptionStatus {
    billing {
      duplicateBilling
      stripeRenews
      store {
        provider
        productId
        status
        scheduledChange {
          tier
          interval
        }
      }
    }
  }
}
    `;

/**
 * __usePlanStoreBillingChangeQuery__
 *
 * To run a query within a React component, call `usePlanStoreBillingChangeQuery` and pass it any options that fit your needs.
 * When your component renders, `usePlanStoreBillingChangeQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = usePlanStoreBillingChangeQuery({
 *   variables: {
 *   },
 * });
 */
export function usePlanStoreBillingChangeQuery(baseOptions?: Apollo.QueryHookOptions<PlanStoreBillingChangeQuery, PlanStoreBillingChangeQueryVariables>) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<PlanStoreBillingChangeQuery, PlanStoreBillingChangeQueryVariables>(PlanStoreBillingChangeDocument, options);
      }
export function usePlanStoreBillingChangeLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<PlanStoreBillingChangeQuery, PlanStoreBillingChangeQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<PlanStoreBillingChangeQuery, PlanStoreBillingChangeQueryVariables>(PlanStoreBillingChangeDocument, options);
        }
// @ts-ignore
export function usePlanStoreBillingChangeSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<PlanStoreBillingChangeQuery, PlanStoreBillingChangeQueryVariables>): Apollo.UseSuspenseQueryResult<PlanStoreBillingChangeQuery, PlanStoreBillingChangeQueryVariables>;
export function usePlanStoreBillingChangeSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<PlanStoreBillingChangeQuery, PlanStoreBillingChangeQueryVariables>): Apollo.UseSuspenseQueryResult<PlanStoreBillingChangeQuery | undefined, PlanStoreBillingChangeQueryVariables>;
export function usePlanStoreBillingChangeSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<PlanStoreBillingChangeQuery, PlanStoreBillingChangeQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<PlanStoreBillingChangeQuery, PlanStoreBillingChangeQueryVariables>(PlanStoreBillingChangeDocument, options);
        }
export type PlanStoreBillingChangeQueryHookResult = ReturnType<typeof usePlanStoreBillingChangeQuery>;
export type PlanStoreBillingChangeLazyQueryHookResult = ReturnType<typeof usePlanStoreBillingChangeLazyQuery>;
export type PlanStoreBillingChangeSuspenseQueryHookResult = ReturnType<typeof usePlanStoreBillingChangeSuspenseQuery>;
export type PlanStoreBillingChangeQueryResult = Apollo.QueryResult<PlanStoreBillingChangeQuery, PlanStoreBillingChangeQueryVariables>;
export const PlanStoreStatusDocument = gql`
    query PlanStoreStatus {
  subscriptionStatus {
    billing {
      store {
        provider
        productId
        status
      }
    }
  }
}
    `;

/**
 * __usePlanStoreStatusQuery__
 *
 * To run a query within a React component, call `usePlanStoreStatusQuery` and pass it any options that fit your needs.
 * When your component renders, `usePlanStoreStatusQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = usePlanStoreStatusQuery({
 *   variables: {
 *   },
 * });
 */
export function usePlanStoreStatusQuery(baseOptions?: Apollo.QueryHookOptions<PlanStoreStatusQuery, PlanStoreStatusQueryVariables>) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<PlanStoreStatusQuery, PlanStoreStatusQueryVariables>(PlanStoreStatusDocument, options);
      }
export function usePlanStoreStatusLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<PlanStoreStatusQuery, PlanStoreStatusQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<PlanStoreStatusQuery, PlanStoreStatusQueryVariables>(PlanStoreStatusDocument, options);
        }
// @ts-ignore
export function usePlanStoreStatusSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<PlanStoreStatusQuery, PlanStoreStatusQueryVariables>): Apollo.UseSuspenseQueryResult<PlanStoreStatusQuery, PlanStoreStatusQueryVariables>;
export function usePlanStoreStatusSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<PlanStoreStatusQuery, PlanStoreStatusQueryVariables>): Apollo.UseSuspenseQueryResult<PlanStoreStatusQuery | undefined, PlanStoreStatusQueryVariables>;
export function usePlanStoreStatusSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<PlanStoreStatusQuery, PlanStoreStatusQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<PlanStoreStatusQuery, PlanStoreStatusQueryVariables>(PlanStoreStatusDocument, options);
        }
export type PlanStoreStatusQueryHookResult = ReturnType<typeof usePlanStoreStatusQuery>;
export type PlanStoreStatusLazyQueryHookResult = ReturnType<typeof usePlanStoreStatusLazyQuery>;
export type PlanStoreStatusSuspenseQueryHookResult = ReturnType<typeof usePlanStoreStatusSuspenseQuery>;
export type PlanStoreStatusQueryResult = Apollo.QueryResult<PlanStoreStatusQuery, PlanStoreStatusQueryVariables>;
export const QueryShellDocument = gql`
    query QueryShell($ledgerId: String!, $query: String!) {
  queryShell(ledgerId: $ledgerId, query: $query) {
    table {
      rows
      types {
        name
        dtype
      }
    }
  }
}
    `;

/**
 * __useQueryShellQuery__
 *
 * To run a query within a React component, call `useQueryShellQuery` and pass it any options that fit your needs.
 * When your component renders, `useQueryShellQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useQueryShellQuery({
 *   variables: {
 *      ledgerId: // value for 'ledgerId'
 *      query: // value for 'query'
 *   },
 * });
 */
export function useQueryShellQuery(baseOptions: Apollo.QueryHookOptions<QueryShellQuery, QueryShellQueryVariables> & ({ variables: QueryShellQueryVariables; skip?: boolean; } | { skip: boolean; }) ) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<QueryShellQuery, QueryShellQueryVariables>(QueryShellDocument, options);
      }
export function useQueryShellLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<QueryShellQuery, QueryShellQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<QueryShellQuery, QueryShellQueryVariables>(QueryShellDocument, options);
        }
// @ts-ignore
export function useQueryShellSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<QueryShellQuery, QueryShellQueryVariables>): Apollo.UseSuspenseQueryResult<QueryShellQuery, QueryShellQueryVariables>;
export function useQueryShellSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<QueryShellQuery, QueryShellQueryVariables>): Apollo.UseSuspenseQueryResult<QueryShellQuery | undefined, QueryShellQueryVariables>;
export function useQueryShellSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<QueryShellQuery, QueryShellQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<QueryShellQuery, QueryShellQueryVariables>(QueryShellDocument, options);
        }
export type QueryShellQueryHookResult = ReturnType<typeof useQueryShellQuery>;
export type QueryShellLazyQueryHookResult = ReturnType<typeof useQueryShellLazyQuery>;
export type QueryShellSuspenseQueryHookResult = ReturnType<typeof useQueryShellSuspenseQuery>;
export type QueryShellQueryResult = Apollo.QueryResult<QueryShellQuery, QueryShellQueryVariables>;
export const StorePurchaseIdentityDocument = gql`
    query StorePurchaseIdentity {
  storeBillingIdentity {
    appleAppAccountToken
    googleObfuscatedAccountId
  }
}
    `;

/**
 * __useStorePurchaseIdentityQuery__
 *
 * To run a query within a React component, call `useStorePurchaseIdentityQuery` and pass it any options that fit your needs.
 * When your component renders, `useStorePurchaseIdentityQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useStorePurchaseIdentityQuery({
 *   variables: {
 *   },
 * });
 */
export function useStorePurchaseIdentityQuery(baseOptions?: Apollo.QueryHookOptions<StorePurchaseIdentityQuery, StorePurchaseIdentityQueryVariables>) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<StorePurchaseIdentityQuery, StorePurchaseIdentityQueryVariables>(StorePurchaseIdentityDocument, options);
      }
export function useStorePurchaseIdentityLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<StorePurchaseIdentityQuery, StorePurchaseIdentityQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<StorePurchaseIdentityQuery, StorePurchaseIdentityQueryVariables>(StorePurchaseIdentityDocument, options);
        }
// @ts-ignore
export function useStorePurchaseIdentitySuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<StorePurchaseIdentityQuery, StorePurchaseIdentityQueryVariables>): Apollo.UseSuspenseQueryResult<StorePurchaseIdentityQuery, StorePurchaseIdentityQueryVariables>;
export function useStorePurchaseIdentitySuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<StorePurchaseIdentityQuery, StorePurchaseIdentityQueryVariables>): Apollo.UseSuspenseQueryResult<StorePurchaseIdentityQuery | undefined, StorePurchaseIdentityQueryVariables>;
export function useStorePurchaseIdentitySuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<StorePurchaseIdentityQuery, StorePurchaseIdentityQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<StorePurchaseIdentityQuery, StorePurchaseIdentityQueryVariables>(StorePurchaseIdentityDocument, options);
        }
export type StorePurchaseIdentityQueryHookResult = ReturnType<typeof useStorePurchaseIdentityQuery>;
export type StorePurchaseIdentityLazyQueryHookResult = ReturnType<typeof useStorePurchaseIdentityLazyQuery>;
export type StorePurchaseIdentitySuspenseQueryHookResult = ReturnType<typeof useStorePurchaseIdentitySuspenseQuery>;
export type StorePurchaseIdentityQueryResult = Apollo.QueryResult<StorePurchaseIdentityQuery, StorePurchaseIdentityQueryVariables>;
export const SubscriptionStatusDocument = gql`
    query SubscriptionStatus {
  userProfile {
    id
    tier
  }
  subscriptionStatus {
    hasActiveSubscription
    subscriptions {
      id
      status
      cancelAt
      cancelAtPeriodEnd
      currentPeriodEnd
      items {
        id
        price {
          id
          interval
        }
      }
      scheduledChange {
        effectiveAt
      }
    }
    billing {
      source
      store {
        provider
        tier
        interval
        accessEndsAt
        willRenew
        scheduledChange {
          tier
        }
      }
    }
  }
}
    `;

/**
 * __useSubscriptionStatusQuery__
 *
 * To run a query within a React component, call `useSubscriptionStatusQuery` and pass it any options that fit your needs.
 * When your component renders, `useSubscriptionStatusQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useSubscriptionStatusQuery({
 *   variables: {
 *   },
 * });
 */
export function useSubscriptionStatusQuery(baseOptions?: Apollo.QueryHookOptions<SubscriptionStatusQuery, SubscriptionStatusQueryVariables>) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<SubscriptionStatusQuery, SubscriptionStatusQueryVariables>(SubscriptionStatusDocument, options);
      }
export function useSubscriptionStatusLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<SubscriptionStatusQuery, SubscriptionStatusQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<SubscriptionStatusQuery, SubscriptionStatusQueryVariables>(SubscriptionStatusDocument, options);
        }
// @ts-ignore
export function useSubscriptionStatusSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<SubscriptionStatusQuery, SubscriptionStatusQueryVariables>): Apollo.UseSuspenseQueryResult<SubscriptionStatusQuery, SubscriptionStatusQueryVariables>;
export function useSubscriptionStatusSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<SubscriptionStatusQuery, SubscriptionStatusQueryVariables>): Apollo.UseSuspenseQueryResult<SubscriptionStatusQuery | undefined, SubscriptionStatusQueryVariables>;
export function useSubscriptionStatusSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<SubscriptionStatusQuery, SubscriptionStatusQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<SubscriptionStatusQuery, SubscriptionStatusQueryVariables>(SubscriptionStatusDocument, options);
        }
export type SubscriptionStatusQueryHookResult = ReturnType<typeof useSubscriptionStatusQuery>;
export type SubscriptionStatusLazyQueryHookResult = ReturnType<typeof useSubscriptionStatusLazyQuery>;
export type SubscriptionStatusSuspenseQueryHookResult = ReturnType<typeof useSubscriptionStatusSuspenseQuery>;
export type SubscriptionStatusQueryResult = Apollo.QueryResult<SubscriptionStatusQuery, SubscriptionStatusQueryVariables>;
export const TrialBalanceDocument = gql`
    query TrialBalance($ledgerId: String!, $time: String, $conversion: String!) {
  getLedgerTrialBalance(ledgerId: $ledgerId, time: $time, conversion: $conversion) {
    assetsHierarchyData {
      account
      balance
      balanceChildren
      children
      hasTxns
    }
    liabilitiesHierarchyData {
      account
      balance
      balanceChildren
      children
      hasTxns
    }
    equityHierarchyData {
      account
      balance
      balanceChildren
      children
      hasTxns
    }
    incomeHierarchyData {
      account
      balance
      balanceChildren
      children
      hasTxns
    }
    expensesHierarchyData {
      account
      balance
      balanceChildren
      children
      hasTxns
    }
  }
}
    `;

/**
 * __useTrialBalanceQuery__
 *
 * To run a query within a React component, call `useTrialBalanceQuery` and pass it any options that fit your needs.
 * When your component renders, `useTrialBalanceQuery` returns an object from Apollo Client that contains loading, error, and data properties
 * you can use to render your UI.
 *
 * @param baseOptions options that will be passed into the query, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options;
 *
 * @example
 * const { data, loading, error } = useTrialBalanceQuery({
 *   variables: {
 *      ledgerId: // value for 'ledgerId'
 *      time: // value for 'time'
 *      conversion: // value for 'conversion'
 *   },
 * });
 */
export function useTrialBalanceQuery(baseOptions: Apollo.QueryHookOptions<TrialBalanceQuery, TrialBalanceQueryVariables> & ({ variables: TrialBalanceQueryVariables; skip?: boolean; } | { skip: boolean; }) ) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useQuery<TrialBalanceQuery, TrialBalanceQueryVariables>(TrialBalanceDocument, options);
      }
export function useTrialBalanceLazyQuery(baseOptions?: Apollo.LazyQueryHookOptions<TrialBalanceQuery, TrialBalanceQueryVariables>) {
          const options = {...defaultOptions, ...baseOptions}
          return Apollo.useLazyQuery<TrialBalanceQuery, TrialBalanceQueryVariables>(TrialBalanceDocument, options);
        }
// @ts-ignore
export function useTrialBalanceSuspenseQuery(baseOptions?: Apollo.SuspenseQueryHookOptions<TrialBalanceQuery, TrialBalanceQueryVariables>): Apollo.UseSuspenseQueryResult<TrialBalanceQuery, TrialBalanceQueryVariables>;
export function useTrialBalanceSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<TrialBalanceQuery, TrialBalanceQueryVariables>): Apollo.UseSuspenseQueryResult<TrialBalanceQuery | undefined, TrialBalanceQueryVariables>;
export function useTrialBalanceSuspenseQuery(baseOptions?: Apollo.SkipToken | Apollo.SuspenseQueryHookOptions<TrialBalanceQuery, TrialBalanceQueryVariables>) {
          const options = baseOptions === Apollo.skipToken ? baseOptions : {...defaultOptions, ...baseOptions}
          return Apollo.useSuspenseQuery<TrialBalanceQuery, TrialBalanceQueryVariables>(TrialBalanceDocument, options);
        }
export type TrialBalanceQueryHookResult = ReturnType<typeof useTrialBalanceQuery>;
export type TrialBalanceLazyQueryHookResult = ReturnType<typeof useTrialBalanceLazyQuery>;
export type TrialBalanceSuspenseQueryHookResult = ReturnType<typeof useTrialBalanceSuspenseQuery>;
export type TrialBalanceQueryResult = Apollo.QueryResult<TrialBalanceQuery, TrialBalanceQueryVariables>;
export const UpdateLedgerEntrySourceSliceDocument = gql`
    mutation updateLedgerEntrySourceSlice($input: UpdateSourceSliceInput!, $ledgerId: String!) {
  updateLedgerEntrySourceSlice(input: $input, ledgerId: $ledgerId) {
    entryHash
    message
    newSha256sum
  }
}
    `;
export type UpdateLedgerEntrySourceSliceMutationFn = Apollo.MutationFunction<UpdateLedgerEntrySourceSliceMutation, UpdateLedgerEntrySourceSliceMutationVariables>;

/**
 * __useUpdateLedgerEntrySourceSliceMutation__
 *
 * To run a mutation, you first call `useUpdateLedgerEntrySourceSliceMutation` within a React component and pass it any options that fit your needs.
 * When your component renders, `useUpdateLedgerEntrySourceSliceMutation` returns a tuple that includes:
 * - A mutate function that you can call at any time to execute the mutation
 * - An object with fields that represent the current status of the mutation's execution
 *
 * @param baseOptions options that will be passed into the mutation, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options-2;
 *
 * @example
 * const [updateLedgerEntrySourceSliceMutation, { data, loading, error }] = useUpdateLedgerEntrySourceSliceMutation({
 *   variables: {
 *      input: // value for 'input'
 *      ledgerId: // value for 'ledgerId'
 *   },
 * });
 */
export function useUpdateLedgerEntrySourceSliceMutation(baseOptions?: Apollo.MutationHookOptions<UpdateLedgerEntrySourceSliceMutation, UpdateLedgerEntrySourceSliceMutationVariables>) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useMutation<UpdateLedgerEntrySourceSliceMutation, UpdateLedgerEntrySourceSliceMutationVariables>(UpdateLedgerEntrySourceSliceDocument, options);
      }
export type UpdateLedgerEntrySourceSliceMutationHookResult = ReturnType<typeof useUpdateLedgerEntrySourceSliceMutation>;
export type UpdateLedgerEntrySourceSliceMutationResult = Apollo.MutationResult<UpdateLedgerEntrySourceSliceMutation>;
export type UpdateLedgerEntrySourceSliceMutationOptions = Apollo.BaseMutationOptions<UpdateLedgerEntrySourceSliceMutation, UpdateLedgerEntrySourceSliceMutationVariables>;
export const UpdateLedgerFileDocument = gql`
    mutation updateLedgerFile($ledgerId: String!, $path: String!, $content: String!, $sha: String!, $message: String) {
  updateLedgerFile(
    ledgerId: $ledgerId
    path: $path
    content: $content
    sha: $sha
    message: $message
  ) {
    content
    name
    path
    sha
    size
    type
  }
}
    `;
export type UpdateLedgerFileMutationFn = Apollo.MutationFunction<UpdateLedgerFileMutation, UpdateLedgerFileMutationVariables>;

/**
 * __useUpdateLedgerFileMutation__
 *
 * To run a mutation, you first call `useUpdateLedgerFileMutation` within a React component and pass it any options that fit your needs.
 * When your component renders, `useUpdateLedgerFileMutation` returns a tuple that includes:
 * - A mutate function that you can call at any time to execute the mutation
 * - An object with fields that represent the current status of the mutation's execution
 *
 * @param baseOptions options that will be passed into the mutation, supported options are listed on: https://www.apollographql.com/docs/react/api/react-hooks/#options-2;
 *
 * @example
 * const [updateLedgerFileMutation, { data, loading, error }] = useUpdateLedgerFileMutation({
 *   variables: {
 *      ledgerId: // value for 'ledgerId'
 *      path: // value for 'path'
 *      content: // value for 'content'
 *      sha: // value for 'sha'
 *      message: // value for 'message'
 *   },
 * });
 */
export function useUpdateLedgerFileMutation(baseOptions?: Apollo.MutationHookOptions<UpdateLedgerFileMutation, UpdateLedgerFileMutationVariables>) {
        const options = {...defaultOptions, ...baseOptions}
        return Apollo.useMutation<UpdateLedgerFileMutation, UpdateLedgerFileMutationVariables>(UpdateLedgerFileDocument, options);
      }
export type UpdateLedgerFileMutationHookResult = ReturnType<typeof useUpdateLedgerFileMutation>;
export type UpdateLedgerFileMutationResult = Apollo.MutationResult<UpdateLedgerFileMutation>;
export type UpdateLedgerFileMutationOptions = Apollo.BaseMutationOptions<UpdateLedgerFileMutation, UpdateLedgerFileMutationVariables>;