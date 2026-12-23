export type Maybe<T> = T | null;
export type InputMaybe<T> = Maybe<T>;
/** All built-in and custom scalars, mapped to their actual values */
export type Scalars = {
  ID: { input: string; output: string; }
  String: { input: string; output: string; }
  Boolean: { input: boolean; output: boolean; }
  Int: { input: number; output: number; }
  Float: { input: number; output: number; }
  DateTimeISO: { input: unknown; output: unknown; }
  JSON: { input: unknown; output: unknown; }
  JSONObject: { input: Record<string, number | string>; output: Record<string, number | string>; }
};

export type AccountBalance = {
  __typename?: 'AccountBalance';
  account: Scalars['String']['output'];
  balance: Scalars['JSONObject']['output'];
  balance_children: Scalars['JSONObject']['output'];
  children: Array<AccountBalance>;
};

export type AccountHierarchyResponse = {
  __typename?: 'AccountHierarchyResponse';
  data: Array<LabeledHierarchyItem>;
  success: Scalars['Boolean']['output'];
};

export type AccountJournalEntry = {
  __typename?: 'AccountJournalEntry';
  balance: Scalars['JSONObject']['output'];
  change: Scalars['JSONObject']['output'];
  entry: Scalars['JSONObject']['output'];
};

export type AccountJournalQueryInput = {
  account: Scalars['String']['input'];
  conversion?: InputMaybe<Scalars['String']['input']>;
  /** Custom-directive subtype filter: narrows custom directives only — other families pass through. Combine with directiveTypes to restrict the families returned. */
  customSubtypes?: InputMaybe<Array<Scalars['String']['input']>>;
  /** Directive kinds to include, e.g. ["Transaction"]: any of Transaction, Balance, Commodity, Close, Custom, Document, Event, Note, Open, Pad, Price, Query, in any case. Omitted, every kind is returned. */
  directiveTypes?: InputMaybe<Array<Scalars['String']['input']>>;
  /** Document subtype filter: narrows documents only — other directive families pass through. Combine with directiveTypes to restrict the families returned. */
  documentSubtypes?: InputMaybe<Array<Scalars['String']['input']>>;
  /** Fava filter. `#tag`/`^link` match exactly. Words match transaction narration/payee or note comments. `field:value` searches `account` (including postings), `tag`, `link`, `payee`, `narration`, `date`, `filename`, `lineno`, or entry metadata. Source filenames are ledger-relative. Line numbers start at 1 and match as text. Words and values are case-insensitive regular expressions that match a substring, and a backslash makes `. * + ? ( ) [ ] { } | ^ $ \` literal (`payee:"SQ \*COFFEE"`). Use `^…$` to match the whole text. `field>100` compares amounts and `>100` posting units by magnitude. `<0` matches nothing. `any(...)`/`all(...)` test postings (`any(lineno:"^12")`). Put tags, links and words outside (`#trip any(account:Food)`). `-` negates, `,` is OR, spaces are AND, parentheses group. Quote values starting with a digit or containing anything beyond letters, digits, `_` and `-` (`account:"Assets:Bank"`, `"AT&T"`, `date:"2026"`). Use a quote mark the value does not contain. */
  filter?: InputMaybe<Scalars['String']['input']>;
  /** Optional shared report-stream AccountFilter (URL ?account=). Distinct from the required target `account`. */
  filterAccount?: InputMaybe<Scalars['String']['input']>;
  /** Alias of filterAccount, as MCP and REST spell it. */
  filter_account?: InputMaybe<Scalars['String']['input']>;
  limit?: InputMaybe<Scalars['Float']['input']>;
  offset?: InputMaybe<Scalars['Float']['input']>;
  /** Fava time expression, e.g. 2026-08. Pre-window `open` directives are preserved as context and counted in total. Relative words (day, week, month, quarter, year, fiscal_year, fiscal_quarter, alone or with +N/-N as in month-1) resolve against the server's date in UTC, which is the user's tomorrow in an evening west of UTC and their yesterday in a morning east of it. For the user's own period, pass explicit dates: 2026-12, 2026-12-04, 2026-11-01 - 2026-11-30. */
  time?: InputMaybe<Scalars['String']['input']>;
  /** Transaction flag filter: narrows transactions only — other directive families pass through. Combine with directiveTypes to restrict the families returned. */
  transactionSubtypes?: InputMaybe<Array<Scalars['String']['input']>>;
  /** Alias of with_children. */
  withChildren?: InputMaybe<Scalars['Boolean']['input']>;
  /** Include the entries of the account's sub-accounts. Omitted, the ledger's `account-journal-include-children` Fava option decides, as in Fava's account report: true when the ledger does not set it. The response's with_children is the value applied. */
  with_children?: InputMaybe<Scalars['Boolean']['input']>;
};

export type AccountJournalResponse = {
  __typename?: 'AccountJournalResponse';
  account: Scalars['String']['output'];
  items: Array<AccountJournalEntry>;
  total: Scalars['Float']['output'];
  with_children: Scalars['Boolean']['output'];
};

export type AccountLastEntry = {
  __typename?: 'AccountLastEntry';
  account: Scalars['String']['output'];
  balance?: Maybe<Scalars['JSONObject']['output']>;
  date?: Maybe<Scalars['String']['output']>;
  /** The hash of the account's last entry; getLedgerEntryContext returns that entry. */
  entryHash?: Maybe<Scalars['String']['output']>;
};

export type AccountRenameBankMapping = {
  __typename?: 'AccountRenameBankMapping';
  from: Scalars['String']['output'];
  /** The caller's own bank account; null for another member's. */
  plaidAccount?: Maybe<Scalars['String']['output']>;
  to: Scalars['String']['output'];
  /** False on a preview, and when the update after the commit failed. */
  updated: Scalars['Boolean']['output'];
};

export type AccountRenameDocument = {
  __typename?: 'AccountRenameDocument';
  /** The file's path before the rename. */
  from: Scalars['String']['output'];
  /** Its path under the new name's folder. */
  to: Scalars['String']['output'];
};

export type AccountRenameFile = {
  __typename?: 'AccountRenameFile';
  changes: Array<AccountRenameLine>;
  path: Scalars['String']['output'];
};

export type AccountRenameLine = {
  __typename?: 'AccountRenameLine';
  after: Scalars['String']['output'];
  before: Scalars['String']['output'];
  /** 1-based line of the file. */
  line: Scalars['Int']['output'];
};

export type AccountReport = {
  __typename?: 'AccountReport';
  accountBalanceData: Array<DateAndBalance>;
  intervalTotalsData: Array<DateAndBalance>;
  linechartData: Array<DateAndBalance>;
};

export type AddCollaboratorResponse = {
  __typename?: 'AddCollaboratorResponse';
  /** True when this is a preview: the checks ran and nothing changed. Commits echo false. */
  dryRun?: Maybe<Scalars['Boolean']['output']>;
  message?: Maybe<Scalars['String']['output']>;
  /** The rendered would-be access change; present only on previews. */
  preview?: Maybe<CollaboratorPreview>;
  success: Scalars['Boolean']['output'];
};

export type AddEntryInput = {
  balance?: InputMaybe<LedgerBalanceInput>;
  budget?: InputMaybe<LedgerBudgetInput>;
  close?: InputMaybe<LedgerCloseInput>;
  commodity?: InputMaybe<LedgerCommodityInput>;
  document?: InputMaybe<LedgerDocumentInput>;
  event?: InputMaybe<LedgerEventInput>;
  note?: InputMaybe<LedgerNoteInput>;
  open?: InputMaybe<LedgerOpenInput>;
  pad?: InputMaybe<LedgerPadInput>;
  price?: InputMaybe<LedgerPriceInput>;
  transaction?: InputMaybe<LedgerTransactionInput>;
  type: LedgerEntryType;
};

export type AddEntryResponse = {
  __typename?: 'AddEntryResponse';
  data?: Maybe<Scalars['String']['output']>;
  success: Scalars['Boolean']['output'];
};

export type AddLedgerEntryResponse = {
  __typename?: 'AddLedgerEntryResponse';
  /** The sha of the commit this write made; absent on a preview or a read. */
  commit?: Maybe<Scalars['String']['output']>;
  dryRun: Scalars['Boolean']['output'];
  /** The hash each committed entry now carries, in request order, for getLedgerEntryContext and the source-slice update and delete; empty on a dry run, or when it could not be resolved after the commit */
  entryHashes: Array<Scalars['String']['output']>;
  errorsAfter: Scalars['Float']['output'];
  errorsBefore: Scalars['Float']['output'];
  message?: Maybe<Scalars['String']['output']>;
  newErrors: Array<DirectiveTextError>;
  /** Per-file entry text; populated on dry runs only */
  preview: Array<EntryPreviewFile>;
  success: Scalars['Boolean']['output'];
  /** True only when the write adds no bean-check error. A dry run returns the new errors instead of refusing, so gate on this, not on success. */
  valid: Scalars['Boolean']['output'];
};

export type AiCfoUsageResponse = {
  __typename?: 'AiCfoUsageResponse';
  aiCfoTokensMax: Scalars['Float']['output'];
  aiCfoTokensUsed: Scalars['Float']['output'];
};

export type ApiKeyType = {
  __typename?: 'ApiKeyType';
  createdAt: Scalars['DateTimeISO']['output'];
  expiresAt?: Maybe<Scalars['DateTimeISO']['output']>;
  id: Scalars['String']['output'];
  /** The key's first characters, for telling keys apart */
  keyPrefix: Scalars['String']['output'];
  lastUsedAt?: Maybe<Scalars['DateTimeISO']['output']>;
  ledgerScope?: Maybe<Scalars['String']['output']>;
  name: Scalars['String']['output'];
  revokedAt?: Maybe<Scalars['DateTimeISO']['output']>;
  scopes: Array<Scalars['String']['output']>;
};

export type AppendDirectiveTextResponse = {
  __typename?: 'AppendDirectiveTextResponse';
  /** Files whose directives were not in date order, so these were appended at the end */
  appendedUnsorted: Array<Scalars['String']['output']>;
  /** The sha of the commit this write made; absent on a preview or a read. */
  commit?: Maybe<Scalars['String']['output']>;
  /** Directives parsed out of the text */
  count: Scalars['Float']['output'];
  /** Unified diff per touched file; populated on dry runs only */
  diff: Array<DirectiveTextDiff>;
  dryRun: Scalars['Boolean']['output'];
  /** The hash each committed entry now carries, in request order, for getLedgerEntryContext and the source-slice update and delete; empty on a dry run, or when it could not be resolved after the commit */
  entryHashes: Array<Scalars['String']['output']>;
  errorsAfter: Scalars['Float']['output'];
  errorsBefore: Scalars['Float']['output'];
  message: Scalars['String']['output'];
  newErrors: Array<DirectiveTextError>;
  success: Scalars['Boolean']['output'];
  /** True only when the write adds no bean-check error. A dry run returns the new errors instead of refusing, so gate on this, not on success. */
  valid: Scalars['Boolean']['output'];
  wrote: Array<AppendedDirective>;
};

export type AppendedDirective = {
  __typename?: 'AppendedDirective';
  /** 1-based line the directive landed on */
  line: Scalars['Float']['output'];
  path: Scalars['String']['output'];
};

export type BalanceSheetData = {
  __typename?: 'BalanceSheetData';
  assetsData: Array<DateAndBalance>;
  assetsHierarchyData: SerializableTreeNode;
  equityData: Array<DateAndBalance>;
  equityHierarchyData: SerializableTreeNode;
  liabilitiesData: Array<DateAndBalance>;
  liabilitiesHierarchyData: SerializableTreeNode;
  netWorthData: Array<DateAndBalance>;
  /** Posted accounts omitted because they sit outside the entry file's roots. */
  unrootedAccounts?: Maybe<Array<Scalars['String']['output']>>;
};

export type BcioOptions = {
  __typename?: 'BcioOptions';
  accountFile?: Maybe<Scalars['String']['output']>;
  balanceFile?: Maybe<Scalars['String']['output']>;
  budgetFile?: Maybe<Scalars['String']['output']>;
  defaultFile: Scalars['String']['output'];
  documentFile?: Maybe<Scalars['String']['output']>;
  noteFile?: Maybe<Scalars['String']['output']>;
  padFile?: Maybe<Scalars['String']['output']>;
  priceFile?: Maybe<Scalars['String']['output']>;
  receiptBaseFolder?: Maybe<Scalars['String']['output']>;
  receiptStorage?: Maybe<Scalars['String']['output']>;
  transactionFile?: Maybe<Scalars['String']['output']>;
};

export type BeancountError = {
  __typename?: 'BeancountError';
  /** Stable engine error code, e.g. E3001 for a transaction that does not balance. Classify on this, not on the message. The same value REST and MCP return. */
  code?: Maybe<Scalars['String']['output']>;
  filename?: Maybe<Scalars['String']['output']>;
  /** The engine's own remediation hint for this error, when it has one. The same value REST and MCP return. */
  hint?: Maybe<Scalars['String']['output']>;
  lineno?: Maybe<Scalars['Float']['output']>;
  message: Scalars['String']['output'];
  /** `error` for what bean-check fails on; the engine's `warning`s are not returned by getLedgerErrors. */
  severity: Scalars['String']['output'];
};

/** Who bills a plan, which is also where it is managed. */
export enum BillingSource {
  AppStore = 'APP_STORE',
  GooglePlay = 'GOOGLE_PLAY',
  None = 'NONE',
  Stripe = 'STRIPE'
}

/** Booking method for the account */
export enum BookingMethod {
  Fifo = 'FIFO',
  Hifo = 'HIFO',
  Lifo = 'LIFO',
  None = 'NONE',
  Strict = 'STRICT',
  StrictWithSize = 'STRICT_WITH_SIZE'
}

/** Budget recurrence uses daily, weekly, monthly, quarterly or yearly. A fiscal-year-end other than 12-31 also permits fiscal_year, and fiscal_quarter when the fiscal year starts on the first of a month. */
export enum BudgetInterval {
  Daily = 'DAILY',
  FiscalQuarter = 'FISCAL_QUARTER',
  FiscalYear = 'FISCAL_YEAR',
  Monthly = 'MONTHLY',
  Quarterly = 'QUARTERLY',
  Weekly = 'WEEKLY',
  Yearly = 'YEARLY'
}

/** Why a subscriber cancels, when they say. */
export enum CancellationReason {
  MissingFeatures = 'MISSING_FEATURES',
  Other = 'OTHER',
  SwitchedService = 'SWITCHED_SERVICE',
  TooExpensive = 'TOO_EXPENSIVE',
  Unused = 'UNUSED'
}

export type CategorySuggestion = {
  __typename?: 'CategorySuggestion';
  confidence: Scalars['Float']['output'];
  reasoning?: Maybe<Scalars['String']['output']>;
  /** The row's position: in the transactions sent, or for a Bank Sync suggestion in the staged rows the server read, newest first. */
  rowIndex: Scalars['Int']['output'];
  source: Scalars['String']['output'];
  targetAccount: Scalars['String']['output'];
  /** For a Bank Sync suggestion, the staged row's Plaid `transactionId`, the id the import takes; pair suggestions with rows by it, since the staging queue can change between reads. Null for a Smart Import suggestion, whose rows the caller sent. */
  transactionId?: Maybe<Scalars['String']['output']>;
};

export type ChartItemV2 = {
  __typename?: 'ChartItemV2';
  balance: Scalars['JSONObject']['output'];
  budgets?: Maybe<Scalars['JSONObject']['output']>;
  date: Scalars['String']['output'];
};

/** Where a Checkout began, so an abandoned one returns there: the pricing page (the default) or Billing settings. */
export enum CheckoutReturnTo {
  Billing = 'BILLING',
  Pricing = 'PRICING'
}

export type CliAuthClientInfoInput = {
  /** Machine name the client runs on. */
  deviceLabel?: InputMaybe<Scalars['String']['input']>;
  /** Client name, e.g. `bea`. */
  name?: InputMaybe<Scalars['String']['input']>;
  platform?: InputMaybe<Scalars['String']['input']>;
  version?: InputMaybe<Scalars['String']['input']>;
};

/** How the requesting device describes itself. Self-reported and unverified: show it so a person can recognize their own terminal, never treat it as evidence. */
export type CliAuthClientInfoType = {
  __typename?: 'CliAuthClientInfoType';
  deviceLabel?: Maybe<Scalars['String']['output']>;
  /** Forwarded address seen when the request was made. */
  ipAddress?: Maybe<Scalars['String']['output']>;
  name: Scalars['String']['output'];
  platform?: Maybe<Scalars['String']['output']>;
  version?: Maybe<Scalars['String']['output']>;
};

/** Status of a CLI authentication session */
export enum CliAuthStatus {
  Authorized = 'AUTHORIZED',
  Consumed = 'CONSUMED',
  Denied = 'DENIED',
  Expired = 'EXPIRED',
  Pending = 'PENDING'
}

export type CollaboratorPreview = {
  __typename?: 'CollaboratorPreview';
  collaborator: Scalars['String']['output'];
  current?: Maybe<Scalars['String']['output']>;
  requested?: Maybe<Scalars['String']['output']>;
  warnings: Array<Scalars['String']['output']>;
};

export type CollaboratorUser = {
  __typename?: 'CollaboratorUser';
  active?: Maybe<Scalars['Boolean']['output']>;
  created?: Maybe<Scalars['String']['output']>;
  email?: Maybe<Scalars['String']['output']>;
  fullName?: Maybe<Scalars['String']['output']>;
  id?: Maybe<Scalars['Float']['output']>;
  isAdmin?: Maybe<Scalars['Boolean']['output']>;
  lastLogin?: Maybe<Scalars['String']['output']>;
  login?: Maybe<Scalars['String']['output']>;
  permission?: Maybe<Scalars['String']['output']>;
};

export type CommitAuthor = {
  __typename?: 'CommitAuthor';
  date: Scalars['String']['output'];
  email: Scalars['String']['output'];
  name: Scalars['String']['output'];
};

export type CommitDetails = {
  __typename?: 'CommitDetails';
  author: CommitAuthor;
  committer?: Maybe<CommitAuthor>;
  diff?: Maybe<Scalars['String']['output']>;
  files: Array<CommitFileChange>;
  message: Scalars['String']['output'];
  parents?: Maybe<Array<Scalars['String']['output']>>;
  sha: Scalars['String']['output'];
  stats: CommitStats;
};

export type CommitFileChange = {
  __typename?: 'CommitFileChange';
  additions: Scalars['Int']['output'];
  deletions: Scalars['Int']['output'];
  filename: Scalars['String']['output'];
  /** The path before a rename; null unless status is renamed. */
  previousFilename?: Maybe<Scalars['String']['output']>;
  /** What the commit did to the file: added, removed, modified or renamed. */
  status: Scalars['String']['output'];
};

export type CommitListItem = {
  __typename?: 'CommitListItem';
  author: CommitAuthor;
  committer?: Maybe<CommitAuthor>;
  message: Scalars['String']['output'];
  sha: Scalars['String']['output'];
  shortSha?: Maybe<Scalars['String']['output']>;
};

export type CommitStats = {
  __typename?: 'CommitStats';
  additions: Scalars['Int']['output'];
  deletions: Scalars['Int']['output'];
  total: Scalars['Int']['output'];
};

export type CommodityPairWithPrices = {
  __typename?: 'CommodityPairWithPrices';
  base: Scalars['String']['output'];
  prices: Array<PricePoint>;
  quote: Scalars['String']['output'];
};

export type ConfirmCliAuthSessionResponse = {
  __typename?: 'ConfirmCliAuthSessionResponse';
  success: Scalars['Boolean']['output'];
};

export type ConfirmStorePurchaseInput = {
  provider: StoreProvider;
  /** For Google Play: the purchase's purchaseToken from Play Billing. */
  purchaseToken?: InputMaybe<Scalars['String']['input']>;
  /** For the App Store: the transaction's jwsRepresentation from StoreKit 2. */
  signedTransaction?: InputMaybe<Scalars['String']['input']>;
};

export type ConsumeCliAuthSessionResponse = {
  __typename?: 'ConsumeCliAuthSessionResponse';
  expireAt: Scalars['String']['output'];
  token: Scalars['String']['output'];
};

export type CreateApiKeyInputType = {
  expiresAt?: InputMaybe<Scalars['DateTimeISO']['input']>;
  ledgerScope?: InputMaybe<Scalars['String']['input']>;
  name: Scalars['String']['input'];
  /** Any of: ledger.read, ledger.write, ledger.admin */
  scopes: Array<Scalars['String']['input']>;
};

export type CreateCliAuthSessionResponse = {
  __typename?: 'CreateCliAuthSessionResponse';
  /** The CLI's private verifier. Keep it in the process; never put it in a URL, a log, or the browser. */
  deviceCode: Scalars['String']['output'];
  expiresAt: Scalars['String']['output'];
  /** Seconds the CLI should wait between status polls. */
  pollIntervalSeconds: Scalars['Int']['output'];
  /** Short code to display so the person can enter it in the browser. */
  userCode: Scalars['String']['output'];
};

export type CreateOneTimeTokenResponse = {
  __typename?: 'CreateOneTimeTokenResponse';
  expireAt: Scalars['String']['output'];
  id: Scalars['String']['output'];
};

export type CreatePrFromPatchInput = {
  baseBranch?: Scalars['String']['input'];
  changes: Array<FileChangeInput>;
  /** Commit message for the pull request branch's file changes; must not be empty */
  clearCommitMessage: Scalars['String']['input'];
  /** Must not be empty — describe what the pull request changes and why */
  description: Scalars['String']['input'];
  /** Skip the diff-less verification and open the pull request even when the branch does not differ from base */
  fastForward?: InputMaybe<Scalars['Boolean']['input']>;
  ledgerName: Scalars['String']['input'];
  ledgerOwner: Scalars['String']['input'];
  /** Must not be empty */
  title: Scalars['String']['input'];
};

export type CustomerSubscriptionStatus = {
  __typename?: 'CustomerSubscriptionStatus';
  /** Who bills the account's plan, whichever source that is. */
  billing: PlanBilling;
  /** Whether Stripe holds a paid subscription. A store plan is reported under `billing`. */
  hasActiveSubscription: Scalars['Boolean']['output'];
  subscriptions: Array<Subscription>;
};

export type DateAndBalance = {
  __typename?: 'DateAndBalance';
  balance: Scalars['JSONObject']['output'];
  date: Scalars['String']['output'];
};

export type DateAndBalanceWithAccountBalance = {
  __typename?: 'DateAndBalanceWithAccountBalance';
  accountBalances: Scalars['JSONObject']['output'];
  balance: Scalars['JSONObject']['output'];
  date: Scalars['String']['output'];
  /** Days a currency conversion left an amount in this row unconverted before its pair's first price. Absent when there are none; a pair with no price at any date is not listed. */
  missingPriceDates?: Maybe<Array<MissingPriceDate>>;
};

export type DeleteCollaboratorResponse = {
  __typename?: 'DeleteCollaboratorResponse';
  /** True when this is a preview: the checks ran and nothing changed. Commits echo false. */
  dryRun?: Maybe<Scalars['Boolean']['output']>;
  message?: Maybe<Scalars['String']['output']>;
  /** The rendered would-be access change; present only on previews. */
  preview?: Maybe<CollaboratorPreview>;
  success: Scalars['Boolean']['output'];
};

export type DeleteLedgerFileResponse = {
  __typename?: 'DeleteLedgerFileResponse';
  /** The sha of the commit this write made; absent on a preview or a read. */
  commit?: Maybe<Scalars['String']['output']>;
  path: Scalars['String']['output'];
};

export type DeleteLedgerResponse = {
  __typename?: 'DeleteLedgerResponse';
  /** True when this is a deleteLedger preview: the checks ran and nothing was destroyed. Commits echo false. */
  dryRun?: Maybe<Scalars['Boolean']['output']>;
  ledgerId: Scalars['String']['output'];
  /** The destroy summary; present only on deleteLedger previews. */
  preview?: Maybe<LedgerDeletePreview>;
};

export type DeleteMultiSourceSliceItemInput = {
  /** The entry's hash. One of entryHash/entry_hash is required. */
  entryHash?: InputMaybe<Scalars['String']['input']>;
  /** Alias of entryHash, as list output spells it. */
  entry_hash?: InputMaybe<Scalars['String']['input']>;
  sha256sum: Scalars['String']['input'];
};

export type DeleteMultiSourceSlicesInput = {
  /** Delete the entries even when that would add bean-check errors (VALIDATION_FAILED), instead of refusing */
  allowInvalid?: InputMaybe<Scalars['Boolean']['input']>;
  /** Alias of allowInvalid. */
  allow_invalid?: InputMaybe<Scalars['Boolean']['input']>;
  /** Run every check and return the preview without committing */
  dryRun?: InputMaybe<Scalars['Boolean']['input']>;
  /** Alias of dryRun, as MCP spells it. */
  dry_run?: InputMaybe<Scalars['Boolean']['input']>;
  entries: Array<DeleteMultiSourceSliceItemInput>;
};

export type DeleteMultiSourceSlicesResponse = {
  __typename?: 'DeleteMultiSourceSlicesResponse';
  /** The sha of the commit this write made; absent on a preview or a read. */
  commit?: Maybe<Scalars['String']['output']>;
  deletedCount: Scalars['Int']['output'];
  dryRun: Scalars['Boolean']['output'];
  errorsAfter: Scalars['Float']['output'];
  errorsBefore: Scalars['Float']['output'];
  message: Scalars['String']['output'];
  newErrors: Array<SliceWriteError>;
  /** Per-file affected text; populated on dry runs only */
  preview: Array<SlicePreviewFile>;
  /** True only when the write adds no bean-check error; gate a preview on this. */
  valid: Scalars['Boolean']['output'];
};

export type DeletePublicKeyResponse = {
  __typename?: 'DeletePublicKeyResponse';
  id: Scalars['Float']['output'];
};

export type DeleteSourceSliceInput = {
  /** Delete the entry even when that would add bean-check errors (VALIDATION_FAILED), instead of refusing */
  allowInvalid?: InputMaybe<Scalars['Boolean']['input']>;
  /** Alias of allowInvalid. */
  allow_invalid?: InputMaybe<Scalars['Boolean']['input']>;
  /** Run every check and return the preview without committing */
  dryRun?: InputMaybe<Scalars['Boolean']['input']>;
  /** Alias of dryRun, as MCP spells it. */
  dry_run?: InputMaybe<Scalars['Boolean']['input']>;
  /** The entry's hash. One of entryHash/entry_hash is required. */
  entryHash?: InputMaybe<Scalars['String']['input']>;
  /** Alias of entryHash, as list output spells it. */
  entry_hash?: InputMaybe<Scalars['String']['input']>;
  sha256sum: Scalars['String']['input'];
};

export type DeleteSourceSliceResponse = {
  __typename?: 'DeleteSourceSliceResponse';
  /** The sha of the commit this write made; absent on a preview or a read. */
  commit?: Maybe<Scalars['String']['output']>;
  dryRun: Scalars['Boolean']['output'];
  entryHash: Scalars['String']['output'];
  errorsAfter: Scalars['Float']['output'];
  errorsBefore: Scalars['Float']['output'];
  message: Scalars['String']['output'];
  newErrors: Array<SliceWriteError>;
  /** Per-file affected text; populated on dry runs only */
  preview: Array<SlicePreviewFile>;
  /** True only when the write adds no bean-check error; gate a preview on this. */
  valid: Scalars['Boolean']['output'];
};

export type DenyCliAuthSessionResponse = {
  __typename?: 'DenyCliAuthSessionResponse';
  success: Scalars['Boolean']['output'];
};

export type DeploymentInfoResponse = {
  __typename?: 'DeploymentInfoResponse';
  /** The OIDC provider's name for the sign-in button, or null when OIDC sign-in is off. */
  oidcProviderName?: Maybe<Scalars['String']['output']>;
  /** True on a deployment its operator runs for their own users (SELF_HOST). The sign-in and sign-up pages read it to drop what only makes sense on the hosted service. */
  selfHost: Scalars['Boolean']['output'];
  /** Whether signUp would be accepted. False only on a self-hosted deployment that already has an account; the sign-up page is not offered then. */
  signUpOpen: Scalars['Boolean']['output'];
};

export type DirectiveTextDiff = {
  __typename?: 'DirectiveTextDiff';
  diff: Scalars['String']['output'];
  path: Scalars['String']['output'];
};

export type DirectiveTextError = {
  __typename?: 'DirectiveTextError';
  /** The engine's stable error code, such as E3001 */
  code?: Maybe<Scalars['String']['output']>;
  message: Scalars['String']['output'];
  source?: Maybe<Scalars['String']['output']>;
};

export type Document = {
  __typename?: 'Document';
  account: Scalars['String']['output'];
  date: Scalars['String']['output'];
  filename: Scalars['String']['output'];
  links?: Maybe<Array<Scalars['String']['output']>>;
  meta?: Maybe<Scalars['JSONObject']['output']>;
  tags?: Maybe<Array<Scalars['String']['output']>>;
};

export type EntriesByType = {
  __typename?: 'EntriesByType';
  number: Scalars['Float']['output'];
  type: Scalars['String']['output'];
};

export type EntryContext = {
  __typename?: 'EntryContext';
  balances_after?: Maybe<Scalars['JSONObject']['output']>;
  balances_before?: Maybe<Scalars['JSONObject']['output']>;
  /** The repository path of the file when this entry is a document the `option "documents"` folder supplied. It has no line in the ledger, so `slice` and `sha256sum` are empty and it can't be edited or deleted as text: updateLedgerEntrySourceSlice and deleteLedgerEntrySourceSlice refuse it. Rename, move or delete the file instead. */
  document_file?: Maybe<Scalars['String']['output']>;
  entry: Scalars['JSONObject']['output'];
  /** The entry hash of the source entry when this entry is a copy a plugin or a pad generated from it (amortize_over, forecast, padding). A copy shares its source's text and checksum, so editing or deleting it changes the source and every other copy. */
  generated_from?: Maybe<Scalars['String']['output']>;
  /** The feed URL when the entry comes from a managed price include; such an entry is read-only. */
  managed_source?: Maybe<Scalars['String']['output']>;
  sha256sum: Scalars['String']['output'];
  slice: Scalars['String']['output'];
};

export type EntryInput = {
  date: Scalars['String']['input'];
  flag: Scalars['String']['input'];
  meta: Scalars['JSONObject']['input'];
  narration: Scalars['String']['input'];
  payee: Scalars['String']['input'];
  postings: Array<PostingInput>;
  type: Scalars['String']['input'];
};

export type EntryMeta = {
  __typename?: 'EntryMeta';
  filename: Scalars['String']['output'];
  lineno: Scalars['Float']['output'];
};

export type EntryPreviewFile = {
  __typename?: 'EntryPreviewFile';
  path: Scalars['String']['output'];
  text: Scalars['String']['output'];
};

export type Event = {
  __typename?: 'Event';
  date: Scalars['String']['output'];
  description: Scalars['String']['output'];
  type: Scalars['String']['output'];
};

export type FavaOptions = {
  __typename?: 'FavaOptions';
  accountJournalIncludeChildren: Scalars['Boolean']['output'];
  autoReload: Scalars['Boolean']['output'];
  collapsePattern: Array<Scalars['String']['output']>;
  conversionCurrencies: Array<Scalars['String']['output']>;
  currencyColumn: Scalars['Int']['output'];
  defaultPage: Scalars['String']['output'];
  fiscalYearEnd: FiscalYearEnd;
  indent: Scalars['Int']['output'];
  invertIncomeLiabilitiesEquity: Scalars['Boolean']['output'];
  language?: Maybe<Scalars['String']['output']>;
  locale?: Maybe<Scalars['String']['output']>;
  showAccountsWithZeroBalance: Scalars['Boolean']['output'];
  showAccountsWithZeroTransactions: Scalars['Boolean']['output'];
  showClosedAccounts: Scalars['Boolean']['output'];
  sidebarShowQueries: Scalars['Int']['output'];
  unrealized: Scalars['String']['output'];
  upcomingEvents: Scalars['Int']['output'];
  uptodateIndicatorGreyLookbackDays: Scalars['Int']['output'];
  useExternalEditor: Scalars['Boolean']['output'];
};

export type FeedItem = {
  __typename?: 'FeedItem';
  author?: Maybe<Scalars['String']['output']>;
  authorAvatar?: Maybe<Scalars['String']['output']>;
  id: Scalars['String']['output'];
  link: Scalars['String']['output'];
  publishedAt: Scalars['DateTimeISO']['output'];
  source: FeedSource;
  summary?: Maybe<Scalars['String']['output']>;
  title: Scalars['String']['output'];
};

export type FeedResponse = {
  __typename?: 'FeedResponse';
  hasMore: Scalars['Boolean']['output'];
  items: Array<FeedItem>;
  total: Scalars['Float']['output'];
};

/** Source type of the feed item */
export enum FeedSource {
  Blog = 'BLOG',
  Changelog = 'CHANGELOG',
  LedgerRss = 'LEDGER_RSS'
}

export type FileChangeInput = {
  content: Scalars['String']['input'];
  path: Scalars['String']['input'];
};

export type FileParseResult = {
  __typename?: 'FileParseResult';
  rows: Array<ParsedRow>;
};

export type FiscalYearEnd = {
  __typename?: 'FiscalYearEnd';
  day: Scalars['Int']['output'];
  month: Scalars['Int']['output'];
};

export type FollowUserResponse = {
  __typename?: 'FollowUserResponse';
  isFollowing?: Maybe<Scalars['Boolean']['output']>;
  message?: Maybe<Scalars['String']['output']>;
  success: Scalars['Boolean']['output'];
};

export type GainsData = {
  __typename?: 'GainsData';
  /** Sales of a lot dated after them, which only a hand edit writes: each one's row has no holding period (heldDays and longHeld null) and its gain totals under holding_unknown, never a negative hold. Correct the lot's date where the lot was acquired. */
  lotsDatedAfterSale: Array<GainsLotDatedAfterSale>;
  rows: Array<GainsRow>;
  totals: Scalars['JSONObject']['output'];
  /** Lot reductions without a price that the same transaction does not offset. A split or an own-account transfer takes the same commodity back in, and a ticker change or a stock-for-stock merger holds only lots at cost, so neither is listed. Any other one, such as a sale to cash or a merger paid partly in cash, has a leg outside the lots and may be a sale the rows and totals leave out because no proceeds were stated. Adding @ PRICE to the posting reports one as a sale. */
  unpricedReductions: Array<GainsUnpricedReduction>;
};

export type GainsLotDatedAfterSale = {
  __typename?: 'GainsLotDatedAfterSale';
  account: Scalars['String']['output'];
  /** The lot's date, which is after the sale. */
  acquired: Scalars['String']['output'];
  commodity: Scalars['String']['output'];
  date: Scalars['String']['output'];
  /** The sale's entry hash; getEntryContext returns its file, line and text. */
  entryHash: Scalars['String']['output'];
  /** The lot's label ({100 USD, "grant-1"}), null without one; it tells apart lots with the same cost and date, such as two grants vested on one day. */
  label?: Maybe<Scalars['String']['output']>;
};

export type GainsRow = {
  __typename?: 'GainsRow';
  account: Scalars['String']['output'];
  acquired?: Maybe<Scalars['String']['output']>;
  basis: HoldingsMoney;
  commodity: Scalars['String']['output'];
  gain: HoldingsMoney;
  heldDays?: Maybe<Scalars['Float']['output']>;
  /** The lot's label ({100 USD, "grant-1"}), null without one; it tells apart lots with the same cost and date, such as two grants vested on one day. */
  label?: Maybe<Scalars['String']['output']>;
  longHeld?: Maybe<Scalars['Boolean']['output']>;
  proceeds: HoldingsMoney;
  quantity: HoldingsMoney;
  sold: Scalars['String']['output'];
};

export type GainsUnpricedReduction = {
  __typename?: 'GainsUnpricedReduction';
  account: Scalars['String']['output'];
  acquired?: Maybe<Scalars['String']['output']>;
  commodity: Scalars['String']['output'];
  /** The lot's booked cost per unit. */
  cost: HoldingsMoney;
  date: Scalars['String']['output'];
  /** The reducing transaction's entry hash; getEntryContext returns its file, line and text. */
  entryHash: Scalars['String']['output'];
  /** The lot's label ({100 USD, "grant-1"}), null without one; it tells apart lots with the same cost and date, such as two grants vested on one day. */
  label?: Maybe<Scalars['String']['output']>;
  quantity: HoldingsMoney;
};

export type GetCliAuthRequestResponse = {
  __typename?: 'GetCliAuthRequestResponse';
  client: CliAuthClientInfoType;
  expiresAt: Scalars['String']['output'];
  requestedAt: Scalars['String']['output'];
  status: CliAuthStatus;
};

export type GetCliAuthSessionResponse = {
  __typename?: 'GetCliAuthSessionResponse';
  status: CliAuthStatus;
};

export type HoldingsData = {
  __typename?: 'HoldingsData';
  asOf: Scalars['String']['output'];
  /** False when a group's cost basis is unknown; totals.cost_basis then leaves it out */
  costBasisComplete: Scalars['Boolean']['output'];
  groupBy: Scalars['String']['output'];
  groups: Array<HoldingsGroup>;
  missingPriceSummary: Array<Scalars['String']['output']>;
  missingPrices: Array<MissingPriceLeg>;
  totals: Scalars['JSONObject']['output'];
  valuation: Scalars['String']['output'];
};

export type HoldingsGroup = {
  __typename?: 'HoldingsGroup';
  account?: Maybe<Scalars['String']['output']>;
  accounts?: Maybe<Array<Scalars['String']['output']>>;
  averageCost?: Maybe<HoldingsMoney>;
  commodity: Scalars['String']['output'];
  costBasis?: Maybe<HoldingsMoney>;
  marketValue: HoldingsMoney;
  price?: Maybe<HoldingsMoney>;
  units: HoldingsMoney;
};

export type HoldingsMoney = {
  __typename?: 'HoldingsMoney';
  currency: Scalars['String']['output'];
  number: Scalars['String']['output'];
};

export type HomeChartsResponse = {
  __typename?: 'HomeChartsResponse';
  data: Array<LabeledChartItem>;
  success: Scalars['Boolean']['output'];
};

export type IncomeStatementData = {
  __typename?: 'IncomeStatementData';
  expensesData: Array<DateAndBalanceWithAccountBalance>;
  expensesHierarchyData: SerializableTreeNode;
  incomeData: Array<DateAndBalanceWithAccountBalance>;
  incomeHierarchyData: SerializableTreeNode;
  netProfitData: Array<DateAndBalance>;
  /** Posted accounts omitted because they sit outside the entry file's roots. */
  unrootedAccounts?: Maybe<Array<Scalars['String']['output']>>;
};

export type InsertReceiptResult = {
  __typename?: 'InsertReceiptResult';
  /** The sha of the commit this write made; absent on a preview or a read. */
  commit?: Maybe<Scalars['String']['output']>;
  /** The hash each committed entry now carries, in request order, for getLedgerEntryContext and the source-slice update and delete; empty when it could not be resolved after the commit */
  entryHashes: Array<Scalars['String']['output']>;
  success: Scalars['Boolean']['output'];
};

export type InsertReceiptTransactionInput = {
  date: Scalars['String']['input'];
  description: Scalars['String']['input'];
  documentAccount: Scalars['String']['input'];
  payee: Scalars['String']['input'];
  postings: Array<ReceiptPostingInput>;
};

export type IntervalTotalItem = {
  __typename?: 'IntervalTotalItem';
  accountBalances: Scalars['JSONObject']['output'];
  balance: Scalars['JSONObject']['output'];
  date: Scalars['String']['output'];
  /** Days a currency conversion left an amount in this row unconverted before its pair's first price. Absent when there are none; a pair with no price at any date is not listed. */
  missingPriceDates?: Maybe<Array<MissingPriceDate>>;
};

export type IntrospectionType = {
  __typename?: 'IntrospectionType';
  /** Whether the credential is usable right now. False covers expired, malformed, revoked, never-issued, and belonging to another user — deliberately indistinguishable, and the only field set when false. */
  active: Scalars['Boolean']['output'];
  /** For an OAuth access token, the one resource that accepts it: `{issuer}/v1` for REST and GraphQL, or `{issuer}/api-gateway/mcp` for the MCP endpoint. Absent for API keys and session tokens. */
  aud?: Maybe<Scalars['String']['output']>;
  /** `interactive`, `delegated`, or `workload` */
  bio_assurance?: Maybe<Scalars['String']['output']>;
  /** `session`, `oauth`, or `apikey` */
  bio_credential_kind?: Maybe<Scalars['String']['output']>;
  /** The one ledger this credential may touch, if it is confined */
  bio_ledger_scope?: Maybe<Scalars['String']['output']>;
  client_id?: Maybe<Scalars['String']['output']>;
  exp?: Maybe<Scalars['Float']['output']>;
  iat?: Maybe<Scalars['Float']['output']>;
  jti?: Maybe<Scalars['String']['output']>;
  /** Effective capability in the ledger scope vocabulary, space-delimited — not the raw grant. A session token is not scope-constrained and reports all three. */
  scope?: Maybe<Scalars['String']['output']>;
  sub?: Maybe<Scalars['String']['output']>;
};

export type JournalEntriesResponse = {
  __typename?: 'JournalEntriesResponse';
  data: Array<JournalEntry>;
  /** Pagination information */
  pageInfo?: Maybe<PageInfo>;
  success: Scalars['Boolean']['output'];
};

export type JournalEntry = {
  __typename?: 'JournalEntry';
  account?: Maybe<Scalars['String']['output']>;
  /** Amount for balance entries */
  amount?: Maybe<PostingUnits>;
  booking?: Maybe<Scalars['String']['output']>;
  comment?: Maybe<Scalars['String']['output']>;
  currencies?: Maybe<Array<Scalars['String']['output']>>;
  date: Scalars['String']['output'];
  entry_hash?: Maybe<Scalars['String']['output']>;
  entry_type?: Maybe<Scalars['String']['output']>;
  error?: Maybe<Scalars['String']['output']>;
  error_message?: Maybe<Scalars['String']['output']>;
  filename?: Maybe<Scalars['String']['output']>;
  flag?: Maybe<Scalars['String']['output']>;
  links?: Maybe<Array<Maybe<Scalars['String']['output']>>>;
  meta?: Maybe<EntryMeta>;
  narration?: Maybe<Scalars['String']['output']>;
  /** Net amount for the transaction */
  netAmount?: Maybe<Scalars['Float']['output']>;
  payee?: Maybe<Scalars['String']['output']>;
  postings?: Maybe<Array<JournalEntryPosting>>;
  /** Primary account for display */
  primaryAccount?: Maybe<Scalars['String']['output']>;
  /** Combined searchable text */
  searchableText?: Maybe<Scalars['String']['output']>;
  tags?: Maybe<Array<Maybe<Scalars['String']['output']>>>;
  /** Entry type (Transaction, Balance, Open, etc.) */
  type?: Maybe<Scalars['String']['output']>;
};

export type JournalEntryPosting = {
  __typename?: 'JournalEntryPosting';
  account: Scalars['String']['output'];
  amount?: Maybe<Scalars['String']['output']>;
  cost?: Maybe<Scalars['String']['output']>;
  flag?: Maybe<Scalars['String']['output']>;
  meta?: Maybe<PostingMeta>;
  price?: Maybe<Scalars['String']['output']>;
  units?: Maybe<PostingUnits>;
};

export type JournalQueryInput = {
  account?: InputMaybe<Scalars['String']['input']>;
  /** Custom-directive subtype filter: narrows custom directives only — other families pass through. Combine with directiveTypes to restrict the families returned. */
  customSubtypes?: InputMaybe<Array<Scalars['String']['input']>>;
  /** Directive kinds to include, e.g. ["Transaction"]: any of Transaction, Balance, Commodity, Close, Custom, Document, Event, Note, Open, Pad, Price, Query, in any case. Omitted, every kind is returned. */
  directiveTypes?: InputMaybe<Array<Scalars['String']['input']>>;
  /** Document subtype filter: narrows documents only — other directive families pass through. Combine with directiveTypes to restrict the families returned. */
  documentSubtypes?: InputMaybe<Array<Scalars['String']['input']>>;
  /** Fava filter. `#tag`/`^link` match exactly. Words match transaction narration/payee or note comments. `field:value` searches `account` (including postings), `tag`, `link`, `payee`, `narration`, `date`, `filename`, `lineno`, or entry metadata. Source filenames are ledger-relative. Line numbers start at 1 and match as text. Words and values are case-insensitive regular expressions that match a substring, and a backslash makes `. * + ? ( ) [ ] { } | ^ $ \` literal (`payee:"SQ \*COFFEE"`). Use `^…$` to match the whole text. `field>100` compares amounts and `>100` posting units by magnitude. `<0` matches nothing. `any(...)`/`all(...)` test postings (`any(lineno:"^12")`). Put tags, links and words outside (`#trip any(account:Food)`). `-` negates, `,` is OR, spaces are AND, parentheses group. Quote values starting with a digit or containing anything beyond letters, digits, `_` and `-` (`account:"Assets:Bank"`, `"AT&T"`, `date:"2026"`). Use a quote mark the value does not contain. */
  filter?: InputMaybe<Scalars['String']['input']>;
  /** Attach each entry's source as {path, lineno, text, sha256sum}: the text and checksum entry context returns, ready for the entry-source update and deletes. null where an entry has no editable source (a plugin's or a pad's copy, a managed price line). At most 200 entries per page with it. */
  includeSource?: InputMaybe<Scalars['Boolean']['input']>;
  /** Alias of includeSource, as REST and MCP spell it. */
  include_source?: InputMaybe<Scalars['Boolean']['input']>;
  limit?: InputMaybe<Scalars['Float']['input']>;
  offset?: InputMaybe<Scalars['Float']['input']>;
  /** Fava time expression, e.g. 2026-08. Pre-window `open` directives are preserved as context and counted in total. Relative words (day, week, month, quarter, year, fiscal_year, fiscal_quarter, alone or with +N/-N as in month-1) resolve against the server's date in UTC, which is the user's tomorrow in an evening west of UTC and their yesterday in a morning east of it. For the user's own period, pass explicit dates: 2026-12, 2026-12-04, 2026-11-01 - 2026-11-30. */
  time?: InputMaybe<Scalars['String']['input']>;
  /** Transaction flag filter: narrows transactions only — other directive families pass through. Combine with directiveTypes to restrict the families returned. */
  transactionSubtypes?: InputMaybe<Array<Scalars['String']['input']>>;
};

export type JournalResponse = {
  __typename?: 'JournalResponse';
  data: Array<Scalars['JSONObject']['output']>;
  is_empty: Scalars['Boolean']['output'];
  total: Scalars['Float']['output'];
};

export type LabeledChartItem = {
  __typename?: 'LabeledChartItem';
  data: Array<ChartItemV2>;
  label: Scalars['String']['output'];
  type: Scalars['String']['output'];
};

export type LabeledHierarchyItem = {
  __typename?: 'LabeledHierarchyItem';
  data: AccountBalance;
  label: Scalars['String']['output'];
  type: Scalars['String']['output'];
};

export type Ledger = {
  __typename?: 'Ledger';
  /** Get the filter options (attributes) of a ledger */
  attributes: LedgerAttributes;
  /** Get the beancount.io-specific options of a ledger */
  bcioOptions: BcioOptions;
  createdAt: Scalars['String']['output'];
  description?: Maybe<Scalars['String']['output']>;
  /** True when this is an updateLedger preview: the checks ran and nothing was committed. Reads and creates omit it. */
  dryRun?: Maybe<Scalars['Boolean']['output']>;
  empty: Scalars['Boolean']['output'];
  /** Get the fava options of a ledger */
  favaOptions: FavaOptions;
  fullName: Scalars['String']['output'];
  httpUrl: Scalars['String']['output'];
  id: Scalars['String']['output'];
  isStarred?: Maybe<Scalars['Boolean']['output']>;
  name: Scalars['String']['output'];
  /** Get the beancount options of a ledger */
  options: LedgerOptions;
  permissions?: Maybe<Permission>;
  /** The rendered current→new diff; present only on updateLedger previews. */
  preview?: Maybe<LedgerUpdatePreview>;
  private: Scalars['Boolean']['output'];
  /** The ledger's Git repository storage in KiB (1 KiB = 1024 bytes), whole history included, as the Git server reports it. Not the size the ledger's size limit measures: its size read returns that as `bytes`, the uncompressed bytes of the files in its main tree. */
  size: Scalars['Float']['output'];
  /** SSH clone address. Null when this deployment serves no Git over SSH. */
  sshUrl?: Maybe<Scalars['String']['output']>;
  updatedAt: Scalars['String']['output'];
};

export type LedgerAccountItem = {
  __typename?: 'LedgerAccountItem';
  account: Scalars['String']['output'];
  balance?: Maybe<Scalars['JSONObject']['output']>;
  closeEntryHash?: Maybe<Scalars['String']['output']>;
  closedAt?: Maybe<Scalars['String']['output']>;
  /** The currencies the account's open directive allows, in its order; empty when the directive names none, and the account takes any currency. */
  currencies: Array<Scalars['String']['output']>;
  /** Postings on this account — not a directive count */
  entryCount: Scalars['Float']['output'];
  entryHash: Scalars['String']['output'];
  /** Metadata declared on the account's open directive */
  meta?: Maybe<Scalars['JSONObject']['output']>;
  openedAt: Scalars['String']['output'];
  /** Loaded directives naming this account, excluding its open and close. Null when the ledger service cannot supply the count. */
  referenceCount?: Maybe<Scalars['Float']['output']>;
};

export type LedgerAmountInput = {
  currency: Scalars['String']['input'];
  number: Scalars['String']['input'];
};

export type LedgerAssetDownloadUrlResult = {
  __typename?: 'LedgerAssetDownloadUrlResult';
  downloadUrl: Scalars['String']['output'];
};

export type LedgerAttributes = {
  __typename?: 'LedgerAttributes';
  accounts: Array<Scalars['String']['output']>;
  currencies: Array<Scalars['String']['output']>;
  links: Array<Scalars['String']['output']>;
  payees: Array<Scalars['String']['output']>;
  tags: Array<Scalars['String']['output']>;
  years: Array<Scalars['String']['output']>;
};

export type LedgerBalanceInput = {
  account: Scalars['String']['input'];
  amount: LedgerAmountInput;
  date: Scalars['String']['input'];
  /** Metadata written beneath the directive; every value is a string, written quoted as given */
  meta?: InputMaybe<Scalars['JSONObject']['input']>;
  /** Explicit balance tolerance as a plain decimal */
  tolerance?: InputMaybe<Scalars['String']['input']>;
};

export type LedgerBudgetInput = {
  account: Scalars['String']['input'];
  amount: LedgerAmountInput;
  date: Scalars['String']['input'];
  interval: BudgetInterval;
};

export type LedgerCloseInput = {
  account: Scalars['String']['input'];
  date: Scalars['String']['input'];
  /** Metadata written beneath the directive; every value is a string, written quoted as given */
  meta?: InputMaybe<Scalars['JSONObject']['input']>;
};

export type LedgerCollaborator = {
  __typename?: 'LedgerCollaborator';
  permission?: Maybe<Scalars['String']['output']>;
  roleName?: Maybe<Scalars['String']['output']>;
  user?: Maybe<User>;
};

export type LedgerCommit = {
  __typename?: 'LedgerCommit';
  author?: Maybe<LedgerCommitUser>;
  committer?: Maybe<LedgerCommitUser>;
  created?: Maybe<Scalars['String']['output']>;
  message?: Maybe<Scalars['String']['output']>;
  sha: Scalars['String']['output'];
};

export type LedgerCommitUser = {
  __typename?: 'LedgerCommitUser';
  email?: Maybe<Scalars['String']['output']>;
  fullName?: Maybe<Scalars['String']['output']>;
  login?: Maybe<Scalars['String']['output']>;
};

export type LedgerCommodityInput = {
  currency: Scalars['String']['input'];
  date: Scalars['String']['input'];
  /** Metadata written beneath the directive; every value is a string, written quoted as given */
  meta?: InputMaybe<Scalars['JSONObject']['input']>;
};

export type LedgerCostInput = {
  currency: Scalars['String']['input'];
  date?: InputMaybe<Scalars['String']['input']>;
  label?: InputMaybe<Scalars['String']['input']>;
  number: Scalars['String']['input'];
};

export type LedgerDeletePreview = {
  __typename?: 'LedgerDeletePreview';
  description?: Maybe<Scalars['String']['output']>;
  empty: Scalars['Boolean']['output'];
  ledgerId: Scalars['String']['output'];
  name: Scalars['String']['output'];
  private: Scalars['Boolean']['output'];
  /** The ledger's Git repository storage in KiB (1 KiB = 1024 bytes), whole history included, as the Git server reports it. Not the size the ledger's size limit measures: its size read returns that as `bytes`, the uncompressed bytes of the files in its main tree. */
  size: Scalars['Float']['output'];
  warnings: Array<Scalars['String']['output']>;
};

export type LedgerDocumentInput = {
  account: Scalars['String']['input'];
  date: Scalars['String']['input'];
  filename: Scalars['String']['input'];
  links?: InputMaybe<Array<Scalars['String']['input']>>;
  /** Metadata written beneath the directive; every value is a string, written quoted as given */
  meta?: InputMaybe<Scalars['JSONObject']['input']>;
  tags?: InputMaybe<Array<Scalars['String']['input']>>;
};

/** Discriminator selecting which entry payload to add. custom, query, option, and plugin are deliberately excluded — add them as raw text via file writes */
export enum LedgerEntryType {
  Balance = 'BALANCE',
  Budget = 'BUDGET',
  Close = 'CLOSE',
  Commodity = 'COMMODITY',
  Document = 'DOCUMENT',
  Event = 'EVENT',
  Note = 'NOTE',
  Open = 'OPEN',
  Pad = 'PAD',
  Price = 'PRICE',
  Transaction = 'TRANSACTION'
}

export type LedgerEventInput = {
  date: Scalars['String']['input'];
  description: Scalars['String']['input'];
  /** Metadata written beneath the directive; every value is a string, written quoted as given */
  meta?: InputMaybe<Scalars['JSONObject']['input']>;
  type: Scalars['String']['input'];
};

export type LedgerFileContent = {
  __typename?: 'LedgerFileContent';
  /** The sha of the commit this write made; absent on a preview or a read. */
  commit?: Maybe<Scalars['String']['output']>;
  content?: Maybe<Scalars['String']['output']>;
  encoding?: Maybe<Scalars['String']['output']>;
  lastAuthorDate?: Maybe<Scalars['String']['output']>;
  lastCommitSha?: Maybe<Scalars['String']['output']>;
  lastCommitterDate?: Maybe<Scalars['String']['output']>;
  name: Scalars['String']['output'];
  /** On a create or update: ledger files the write made that no loaded file includes. Their entries don't count and bean-check did not read them. */
  notLoaded?: Maybe<Array<Scalars['String']['output']>>;
  path: Scalars['String']['output'];
  sha: Scalars['String']['output'];
  size: Scalars['Float']['output'];
  type: Scalars['String']['output'];
};

export type LedgerMeta = {
  __typename?: 'LedgerMeta';
  accounts: Array<Scalars['String']['output']>;
  currencies: Array<Scalars['String']['output']>;
  errors: Scalars['Float']['output'];
  options: Options;
};

export type LedgerMetaResponse = {
  __typename?: 'LedgerMetaResponse';
  data: LedgerMeta;
  success: Scalars['Boolean']['output'];
};

export type LedgerNoteInput = {
  account: Scalars['String']['input'];
  content: Scalars['String']['input'];
  date: Scalars['String']['input'];
  /** Metadata written beneath the directive; every value is a string, written quoted as given */
  meta?: InputMaybe<Scalars['JSONObject']['input']>;
};

export type LedgerOpenInput = {
  account: Scalars['String']['input'];
  /** Booking method for the account: STRICT, STRICT_WITH_SIZE, NONE, FIFO, LIFO or HIFO. AVERAGE is refused: beancount cannot reduce a position booked that way */
  booking?: InputMaybe<BookingMethod>;
  /** Valid currencies for the account; omit for a bare open line */
  currencies?: InputMaybe<Array<Scalars['String']['input']>>;
  date: Scalars['String']['input'];
  /** Metadata written beneath the directive; every value is a string, written quoted as given */
  meta?: InputMaybe<Scalars['JSONObject']['input']>;
};

/** Whether an account's opening balance is unknown, zero, or known */
export enum LedgerOpeningState {
  Known = 'KNOWN',
  Unknown = 'UNKNOWN',
  Zero = 'ZERO'
}

export type LedgerOptions = {
  __typename?: 'LedgerOptions';
  accountCurrentConversions: Scalars['String']['output'];
  accountCurrentEarnings: Scalars['String']['output'];
  nameAssets: Scalars['String']['output'];
  nameEquity: Scalars['String']['output'];
  nameExpenses: Scalars['String']['output'];
  nameIncome: Scalars['String']['output'];
  nameLiabilities: Scalars['String']['output'];
  operatingCurrency: Array<Scalars['String']['output']>;
  renderCommas: Scalars['Boolean']['output'];
  title: Scalars['String']['output'];
};

export type LedgerOverview = {
  __typename?: 'LedgerOverview';
  assetsData: Array<DateAndBalance>;
  assetsHierarchyData: SerializableTreeNode;
  expensesData: Array<DateAndBalance>;
  expensesHierarchyData: SerializableTreeNode;
  expensesIntervalData: Array<DateAndBalanceWithAccountBalance>;
  incomeData: Array<DateAndBalance>;
  incomeHierarchyData: SerializableTreeNode;
  incomeIntervalData: Array<DateAndBalanceWithAccountBalance>;
  liabilitiesData: Array<DateAndBalance>;
  liabilitiesHierarchyData: SerializableTreeNode;
  netWorthData: Array<DateAndBalance>;
};

export type LedgerPadInput = {
  account: Scalars['String']['input'];
  date: Scalars['String']['input'];
  /** Metadata written beneath the directive; every value is a string, written quoted as given */
  meta?: InputMaybe<Scalars['JSONObject']['input']>;
  /** Account to pad from */
  sourceAccount?: InputMaybe<Scalars['String']['input']>;
  /** Alias of sourceAccount. One of the two is required. */
  source_account?: InputMaybe<Scalars['String']['input']>;
};

export type LedgerPostingInput = {
  account: Scalars['String']['input'];
  /** Lot basis `{number currency [, date] [, label]}`; needs units like price */
  cost?: InputMaybe<LedgerCostInput>;
  flag?: InputMaybe<Scalars['String']['input']>;
  /** Refused: beancount postings have no link slot; put links on the transaction instead */
  links?: InputMaybe<Array<Scalars['String']['input']>>;
  /** Posting metadata, written beneath the posting */
  meta?: InputMaybe<Scalars['JSONObject']['input']>;
  /** Per-unit price (`@` annotation); exclusive with the total price */
  price?: InputMaybe<LedgerAmountInput>;
  /** Refused: beancount postings have no tag slot; put tags on the transaction instead */
  tags?: InputMaybe<Array<Scalars['String']['input']>>;
  /** Total price (`@@`); exclusive with the per-unit price */
  totalPrice?: InputMaybe<LedgerAmountInput>;
  /** Alias of totalPrice. */
  total_price?: InputMaybe<LedgerAmountInput>;
  /** Posting amount; omit on at most one posting per transaction to elide it */
  units?: InputMaybe<LedgerAmountInput>;
};

export type LedgerPriceInput = {
  amount: LedgerAmountInput;
  currency: Scalars['String']['input'];
  date: Scalars['String']['input'];
  /** Metadata written beneath the directive; every value is a string, written quoted as given */
  meta?: InputMaybe<Scalars['JSONObject']['input']>;
};

export type LedgerSetupAccountInput = {
  /** Required with openingState known, refused otherwise: the account's own opening posting; unsigned on a liability means owed. Its balance assertion on historyStart counts the accounts under it, so a parent asserts its amount plus theirs. */
  amount?: InputMaybe<Scalars['String']['input']>;
  currency?: InputMaybe<Scalars['String']['input']>;
  name: Scalars['String']['input'];
  openingState?: InputMaybe<LedgerOpeningState>;
};

export type LedgerSetupInput = {
  accounts?: InputMaybe<Array<LedgerSetupAccountInput>>;
  /** Per optional question: enabled, declined, or deferred, keyed by question id. */
  capabilities?: InputMaybe<Scalars['JSONObject']['input']>;
  /** First day of the books, YYYY-MM-DD: every account opens on it. Omitted, it is the server's UTC date, which can be the user's tomorrow, so an entry dated their today fails as using an inactive account. Pass the user's local date. */
  historyStart?: InputMaybe<Scalars['String']['input']>;
  /** Account groups added to a PERSONAL ledger, each at most once. Refused with any other preset. */
  modules?: InputMaybe<Array<LedgerSetupModuleInput>>;
  operatingCurrency?: InputMaybe<Scalars['String']['input']>;
  preset: LedgerSetupPreset;
  title?: InputMaybe<Scalars['String']['input']>;
};

/** Versioned personal-only account group from the setup catalog (ADR026 personal modules) */
export enum LedgerSetupModule {
  Investments = 'INVESTMENTS',
  RentalProperty = 'RENTAL_PROPERTY',
  SideBusiness = 'SIDE_BUSINESS'
}

export type LedgerSetupModuleInput = {
  id: LedgerSetupModule;
  /** rental-property@1 only: the property's ASCII account component, default Property1. */
  propertyName?: InputMaybe<Scalars['String']['input']>;
};

/** Versioned starter preset from the setup catalog (ADR026) */
export enum LedgerSetupPreset {
  Blank = 'BLANK',
  Business = 'BUSINESS',
  Community = 'COMMUNITY',
  Freelance = 'FREELANCE',
  Personal = 'PERSONAL',
  Portfolio = 'PORTFOLIO',
  Rental = 'RENTAL',
  SharedExpenses = 'SHARED_EXPENSES'
}

export type LedgerSetupPreview = {
  __typename?: 'LedgerSetupPreview';
  accounts: Array<Scalars['String']['output']>;
  files: Scalars['JSONObject']['output'];
  historyStart: Scalars['String']['output'];
  operatingCurrency: Scalars['String']['output'];
  preset: Scalars['String']['output'];
  /** bean-check's verdict on the files; creation refuses on errors. */
  validation: LedgerSetupValidation;
};

export type LedgerSetupValidation = {
  __typename?: 'LedgerSetupValidation';
  errors: Array<LedgerSetupValidationError>;
  ok: Scalars['Boolean']['output'];
};

export type LedgerSetupValidationError = {
  __typename?: 'LedgerSetupValidationError';
  message: Scalars['String']['output'];
  source?: Maybe<Scalars['String']['output']>;
};

/** A ledger's size against its owner's size limit. Each field is null when it cannot be known right now, and the limit is null to a caller who cannot write to the ledger. */
export type LedgerSize = {
  __typename?: 'LedgerSize';
  /** Uncompressed bytes of every file in the ledger's main tree, ledger files and attached documents alike: what the size limit measures. */
  bytes?: Maybe<Scalars['Float']['output']>;
  /** The ledger owner's plan limit in KB (1 MB = 1024 KB); -1 means unlimited. Null to a caller who cannot write to the ledger, since the limit names the owner's plan. */
  maxRepoSizeKb?: Maybe<Scalars['Float']['output']>;
  /** The commit measured. */
  sha?: Maybe<Scalars['String']['output']>;
};

/** Template used to populate a newly created ledger */
export enum LedgerTemplate {
  Sample = 'SAMPLE',
  Starter = 'STARTER'
}

export type LedgerTransactionInput = {
  date: Scalars['String']['input'];
  flag: Scalars['String']['input'];
  links?: InputMaybe<Array<Scalars['String']['input']>>;
  /** Metadata written beneath the directive; every value is a string, written quoted as given */
  meta?: InputMaybe<Scalars['JSONObject']['input']>;
  narration?: InputMaybe<Scalars['String']['input']>;
  payee?: InputMaybe<Scalars['String']['input']>;
  postings: Array<LedgerPostingInput>;
  tags?: InputMaybe<Array<Scalars['String']['input']>>;
};

export type LedgerUpdateBooleanChange = {
  __typename?: 'LedgerUpdateBooleanChange';
  from: Scalars['Boolean']['output'];
  to: Scalars['Boolean']['output'];
};

export type LedgerUpdateNullableStringChange = {
  __typename?: 'LedgerUpdateNullableStringChange';
  from?: Maybe<Scalars['String']['output']>;
  to: Scalars['String']['output'];
};

export type LedgerUpdatePreview = {
  __typename?: 'LedgerUpdatePreview';
  description?: Maybe<LedgerUpdateNullableStringChange>;
  name?: Maybe<LedgerUpdateStringChange>;
  /** Current and new visibility, when changing it. */
  private?: Maybe<LedgerUpdateBooleanChange>;
  warnings: Array<Scalars['String']['output']>;
};

export type LedgerUpdateStringChange = {
  __typename?: 'LedgerUpdateStringChange';
  from: Scalars['String']['output'];
  to: Scalars['String']['output'];
};

export type LogoutResponse = {
  __typename?: 'LogoutResponse';
  success: Scalars['Boolean']['output'];
};

/** One include line that names a managed price URL. */
export type ManagedPriceInclude = {
  __typename?: 'ManagedPriceInclude';
  file: Scalars['String']['output'];
  line: Scalars['Int']['output'];
  /** The include target as written. */
  target: Scalars['String']['output'];
};

/** Status of one managed price include (ADR 015). `freshness` is `recent` while the feed's newest price is at most seven days old, `stale` beyond it, and `unavailable` when no revision has validated. */
export type ManagedPriceSource = {
  __typename?: 'ManagedPriceSource';
  alias: Scalars['String']['output'];
  commodity?: Maybe<Scalars['String']['output']>;
  error?: Maybe<Scalars['String']['output']>;
  etag?: Maybe<Scalars['String']['output']>;
  fetchedAt?: Maybe<Scalars['String']['output']>;
  freshness: Scalars['String']['output'];
  includedFrom: Array<ManagedPriceInclude>;
  /** ISO date of the feed's newest price; `freshness` is judged by it. */
  latestPriceDate?: Maybe<Scalars['String']['output']>;
  nextRefreshAt?: Maybe<Scalars['String']['output']>;
  observedAt?: Maybe<Scalars['String']['output']>;
  quote?: Maybe<Scalars['String']['output']>;
  revision?: Maybe<Scalars['String']['output']>;
  shadowedCount: Scalars['Int']['output'];
  source?: Maybe<Scalars['String']['output']>;
  url: Scalars['String']['output'];
};

export type MintedApiKeyType = {
  __typename?: 'MintedApiKeyType';
  key: ApiKeyType;
  /** The key itself. Returned by this mutation and never retrievable again. */
  plaintext: Scalars['String']['output'];
};

export type MissingPriceDate = {
  __typename?: 'MissingPriceDate';
  /** The day the amount was valued on: an income or expenses posting's own date, or the row's end for a balance */
  date: Scalars['String']['output'];
  /** The first day the ledger has a `from` price in `to` */
  firstPriceDate: Scalars['String']['output'];
  /** The currency the amount stayed in */
  from: Scalars['String']['output'];
  /** The conversion currency it was not valued in */
  to: Scalars['String']['output'];
};

export type MissingPriceLeg = {
  __typename?: 'MissingPriceLeg';
  from: Scalars['String']['output'];
  to: Scalars['String']['output'];
};

export type MoveEntrySourcesInput = {
  /** Move the entries even when that would add bean-check errors (VALIDATION_FAILED), instead of refusing */
  allowInvalid?: InputMaybe<Scalars['Boolean']['input']>;
  /** Alias of allowInvalid. */
  allow_invalid?: InputMaybe<Scalars['Boolean']['input']>;
  /** Run every check and return the preview without committing */
  dryRun?: InputMaybe<Scalars['Boolean']['input']>;
  /** Alias of dryRun, as MCP spells it. */
  dry_run?: InputMaybe<Scalars['Boolean']['input']>;
  entries: Array<DeleteMultiSourceSliceItemInput>;
  /** A file the ledger loads that gains include "<toPath>" (relative to it) when toPath is not loaded yet. Without it, an unloaded toPath is refused. */
  includeFrom?: InputMaybe<Scalars['String']['input']>;
  /** Repository path of the .bean or .beancount file the entries move into; created when absent. */
  toPath: Scalars['String']['input'];
};

export type MoveEntrySourcesResponse = {
  __typename?: 'MoveEntrySourcesResponse';
  /** The sha of the commit this write made; absent on a preview or a read. */
  commit?: Maybe<Scalars['String']['output']>;
  dryRun: Scalars['Boolean']['output'];
  errorsAfter: Scalars['Float']['output'];
  errorsBefore: Scalars['Float']['output'];
  /** Whether includeFrom gained toPath's include line (on a preview, would gain it) */
  includeAdded: Scalars['Boolean']['output'];
  message: Scalars['String']['output'];
  /** The moved entries' hashes, each once, in ledger order */
  movedHashes: Array<Scalars['String']['output']>;
  newErrors: Array<SliceWriteError>;
  /** Each moved entry's text as toPath receives it, with the file it leaves */
  preview: Array<SlicePreviewFile>;
  toPath: Scalars['String']['output'];
  /** True only when the write adds no bean-check error; gate a preview on this. */
  valid: Scalars['Boolean']['output'];
};

export type Mutation = {
  __typename?: 'Mutation';
  addEntries: AddEntryResponse;
  addOrUpdateLedgerCollaborator: AddCollaboratorResponse;
  /** Append Beancount directive text to a ledger, routed by type and date and inserted in date order */
  appendLedgerText: AppendDirectiveTextResponse;
  approvePullRequest: PullRequestResult;
  /** Add one or more entries to a specific ledger (atomic) */
  bulkEntries: AddLedgerEntryResponse;
  /** Cancels the plan change scheduled for the end of the paid period; the current plan continues unchanged. Requires a full signed-in session. */
  cancelScheduledPlanChange: SubscriptionActionResult;
  /** Schedules your subscription to cancel. Requires a full signed-in session. */
  cancelSubscription: SubscriptionActionResult;
  /** Applies an upgrade or a switch to yearly at the previewed proration time, and schedules a downgrade or a switch to monthly for the end of the paid period. Requires a full signed-in session. */
  changePlan: PlanChangeResult;
  /** Authorize the pending CLI session a user code names. Issues a JWT for the CLI and stores it for the matching device code to collect. */
  confirmCliAuthSession: ConfirmCliAuthSessionResponse;
  /** Verifies a store purchase with the store and records it for your account, which then has its plan. Also restores purchases and claims one made before sign-in. A purchase that belongs to another account is refused with a CONFLICT naming that account's masked email. Requires a full signed-in session or the Beancount app. */
  confirmStorePurchase: StorePurchase;
  /** Retrieve and consume the token from an authorized CLI auth session. Single-use, and only redeemable by the device code the session was created with. */
  consumeCliAuthSession: ConsumeCliAuthSessionResponse;
  /** Mint an API key. Requires a paid plan; an API key cannot mint another. */
  createApiKey: MintedApiKeyType;
  /** Initiate a CLI authentication session. Returns the device code the CLI polls with and the user code to display for the person to enter in the browser. */
  createCliAuthSession: CreateCliAuthSessionResponse;
  /** Create a new ledger for the current user. STARTER (the default, including null) contains options and accounts without transactions or opening balances; SAMPLE contains demonstration transactions. currency sets a STARTER ledger's operating currency (default USD). Existing ledgers are unchanged. Refused with FORBIDDEN for a ledger-pinned credential: use a credential without a pin. */
  createLedger: Ledger;
  /** Create a new file in a specific ledger */
  createLedgerFile: LedgerFileContent;
  /** A short-lived URL that links the configured OIDC provider to the signed-in account. Open it in the browser. */
  createOidcLinkUrl: Scalars['String']['output'];
  createOneTimeToken: CreateOneTimeTokenResponse;
  /** Create a Plaid Link token for connecting bank accounts */
  createPlaidLinkToken: PlaidLinkToken;
  /** Create a Plaid Link token in update mode for reauthentication */
  createPlaidUpdateModeLinkToken: PlaidLinkToken;
  /** Create a new public key for the current user */
  createPublicKey: PublicKey;
  createPullRequestFromPatch: PullRequestResult;
  /** Creates a Stripe-hosted customer portal session. Requires a full signed-in session. */
  createStripePortalSession: SubscriptionSessionResult;
  /** Creates a Stripe-hosted checkout session. Requires a full signed-in session. */
  createSubscriptionSession: SubscriptionSessionResult;
  /** delete user account and its associated data */
  deleteAccount: Scalars['Boolean']['output'];
  /** Delete a specific ledger */
  deleteLedger: DeleteLedgerResponse;
  deleteLedgerCollaborator: DeleteCollaboratorResponse;
  /** Delete a source slice for a specific journal entry */
  deleteLedgerEntrySourceSlice: DeleteSourceSliceResponse;
  /** Delete a file from a specific ledger. Deleting a file still `include`d by another ledger file is refused as `BAD_USER_INPUT` naming the includers; remove the include from the including file(s) first, then delete. An include counts when its target resolves to the deleted path the way the ledger loads it, relative to the directory of the file that declares it, and glob includes never count. `removeIncludes` (alias `remove_includes`) drops those exact include lines in the same commit; globs stay. */
  deleteLedgerFile: DeleteLedgerFileResponse;
  /** Delete multiple source slices for journal entries in a single operation */
  deleteMultipleLedgerEntrySourceSlices: DeleteMultiSourceSlicesResponse;
  /** Delete pending (unsynced) Plaid transactions from the review list */
  deletePlaidTransactions: PlaidDeleteResult;
  /** Delete a specific public key by ID */
  deletePublicKey: DeletePublicKeyResponse;
  /** Deny the pending CLI authentication request a user code names. */
  denyCliAuthSession: DenyCliAuthSessionResponse;
  /** Exchange Plaid public token for access token and store Item */
  exchangePlaidPublicToken: PlaidItemType;
  /** Follow a user */
  followUser: FollowUserResponse;
  /** Presign a PUT for a temporary upload the current user owns; expiresIn is seconds. A given mimeType is signed: PUT with the uploadHeaders returned (Content-Type: <mimeType>). The API reads at most 20 MiB (20,971,520 bytes) of an upload: parsing a larger one, or inserting it as a receipt kept in the ledger's git, fails with BAD_USER_INPUT. */
  generateTempAssetUploadUrl: TempAssetUploadUrl;
  /** Upload a receipt and insert a transaction entry. Storage strategy (S3 or git) is controlled by the `receipt_storage` beancountio-option. */
  insertReceiptTransaction: InsertReceiptResult;
  leaveLedger: DeleteCollaboratorResponse;
  /** Logout user, revoke JWT token and clear httpOnly cookie */
  logout: LogoutResponse;
  /** Move entries into another ledger file in one commit: each entry's source text leaves its file and is appended to toPath in ledger order. An entry inside its file's pushtag or pushmeta scope keeps that scope's tags and metadata, written onto the entry, so its hash stays but its text and sha256sum change. A document's relative filename is rewritten for toPath's folder, so movedHashes gives its new hash. listLedgerEntries with include_source returns each hash and sha256sum. Refused, writing nothing: a toPath the ledger does not load unless includeFrom is given, a stale sha256sum (CONFLICT), an entry already in toPath, and a move that adds a bean-check error (VALIDATION_FAILED, unless allowInvalid). dryRun previews without committing: each moved entry's text and file. revertLedgerCommit undoes the commit. */
  moveLedgerEntrySources: MoveEntrySourcesResponse;
  /** Parse an uploaded file (multimodal support for PDF/images/any format) into structured transactions. File must be uploaded to S3 first. */
  parseFile: FileParseResult;
  /** Parse a receipt image or PDF and return a single summarized transaction with account recommendations. File must be uploaded to S3 first. */
  parseReceipt: ReceiptParseResult;
  /** Re-read the accounts Plaid shares for an Item and reconcile them against stored accounts. Call this after an update-mode Link session with Account Select. */
  reconcilePlaidAccounts: PlaidAccountReconcileResult;
  /** Make every managed price feed the ledger includes due now, re-fetch each, and return the same records as getLedgerManagedPrices. Never touches the repository; a failed re-fetch keeps the last validated revision and reports its error. Requires write capability on the ledger. */
  refreshLedgerManagedPrices: Array<ManagedPriceSource>;
  /** Refresh Plaid Item status from Plaid API (useful after reauthentication) */
  refreshPlaidItemStatus: PlaidItemType;
  /** Refresh authentication token - issues a new token and revokes the current one */
  refreshToken: TokenAuthResponse;
  rejectPullRequest: PullRequestResult;
  /** Rename an account and every account under it across the ledger's loaded files in one commit: account tokens outside strings and comments, whole names only, and the value of each account_current_* or account_previous_* option whose equity leaf names one of them. Its folders under each option "documents" root move in the same commit, each document line naming a moved file is rewritten to its new path, and bank mappings move with it. Refused for an invalid name, another root, a name the ledger already uses, a name such an option cannot hold, or a documents folder of the new name that already holds files; new bean-check errors refuse the commit unless allowInvalid. dryRun previews without committing: the changed lines, moved documents and bank mappings. revertLedgerCommit undoes the commit. */
  renameLedgerAccount: RenameLedgerAccountResponse;
  /** Rename a file in a specific ledger */
  renameLedgerFile: RenameLedgerFileResponse;
  /** Request an email ownership code to continue password sign-in */
  requestSignInRecovery: RequestSignInRecoveryResponse;
  /** Reset user password using a token from the password reset email */
  resetPassword: ResetPasswordResponse;
  /** Resumes your subscription. Requires a full signed-in session. */
  resumeSubscription: SubscriptionActionResult;
  /** Undo one commit of a specific ledger as a new commit; refused when a later commit changed any file it touched. Reverting a renameLedgerAccount commit also moves back the bank mappings it moved. */
  revertLedgerCommit: RevertLedgerCommitResponse;
  /** Revoke an API key, effective on its next use */
  revokeApiKey: ApiKeyType;
  /** Send a password reset link to the user's email */
  sendForgotPasswordLink: SendForgotPasswordLinkResponse;
  signIn: TokenAuthResponse;
  /** Sign in with a one-use email ownership code and the correct password */
  signInWithEmailCode: TokenAuthResponse;
  signInWithOneTimeToken: TokenAuthResponse;
  /** Start signup by creating an OTP session. Sends a verification code to the user's email. */
  signUp: SignUpResponse;
  /** Star a specific ledger */
  starLedger: StarLedgerResponse;
  /** Submit Plaid transactions with user-reviewed target accounts to ledger */
  submitPlaidTransactionsToLedger: PlaidSubmitResult;
  /** Manually sync transactions for a specific Plaid Item */
  syncPlaidTransactions: PlaidSyncResult;
  /** Unfollow a user */
  unfollowUser: FollowUserResponse;
  /** Stop signing in to this account through the configured OIDC provider. Needs a password on the account. */
  unlinkOidc: Scalars['Boolean']['output'];
  /** Unlink a Plaid Item (remove from Plaid and delete from database) */
  unlinkPlaidItem: Scalars['Boolean']['output'];
  /** Unstar a specific ledger */
  unstarLedger: StarLedgerResponse;
  /** Update a specific ledger */
  updateLedger: Ledger;
  /** Update a source slice for a specific journal entry */
  updateLedgerEntrySourceSlice: UpdateSourceSliceResponse;
  /** Update an existing file in a specific ledger */
  updateLedgerFile: LedgerFileContent;
  /** Update the currency used for a Plaid account's transactions */
  updatePlaidAccountCurrency: Scalars['Boolean']['output'];
  /** Update the ledger account mapping for a Plaid account */
  updatePlaidAccountMapping: Scalars['Boolean']['output'];
  /** Update user profile: firstName and lastName, and the saved defaultCurrency */
  updateProfile: UserProfileResponse;
  updateUsername: UserProfileResponse;
  /** Upgrades your subscription. Requires a full signed-in session. */
  upgradeSubscription: UpgradeSubscriptionResult;
  /** Verify OTP and create user account to complete signup */
  verifySignUpOtp: TokenAuthResponse;
};


export type MutationAddEntriesArgs = {
  entriesInput: Array<EntryInput>;
  ledgerId?: InputMaybe<Scalars['String']['input']>;
  requestId?: InputMaybe<Scalars['String']['input']>;
};


export type MutationAddOrUpdateLedgerCollaboratorArgs = {
  collaborator: Scalars['String']['input'];
  dryRun?: InputMaybe<Scalars['Boolean']['input']>;
  dry_run?: InputMaybe<Scalars['Boolean']['input']>;
  ledgerId: Scalars['String']['input'];
  permission?: InputMaybe<Scalars['String']['input']>;
};


export type MutationAppendLedgerTextArgs = {
  allowInvalid?: InputMaybe<Scalars['Boolean']['input']>;
  allow_invalid?: InputMaybe<Scalars['Boolean']['input']>;
  dryRun?: InputMaybe<Scalars['Boolean']['input']>;
  dry_run?: InputMaybe<Scalars['Boolean']['input']>;
  ledgerId: Scalars['String']['input'];
  path?: InputMaybe<Scalars['String']['input']>;
  requestId?: InputMaybe<Scalars['String']['input']>;
  text: Scalars['String']['input'];
};


export type MutationApprovePullRequestArgs = {
  ledgerName: Scalars['String']['input'];
  ledgerOwner: Scalars['String']['input'];
  prNumber: Scalars['Int']['input'];
};


export type MutationBulkEntriesArgs = {
  allowInvalid?: InputMaybe<Scalars['Boolean']['input']>;
  allow_invalid?: InputMaybe<Scalars['Boolean']['input']>;
  dryRun?: InputMaybe<Scalars['Boolean']['input']>;
  dry_run?: InputMaybe<Scalars['Boolean']['input']>;
  entries: Array<AddEntryInput>;
  ledgerId: Scalars['String']['input'];
  requestId?: InputMaybe<Scalars['String']['input']>;
};


export type MutationCancelScheduledPlanChangeArgs = {
  clientId: Scalars['String']['input'];
};


export type MutationCancelSubscriptionArgs = {
  clientId: Scalars['String']['input'];
  reason?: InputMaybe<CancellationReason>;
  subscriptionId: Scalars['String']['input'];
};


export type MutationChangePlanArgs = {
  clientId: Scalars['String']['input'];
  priceId: Scalars['String']['input'];
  prorationDate?: InputMaybe<Scalars['Int']['input']>;
};


export type MutationConfirmCliAuthSessionArgs = {
  userCode: Scalars['String']['input'];
};


export type MutationConfirmStorePurchaseArgs = {
  input: ConfirmStorePurchaseInput;
};


export type MutationConsumeCliAuthSessionArgs = {
  deviceCode: Scalars['String']['input'];
};


export type MutationCreateApiKeyArgs = {
  input: CreateApiKeyInputType;
};


export type MutationCreateCliAuthSessionArgs = {
  client?: InputMaybe<CliAuthClientInfoInput>;
};


export type MutationCreateLedgerArgs = {
  currency?: InputMaybe<Scalars['String']['input']>;
  description?: InputMaybe<Scalars['String']['input']>;
  name: Scalars['String']['input'];
  private?: InputMaybe<Scalars['Boolean']['input']>;
  requestId?: InputMaybe<Scalars['String']['input']>;
  setup?: InputMaybe<LedgerSetupInput>;
  template?: InputMaybe<LedgerTemplate>;
};


export type MutationCreateLedgerFileArgs = {
  content: Scalars['String']['input'];
  description?: InputMaybe<Scalars['String']['input']>;
  ledgerId: Scalars['String']['input'];
  message?: InputMaybe<Scalars['String']['input']>;
  path: Scalars['String']['input'];
};


export type MutationCreateOidcLinkUrlArgs = {
  next?: InputMaybe<Scalars['String']['input']>;
};


export type MutationCreatePlaidLinkTokenArgs = {
  ledgerId: Scalars['String']['input'];
};


export type MutationCreatePlaidUpdateModeLinkTokenArgs = {
  accountSelection?: InputMaybe<Scalars['Boolean']['input']>;
  itemId: Scalars['String']['input'];
  ledgerId: Scalars['String']['input'];
};


export type MutationCreatePublicKeyArgs = {
  key: Scalars['String']['input'];
  readOnly?: InputMaybe<Scalars['Boolean']['input']>;
  title: Scalars['String']['input'];
};


export type MutationCreatePullRequestFromPatchArgs = {
  input: CreatePrFromPatchInput;
};


export type MutationCreateStripePortalSessionArgs = {
  clientId: Scalars['String']['input'];
};


export type MutationCreateSubscriptionSessionArgs = {
  clientId: Scalars['String']['input'];
  priceId: Scalars['String']['input'];
  returnTo?: InputMaybe<CheckoutReturnTo>;
};


export type MutationDeleteLedgerArgs = {
  dryRun?: InputMaybe<Scalars['Boolean']['input']>;
  dry_run?: InputMaybe<Scalars['Boolean']['input']>;
  ledgerId: Scalars['String']['input'];
};


export type MutationDeleteLedgerCollaboratorArgs = {
  collaborator: Scalars['String']['input'];
  dryRun?: InputMaybe<Scalars['Boolean']['input']>;
  dry_run?: InputMaybe<Scalars['Boolean']['input']>;
  ledgerId: Scalars['String']['input'];
};


export type MutationDeleteLedgerEntrySourceSliceArgs = {
  input: DeleteSourceSliceInput;
  ledgerId: Scalars['String']['input'];
};


export type MutationDeleteLedgerFileArgs = {
  description?: InputMaybe<Scalars['String']['input']>;
  ledgerId: Scalars['String']['input'];
  message?: InputMaybe<Scalars['String']['input']>;
  path: Scalars['String']['input'];
  removeIncludes?: InputMaybe<Scalars['Boolean']['input']>;
  remove_includes?: InputMaybe<Scalars['Boolean']['input']>;
  sha: Scalars['String']['input'];
};


export type MutationDeleteMultipleLedgerEntrySourceSlicesArgs = {
  input: DeleteMultiSourceSlicesInput;
  ledgerId: Scalars['String']['input'];
};


export type MutationDeletePlaidTransactionsArgs = {
  dryRun?: InputMaybe<Scalars['Boolean']['input']>;
  dry_run?: InputMaybe<Scalars['Boolean']['input']>;
  ledgerId: Scalars['String']['input'];
  transactionIds: Array<Scalars['String']['input']>;
};


export type MutationDeletePublicKeyArgs = {
  keyId: Scalars['Float']['input'];
};


export type MutationDenyCliAuthSessionArgs = {
  userCode: Scalars['String']['input'];
};


export type MutationExchangePlaidPublicTokenArgs = {
  ledgerId: Scalars['String']['input'];
  publicToken: Scalars['String']['input'];
};


export type MutationFollowUserArgs = {
  username: Scalars['String']['input'];
};


export type MutationGenerateTempAssetUploadUrlArgs = {
  filename?: InputMaybe<Scalars['String']['input']>;
  mimeType?: InputMaybe<Scalars['String']['input']>;
};


export type MutationInsertReceiptTransactionArgs = {
  input: InsertReceiptTransactionInput;
  ledgerId: Scalars['String']['input'];
  objectKey?: InputMaybe<Scalars['String']['input']>;
  receiptObjectKey?: InputMaybe<Scalars['String']['input']>;
  requestId?: InputMaybe<Scalars['String']['input']>;
  s3ObjectKey?: InputMaybe<Scalars['String']['input']>;
};


export type MutationLeaveLedgerArgs = {
  dryRun?: InputMaybe<Scalars['Boolean']['input']>;
  dry_run?: InputMaybe<Scalars['Boolean']['input']>;
  ledgerId: Scalars['String']['input'];
};


export type MutationMoveLedgerEntrySourcesArgs = {
  input: MoveEntrySourcesInput;
  ledgerId: Scalars['String']['input'];
};


export type MutationParseFileArgs = {
  fileFormat: Scalars['String']['input'];
  objectKey?: InputMaybe<Scalars['String']['input']>;
  receiptObjectKey?: InputMaybe<Scalars['String']['input']>;
  s3ObjectKey?: InputMaybe<Scalars['String']['input']>;
};


export type MutationParseReceiptArgs = {
  ledgerId: Scalars['String']['input'];
  objectKey?: InputMaybe<Scalars['String']['input']>;
  receiptObjectKey?: InputMaybe<Scalars['String']['input']>;
  s3ObjectKey?: InputMaybe<Scalars['String']['input']>;
};


export type MutationReconcilePlaidAccountsArgs = {
  dryRun?: InputMaybe<Scalars['Boolean']['input']>;
  dry_run?: InputMaybe<Scalars['Boolean']['input']>;
  itemId: Scalars['String']['input'];
  ledgerId: Scalars['String']['input'];
};


export type MutationRefreshLedgerManagedPricesArgs = {
  ledgerId: Scalars['String']['input'];
};


export type MutationRefreshPlaidItemStatusArgs = {
  itemId: Scalars['String']['input'];
  ledgerId: Scalars['String']['input'];
};


export type MutationRejectPullRequestArgs = {
  ledgerName: Scalars['String']['input'];
  ledgerOwner: Scalars['String']['input'];
  prNumber: Scalars['Int']['input'];
};


export type MutationRenameLedgerAccountArgs = {
  allowInvalid?: InputMaybe<Scalars['Boolean']['input']>;
  allow_invalid?: InputMaybe<Scalars['Boolean']['input']>;
  dryRun?: InputMaybe<Scalars['Boolean']['input']>;
  dry_run?: InputMaybe<Scalars['Boolean']['input']>;
  from: Scalars['String']['input'];
  ledgerId: Scalars['String']['input'];
  to: Scalars['String']['input'];
};


export type MutationRenameLedgerFileArgs = {
  description?: InputMaybe<Scalars['String']['input']>;
  dryRun?: InputMaybe<Scalars['Boolean']['input']>;
  dry_run?: InputMaybe<Scalars['Boolean']['input']>;
  ledgerId: Scalars['String']['input'];
  message?: InputMaybe<Scalars['String']['input']>;
  newPath: Scalars['String']['input'];
  oldPath: Scalars['String']['input'];
  updateIncludes?: InputMaybe<Scalars['Boolean']['input']>;
};


export type MutationRequestSignInRecoveryArgs = {
  email: Scalars['String']['input'];
  returnTo?: InputMaybe<Scalars['String']['input']>;
};


export type MutationResetPasswordArgs = {
  newPassword: Scalars['String']['input'];
  token: Scalars['String']['input'];
};


export type MutationResumeSubscriptionArgs = {
  clientId: Scalars['String']['input'];
  subscriptionId: Scalars['String']['input'];
};


export type MutationRevertLedgerCommitArgs = {
  description?: InputMaybe<Scalars['String']['input']>;
  dryRun?: InputMaybe<Scalars['Boolean']['input']>;
  dry_run?: InputMaybe<Scalars['Boolean']['input']>;
  ledgerId: Scalars['String']['input'];
  message?: InputMaybe<Scalars['String']['input']>;
  sha: Scalars['String']['input'];
};


export type MutationRevokeApiKeyArgs = {
  id: Scalars['String']['input'];
};


export type MutationSendForgotPasswordLinkArgs = {
  email: Scalars['String']['input'];
};


export type MutationSignInArgs = {
  email: Scalars['String']['input'];
  password: Scalars['String']['input'];
};


export type MutationSignInWithEmailCodeArgs = {
  challengeId: Scalars['String']['input'];
  code: Scalars['String']['input'];
  email: Scalars['String']['input'];
  password: Scalars['String']['input'];
};


export type MutationSignInWithOneTimeTokenArgs = {
  token: Scalars['String']['input'];
};


export type MutationSignUpArgs = {
  email: Scalars['String']['input'];
  firstName: Scalars['String']['input'];
  inviteBy?: InputMaybe<Scalars['String']['input']>;
  inviteSrc?: InputMaybe<Scalars['String']['input']>;
  lastName: Scalars['String']['input'];
  password: Scalars['String']['input'];
  username?: InputMaybe<Scalars['String']['input']>;
  withDefaultLedger?: InputMaybe<Scalars['Boolean']['input']>;
};


export type MutationStarLedgerArgs = {
  ledgerId: Scalars['String']['input'];
};


export type MutationSubmitPlaidTransactionsToLedgerArgs = {
  dryRun?: InputMaybe<Scalars['Boolean']['input']>;
  dry_run?: InputMaybe<Scalars['Boolean']['input']>;
  filename?: InputMaybe<Scalars['String']['input']>;
  ledgerId: Scalars['String']['input'];
  transactions: Array<PlaidTransactionSubmitInput>;
};


export type MutationSyncPlaidTransactionsArgs = {
  dryRun?: InputMaybe<Scalars['Boolean']['input']>;
  dry_run?: InputMaybe<Scalars['Boolean']['input']>;
  itemId: Scalars['String']['input'];
  ledgerId: Scalars['String']['input'];
};


export type MutationUnfollowUserArgs = {
  username: Scalars['String']['input'];
};


export type MutationUnlinkPlaidItemArgs = {
  dryRun?: InputMaybe<Scalars['Boolean']['input']>;
  dry_run?: InputMaybe<Scalars['Boolean']['input']>;
  itemId: Scalars['String']['input'];
  ledgerId: Scalars['String']['input'];
};


export type MutationUnstarLedgerArgs = {
  ledgerId: Scalars['String']['input'];
};


export type MutationUpdateLedgerArgs = {
  description?: InputMaybe<Scalars['String']['input']>;
  dryRun?: InputMaybe<Scalars['Boolean']['input']>;
  dry_run?: InputMaybe<Scalars['Boolean']['input']>;
  ledgerId: Scalars['String']['input'];
  name?: InputMaybe<Scalars['String']['input']>;
  private?: InputMaybe<Scalars['Boolean']['input']>;
};


export type MutationUpdateLedgerEntrySourceSliceArgs = {
  input: UpdateSourceSliceInput;
  ledgerId: Scalars['String']['input'];
};


export type MutationUpdateLedgerFileArgs = {
  content: Scalars['String']['input'];
  description?: InputMaybe<Scalars['String']['input']>;
  ledgerId: Scalars['String']['input'];
  message?: InputMaybe<Scalars['String']['input']>;
  path: Scalars['String']['input'];
  sha: Scalars['String']['input'];
};


export type MutationUpdatePlaidAccountCurrencyArgs = {
  accountId: Scalars['String']['input'];
  currency: Scalars['String']['input'];
  ledgerId: Scalars['String']['input'];
};


export type MutationUpdatePlaidAccountMappingArgs = {
  accountId: Scalars['String']['input'];
  ledgerAccount: Scalars['String']['input'];
  ledgerId: Scalars['String']['input'];
};


export type MutationUpdateProfileArgs = {
  defaultCurrency?: InputMaybe<Scalars['String']['input']>;
  firstName?: InputMaybe<Scalars['String']['input']>;
  lastName?: InputMaybe<Scalars['String']['input']>;
};


export type MutationUpdateUsernameArgs = {
  username: Scalars['String']['input'];
};


export type MutationUpgradeSubscriptionArgs = {
  clientId: Scalars['String']['input'];
  priceId: Scalars['String']['input'];
};


export type MutationVerifySignUpOtpArgs = {
  otp: Scalars['String']['input'];
  sessionId: Scalars['String']['input'];
};

export type Options = {
  __typename?: 'Options';
  name_assets: Scalars['String']['output'];
  name_equity: Scalars['String']['output'];
  name_expenses: Scalars['String']['output'];
  name_income: Scalars['String']['output'];
  name_liabilities: Scalars['String']['output'];
  operating_currency: Array<Scalars['String']['output']>;
};

export type PrFileChange = {
  __typename?: 'PRFileChange';
  additions: Scalars['Int']['output'];
  changes: Scalars['Int']['output'];
  deletions: Scalars['Int']['output'];
  filename: Scalars['String']['output'];
};

export type PageInfo = {
  __typename?: 'PageInfo';
  /** Cursor for the end of the current page */
  endCursor?: Maybe<Scalars['String']['output']>;
  /** Whether there are more entries after the current page */
  hasNextPage: Scalars['Boolean']['output'];
  /** Whether there are more entries before the current page */
  hasPreviousPage: Scalars['Boolean']['output'];
  /** Cursor for the start of the current page */
  startCursor?: Maybe<Scalars['String']['output']>;
  /** Total number of entries available */
  totalCount?: Maybe<Scalars['Int']['output']>;
};

export type ParsedRow = {
  __typename?: 'ParsedRow';
  amount: Scalars['Float']['output'];
  date: Scalars['String']['output'];
  description: Scalars['String']['output'];
  payee: Scalars['String']['output'];
};

export type PaymentMethodSummary = {
  __typename?: 'PaymentMethodSummary';
  brand: Scalars['String']['output'];
  last4: Scalars['String']['output'];
};

export type Permission = {
  __typename?: 'Permission';
  admin: Scalars['Boolean']['output'];
  pull: Scalars['Boolean']['output'];
  push: Scalars['Boolean']['output'];
};

export type PlaidAccountMappingSuggestion = {
  __typename?: 'PlaidAccountMappingSuggestion';
  accountId: Scalars['String']['output'];
  confidence: Scalars['Float']['output'];
  reasoning?: Maybe<Scalars['String']['output']>;
  suggestedAccount: Scalars['String']['output'];
};

export type PlaidAccountReconcileResult = {
  __typename?: 'PlaidAccountReconcileResult';
  /** Accounts Plaid now shares that we had not stored yet */
  addedCount: Scalars['Float']['output'];
  dryRun?: Maybe<Scalars['Boolean']['output']>;
  /** Stored accounts Plaid no longer shares; these were deleted along with their transactions */
  removedCount: Scalars['Float']['output'];
  success: Scalars['Boolean']['output'];
  wouldAdd?: Maybe<Array<PlaidReconcileAccountChange>>;
  wouldDelete?: Maybe<Array<PlaidReconcileAccountChange>>;
};

export type PlaidAccountType = {
  __typename?: 'PlaidAccountType';
  accountId: Scalars['String']['output'];
  accountName: Scalars['String']['output'];
  accountSubtype?: Maybe<Scalars['String']['output']>;
  accountType: Scalars['String']['output'];
  createdAt: Scalars['DateTimeISO']['output'];
  /** Currency used when writing this account's transactions to the ledger */
  currency: Scalars['String']['output'];
  enabled: Scalars['Boolean']['output'];
  id: Scalars['String']['output'];
  ledgerAccount?: Maybe<Scalars['String']['output']>;
  mask?: Maybe<Scalars['String']['output']>;
  plaidItemId: Scalars['String']['output'];
  updatedAt: Scalars['DateTimeISO']['output'];
};

export type PlaidAccountWithInstitutionType = {
  __typename?: 'PlaidAccountWithInstitutionType';
  accountId: Scalars['String']['output'];
  accountName: Scalars['String']['output'];
  accountSubtype?: Maybe<Scalars['String']['output']>;
  accountType: Scalars['String']['output'];
  createdAt: Scalars['DateTimeISO']['output'];
  /** Currency used when writing this account's transactions to the ledger */
  currency: Scalars['String']['output'];
  enabled: Scalars['Boolean']['output'];
  id: Scalars['String']['output'];
  /** Name of the institution this account belongs to */
  institutionName: Scalars['String']['output'];
  ledgerAccount?: Maybe<Scalars['String']['output']>;
  mask?: Maybe<Scalars['String']['output']>;
  plaidItemId: Scalars['String']['output'];
  updatedAt: Scalars['DateTimeISO']['output'];
};

export type PlaidDeletePreviewRow = {
  __typename?: 'PlaidDeletePreviewRow';
  amount: Scalars['String']['output'];
  name: Scalars['String']['output'];
  transactionId: Scalars['String']['output'];
};

export type PlaidDeleteResult = {
  __typename?: 'PlaidDeleteResult';
  deletedCount: Scalars['Float']['output'];
  dryRun?: Maybe<Scalars['Boolean']['output']>;
  message?: Maybe<Scalars['String']['output']>;
  preview?: Maybe<Array<PlaidDeletePreviewRow>>;
  success: Scalars['Boolean']['output'];
  wouldDeleteCount?: Maybe<Scalars['Float']['output']>;
};

export type PlaidItemType = {
  __typename?: 'PlaidItemType';
  createdAt: Scalars['DateTimeISO']['output'];
  errorCode?: Maybe<Scalars['String']['output']>;
  errorMessage?: Maybe<Scalars['String']['output']>;
  id: Scalars['String']['output'];
  institutionId: Scalars['String']['output'];
  institutionName: Scalars['String']['output'];
  itemId: Scalars['String']['output'];
  lastSync?: Maybe<PlaidLastSync>;
  status: Scalars['String']['output'];
  updatedAt: Scalars['DateTimeISO']['output'];
};

export type PlaidLastSync = {
  __typename?: 'PlaidLastSync';
  errorMessage?: Maybe<Scalars['String']['output']>;
  status: Scalars['String']['output'];
  timestamp: Scalars['DateTimeISO']['output'];
  transactionsAdded?: Maybe<Scalars['Float']['output']>;
};

export type PlaidLinkToken = {
  __typename?: 'PlaidLinkToken';
  linkToken: Scalars['String']['output'];
};

export type PlaidReconcileAccountChange = {
  __typename?: 'PlaidReconcileAccountChange';
  accountId: Scalars['String']['output'];
  accountName: Scalars['String']['output'];
  ledgerAccount?: Maybe<Scalars['String']['output']>;
  mask?: Maybe<Scalars['String']['output']>;
};

export type PlaidSubmitResult = {
  __typename?: 'PlaidSubmitResult';
  addedCount: Scalars['Float']['output'];
  dryRun?: Maybe<Scalars['Boolean']['output']>;
  message?: Maybe<Scalars['String']['output']>;
  preview?: Maybe<Array<Scalars['JSONObject']['output']>>;
  success: Scalars['Boolean']['output'];
  wouldAddCount?: Maybe<Scalars['Float']['output']>;
};

export type PlaidSyncResult = {
  __typename?: 'PlaidSyncResult';
  dryRun?: Maybe<Scalars['Boolean']['output']>;
  message?: Maybe<Scalars['String']['output']>;
  morePagesAvailable?: Maybe<Scalars['Boolean']['output']>;
  success: Scalars['Boolean']['output'];
  transactionsAdded: Scalars['Float']['output'];
  transactionsFetched: Scalars['Float']['output'];
  transactionsModified: Scalars['Float']['output'];
  transactionsRemoved: Scalars['Float']['output'];
  wouldAdd?: Maybe<Scalars['Float']['output']>;
  wouldModify?: Maybe<Scalars['Float']['output']>;
  wouldRemove?: Maybe<Scalars['Float']['output']>;
};

export type PlaidTransactionSubmitInput = {
  /** Overrides the source account normally derived from the Plaid account's mapping. camelCase only here; the MCP bank tool also accepts source_account. */
  sourceAccount?: InputMaybe<Scalars['String']['input']>;
  /** The ledger account to book this against. camelCase only here; the MCP bank tool also accepts target_account. */
  targetAccount: Scalars['String']['input'];
  /** The staged row's transactionId. camelCase only here; the MCP bank tool also accepts transaction_id. */
  transactionId: Scalars['String']['input'];
};

export type PlaidTransactionType = {
  __typename?: 'PlaidTransactionType';
  /** Name of the source Plaid account this transaction belongs to */
  accountName: Scalars['String']['output'];
  amount: Scalars['String']['output'];
  category?: Maybe<Scalars['String']['output']>;
  createdAt: Scalars['DateTimeISO']['output'];
  date: Scalars['DateTimeISO']['output'];
  id: Scalars['String']['output'];
  /** Name of the institution this transaction was synced from */
  institutionName: Scalars['String']['output'];
  isPending: Scalars['Boolean']['output'];
  /** Beancount account the source Plaid account is mapped to */
  ledgerAccount?: Maybe<Scalars['String']['output']>;
  merchantName?: Maybe<Scalars['String']['output']>;
  name: Scalars['String']['output'];
  plaidAccountId: Scalars['String']['output'];
  syncedToLedger: Scalars['Boolean']['output'];
  transactionId: Scalars['String']['output'];
};

export type PlaintextJournalQueryInput = {
  account?: InputMaybe<Scalars['String']['input']>;
  /** Fava filter. `#tag`/`^link` match exactly. Words match transaction narration/payee or note comments. `field:value` searches `account` (including postings), `tag`, `link`, `payee`, `narration`, `date`, `filename`, `lineno`, or entry metadata. Source filenames are ledger-relative. Line numbers start at 1 and match as text. Words and values are case-insensitive regular expressions that match a substring, and a backslash makes `. * + ? ( ) [ ] { } | ^ $ \` literal (`payee:"SQ \*COFFEE"`). Use `^…$` to match the whole text. `field>100` compares amounts and `>100` posting units by magnitude. `<0` matches nothing. `any(...)`/`all(...)` test postings (`any(lineno:"^12")`). Put tags, links and words outside (`#trip any(account:Food)`). `-` negates, `,` is OR, spaces are AND, parentheses group. Quote values starting with a digit or containing anything beyond letters, digits, `_` and `-` (`account:"Assets:Bank"`, `"AT&T"`, `date:"2026"`). Use a quote mark the value does not contain. */
  filter?: InputMaybe<Scalars['String']['input']>;
  /** Entries per page, 1 to 1000; omitted, every entry. */
  limit?: InputMaybe<Scalars['Int']['input']>;
  offset?: InputMaybe<Scalars['Int']['input']>;
  /** Fava time expression. Relative words (day, week, month, quarter, year, fiscal_year, fiscal_quarter, alone or with +N/-N as in month-1) resolve against the server's date in UTC, which is the user's tomorrow in an evening west of UTC and their yesterday in a morning east of it. For the user's own period, pass explicit dates: 2026-12, 2026-12-04, 2026-11-01 - 2026-11-30. */
  time?: InputMaybe<Scalars['String']['input']>;
};

export type PlaintextJournalResponse = {
  __typename?: 'PlaintextJournalResponse';
  content: Scalars['String']['output'];
  /** Entries the filters select, before offset and limit. */
  total: Scalars['Int']['output'];
  /** Whether entries remain after this page. */
  truncated: Scalars['Boolean']['output'];
};

export type PlanBilling = {
  __typename?: 'PlanBilling';
  /** More than one subscription is set to renew, so the account pays twice. */
  duplicateBilling: Scalars['Boolean']['output'];
  source: BillingSource;
  /** The account's live store subscription, when it has one. */
  store?: Maybe<StoreSubscriptionSummary>;
  /** Stripe will bill the account again: a plan that renews, or one waiting for a store plan to end. */
  stripeRenews: Scalars['Boolean']['output'];
  /** When a Stripe plan bought beside a store plan starts, its first charge deferred to the store plan's end. */
  stripeStartsAt?: Maybe<Scalars['DateTimeISO']['output']>;
};

export enum PlanChangeEffect {
  Checkout = 'CHECKOUT',
  Immediate = 'IMMEDIATE',
  Scheduled = 'SCHEDULED'
}

export enum PlanChangeKind {
  Downgrade = 'DOWNGRADE',
  New = 'NEW',
  Split = 'SPLIT',
  ToMonthly = 'TO_MONTHLY',
  ToYearly = 'TO_YEARLY',
  Upgrade = 'UPGRADE'
}

/** What choosing a price would do, before anything changes. Amounts are in the currency's minor unit (cents). */
export type PlanChangePreview = {
  __typename?: 'PlanChangePreview';
  /** For SPLIT: the higher tier on the current billing cycle, applied now. */
  alternativePriceId?: Maybe<Scalars['String']['output']>;
  amountDueToday: Scalars['Int']['output'];
  creditApplied: Scalars['Int']['output'];
  currency: Scalars['String']['output'];
  currentPriceId?: Maybe<Scalars['String']['output']>;
  effect?: Maybe<PlanChangeEffect>;
  effectiveAt?: Maybe<Scalars['DateTimeISO']['output']>;
  kind?: Maybe<PlanChangeKind>;
  limitChanges: Array<PlanLimitChange>;
  nextAmount: Scalars['Int']['output'];
  nextChargeAt?: Maybe<Scalars['DateTimeISO']['output']>;
  paymentMethod?: Maybe<PaymentMethodSummary>;
  /** Unix seconds. Pass it to changePlan so the charge matches this preview. */
  prorationDate?: Maybe<Scalars['Int']['output']>;
  refusal?: Maybe<PlanChangeRefusal>;
  /** The scheduled change this choice would replace. */
  replacesScheduledChange?: Maybe<ScheduledPlanChange>;
  storeOverlap?: Maybe<StorePlanOverlap>;
  targetPriceId: Scalars['String']['output'];
  /** Whether this choice withdraws a pending cancellation. */
  withdrawsCancellation: Scalars['Boolean']['output'];
};

export enum PlanChangeRefusal {
  CurrentPlan = 'CURRENT_PLAN',
  MultipleSubscriptions = 'MULTIPLE_SUBSCRIPTIONS',
  NoSubscription = 'NO_SUBSCRIPTION',
  PastDue = 'PAST_DUE',
  SameTierAndCycle = 'SAME_TIER_AND_CYCLE',
  ScheduledChange = 'SCHEDULED_CHANGE'
}

export type PlanChangeResult = {
  __typename?: 'PlanChangeResult';
  /** With ACTIVE or REQUIRES_ACTION: what the change's invoice charges, in the currency's minor unit (cents). Paid with ACTIVE; to be approved by the bank with REQUIRES_ACTION. */
  amountCharged?: Maybe<Scalars['Int']['output']>;
  /** With REQUIRES_ACTION: confirm the payment with Stripe.js. */
  clientSecret?: Maybe<Scalars['String']['output']>;
  /** With ACTIVE or REQUIRES_ACTION: the invoice's currency. */
  currency?: Maybe<Scalars['String']['output']>;
  currentPeriodEnd?: Maybe<Scalars['DateTimeISO']['output']>;
  /** With SCHEDULED: when the new price takes over. Nothing is charged until then. */
  effectiveAt?: Maybe<Scalars['DateTimeISO']['output']>;
  /** Stripe's hosted page to pay or authenticate this change's invoice. */
  hostedInvoiceUrl?: Maybe<Scalars['String']['output']>;
  /** With ACTIVE or REQUIRES_ACTION: the invoice this change charges, a stable id to count the purchase once. */
  invoiceId?: Maybe<Scalars['String']['output']>;
  kind?: Maybe<PlanChangeKind>;
  message?: Maybe<Scalars['String']['output']>;
  newTier?: Maybe<Scalars['String']['output']>;
  refusal?: Maybe<PlanChangeRefusal>;
  status: PlanChangeStatus;
  subscriptionId?: Maybe<Scalars['String']['output']>;
};

export enum PlanChangeStatus {
  Active = 'ACTIVE',
  Failed = 'FAILED',
  Refused = 'REFUSED',
  RequiresAction = 'REQUIRES_ACTION',
  Scheduled = 'SCHEDULED'
}

export type PlanLimitChange = {
  __typename?: 'PlanLimitChange';
  /** -1 means unlimited. */
  from: Scalars['Int']['output'];
  limit: Scalars['String']['output'];
  /** -1 means unlimited. */
  to: Scalars['Int']['output'];
};

export type Posting = {
  __typename?: 'Posting';
  account: Scalars['String']['output'];
  amount: Scalars['String']['output'];
  commodity: Scalars['String']['output'];
  price?: Maybe<Scalars['String']['output']>;
};

export type PostingInput = {
  account: Scalars['String']['input'];
  amount: Scalars['String']['input'];
};

export type PostingMeta = {
  __typename?: 'PostingMeta';
  filename: Scalars['String']['output'];
  lineno: Scalars['Float']['output'];
};

export type PostingUnits = {
  __typename?: 'PostingUnits';
  currency?: Maybe<Scalars['String']['output']>;
  number?: Maybe<Scalars['Float']['output']>;
};

export type PostingsPerAccount = {
  __typename?: 'PostingsPerAccount';
  account: Scalars['String']['output'];
  count: Scalars['Float']['output'];
};

export type PricePoint = {
  __typename?: 'PricePoint';
  date: Scalars['String']['output'];
  value: Scalars['String']['output'];
};

export type PublicKey = {
  __typename?: 'PublicKey';
  createdAt: Scalars['String']['output'];
  fingerprint: Scalars['String']['output'];
  id: Scalars['Float']['output'];
  key: Scalars['String']['output'];
  lastUsedAt?: Maybe<Scalars['String']['output']>;
  title: Scalars['String']['output'];
};

export type PublicUserProfileResponse = {
  __typename?: 'PublicUserProfileResponse';
  activities: Array<UserActivityFeedItem>;
  /** Only present if user is authenticated */
  isFollowing?: Maybe<Scalars['Boolean']['output']>;
  profile: UserProfile;
  repositories: Array<UserRepository>;
};

export type PullRequestDetails = {
  __typename?: 'PullRequestDetails';
  author: Scalars['String']['output'];
  baseBranch: Scalars['String']['output'];
  description: Scalars['String']['output'];
  diff?: Maybe<Scalars['String']['output']>;
  files: Array<PrFileChange>;
  headBranch: Scalars['String']['output'];
  number: Scalars['Int']['output'];
  state: Scalars['String']['output'];
  title: Scalars['String']['output'];
};

export type PullRequestResult = {
  __typename?: 'PullRequestResult';
  /** The pull request's base branch, read back from the repository — never a default */
  baseBranch?: Maybe<Scalars['String']['output']>;
  /** The pull request's head branch, read back from the repository — never a default */
  headBranch?: Maybe<Scalars['String']['output']>;
  message?: Maybe<Scalars['String']['output']>;
  prNumber?: Maybe<Scalars['Int']['output']>;
  prUrl?: Maybe<Scalars['String']['output']>;
  success: Scalars['Boolean']['output'];
};

export type Query = {
  __typename?: 'Query';
  accountHierarchy: AccountHierarchyResponse;
  /** Get AI CFO usage for the current billing month */
  aiCfoUsage: AiCfoUsageResponse;
  /** Returns the public quota limits for all subscription tiers. */
  allTierQuotas: Array<TierQuotaItem>;
  /** Your API keys */
  apiKeys: Array<ApiKeyType>;
  /** What the browser sign-in and sign-up pages need to know about this deployment before anyone is signed in. Part of the sign-up ceremony, so it has no REST or MCP twin. */
  deploymentInfo: DeploymentInfoResponse;
  featureFlags: Scalars['JSONObject']['output'];
  /** Generate a presigned download URL for a temporary asset uploaded by the current user. Foreign, malformed, and permanent keys are not exposed. The URL previews a file ending in .pdf, .jpg, .jpeg, .png, .gif, .webp, .heic, .heif, .avif, .bmp, .tif, .tiff, .csv, .txt, .html, or .htm (any case) inline and downloads any other file as an attachment; a file without an extension previews when its stored content type is one of those formats. */
  generateTempAssetDownloadUrl: TempAssetDownloadUrl;
  /** Describe the CLI authentication request a user code names, so the consent screen can show who is asking before anyone approves. */
  getCliAuthRequest: GetCliAuthRequestResponse;
  /** Poll the status of a CLI authentication session. Only the initiating CLI can call this: it takes the device code, which never leaves that process. */
  getCliAuthSession: GetCliAuthSessionResponse;
  getCommitDetails: CommitDetails;
  getFeed: FeedResponse;
  getLatestLedgerCommit?: Maybe<LedgerCommit>;
  /** Get a specific ledger */
  getLedger: Ledger;
  /** Get all accounts with their open/close dates and open-directive metadata for a specific ledger */
  getLedgerAccountDirectives: Array<LedgerAccountItem>;
  /** Get account journal with change and balance information */
  getLedgerAccountJournal: AccountJournalResponse;
  /** Get the last entries of assets and liabilities accounts */
  getLedgerAccountLastEntries: Array<AccountLastEntry>;
  /** Get the report of a specific account */
  getLedgerAccountReport: AccountReport;
  /** Get the accounts of a specific ledger. Optional status filter: 'open' (no closeDate) or 'closed' (has closeDate). Returns all accounts when omitted. */
  getLedgerAccounts: Array<Scalars['String']['output']>;
  /** Get a downloadable URL for a ledger Git archive (main.zip). Authenticated callers receive the standard token-authenticated v1 URL; public ledgers are readable without auth. */
  getLedgerArchiveDownloadUrl: LedgerAssetDownloadUrlResult;
  /** Get a presigned S3 download URL for a ledger asset. Validates ledger access — public ledgers require no auth; private ledgers require a valid session. The URL previews a file ending in .pdf, .jpg, .jpeg, .png, .gif, .webp, .heic, .heif, .avif, .bmp, .tif, .tiff, .csv, .txt, .html, or .htm (any case) inline and downloads any other file as an attachment; a file without an extension previews when its stored content type is one of those formats. */
  getLedgerAssetDownloadUrl: LedgerAssetDownloadUrlResult;
  /** Get the filter options of a specific ledger */
  getLedgerAttributes: LedgerAttributes;
  /** Get the balance sheet of a specific ledger, including report-only current earnings in equity and its interval series under the configured account names */
  getLedgerBalanceSheet: BalanceSheetData;
  /** Get the beancount.io options of a ledger: the default file and the file each directive type is routed to, plus receipt storage */
  getLedgerBcioOptions: BcioOptions;
  /** Get the realized capital gains of a specific ledger */
  getLedgerCapitalGains: GainsData;
  getLedgerCollaboratorPermission: LedgerCollaborator;
  /** Get the commodity pairs of a specific ledger and their prices, optionally only the prices inside a time window */
  getLedgerCommodities: Array<CommodityPairWithPrices>;
  /** Get the currencies of a specific ledger */
  getLedgerCurrencies: Array<Scalars['String']['output']>;
  /** Get the content of a specific ledger directory */
  getLedgerDirContent: Array<LedgerFileContent>;
  /** Get documents from a specific ledger with optional filtering */
  getLedgerDocuments: Array<Document>;
  /** Get the count of entries per type. Managed price feed directives are not counted, because the plan limit reads this count; the journal and BQL do include them, so Price here can be lower than their count. */
  getLedgerEntriesCountPerType: Array<EntriesByType>;
  /** Get context for a specific journal entry */
  getLedgerEntryContext: EntryContext;
  /** Get the ledger's errors, in file and line order: what bean-check fails on. The engine's warnings (a one-posting entry, closing an account with a balance) are not listed. `limit` and `offset` read a page; `extensions.page.total` counts every error. */
  getLedgerErrors: Array<BeancountError>;
  /** Export events from a specific ledger with optional filtering */
  getLedgerEvents: Array<Event>;
  /** Get the effective Fava options of a ledger: fiscal year end, conversion currencies, upcoming-events horizon, display settings, and the other `fava-option` values, defaults included */
  getLedgerFavaOptions: FavaOptions;
  /** Get the content of a specific ledger file */
  getLedgerFile?: Maybe<LedgerFileContent>;
  /** Get the holdings of a specific ledger */
  getLedgerHoldings: HoldingsData;
  /** Get the income statement of a specific ledger */
  getLedgerIncomeStatement: IncomeStatementData;
  /** Get interval totals for a specific account */
  getLedgerIntervalTotals: Array<IntervalTotalItem>;
  /** Get journal entries for a specific ledger */
  getLedgerJournal: JournalResponse;
  /** Get the links of a specific ledger */
  getLedgerLinks: Array<Scalars['String']['output']>;
  /** Status of every managed price include the ledger names: feed pair and source, serving revision, newest price date, fetched/next-refresh times, freshness and the last refresh error. Empty when the ledger has none. */
  getLedgerManagedPrices: Array<ManagedPriceSource>;
  /** Get the most recent transaction for a narration, or null when none matches */
  getLedgerNarrationTransactions?: Maybe<Transaction>;
  getLedgerNarrations: Array<Scalars['String']['output']>;
  /** Get the effective beancount options of a ledger: title, account-root names, conversion and earnings accounts, comma rendering, and operating currencies */
  getLedgerOptions: LedgerOptions;
  /** Get the overview of a specific ledger */
  getLedgerOverview: LedgerOverview;
  /** Get the accounts for a payee */
  getLedgerPayeeAccounts: Array<Scalars['String']['output']>;
  /** Get the most recent transaction for a payee, or null when none matches */
  getLedgerPayeeTransactions?: Maybe<Transaction>;
  /** Get the payees of a specific ledger */
  getLedgerPayees: Array<Scalars['String']['output']>;
  /** Get plaintext journal in beancount format. The text holds the ledger's transactions, balance assertions and pads only, under a header of the options that decide how they balance and book and the open directive of each account that names a booking method; it has no other open, close, commodity, price, event, note, document or custom directives, so it is not a copy of the ledger: read the ledger's source files or its archive for that. */
  getLedgerPlaintextJournal: PlaintextJournalResponse;
  /** Count postings per account over the filtered Statistics report stream */
  getLedgerPostingsPerAccount: Array<PostingsPerAccount>;
  /** Get the register of a specific ledger account */
  getLedgerRegister: RegisterData;
  /** The ledger's size, measured as its owner's size limit measures it, and that limit. A write that would leave the ledger above the limit and larger than before is refused; deleting files or entries always works. */
  getLedgerSize: LedgerSize;
  /** Get the Beancount source files of a ledger (main.bean plus every file it includes) */
  getLedgerSourceFiles: Array<Scalars['String']['output']>;
  /** Get the tags of a specific ledger */
  getLedgerTags: Array<Scalars['String']['output']>;
  /** Get the trial balance of a specific ledger */
  getLedgerTrialBalance: TrialBalanceData;
  /** Get the years of a specific ledger */
  getLedgerYears: Array<Scalars['String']['output']>;
  /** Get all accounts for a specific Plaid Item */
  getPlaidAccounts: Array<PlaidAccountType>;
  /** Get every Plaid account in a ledger together with its owning institution. Powers ledger-wide account pickers. */
  getPlaidAccountsForLedger: Array<PlaidAccountWithInstitutionType>;
  /** Get a single Plaid Item by ID */
  getPlaidItem: PlaidItemType;
  /** Get Plaid Items for the current user, scoped to a ledger. */
  getPlaidItems: Array<PlaidItemType>;
  /** Get a specific public key by ID */
  getPublicKey?: Maybe<PublicKey>;
  getPullRequestDetails: PullRequestDetails;
  /** Get unsynced transactions for a Plaid account, or for the whole ledger when accountId is omitted. Pass limit (at most 100) and page to read them in pages (page alone reads pages of 30); omit both for every row. */
  getUnsyncedPlaidTransactions: Array<PlaidTransactionType>;
  getUserByExactMatch: Array<SearchUser>;
  /** Get user's followers */
  getUserFollowers: UserListResponse;
  /** Get users that this user is following */
  getUserFollowing: UserListResponse;
  /** Get user profile by username */
  getUserProfile: PublicUserProfileResponse;
  /** One page of a profile's ledgers that the caller may see: the owner's own view with an account-wide credential includes their private ledgers; everyone else, and a credential pinned to one ledger, sees public ones. Searched, sorted and paged by the server; total counts every match. An unknown username is NOT_FOUND, and a failed read is an error rather than an empty page. */
  getUserRepositories: UserRepositoryPage;
  /** Get user's starred repositories */
  getUserStarredRepos: RepositoryListResponse;
  /** is the server healthy? */
  health: Scalars['String']['output'];
  homeCharts: HomeChartsResponse;
  /** Check whether a credential is live — an OAuth access token, a `bcio_` API key, or a session token. You may introspect your own credentials; anyone else's reads as inactive, exactly as an invalid one does. */
  introspectToken: IntrospectionType;
  /** Get journal entries with enhanced search, filtering, and pagination */
  journalEntries: JournalEntriesResponse;
  /** Get a specific ledger */
  ledgerMeta: LedgerMetaResponse;
  listCommits: Array<CommitListItem>;
  listLedgerCollaborators: Array<CollaboratorUser>;
  /** List all ledgers for the current user */
  listLedgers: Array<Ledger>;
  /** List all public keys for the current user */
  listPublicKeys: Array<PublicKey>;
  /** List all user owned ledgers for the current user */
  listUserOwnedLedgers: Array<Ledger>;
  /** Whether the signed-in account can sign in through the configured OIDC provider. */
  oidcLinked: Scalars['Boolean']['output'];
  /** Preview a ledger setup (ADR026) without creating anything: the files, account list, and validation result the specification would produce. */
  previewLedgerSetup: LedgerSetupPreview;
  /** Previews switching your plan to a price: the kind of change, when it takes effect, and what is charged today. Requires a full signed-in session. */
  previewPlanChange: PlanChangePreview;
  /** Execute a shell query on a ledger. The query travels in a POST body end to end, so long queries have no URL-length ceiling, up to 262144 bytes. today() is the server's date in UTC, which is the user's tomorrow in an evening west of UTC and their yesterday in a morning east of it; for the user's date, write it as a literal such as 2026-12-04. */
  queryShell?: Maybe<QueryResult>;
  /** Execute a shell query on a ledger and return plain text output. The query travels in a POST body end to end, so long queries have no URL-length ceiling, up to 262144 bytes. today() is the server's date in UTC, which is the user's tomorrow in an evening west of UTC and their yesterday in a morning east of it; for the user's date, write it as a literal such as 2026-12-04. */
  queryShellText?: Maybe<QueryShellTextResult>;
  /** Search for ledgers/repositories */
  searchLedgers: Array<Ledger>;
  /** Returns your store billing identifiers, creating them on first read. Requires a full signed-in session or the Beancount app. */
  storeBillingIdentity: StoreBillingIdentity;
  /** Returns your subscription status. Requires a full signed-in session or the Beancount app. */
  subscriptionStatus: CustomerSubscriptionStatus;
  /** Suggest Beancount account mappings for a Plaid Item's unmapped accounts using AI. Counts against the plan's AI allowance; a spent allowance is refused with RESOURCE_LIMIT_REACHED. Requires ledger-content read, bank-connection read, and AI-use authority. */
  suggestPlaidAccountMapping: Array<PlaidAccountMappingSuggestion>;
  /** Suggest target accounts for unsynced Plaid transactions using AI, for one account or the whole ledger when accountId is omitted. Each suggestion names its row's `transactionId`. Counts against the plan's AI allowance; a spent allowance is refused with RESOURCE_LIMIT_REACHED. Requires ledger-content read, bank-connection read, and AI-use authority. */
  suggestPlaidTransactionCategories: Array<CategorySuggestion>;
  /** Suggest transaction categories based on payee, description, and transaction history. At least 1 and at most 500 transactions per call; split a larger import into several calls. */
  suggestTransactionCategories: Array<CategorySuggestion>;
  /** get the user */
  userProfile?: Maybe<UserProfileResponse>;
  /** Validate whether an email token is valid and not expired */
  validateEmailToken: ValidateEmailTokenResponse;
};


export type QueryAccountHierarchyArgs = {
  ledgerId?: InputMaybe<Scalars['String']['input']>;
  userId: Scalars['String']['input'];
};


export type QueryFeatureFlagsArgs = {
  userId?: InputMaybe<Scalars['String']['input']>;
};


export type QueryGenerateTempAssetDownloadUrlArgs = {
  objectKey?: InputMaybe<Scalars['String']['input']>;
  receiptObjectKey?: InputMaybe<Scalars['String']['input']>;
  s3ObjectKey?: InputMaybe<Scalars['String']['input']>;
};


export type QueryGetCliAuthRequestArgs = {
  userCode: Scalars['String']['input'];
};


export type QueryGetCliAuthSessionArgs = {
  deviceCode: Scalars['String']['input'];
};


export type QueryGetCommitDetailsArgs = {
  ledgerId: Scalars['String']['input'];
  sha: Scalars['String']['input'];
};


export type QueryGetFeedArgs = {
  limit?: Scalars['Float']['input'];
  locale?: InputMaybe<Scalars['String']['input']>;
  offset?: Scalars['Float']['input'];
  source?: InputMaybe<Scalars['String']['input']>;
};


export type QueryGetLatestLedgerCommitArgs = {
  branchName?: Scalars['String']['input'];
  ledgerId: Scalars['String']['input'];
};


export type QueryGetLedgerArgs = {
  ledgerId: Scalars['String']['input'];
};


export type QueryGetLedgerAccountDirectivesArgs = {
  ledgerId: Scalars['String']['input'];
};


export type QueryGetLedgerAccountJournalArgs = {
  ledgerId: Scalars['String']['input'];
  query: AccountJournalQueryInput;
};


export type QueryGetLedgerAccountLastEntriesArgs = {
  account?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<Scalars['String']['input']>;
  ledgerId: Scalars['String']['input'];
  time?: InputMaybe<Scalars['String']['input']>;
};


export type QueryGetLedgerAccountReportArgs = {
  account?: InputMaybe<Scalars['String']['input']>;
  accountName: Scalars['String']['input'];
  conversion?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<Scalars['String']['input']>;
  interval?: Scalars['String']['input'];
  ledgerId: Scalars['String']['input'];
  time?: InputMaybe<Scalars['String']['input']>;
};


export type QueryGetLedgerAccountsArgs = {
  ledgerId: Scalars['String']['input'];
  status?: InputMaybe<Scalars['String']['input']>;
};


export type QueryGetLedgerArchiveDownloadUrlArgs = {
  ledgerId: Scalars['String']['input'];
};


export type QueryGetLedgerAssetDownloadUrlArgs = {
  filename: Scalars['String']['input'];
  ledgerRepoId: Scalars['Int']['input'];
};


export type QueryGetLedgerAttributesArgs = {
  ledgerId: Scalars['String']['input'];
};


export type QueryGetLedgerBalanceSheetArgs = {
  account?: InputMaybe<Scalars['String']['input']>;
  conversion?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<Scalars['String']['input']>;
  interval?: Scalars['String']['input'];
  ledgerId: Scalars['String']['input'];
  time?: InputMaybe<Scalars['String']['input']>;
};


export type QueryGetLedgerBcioOptionsArgs = {
  ledgerId: Scalars['String']['input'];
};


export type QueryGetLedgerCapitalGainsArgs = {
  account?: InputMaybe<Scalars['String']['input']>;
  fromDate?: InputMaybe<Scalars['String']['input']>;
  ledgerId: Scalars['String']['input'];
  time?: InputMaybe<Scalars['String']['input']>;
  toDate?: InputMaybe<Scalars['String']['input']>;
};


export type QueryGetLedgerCollaboratorPermissionArgs = {
  collaborator: Scalars['String']['input'];
  ledgerId: Scalars['String']['input'];
};


export type QueryGetLedgerCommoditiesArgs = {
  ledgerId: Scalars['String']['input'];
  time?: InputMaybe<Scalars['String']['input']>;
};


export type QueryGetLedgerCurrenciesArgs = {
  ledgerId: Scalars['String']['input'];
};


export type QueryGetLedgerDirContentArgs = {
  dirPath?: InputMaybe<Scalars['String']['input']>;
  ledgerId: Scalars['String']['input'];
};


export type QueryGetLedgerDocumentsArgs = {
  account?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<Scalars['String']['input']>;
  ledgerId: Scalars['String']['input'];
  time?: InputMaybe<Scalars['String']['input']>;
};


export type QueryGetLedgerEntriesCountPerTypeArgs = {
  account?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<Scalars['String']['input']>;
  ledgerId: Scalars['String']['input'];
  time?: InputMaybe<Scalars['String']['input']>;
};


export type QueryGetLedgerEntryContextArgs = {
  entryHash?: InputMaybe<Scalars['String']['input']>;
  entry_hash?: InputMaybe<Scalars['String']['input']>;
  ledgerId: Scalars['String']['input'];
};


export type QueryGetLedgerErrorsArgs = {
  ledgerId: Scalars['String']['input'];
  limit?: InputMaybe<Scalars['Int']['input']>;
  offset?: InputMaybe<Scalars['Int']['input']>;
};


export type QueryGetLedgerEventsArgs = {
  account?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<Scalars['String']['input']>;
  ledgerId: Scalars['String']['input'];
  time?: InputMaybe<Scalars['String']['input']>;
};


export type QueryGetLedgerFavaOptionsArgs = {
  ledgerId: Scalars['String']['input'];
};


export type QueryGetLedgerFileArgs = {
  ledgerId: Scalars['String']['input'];
  missingAsError?: InputMaybe<Scalars['Boolean']['input']>;
  path: Scalars['String']['input'];
};


export type QueryGetLedgerHoldingsArgs = {
  account?: InputMaybe<Scalars['String']['input']>;
  conversion?: InputMaybe<Scalars['String']['input']>;
  groupBy?: InputMaybe<Scalars['String']['input']>;
  group_by?: InputMaybe<Scalars['String']['input']>;
  ledgerId: Scalars['String']['input'];
};


export type QueryGetLedgerIncomeStatementArgs = {
  account?: InputMaybe<Scalars['String']['input']>;
  conversion?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<Scalars['String']['input']>;
  interval?: Scalars['String']['input'];
  ledgerId: Scalars['String']['input'];
  time?: InputMaybe<Scalars['String']['input']>;
};


export type QueryGetLedgerIntervalTotalsArgs = {
  account?: InputMaybe<Scalars['String']['input']>;
  accountName: Scalars['String']['input'];
  conversion?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<Scalars['String']['input']>;
  interval?: Scalars['String']['input'];
  ledgerId: Scalars['String']['input'];
  time?: InputMaybe<Scalars['String']['input']>;
};


export type QueryGetLedgerJournalArgs = {
  ledgerId: Scalars['String']['input'];
  query?: InputMaybe<JournalQueryInput>;
};


export type QueryGetLedgerLinksArgs = {
  ledgerId: Scalars['String']['input'];
};


export type QueryGetLedgerManagedPricesArgs = {
  ledgerId: Scalars['String']['input'];
};


export type QueryGetLedgerNarrationTransactionsArgs = {
  ledgerId: Scalars['String']['input'];
  narration: Scalars['String']['input'];
};


export type QueryGetLedgerNarrationsArgs = {
  ledgerId: Scalars['String']['input'];
};


export type QueryGetLedgerOptionsArgs = {
  ledgerId: Scalars['String']['input'];
};


export type QueryGetLedgerOverviewArgs = {
  account?: InputMaybe<Scalars['String']['input']>;
  conversion?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<Scalars['String']['input']>;
  interval?: Scalars['String']['input'];
  ledgerId: Scalars['String']['input'];
  time?: InputMaybe<Scalars['String']['input']>;
};


export type QueryGetLedgerPayeeAccountsArgs = {
  ledgerId: Scalars['String']['input'];
  payee: Scalars['String']['input'];
};


export type QueryGetLedgerPayeeTransactionsArgs = {
  ledgerId: Scalars['String']['input'];
  payee: Scalars['String']['input'];
};


export type QueryGetLedgerPayeesArgs = {
  ledgerId: Scalars['String']['input'];
};


export type QueryGetLedgerPlaintextJournalArgs = {
  ledgerId: Scalars['String']['input'];
  query?: InputMaybe<PlaintextJournalQueryInput>;
};


export type QueryGetLedgerPostingsPerAccountArgs = {
  account?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<Scalars['String']['input']>;
  ledgerId: Scalars['String']['input'];
  time?: InputMaybe<Scalars['String']['input']>;
};


export type QueryGetLedgerRegisterArgs = {
  account: Scalars['String']['input'];
  conversion?: InputMaybe<Scalars['String']['input']>;
  ledgerId: Scalars['String']['input'];
  time?: InputMaybe<Scalars['String']['input']>;
};


export type QueryGetLedgerSizeArgs = {
  ledgerId: Scalars['String']['input'];
};


export type QueryGetLedgerSourceFilesArgs = {
  ledgerId: Scalars['String']['input'];
};


export type QueryGetLedgerTagsArgs = {
  ledgerId: Scalars['String']['input'];
};


export type QueryGetLedgerTrialBalanceArgs = {
  account?: InputMaybe<Scalars['String']['input']>;
  conversion?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<Scalars['String']['input']>;
  ledgerId: Scalars['String']['input'];
  time?: InputMaybe<Scalars['String']['input']>;
};


export type QueryGetLedgerYearsArgs = {
  ledgerId: Scalars['String']['input'];
};


export type QueryGetPlaidAccountsArgs = {
  itemId: Scalars['String']['input'];
  ledgerId: Scalars['String']['input'];
};


export type QueryGetPlaidAccountsForLedgerArgs = {
  ledgerId: Scalars['String']['input'];
};


export type QueryGetPlaidItemArgs = {
  id: Scalars['String']['input'];
};


export type QueryGetPlaidItemsArgs = {
  ledgerId: Scalars['String']['input'];
};


export type QueryGetPublicKeyArgs = {
  keyId: Scalars['Float']['input'];
};


export type QueryGetPullRequestDetailsArgs = {
  ledgerName: Scalars['String']['input'];
  ledgerOwner: Scalars['String']['input'];
  prNumber: Scalars['Int']['input'];
};


export type QueryGetUnsyncedPlaidTransactionsArgs = {
  accountId?: InputMaybe<Scalars['String']['input']>;
  ledgerId: Scalars['String']['input'];
  limit?: InputMaybe<Scalars['Float']['input']>;
  page?: InputMaybe<Scalars['Float']['input']>;
};


export type QueryGetUserByExactMatchArgs = {
  includeCurrentUser?: InputMaybe<Scalars['String']['input']>;
  keyword: Scalars['String']['input'];
};


export type QueryGetUserFollowersArgs = {
  limit?: InputMaybe<Scalars['Float']['input']>;
  page?: InputMaybe<Scalars['Float']['input']>;
  username: Scalars['String']['input'];
};


export type QueryGetUserFollowingArgs = {
  limit?: InputMaybe<Scalars['Float']['input']>;
  page?: InputMaybe<Scalars['Float']['input']>;
  username: Scalars['String']['input'];
};


export type QueryGetUserProfileArgs = {
  username: Scalars['String']['input'];
};


export type QueryGetUserRepositoriesArgs = {
  limit?: InputMaybe<Scalars['Float']['input']>;
  order?: InputMaybe<Scalars['String']['input']>;
  page?: InputMaybe<Scalars['Float']['input']>;
  q?: InputMaybe<Scalars['String']['input']>;
  sort?: InputMaybe<Scalars['String']['input']>;
  username: Scalars['String']['input'];
};


export type QueryGetUserStarredReposArgs = {
  limit?: InputMaybe<Scalars['Float']['input']>;
  page?: InputMaybe<Scalars['Float']['input']>;
  username: Scalars['String']['input'];
};


export type QueryHomeChartsArgs = {
  ledgerId?: InputMaybe<Scalars['String']['input']>;
  userId: Scalars['String']['input'];
};


export type QueryIntrospectTokenArgs = {
  token: Scalars['String']['input'];
  tokenTypeHint?: InputMaybe<Scalars['String']['input']>;
};


export type QueryJournalEntriesArgs = {
  accountFilter?: InputMaybe<Scalars['String']['input']>;
  after?: InputMaybe<Scalars['String']['input']>;
  amountMax?: InputMaybe<Scalars['Float']['input']>;
  amountMin?: InputMaybe<Scalars['Float']['input']>;
  before?: InputMaybe<Scalars['String']['input']>;
  detailed?: InputMaybe<Scalars['Boolean']['input']>;
  entryTypes?: InputMaybe<Array<Scalars['String']['input']>>;
  first?: InputMaybe<Scalars['Int']['input']>;
  groupBy?: InputMaybe<Scalars['String']['input']>;
  last?: InputMaybe<Scalars['Int']['input']>;
  searchQuery?: InputMaybe<Scalars['String']['input']>;
  sortBy?: InputMaybe<Scalars['String']['input']>;
  sortOrder?: InputMaybe<Scalars['String']['input']>;
};


export type QueryLedgerMetaArgs = {
  ledgerId?: InputMaybe<Scalars['String']['input']>;
  userId?: InputMaybe<Scalars['String']['input']>;
};


export type QueryListCommitsArgs = {
  branch?: Scalars['String']['input'];
  ledgerId: Scalars['String']['input'];
  limit?: Scalars['Int']['input'];
  page?: Scalars['Int']['input'];
};


export type QueryListLedgerCollaboratorsArgs = {
  ledgerId: Scalars['String']['input'];
  limit?: InputMaybe<Scalars['Float']['input']>;
  page?: InputMaybe<Scalars['Float']['input']>;
};


export type QueryListLedgersArgs = {
  limit?: InputMaybe<Scalars['Float']['input']>;
  page?: InputMaybe<Scalars['Float']['input']>;
};


export type QueryListPublicKeysArgs = {
  limit?: InputMaybe<Scalars['Float']['input']>;
  page?: InputMaybe<Scalars['Float']['input']>;
};


export type QueryListUserOwnedLedgersArgs = {
  limit?: InputMaybe<Scalars['Float']['input']>;
  page?: InputMaybe<Scalars['Float']['input']>;
};


export type QueryPreviewLedgerSetupArgs = {
  setup: LedgerSetupInput;
};


export type QueryPreviewPlanChangeArgs = {
  clientId: Scalars['String']['input'];
  priceId: Scalars['String']['input'];
};


export type QueryQueryShellArgs = {
  ledgerId: Scalars['String']['input'];
  query: Scalars['String']['input'];
};


export type QueryQueryShellTextArgs = {
  ledgerId: Scalars['String']['input'];
  query: Scalars['String']['input'];
};


export type QuerySearchLedgersArgs = {
  archived?: InputMaybe<Scalars['Boolean']['input']>;
  exclusive?: InputMaybe<Scalars['Boolean']['input']>;
  includeDesc?: InputMaybe<Scalars['Boolean']['input']>;
  isPrivate?: InputMaybe<Scalars['Boolean']['input']>;
  limit?: InputMaybe<Scalars['Float']['input']>;
  mode?: InputMaybe<Scalars['String']['input']>;
  order?: InputMaybe<Scalars['String']['input']>;
  page?: InputMaybe<Scalars['Float']['input']>;
  priorityOwnerId?: InputMaybe<Scalars['Float']['input']>;
  private?: InputMaybe<Scalars['Boolean']['input']>;
  q?: InputMaybe<Scalars['String']['input']>;
  sort?: InputMaybe<Scalars['String']['input']>;
  starredBy?: InputMaybe<Scalars['Float']['input']>;
  teamId?: InputMaybe<Scalars['Float']['input']>;
  template?: InputMaybe<Scalars['Boolean']['input']>;
  topic?: InputMaybe<Scalars['Boolean']['input']>;
  uid?: InputMaybe<Scalars['Float']['input']>;
};


export type QuerySuggestPlaidAccountMappingArgs = {
  itemId: Scalars['String']['input'];
  ledgerId: Scalars['String']['input'];
};


export type QuerySuggestPlaidTransactionCategoriesArgs = {
  accountId?: InputMaybe<Scalars['String']['input']>;
  ledgerId: Scalars['String']['input'];
};


export type QuerySuggestTransactionCategoriesArgs = {
  ledgerId: Scalars['String']['input'];
  transactions: Array<TransactionToCategorizeInput>;
};


export type QueryUserProfileArgs = {
  userId?: InputMaybe<Scalars['String']['input']>;
};


export type QueryValidateEmailTokenArgs = {
  token: Scalars['String']['input'];
};

export type QueryColumn = {
  __typename?: 'QueryColumn';
  dtype: Scalars['String']['output'];
  name: Scalars['String']['output'];
};

export type QueryResult = {
  __typename?: 'QueryResult';
  /** Result type: 'table' or 'text' */
  resultType: Scalars['String']['output'];
  table?: Maybe<QueryResultTable>;
  text?: Maybe<QueryResultText>;
};

export type QueryResultTable = {
  __typename?: 'QueryResultTable';
  /** Query result rows as array of arrays */
  rows: Array<Array<Scalars['JSON']['output']>>;
  t?: Maybe<Scalars['String']['output']>;
  types: Array<QueryColumn>;
};

export type QueryResultText = {
  __typename?: 'QueryResultText';
  contents: Scalars['String']['output'];
  t?: Maybe<Scalars['String']['output']>;
};

export type QueryShellTextResult = {
  __typename?: 'QueryShellTextResult';
  rowCount?: Maybe<Scalars['Int']['output']>;
  text: Scalars['String']['output'];
};

export type ReceiptParseResult = {
  __typename?: 'ReceiptParseResult';
  amount: Scalars['Float']['output'];
  currency?: Maybe<Scalars['String']['output']>;
  date?: Maybe<Scalars['String']['output']>;
  description: Scalars['String']['output'];
  payee: Scalars['String']['output'];
  sourceAccount?: Maybe<Scalars['String']['output']>;
  targetAccount?: Maybe<Scalars['String']['output']>;
};

export type ReceiptPostingInput = {
  account: Scalars['String']['input'];
  amountCurrency: Scalars['String']['input'];
  amountNumber: Scalars['String']['input'];
};

export type RegisterAssertion = {
  __typename?: 'RegisterAssertion';
  account: Scalars['String']['output'];
  currency: Scalars['String']['output'];
  number: Scalars['String']['output'];
};

export type RegisterCost = {
  __typename?: 'RegisterCost';
  currency: Scalars['String']['output'];
  date: Scalars['String']['output'];
  /** The lot's label ({100 USD, "grant-1"}), null without one; it tells apart lots with the same cost and date, such as two grants vested on one day. */
  label?: Maybe<Scalars['String']['output']>;
  number: Scalars['String']['output'];
};

export type RegisterData = {
  __typename?: 'RegisterData';
  account?: Maybe<Scalars['String']['output']>;
  rows: Array<RegisterRow>;
};

export type RegisterPosting = {
  __typename?: 'RegisterPosting';
  account: Scalars['String']['output'];
  amount: HoldingsMoney;
  cost?: Maybe<RegisterCost>;
};

export type RegisterRow = {
  __typename?: 'RegisterRow';
  /** A balance row's asserted account and amount; the row moves nothing, so it has no postings. Null on transaction rows. */
  asserted?: Maybe<RegisterAssertion>;
  balance: Scalars['JSONObject']['output'];
  change: Scalars['JSONObject']['output'];
  date: Scalars['String']['output'];
  /** A failed balance assertion's accumulated minus asserted amount; null when the check passed and on transaction rows. */
  difference?: Maybe<HoldingsMoney>;
  /** A row's `entry` is `transaction`, `balance` (an assertion, which moves nothing) or `closing`. A time window opens with one summary per account, as `bea report register` lists them: each counts its own account's legs only, not its plug on the opening-balances account, so an equity register never runs through amounts the account did not hold. Each row is valued on its own date; when a quote moved the holdings after the last row, a last `closing` row, dated the as-of date (the window's last day, else the ledger's last dated entry) and moving nothing, carries their value then, so the register ends at the trial balance's figure. There is none under `units`, `at_cost` or `units_by_cost`, and none for an income or expenses register, whose postings keep the value they had on their own dates. */
  entry: Scalars['String']['output'];
  narration?: Maybe<Scalars['String']['output']>;
  payee?: Maybe<Scalars['String']['output']>;
  postings: Array<RegisterPosting>;
};

export type RenameLedgerAccountResponse = {
  __typename?: 'RenameLedgerAccountResponse';
  accounts: Array<RenamedAccount>;
  bankMappings: Array<AccountRenameBankMapping>;
  checkError?: Maybe<Scalars['String']['output']>;
  /** Present, as false, when bean-check could not run, so the other fields say nothing; checkError says why. */
  checked?: Maybe<Scalars['Boolean']['output']>;
  /** The sha of the commit this write made; absent on a preview or a read. */
  commit?: Maybe<Scalars['String']['output']>;
  /** Each file moved from a renamed account's folder under an option "documents" root to the same place under the new name's folder, so its statements stay documents of the account. A document line that names it is rewritten to its new path and listed in files. */
  documents: Array<AccountRenameDocument>;
  dryRun: Scalars['Boolean']['output'];
  errorsAfter: Scalars['Float']['output'];
  errorsBefore: Scalars['Float']['output'];
  files: Array<AccountRenameFile>;
  from: Scalars['String']['output'];
  message: Scalars['String']['output'];
  newErrors: Array<SliceWriteError>;
  to: Scalars['String']['output'];
  /** True only when the write adds no bean-check error; gate a preview on this. */
  valid: Scalars['Boolean']['output'];
};

export type RenameLedgerFileResponse = {
  __typename?: 'RenameLedgerFileResponse';
  checkError?: Maybe<Scalars['String']['output']>;
  /** Present, as false, when bean-check could not run, so the other fields say nothing; checkError says why. */
  checked?: Maybe<Scalars['Boolean']['output']>;
  /** The sha of the commit this write made; absent on a preview or a read. */
  commit?: Maybe<Scalars['String']['output']>;
  dryRun: Scalars['Boolean']['output'];
  errorsAfter: Scalars['Float']['output'];
  errorsBefore: Scalars['Float']['output'];
  message: Scalars['String']['output'];
  newErrors: Array<SliceWriteError>;
  newPath: Scalars['String']['output'];
  oldPath: Scalars['String']['output'];
  /** Per-file rewritten include lines; populated on dry runs only */
  preview: Array<RenamePreviewFile>;
  updatedIncludes: Array<Scalars['String']['output']>;
  /** True only when the write adds no bean-check error; gate a preview on this. */
  valid: Scalars['Boolean']['output'];
};

export type RenamePreviewFile = {
  __typename?: 'RenamePreviewFile';
  path: Scalars['String']['output'];
  text: Scalars['String']['output'];
};

export type RenamedAccount = {
  __typename?: 'RenamedAccount';
  from: Scalars['String']['output'];
  to: Scalars['String']['output'];
};

/** The email report status (deprecated) */
export enum ReportStatus {
  Monthly = 'MONTHLY',
  Off = 'OFF',
  Weekly = 'WEEKLY'
}

export type RepositoryListItem = {
  __typename?: 'RepositoryListItem';
  description?: Maybe<Scalars['String']['output']>;
  fullName: Scalars['String']['output'];
  isPrivate: Scalars['Boolean']['output'];
  name: Scalars['String']['output'];
  starsCount?: Maybe<Scalars['Float']['output']>;
  updatedAt: Scalars['DateTimeISO']['output'];
};

export type RepositoryListResponse = {
  __typename?: 'RepositoryListResponse';
  repositories: Array<RepositoryListItem>;
  total: Scalars['Float']['output'];
};

export type RequestSignInRecoveryResponse = {
  __typename?: 'RequestSignInRecoveryResponse';
  success: Scalars['Boolean']['output'];
};

export type ResetPasswordResponse = {
  __typename?: 'ResetPasswordResponse';
  success: Scalars['Boolean']['output'];
};

export type RevertLedgerCommitResponse = {
  __typename?: 'RevertLedgerCommitResponse';
  /** Bank mappings moved back, when the commit renamed an account (renameAccount); empty otherwise. */
  bankMappings: Array<AccountRenameBankMapping>;
  checkError?: Maybe<Scalars['String']['output']>;
  /** Present, as false, when bean-check could not run, so the other fields say nothing; checkError says why. */
  checked?: Maybe<Scalars['Boolean']['output']>;
  /** The sha of the revert commit; absent on a preview, and when another commit landed in between. */
  commit?: Maybe<Scalars['String']['output']>;
  dryRun: Scalars['Boolean']['output'];
  errorsAfter: Scalars['Float']['output'];
  errorsBefore: Scalars['Float']['output'];
  /** Each file the commit touched, and what the revert does to it. */
  files: Array<RevertedFile>;
  /** The revert's own commit message. */
  message: Scalars['String']['output'];
  newErrors: Array<SliceWriteError>;
  /** The full sha of the commit the revert undoes. */
  sha: Scalars['String']['output'];
  /** The first line of that commit's message. */
  subject: Scalars['String']['output'];
  /** True only when the write adds no bean-check error; gate a preview on this. */
  valid: Scalars['Boolean']['output'];
};

export type RevertedFile = {
  __typename?: 'RevertedFile';
  /** What the revert does to the file: created, updated or deleted. */
  change: Scalars['String']['output'];
  path: Scalars['String']['output'];
};

/** A plan change that takes effect at the end of the paid period. Nothing is charged until then. */
export type ScheduledPlanChange = {
  __typename?: 'ScheduledPlanChange';
  effectiveAt: Scalars['DateTimeISO']['output'];
  /** The billing cycle the change moves to: `month` or `year`. Null for a price outside the catalog. */
  interval?: Maybe<Scalars['String']['output']>;
  priceId: Scalars['String']['output'];
  /** The tier the change moves to, as `userProfile.tier` names it. Null for a price outside the catalog. */
  tier?: Maybe<Scalars['String']['output']>;
};

export type SearchUser = {
  __typename?: 'SearchUser';
  /** The match's email, returned only when the keyword was that email */
  email?: Maybe<Scalars['String']['output']>;
  username: Scalars['String']['output'];
};

export type SendForgotPasswordLinkResponse = {
  __typename?: 'SendForgotPasswordLinkResponse';
  success: Scalars['Boolean']['output'];
};

export type SerializableTreeNode = {
  __typename?: 'SerializableTreeNode';
  account: Scalars['String']['output'];
  balance: Scalars['JSONObject']['output'];
  balanceChildren: Scalars['JSONObject']['output'];
  children: Array<Scalars['JSONObject']['output']>;
  cost?: Maybe<Scalars['JSONObject']['output']>;
  costChildren?: Maybe<Scalars['JSONObject']['output']>;
  hasTxns: Scalars['Boolean']['output'];
};

export type SignUpResponse = {
  __typename?: 'SignUpResponse';
  expireAt: Scalars['String']['output'];
  sessionId: Scalars['String']['output'];
  /** Set only on a self-hosted deployment, where sign-up needs no email verification: the account already exists and this is its session token (also set as the auth cookie). Absent means the code in the email must be verified with verifySignUpOtp. */
  token?: Maybe<Scalars['String']['output']>;
  tokenExpireAt?: Maybe<Scalars['DateTimeISO']['output']>;
};

export type SlicePreviewFile = {
  __typename?: 'SlicePreviewFile';
  path: Scalars['String']['output'];
  text: Scalars['String']['output'];
};

export type SliceWriteError = {
  __typename?: 'SliceWriteError';
  /** The engine's stable error code, such as E3001 */
  code?: Maybe<Scalars['String']['output']>;
  message: Scalars['String']['output'];
  source?: Maybe<Scalars['String']['output']>;
};

export type StarLedgerResponse = {
  __typename?: 'StarLedgerResponse';
  isStarred: Scalars['Boolean']['output'];
  message?: Maybe<Scalars['String']['output']>;
  success: Scalars['Boolean']['output'];
};

/** What the app attaches to a store purchase so the purchase names this account. */
export type StoreBillingIdentity = {
  __typename?: 'StoreBillingIdentity';
  /** Apple's appAccountToken. */
  appleAppAccountToken: Scalars['String']['output'];
  /** Google Play's obfuscated account ID. */
  googleObfuscatedAccountId: Scalars['String']['output'];
};

export type StorePlan = {
  __typename?: 'StorePlan';
  interval: Scalars['String']['output'];
  tier: Scalars['String']['output'];
};

/** A store plan still running beside a Stripe purchase. */
export type StorePlanOverlap = {
  __typename?: 'StorePlanOverlap';
  /** Whether the first Stripe charge waits for the store plan to end; otherwise it is charged today. */
  deferred: Scalars['Boolean']['output'];
  /** When the store plan ends. */
  endsAt: Scalars['DateTimeISO']['output'];
  provider: BillingSource;
};

/** The store a purchase was made in. */
export enum StoreProvider {
  AppStore = 'APP_STORE',
  GooglePlay = 'GOOGLE_PLAY'
}

/** A store purchase the server verified with the store and recorded for this account. */
export type StorePurchase = {
  __typename?: 'StorePurchase';
  /** When the paid or grace period ends. */
  accessEndsAt?: Maybe<Scalars['DateTimeISO']['output']>;
  /** PRODUCTION, or SANDBOX for App Review, TestFlight and test purchases. */
  environment: Scalars['String']['output'];
  /** Whether the purchase gives this account its plan now. */
  grantsPlan: Scalars['Boolean']['output'];
  interval?: Maybe<Scalars['String']['output']>;
  productId: Scalars['String']['output'];
  provider: StoreProvider;
  /** ACTIVE, GRACE, PENDING, ON_HOLD, EXPIRED, REVOKED or UNKNOWN. */
  status: Scalars['String']['output'];
  tier?: Maybe<Scalars['String']['output']>;
  willRenew: Scalars['Boolean']['output'];
};

export type StoreSubscriptionSummary = {
  __typename?: 'StoreSubscriptionSummary';
  /** When the paid or grace period ends. */
  accessEndsAt?: Maybe<Scalars['DateTimeISO']['output']>;
  interval?: Maybe<Scalars['String']['output']>;
  /** The web page that manages this plan. Apple has none, so App Store plans are managed on the device. */
  managementUrl?: Maybe<Scalars['String']['output']>;
  productId: Scalars['String']['output'];
  provider: BillingSource;
  /** The plan the store moves to at the next renewal. */
  scheduledChange?: Maybe<StorePlan>;
  status: Scalars['String']['output'];
  /** Absent for a product outside the catalog. */
  tier?: Maybe<Scalars['String']['output']>;
  willRenew: Scalars['Boolean']['output'];
};

export type Subscription = {
  __typename?: 'Subscription';
  cancelAt?: Maybe<Scalars['DateTimeISO']['output']>;
  cancelAtPeriodEnd: Scalars['Boolean']['output'];
  canceledAt?: Maybe<Scalars['DateTimeISO']['output']>;
  clientId: Scalars['String']['output'];
  currentPeriodEnd: Scalars['DateTimeISO']['output'];
  currentPeriodStart: Scalars['DateTimeISO']['output'];
  id: Scalars['ID']['output'];
  items: Array<SubscriptionItem>;
  /** The latest invoice and what it collected, discounts applied; on the full subscription view. */
  latestInvoice?: Maybe<SubscriptionInvoice>;
  /** What the next renewal charges, in minor units, after the discounts still running then. Null when the plan ends or changes at the period end. */
  nextChargeAmount?: Maybe<Scalars['Int']['output']>;
  /** With past_due: when Stripe next retries the failed renewal. The plan is kept until it stops retrying. */
  nextPaymentAttempt?: Maybe<Scalars['DateTimeISO']['output']>;
  /** The card renewals and plan changes charge, when known. */
  paymentMethod?: Maybe<PaymentMethodSummary>;
  /** The change scheduled for the end of the paid period; cancelScheduledPlanChange undoes it. */
  scheduledChange?: Maybe<ScheduledPlanChange>;
  status: Scalars['String']['output'];
};

export type SubscriptionActionResult = {
  __typename?: 'SubscriptionActionResult';
  message?: Maybe<Scalars['String']['output']>;
  success: Scalars['Boolean']['output'];
};

export type SubscriptionInvoice = {
  __typename?: 'SubscriptionInvoice';
  /** Collected, in minor units, discounts applied. */
  amountPaid: Scalars['Int']['output'];
  billingReason?: Maybe<Scalars['String']['output']>;
  /** When Stripe created the invoice. */
  created: Scalars['DateTimeISO']['output'];
  currency: Scalars['String']['output'];
  id: Scalars['ID']['output'];
};

export type SubscriptionItem = {
  __typename?: 'SubscriptionItem';
  id: Scalars['ID']['output'];
  price: SubscriptionPrice;
  product?: Maybe<SubscriptionProduct>;
  quantity: Scalars['Float']['output'];
};

export type SubscriptionPrice = {
  __typename?: 'SubscriptionPrice';
  amount: Scalars['Float']['output'];
  currency: Scalars['String']['output'];
  id: Scalars['ID']['output'];
  interval: Scalars['String']['output'];
  intervalCount?: Maybe<Scalars['Float']['output']>;
  trialPeriodDays?: Maybe<Scalars['Float']['output']>;
};

export type SubscriptionProduct = {
  __typename?: 'SubscriptionProduct';
  description?: Maybe<Scalars['String']['output']>;
  id: Scalars['ID']['output'];
  images?: Maybe<Array<Scalars['String']['output']>>;
  name: Scalars['String']['output'];
};

export type SubscriptionSessionResult = {
  __typename?: 'SubscriptionSessionResult';
  message?: Maybe<Scalars['String']['output']>;
  sessionId?: Maybe<Scalars['String']['output']>;
  sessionUrl?: Maybe<Scalars['String']['output']>;
  success: Scalars['Boolean']['output'];
};

export type TempAssetDownloadUrl = {
  __typename?: 'TempAssetDownloadUrl';
  downloadUrl: Scalars['String']['output'];
  expiresIn: Scalars['Float']['output'];
};

export type TempAssetUploadUrl = {
  __typename?: 'TempAssetUploadUrl';
  expiresIn: Scalars['Float']['output'];
  objectKey: Scalars['String']['output'];
  /** Headers the PUT must send; present when mimeType was given, which the URL signs. */
  uploadHeaders?: Maybe<Scalars['JSONObject']['output']>;
  uploadUrl: Scalars['String']['output'];
};

export type TierQuotaItem = {
  __typename?: 'TierQuotaItem';
  aiCfoTokensMax: Scalars['Float']['output'];
  maxCollaboratorsPerLedger: Scalars['Float']['output'];
  maxDirectives: Scalars['Float']['output'];
  maxLedgers: Scalars['Float']['output'];
  /** Each ledger's size limit in KB (1 MB = 1024 KB): the uncompressed bytes of every file in its main tree, attached documents included. -1 means unlimited. */
  maxRepoSizeKb: Scalars['Float']['output'];
  tier: Scalars['String']['output'];
};

export type TokenAuthResponse = {
  __typename?: 'TokenAuthResponse';
  expireAt: Scalars['DateTimeISO']['output'];
  token: Scalars['String']['output'];
};

export type Transaction = {
  __typename?: 'Transaction';
  date: Scalars['String']['output'];
  links?: Maybe<Array<Scalars['String']['output']>>;
  narration?: Maybe<Scalars['String']['output']>;
  payee?: Maybe<Scalars['String']['output']>;
  postings: Array<Posting>;
  tags?: Maybe<Array<Scalars['String']['output']>>;
};

export type TransactionToCategorizeInput = {
  amount: Scalars['Float']['input'];
  date: Scalars['String']['input'];
  description: Scalars['String']['input'];
  payee: Scalars['String']['input'];
  rowIndex: Scalars['Int']['input'];
};

export type TrialBalanceData = {
  __typename?: 'TrialBalanceData';
  assetsHierarchyData: SerializableTreeNode;
  equityHierarchyData: SerializableTreeNode;
  expensesHierarchyData: SerializableTreeNode;
  incomeHierarchyData: SerializableTreeNode;
  liabilitiesHierarchyData: SerializableTreeNode;
  /** Trees for posted accounts outside the entry file's five roots, sorted by root. */
  otherHierarchyData?: Maybe<Array<SerializableTreeNode>>;
  /** The rest of what the roots leave unbalanced, negated per currency. It is the rounding Beancount's tolerance accepted in transactions no price weighs (two 3.333 USD legs against -6.67 USD leave 0.004 USD), valued like the roots. With a time filter it starts at the period's first day, since the opening balances net earlier transactions. {} when there is none. Null whenever valuationAdjustment is. */
  roundingResidual?: Maybe<Scalars['JSONObject']['output']>;
  /** What valuing leaves the roots unbalanced by, negated per currency (a holding's unrealized gain, a currency's translation, at cost a priced exchange's conversion). All roots plus this and roundingResidual sum to zero. {} when there is none. The equity tree leaves the time filter's conversion booking to it. Null under units and units_by_cost, with ledger errors, and while a root holds a commodity the conversion could not value. */
  valuationAdjustment?: Maybe<Scalars['JSONObject']['output']>;
};

export type UpdateSourceSliceInput = {
  /** Commit the edit even when it would add bean-check errors (VALIDATION_FAILED), instead of refusing */
  allowInvalid?: InputMaybe<Scalars['Boolean']['input']>;
  /** Alias of allowInvalid. */
  allow_invalid?: InputMaybe<Scalars['Boolean']['input']>;
  /** Run every check and return the preview without committing */
  dryRun?: InputMaybe<Scalars['Boolean']['input']>;
  /** Alias of dryRun, as MCP spells it. */
  dry_run?: InputMaybe<Scalars['Boolean']['input']>;
  /** The entry's hash. One of entryHash/entry_hash is required. */
  entryHash?: InputMaybe<Scalars['String']['input']>;
  /** Alias of entryHash, as list output spells it. */
  entry_hash?: InputMaybe<Scalars['String']['input']>;
  newContent: Scalars['String']['input'];
  sha256sum: Scalars['String']['input'];
};

export type UpdateSourceSliceResponse = {
  __typename?: 'UpdateSourceSliceResponse';
  /** The sha of the commit this write made; absent on a preview or a read. */
  commit?: Maybe<Scalars['String']['output']>;
  dryRun: Scalars['Boolean']['output'];
  entryHash: Scalars['String']['output'];
  errorsAfter: Scalars['Float']['output'];
  errorsBefore: Scalars['Float']['output'];
  message: Scalars['String']['output'];
  /** The entry's public ID after the commit — use it for the next edit, not entryHash. */
  newEntryHash: Scalars['String']['output'];
  newErrors: Array<SliceWriteError>;
  newSha256sum: Scalars['String']['output'];
  /** Per-file affected text; populated on dry runs only */
  preview: Array<SlicePreviewFile>;
  /** True when the edit leaves the entry's text as it was: nothing was written and no commit was made. */
  unchanged: Scalars['Boolean']['output'];
  /** True only when the write adds no bean-check error; gate a preview on this. */
  valid: Scalars['Boolean']['output'];
};

export type UpgradeSubscriptionResult = {
  __typename?: 'UpgradeSubscriptionResult';
  clientSecret?: Maybe<Scalars['String']['output']>;
  message?: Maybe<Scalars['String']['output']>;
  newTier?: Maybe<Scalars['String']['output']>;
  subscriptionId?: Maybe<Scalars['String']['output']>;
  success: Scalars['Boolean']['output'];
};

export type User = {
  __typename?: 'User';
  active?: Maybe<Scalars['Boolean']['output']>;
  created?: Maybe<Scalars['String']['output']>;
  email?: Maybe<Scalars['String']['output']>;
  fullName?: Maybe<Scalars['String']['output']>;
  id?: Maybe<Scalars['Float']['output']>;
  isAdmin?: Maybe<Scalars['Boolean']['output']>;
  lastLogin?: Maybe<Scalars['String']['output']>;
  login?: Maybe<Scalars['String']['output']>;
};

export type UserActivityFeedItem = {
  __typename?: 'UserActivityFeedItem';
  content: Scalars['String']['output'];
  createdAt: Scalars['DateTimeISO']['output'];
  id: Scalars['String']['output'];
  repoFullName?: Maybe<Scalars['String']['output']>;
  repoName?: Maybe<Scalars['String']['output']>;
  type: Scalars['String']['output'];
};

export type UserLimits = {
  __typename?: 'UserLimits';
  collaboratorsPerLedgerMax: Scalars['Float']['output'];
  ledgersMax: Scalars['Float']['output'];
  ledgersUsed: Scalars['Float']['output'];
  maxDirectives: Scalars['Float']['output'];
};

export type UserListItem = {
  __typename?: 'UserListItem';
  avatarUrl?: Maybe<Scalars['String']['output']>;
  bio?: Maybe<Scalars['String']['output']>;
  fullName?: Maybe<Scalars['String']['output']>;
  username: Scalars['String']['output'];
};

export type UserListResponse = {
  __typename?: 'UserListResponse';
  total: Scalars['Float']['output'];
  users: Array<UserListItem>;
};

export type UserProfile = {
  __typename?: 'UserProfile';
  avatarUrl?: Maybe<Scalars['String']['output']>;
  bio?: Maybe<Scalars['String']['output']>;
  created?: Maybe<Scalars['DateTimeISO']['output']>;
  followersCount: Scalars['Float']['output'];
  followingCount: Scalars['Float']['output'];
  fullName?: Maybe<Scalars['String']['output']>;
  location?: Maybe<Scalars['String']['output']>;
  starredReposCount: Scalars['Float']['output'];
  username: Scalars['String']['output'];
  website?: Maybe<Scalars['String']['output']>;
};

export type UserProfileResponse = {
  __typename?: 'UserProfileResponse';
  avatarUrl?: Maybe<Scalars['String']['output']>;
  /** Saved currency preference (ADR026): the currency a creation flow suggests first. API creation never reads it. */
  defaultCurrency?: Maybe<Scalars['String']['output']>;
  email: Scalars['String']['output'];
  emailReportStatus?: Maybe<ReportStatus>;
  firstName?: Maybe<Scalars['String']['output']>;
  hasEverSubscribed: Scalars['Boolean']['output'];
  id: Scalars['String']['output'];
  lastName?: Maybe<Scalars['String']['output']>;
  limits: UserLimits;
  locale: Scalars['String']['output'];
  tier: Scalars['String']['output'];
  username?: Maybe<Scalars['String']['output']>;
};

export type UserRepository = {
  __typename?: 'UserRepository';
  createdAt: Scalars['DateTimeISO']['output'];
  description?: Maybe<Scalars['String']['output']>;
  fullName: Scalars['String']['output'];
  isPrivate: Scalars['Boolean']['output'];
  name: Scalars['String']['output'];
  updatedAt: Scalars['DateTimeISO']['output'];
};

/** One page of a profile's ledgers */
export type UserRepositoryPage = {
  __typename?: 'UserRepositoryPage';
  repositories: Array<UserRepository>;
  /** How many ledgers match, across every page */
  total: Scalars['Float']['output'];
};

export type ValidateEmailTokenResponse = {
  __typename?: 'ValidateEmailTokenResponse';
  isValid: Scalars['Boolean']['output'];
};
