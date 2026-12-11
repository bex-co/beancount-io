import { isUnsupportedDocumentError } from "../../common/graphql-unsupported";
import { BillingSource } from "../../generated-graphql/types";

export type AccountDeletionOutcome = "deleted" | "failed";

/**
 * Run an account deletion and settle it into the outcome the screen reports.
 * The session is signed out only once the server confirms the deletion: a
 * refused or failed request leaves the user signed in, and it must be reported
 * as a failure rather than dissolving into a screen that looks untouched.
 */
export async function runAccountDeletion({
  deleteAccount,
  signOut,
}: {
  deleteAccount: () => Promise<boolean>;
  signOut: () => Promise<void>;
}): Promise<AccountDeletionOutcome> {
  let deleted: boolean;
  try {
    deleted = await deleteAccount();
  } catch {
    return "failed";
  }
  if (!deleted) return "failed";
  // The account is gone either way: a sign-out that throws (the same Keychain
  // failure as a Log out, w21/967) must not turn the deletion into no word at
  // all (w21/968).
  try {
    await signOut();
  } catch {
    // Reported as deleted below; the screen goes to Welcome regardless.
  }
  return "deleted";
}

/** Who bills the plan, as the `AccountDeletionBilling` document reads it. */
export interface DeletionBilling {
  source: BillingSource;
  store: { provider: BillingSource; willRenew: boolean } | null;
}

/**
 * What Delete Account says before it asks for confirmation: nothing more, that
 * an App Store subscription keeps billing, or that the read failed.
 */
export type DeletionBillingCheck = "clear" | "appStoreKeepsBilling" | "failed";

/**
 * Whether an App Store subscription keeps billing after the account is gone
 * (ADR 001 D10). Deletion cancels Stripe and Google Play renewals itself, but
 * only the subscriber can cancel Apple's. A renewal in billing retry still
 * counts: the server reports it as `willRenew`.
 */
export function appStoreKeepsBilling(billing: DeletionBilling): boolean {
  return (
    billing.source === BillingSource.AppStore &&
    billing.store?.provider === BillingSource.AppStore &&
    billing.store.willRenew
  );
}

/**
 * Read who bills the plan before Delete Account asks for confirmation. Only
 * beancount.io sells through the stores, so another server is not asked, and
 * a server that rejects the document predates store billing. Any other failure
 * stops the deletion, so a dropped request cannot skip the warning.
 */
export async function checkDeletionBilling({
  officialServer,
  read,
}: {
  officialServer: boolean;
  read: () => Promise<{
    data?: { subscriptionStatus: { billing: DeletionBilling } } | null;
    error?: unknown;
  }>;
}): Promise<DeletionBillingCheck> {
  if (!officialServer) return "clear";
  let result: Awaited<ReturnType<typeof read>>;
  try {
    result = await read();
  } catch (error) {
    // A thrown error reads like a returned one.
    result = { error };
  }
  const billing = result.data?.subscriptionStatus.billing;
  if (!billing) {
    return isUnsupportedDocumentError(result.error) ? "clear" : "failed";
  }
  return appStoreKeepsBilling(billing) ? "appStoreKeepsBilling" : "clear";
}

export type AppStoreWarningAction = "manage" | "continue" | "cancel";

/**
 * The warning's buttons. On iOS, StoreKit's subscriptions sheet comes first.
 * Android cannot open it, and the app links to no store but its own (D14), so
 * there the warning only says where to cancel.
 */
export function appStoreWarningActions(os: string): AppStoreWarningAction[] {
  return os === "ios"
    ? ["manage", "continue", "cancel"]
    : ["continue", "cancel"];
}
