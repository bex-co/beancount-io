import type { IModels } from "@/foundation/models";
import type { DbExecutor } from "@/drizzle/drizzle";
import { getTierLimits } from "@/features/stripe/service/stripe";
import { getUserTier } from "@/features/stripe/operations/get-user-tier";
import {
  BadUserInputError,
  echoValue,
  NotFoundError,
  ConflictError,
  InternalServerError,
  RateLimitedError,
  ServiceUnavailableError,
  UnauthenticatedError,
  ValidationError,
} from "@/shared/errors";
import {
  countOwnedLedgers,
  ownedLedgerRefs,
  type LedgerRef,
  type OwnedLedger,
} from "@/features/ledger/operations/owned-ledgers";
import { isLedgerGone } from "@/features/ledger/operations/is-ledger-gone";
import { queueReceiptCleanup } from "@/features/ledger/operations/queue-receipt-cleanup";
import {
  endBanksAtPlaid,
  removeBankConnections,
} from "@/features/ledger/operations/remove-bank-connections";
import { revokePinnedCredentials } from "@/features/ledger/operations/revoke-pinned-credentials";
import type { LedgerPinCache } from "@/features/ledger/utils/ledger-pin-resolver";
import { type FavaApiClient, unwrapFavaResponse } from "@/foundation/fava";
import type Stripe from "stripe";
import { lock, LOCK_KEYS } from "@/shared/lock";
import { ReportStatus } from "@/features/auth/utils/report-status";
import {
  assertValidUsername,
  UsernameUnavailableError,
} from "@/features/auth/utils/username-rule";
import {
  type AccountPurgeStore,
  forgetAccountPurge,
  recordAccountPurge,
} from "@/features/auth/operations/account-purge-record";
import {
  findGitHostAccount,
  type GitHost,
  type GitHostClients,
  renameGitHostAccount,
  reportInDoubt,
  setGitHostEmail,
} from "@/features/auth/operations/git-host-account";
import type { User } from "@/features/auth/data/user-model/types";
import type { IStripeService } from "@/features/stripe/service/stripe-service";
import type { IStoreBillingService } from "@/features/store-billing/service/store-billing-service";
import type { IFavaClientFactory } from "@/foundation/clients/fava-client-factory";
import type { PlaidItem } from "@/features/plaid/data/plaid-item-model";
import type { IPlaidClient } from "@/features/plaid/service/plaid-client";
import type { IAssetStorageService } from "@/features/s3/service/asset-storage-service";
import { processBatch } from "@/shared/batch-processor";
import { logger } from "@/shared/logger";
import { summarizeHttpError } from "@/shared/http-error-summary";
import { parseLedgerId } from "@/shared/str";
import { isSupportedCurrency } from "@/features/ledger/setup";
import type { Identity } from "@/server/api/identity";
import {
  AUTHORIZATION_ACTIONS,
  type IAuthorizationService,
  userResource,
} from "@/server/api/authorization";

const accountLogger = logger.child({ module: "account-service" });

/**
 * How soon the list of a leaving user's ledgers must fail to be read again.
 * One that is never answered takes the ledger client's whole limit, and its
 * owner is waiting.
 */
const LIST_AGAIN_WITHIN_MS = 10_000;

type UserLimits = {
  ledgersUsed: number;
  ledgersMax: number;
  collaboratorsPerLedgerMax: number;
  maxDirectives: number;
};

/**
 * An updateProfile request. Names are written as before, an omitted one as
 * empty, unless the request carries only `defaultCurrency`: a currency-only
 * update leaves the names alone. `defaultCurrency: null` clears it.
 */
export type ProfileUpdate = {
  firstName?: string | null;
  lastName?: string | null;
  defaultCurrency?: string | null;
};

export type UserProfile = {
  id: string;
  email: string;
  locale: string;
  firstName: string;
  lastName: string;
  /**
   * ADR026 saved currency preference, or null. A suggestion for creation
   * flows only: API creation never reads it.
   */
  defaultCurrency: string | null;
  /** Uploaded avatar, falling back to the email's Gravatar. */
  avatarUrl: string;
  emailReportStatus: ReportStatus;
  username: string;
  tier: string;
  limits: UserLimits;
  /** Whether the user has ever had a subscription (past or present). */
  hasEverSubscribed: boolean;
};

/**
 * One collaborator-search match. `email` is set only when the searcher typed
 * that email: usernames are public, so echoing the email for a username match
 * would turn any handle into its owner's private address.
 */
export type UserSearchMatch = {
  username: string;
  email: string | null;
};

export interface IAccountService {
  getUserProfile(
    identity: Identity,
    targetUserId: string,
  ): Promise<UserProfile | null>;
  updateUsername(
    identity: Identity,
    username: string,
  ): Promise<UserProfile | null>;
  updateEmail(userId: string, email: string): Promise<void>;
  updateProfile(
    identity: Identity,
    update: ProfileUpdate,
  ): Promise<UserProfile | null>;
  deleteAccount(identity: Identity): Promise<boolean>;
  findUsersByEmailOrUsername(
    identity: Identity,
    keyword: string,
    includeCurrentUser: boolean,
  ): Promise<UserSearchMatch[]>;
}

/** The ledgers that a deletion purges, and whether a retry would find them. */
type AccountPurge = { ledgers: LedgerRef[]; recorded: boolean };

/** The ledger service's answer for a user that is already gone. */
function isAlreadyPurged(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { status?: unknown }).status === 404
  );
}

export class AccountService implements IAccountService {
  constructor(
    private readonly models: Pick<
      IModels,
      | "user"
      | "paidCustomer"
      | "jwt"
      | "oauthGrant"
      | "emailToken"
      | "magicLinkToken"
      | "plaidItem"
      | "apiKey"
      | "oidcIdentity"
      | "storeSubscription"
      | "billingIdentity"
      | "receiptCleanup"
    >,
    private readonly db: DbExecutor,
    private readonly stripe: IStripeService,
    private readonly favaClientFactory: IFavaClientFactory,
    private readonly plaidClient: IPlaidClient,
    private readonly authorization: IAuthorizationService,
    private readonly storeBilling: Pick<
      IStoreBillingService,
      "cancelGooglePlayRenewals" | "grantedStoreTiers"
    >,
    /** Told when the account's ledgers are renamed or deleted with it; absent
     * where no credential pin is resolved. */
    private readonly pinCache?: LedgerPinCache,
    /** Deletes a deleted account's uploads; absent unless `RECEIPT_DELETION`
     * is on. */
    private readonly uploads?: Pick<IAssetStorageService, "deleteTempAssetsOf">,
    /** Keeps the ledgers of an unfinished deletion for its retry; absent where
     * no account is deleted. */
    private readonly purgeStore?: AccountPurgeStore,
    /** Says which account on the Git host is the user's when an answer about
     * it was lost; absent where none is changed. */
    private readonly gitea?: GitHostClients,
  ) {}

  private gitHost = (): GitHost => ({
    admin: this.favaClientFactory.getAdminClient().admin,
    gitea: this.gitea,
  });

  public getUserProfile = async (
    identity: Identity,
    targetUserId: string,
  ): Promise<UserProfile | null> => {
    // Empty or whitespace-only userId passes REST/MCP string schemas and
    // GraphQL's nullable String, so guard here for all three surfaces before
    // building a malformed `user:` resource for the PDP (w31-routine/037).
    if (targetUserId.trim() === "") {
      throw new BadUserInputError(
        "userId must not be empty",
        "userId",
        "Omit userId to read your own profile, or pass your own user ID.",
      );
    }
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.USER_PROFILE_READ,
      resource: userResource(targetUserId),
    });
    return this.loadUserProfile(targetUserId);
  };

  private loadUserProfile = async (
    userId: string,
    followed = false,
  ): Promise<UserProfile | null> => {
    const user = await this.models.user.getById(this.db, userId);
    if (!user) {
      return null;
    }

    let signInRefused = false;
    const [tier, paidCustomers, ledgersUsed] = await Promise.all([
      getUserTier({
        stripe: this.stripe,
        stores: this.storeBilling,
        userId,
      }),
      // A paidCustomer row is created on checkout completion and persists after
      // cancellation, so its existence marks that the user has ever subscribed.
      this.models.paidCustomer.findByUserId(this.db, userId),
      this.favaClientFactory.getApiContext(userId).then(({ favaApiClient }) =>
        countOwnedLedgers(favaApiClient, user.ledger_username).catch(
          // A profile still loads when the ledger service cannot list.
          (error: unknown) => {
            signInRefused = error instanceof UnauthenticatedError;
            accountLogger.warn(
              "Could not count owned ledgers for the profile",
              {
                errorType: error instanceof Error ? error.name : typeof error,
              },
            );
            return 0;
          },
        ),
      ),
    ]);
    if (signInRefused && !followed && (await this.followGitHostName(user))) {
      return this.loadUserProfile(userId, true);
    }
    const tierLimits = getTierLimits(tier);
    const hasEverSubscribed = paidCustomers.length > 0;

    return {
      id: user.id,
      email: user.email,
      locale: user.locale,
      firstName: user.firstName ?? "",
      lastName: user.lastName ?? "",
      defaultCurrency: user.defaultCurrency ?? null,
      avatarUrl: user.avatarUrl,
      // Report subscription has been removed - return OFF for API compatibility
      emailReportStatus: ReportStatus.OFF,
      username: user.ledger_username ?? "",
      tier,
      limits: {
        ledgersUsed,
        ledgersMax: tierLimits.maxLedgers,
        collaboratorsPerLedgerMax: tierLimits.maxCollaboratorsPerLedger,
        maxDirectives: tierLimits.maxDirectives,
      },
      hasEverSubscribed,
    };
  };

  /**
   * Take over the name that the user's account has on the Git host, when that
   * host refuses the one we have. A change of username that was made without
   * our hearing of it, or whose commit failed, leaves the two apart, and then
   * none of the user's ledgers can be reached. The profile is the first thing
   * that every client reads, so it is mended there. Never throws.
   * @returns whether our row now has another name than `seen`
   */
  private followGitHostName = async (seen: User): Promise<boolean> => {
    const { gitea } = this;
    if (!gitea) return false;
    const { id: userId } = seen;
    try {
      const name = await lock.acquire(
        LOCK_KEYS.USER.updateUsername(userId),
        () =>
          this.db.transaction(async (tx) => {
            const user = await this.models.user.getByIdForUpdate(tx, userId);
            // A change that was under way has finished since.
            if (user?.ledger_username !== seen.ledger_username) {
              return user?.ledger_username;
            }
            const account = await findGitHostAccount(gitea, user);
            const holder =
              account &&
              (await this.models.user.getUserByUsername(tx, account.login));
            if (!account || (holder && holder.id !== userId)) {
              reportInDoubt(userId);
              return user.ledger_username;
            }
            await this.models.user.updateUsername(tx, userId, account.login);
            return account.login;
          }),
      );
      if (name === undefined || name === seen.ledger_username) return false;
      this.pinCache?.forget();
      accountLogger.warn("An account took the name it has on the Git host", {
        userId,
      });
      return true;
    } catch (error) {
      accountLogger.warn("Could not ask the Git host for an account's name", {
        userId,
        error: summarizeHttpError(error),
      });
      return false;
    }
  };

  public updateUsername = async (
    identity: Identity,
    username: string,
  ): Promise<UserProfile | null> => {
    const { userId } = identity;
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.USER_PROFILE_UPDATE,
      resource: userResource(userId),
    });
    const lockKey = LOCK_KEYS.USER.updateUsername(userId);
    await lock.acquire(lockKey, async () => {
      const user = await this.models.user.getById(this.db, userId);
      if (!user) {
        throw new NotFoundError("User", userId);
      }
      // Before the conflict check and the git-host rename: a name sign-up would
      // refuse was otherwise stored, or failed upstream as a generic error. The
      // name the user has may be older than the rule, and is no change.
      if (username !== user.ledger_username) assertValidUsername(username);

      const existingUser = await this.models.user.getUserByUsername(
        this.db,
        username,
      );
      if (existingUser && existingUser.id !== userId) {
        throw new UsernameUnavailableError(username);
      }

      await this.db.transaction(async (tx) => {
        await this.models.user.updateUsername(tx, userId, username);
        await renameGitHostAccount(this.gitHost(), user, username);
        // The username is the owner part of every ledger's name.
        this.pinCache?.forget();
      });
    });
    return this.loadUserProfile(userId);
  };

  public updateEmail = async (userId: string, email: string): Promise<void> => {
    const normalizedEmail = email.toLowerCase().trim();
    const lockKey = LOCK_KEYS.USER.updateEmail(userId);
    await lock.acquire(lockKey, async () => {
      const user = await this.models.user.getById(this.db, userId);
      if (!user) {
        throw new NotFoundError("User", userId);
      }

      if (user.email === normalizedEmail) {
        return;
      }

      const existingUser = await this.models.user.getByMail(
        this.db,
        normalizedEmail,
      );
      if (existingUser && existingUser.id !== userId) {
        throw new ConflictError("Email", normalizedEmail);
      }

      await this.db.transaction(async (tx) => {
        await this.models.user.updateUser(tx, userId, {
          email: normalizedEmail,
        });
        await setGitHostEmail(this.gitHost(), user, normalizedEmail);
        accountLogger.info("Updated ledger account email", {
          userId,
          ledgerUsername: user.ledger_username,
          email: normalizedEmail,
        });

        const paidCustomers = await this.models.paidCustomer.findByUserId(
          tx,
          userId,
        );
        for (const paidCustomer of paidCustomers) {
          try {
            await this.stripe.updateCustomerEmail(
              paidCustomer.stripeCustomerId,
              paidCustomer.clientId,
              normalizedEmail,
            );
            await this.models.paidCustomer.updateCustomerById(
              tx,
              paidCustomer.id,
              { email: normalizedEmail },
            );
          } catch (error) {
            // If this throws, the Postgres transaction rolls back, but the
            // ledger account update above and any earlier Stripe customers
            // in this loop already took effect and cannot be rolled back.
            // Log which paid customer failed so the resulting mismatch can
            // be diagnosed and manually reconciled.
            accountLogger.error(
              "Failed to sync updated email to Stripe customer",
              {
                userId,
                paidCustomerId: paidCustomer.id,
                stripeCustomerId: paidCustomer.stripeCustomerId,
                clientId: paidCustomer.clientId,
                error,
              },
            );
            throw error;
          }
        }
      });
    });
  };

  public updateProfile = async (
    identity: Identity,
    update: ProfileUpdate,
  ): Promise<UserProfile | null> => {
    const { userId } = identity;
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.USER_PROFILE_UPDATE,
      resource: userResource(userId),
    });
    const user = await this.models.user.getById(this.db, userId);
    if (!user) {
      throw new NotFoundError("User", userId);
    }
    const { firstName, lastName, defaultCurrency } = update;
    if (
      defaultCurrency !== undefined &&
      defaultCurrency !== null &&
      !isSupportedCurrency(defaultCurrency)
    ) {
      throw new ValidationError(
        "defaultCurrency",
        `Unsupported currency "${echoValue(defaultCurrency)}"; use an ISO 4217 code a new ledger can take`,
      );
    }
    const currencyOnly =
      defaultCurrency !== undefined &&
      firstName === undefined &&
      lastName === undefined;
    // One statement, so a profile change lands whole.
    await this.models.user.updateUser(this.db, userId, {
      ...(currencyOnly
        ? {}
        : { firstName: firstName ?? "", lastName: lastName ?? "" }),
      ...(defaultCurrency !== undefined ? { defaultCurrency } : {}),
    });
    return this.loadUserProfile(userId);
  };

  public deleteAccount = async (identity: Identity): Promise<boolean> => {
    const { userId } = identity;
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.USER_DELETE,
      resource: userResource(userId),
    });
    const user = await this.models.user.getById(this.db, userId);
    if (!user) {
      throw new NotFoundError("User", userId);
    }

    // The ledger purge goes first: it is the step most likely to fail, and
    // Google Play, Stripe and Plaid below cannot be undone. Run after them, a failed purge
    // rolled the deletion back with the subscription already cancelled and
    // the banks unlinked (w21/157). A user already purged (a retry after a
    // lost response) answers 404, which is done, not a failure.
    let ownedLedgers: OwnedLedger[] = [];
    let purge: AccountPurge = { ledgers: [], recorded: false };
    if (user.ledger_username) {
      const ledgerAdmin = this.favaClientFactory.getAdminClient();
      // The purge removes the user's repositories, so they are read
      // first: credentials pinned to them are revoked once the account is
      // gone, and their receipts are deleted by the scheduled clean-up.
      const listed = await this.readOwnedLedgers(
        ledgerAdmin,
        userId,
        user.ledger_username,
      );
      ownedLedgers = listed ?? [];
      for (const ledger of ownedLedgers) {
        await queueReceiptCleanup(this.models, this.db, ledger);
      }
      // Their banks end below. Recorded first, because a retry after the
      // purge has no list to read.
      purge = await this.recordPurge(
        userId,
        listed ??
          (await this.findLedgersByBanks(
            ledgerAdmin,
            userId,
            user.ledger_username,
          )),
      );
      try {
        await ledgerAdmin.admin.deleteUser(user.ledger_username);
      } catch (error) {
        if (!isAlreadyPurged(error)) throw error;
      }
      this.pinCache?.forget();
    }

    // Google Play renewals stop before anything else that cannot be undone,
    // and a failure stops the deletion: a retry finds the purge done (D10).
    await this.storeBilling.cancelGooglePlayRenewals(userId);

    const paidCustomers = await this.models.paidCustomer.findByUserId(
      this.db,
      userId,
    );

    if (paidCustomers.length > 0) {
      const subscriptions = await this.stripe.listSubscriptions(userId);

      type SubscriptionWithClient = Stripe.Subscription & {
        id: string;
        clientId: string;
        status?: string;
      };

      const endedStatuses = new Set(["canceled", "incomplete_expired"]);
      const cancellableSubscriptions = subscriptions.filter(
        (subscription): subscription is SubscriptionWithClient => {
          if (typeof subscription.id !== "string") return false;
          if (typeof subscription.clientId !== "string") return false;
          const { status } = subscription;
          if (typeof status === "string" && endedStatuses.has(status))
            return false;
          return true;
        },
      );

      if (cancellableSubscriptions.length > 0) {
        const cancellationResults = await Promise.all(
          cancellableSubscriptions.map((subscription: SubscriptionWithClient) =>
            this.stripe
              .deleteSubscription(
                subscription.id,
                userId,
                subscription.clientId,
              )
              .then((result: { success: boolean; message?: string }) => ({
                subscriptionId: subscription.id,
                clientId: subscription.clientId,
                result,
              })),
          ),
        );

        const failedCancellation = cancellationResults.find(
          (cancellation) => !cancellation.result.success,
        );

        if (failedCancellation) {
          throw new InternalServerError(
            failedCancellation.result.message ??
              `Failed to cancel subscription ${failedCancellation.subscriptionId} for client ${failedCancellation.clientId}`,
          );
        }
      }
    }

    // Every member's banks on the purged ledgers, then the user's own on
    // others'. As late as this, so that a bank linked since the purge is seen.
    // With the account gone nobody could end one that was missed, so a failure
    // stops the deletion too. Unrecorded, a retry would know no more.
    if (!(await this.removePurgedBanks(purge.ledgers)) && purge.recorded) {
      throw new ServiceUnavailableError(
        "Bank connection clean-up",
        60,
        "The account was not deleted yet: bank connections to its ledgers could not be removed. Delete it again in a minute to finish.",
      );
    }
    // The user can go on linking banks until the account is gone. No row goes
    // before its bank was ended: it holds the only copy of the token.
    const ended = new Set<string>();
    let banks = await this.models.plaidItem.getByUserId(this.db, userId);
    do {
      await endBanksAtPlaid(this.endBanksDeps, banks, { userId });
      for (const { id } of banks) ended.add(id);
      banks = await this.deleteAccountRows(userId, ended);
    } while (banks.length > 0);

    // The account's own credentials went in the transaction; these are
    // collaborators'.
    for (const ledger of ownedLedgers) {
      await revokePinnedCredentials(this.models, this.db, ledger, {
        context: { userId },
      });
    }

    // Delete Redis data (separate storage, outside transaction)
    await this.models.emailToken.deleteByUserId(userId);
    await this.models.magicLinkToken.deleteByUserId(userId);
    if (this.purgeStore && purge.recorded) {
      await forgetAccountPurge(this.purgeStore, userId);
    }
    await this.deleteUploads(userId);
    return true;
  };

  /**
   * Delete the account's rows in one transaction, unless the user has a bank
   * that is not in `ended`.
   * @returns those banks; with any, nothing was deleted
   */
  private deleteAccountRows = async (
    userId: string,
    ended: ReadonlySet<string>,
  ): Promise<PlaidItem[]> => {
    let added: PlaidItem[] = [];
    await this.db.transaction(async (tx) => {
      // The user row before its sessions, the order a password reset and a
      // session refresh take them in, so neither can deadlock with this.
      await this.models.user.getByIdForUpdate(tx, userId);
      // From here on no bank is added (`PlaidItemService.exchangePublicToken`).
      const banks = await this.models.plaidItem.getByUserId(tx, userId);
      added = banks.filter(({ id }) => !ended.has(id));
      if (added.length > 0) return;
      await this.models.plaidItem.deleteByUserId(tx, userId);
      await this.models.paidCustomer.deleteByUserId(tx, userId);
      await this.models.jwt.deleteByUserId(tx, userId);
      // Sessions and OAuth grants alike: the provider would otherwise keep
      // minting access tokens from a deleted account's refresh token (w0/054).
      await this.models.oauthGrant.revokeAllForUser(tx, userId);
      // API keys too: `api_keys` has no foreign key to cascade from, and a
      // surviving key still resolved to the deleted identity (w21/156).
      await this.models.apiKey.deleteByUserId(tx, userId);
      await this.models.oidcIdentity.deleteByUserId(tx, userId);
      // Store purchases are released: kept for audit, granting nothing,
      // claimable by the next account that presents them. Google Play's no
      // longer renew (above); nobody but the subscriber can cancel an App
      // Store subscription. The account's store tokens go too, so a later
      // notification that carries one leaves the purchase unclaimed (ADR 001
      // D9, D10).
      await this.models.storeSubscription.releaseByUserId(tx, userId);
      await this.models.billingIdentity.deleteByUserId(tx, userId);
      await this.models.user.deleteByUserId(tx, userId);
    });
    return added;
  };

  private get endBanksDeps() {
    return {
      plaidClient: this.plaidClient,
      log: accountLogger,
      during: "account deletion" as const,
    };
  }

  /**
   * The ledgers the user owns, or null when they cannot be read. They serve
   * only what is cleaned up after the purge, so a failed read never stops the
   * deletion: one repository Gitea cannot render fails the list every time,
   * and an outage stops the purge next. A failure that may pass is read once
   * more, if it came soon. A retry whose purge already happened finds none.
   */
  private readOwnedLedgers = async (
    ledgerAdmin: FavaApiClient,
    userId: string,
    ledgerUsername: string,
  ): Promise<OwnedLedger[] | null> => {
    const read = () => ownedLedgerRefs(ledgerAdmin, ledgerUsername);
    const started = performance.now();
    try {
      return await read().catch((error) => {
        if (
          (error instanceof ServiceUnavailableError ||
            error instanceof RateLimitedError) &&
          performance.now() - started < LIST_AGAIN_WITHIN_MS
        )
          return read();
        throw error;
      });
    } catch (error) {
      accountLogger.warn(
        "Could not list a deleted account's ledgers; credentials pinned to them are not revoked, and their receipts are not queued for deletion",
        { userId, error },
      );
      return error instanceof NotFoundError ? [] : null;
    }
  };

  /**
   * Those of the user's ledgers that have a bank, when the list of all cannot
   * be read: every ledger with a bank is looked up on its own, and is the
   * user's only when Gitea says so. A bank on one that cannot be read either
   * stays, and the log names the ledger.
   */
  private findLedgersByBanks = async (
    ledgerAdmin: FavaApiClient,
    userId: string,
    ledgerUsername: string,
  ): Promise<LedgerRef[]> => {
    const owned: LedgerRef[] = [];
    const unread: number[] = [];
    try {
      const signal = AbortSignal.timeout(LIST_AGAIN_WITHIN_MS);
      const lookUp = async (ledgerRepoId: number) => {
        try {
          const { full_name: ledgerId } = await unwrapFavaResponse(
            ledgerAdmin.admin.getLedgerByRepoId(ledgerRepoId, { signal }),
            "get ledger",
          );
          const { ledgerOwner } = parseLedgerId(ledgerId);
          if (ledgerOwner.toLowerCase() === ledgerUsername.toLowerCase())
            owned.push({ ledgerRepoId, ledgerId });
        } catch (error) {
          if (!(error instanceof NotFoundError)) unread.push(ledgerRepoId);
        }
      };
      await processBatch(
        await this.models.plaidItem.getLedgerRepoIds(this.db),
        lookUp,
        { batchSize: 10 },
      );
    } catch (error) {
      accountLogger.error(
        "Could not read which ledgers have a bank; bank connections to a deleted account's ledgers stay",
        { userId, error: summarizeHttpError(error) },
      );
    }
    if (unread.length > 0) {
      accountLogger.error(
        "Could not tell whose ledgers these are; if a deleted account's, bank connections to them stay",
        { userId, ledgerRepoIds: unread },
      );
    }
    return owned;
  };

  /**
   * Record the ledgers that are about to be purged, and add those an earlier
   * attempt recorded. Never stops a deletion: without a record this attempt
   * still cleans up after its own purge.
   */
  private recordPurge = async (
    userId: string,
    ledgers: LedgerRef[],
  ): Promise<AccountPurge> => {
    if (!this.purgeStore) return { ledgers, recorded: false };
    try {
      return {
        ledgers: await recordAccountPurge(this.purgeStore, userId, ledgers),
        recorded: true,
      };
    } catch (error) {
      accountLogger.warn(
        "Could not record the ledgers of an account that is being deleted; if this attempt stops, a retry leaves their bank connections behind",
        { userId, error: summarizeHttpError(error) },
      );
      return { ledgers, recorded: false };
    }
  };

  /**
   * End every member's bank connections to those of `ledgers` that are gone.
   * One that is there stays as it is: it went to another owner, or an earlier
   * purge was refused. Never throws.
   * @returns whether none is left
   */
  private removePurgedBanks = async (
    ledgers: readonly LedgerRef[],
  ): Promise<boolean> => {
    let complete = true;
    for (const ledger of ledgers) {
      const { ledgerRepoId, ledgerId } = ledger;
      try {
        const banks = await this.models.plaidItem.getByLedgerRepoId(
          this.db,
          ledgerRepoId,
        );
        if (banks.length === 0) continue;
        const ledgerAdmin = this.favaClientFactory.getAdminClient();
        if (!(await isLedgerGone(ledgerAdmin, ledgerRepoId))) continue;
      } catch (error) {
        accountLogger.error(
          "Could not tell whether a deleted account's ledger left bank connections behind",
          { ledgerId, ledgerRepoId, error: summarizeHttpError(error) },
        );
        complete = false;
        continue;
      }
      const removed = await removeBankConnections(
        { ...this.endBanksDeps, models: this.models, db: this.db },
        ledger,
      );
      complete &&= removed;
    }
    return complete;
  };

  /**
   * Best-effort, and last: the account is already gone, and until it was, a
   * failed deletion left it with its uploads.
   */
  private deleteUploads = async (userId: string): Promise<void> => {
    if (!this.uploads) return;
    try {
      const result = await this.uploads.deleteTempAssetsOf(userId);
      if (result.refused) {
        accountLogger.warn(
          "Storage refused to delete a deleted account's uploads",
          { userId, ...result },
        );
      }
    } catch (error) {
      accountLogger.warn("Failed to delete a deleted account's uploads", {
        userId,
        error: summarizeHttpError(error),
      });
    }
  };

  public findUsersByEmailOrUsername = async (
    identity: Identity,
    keyword: string,
    includeCurrentUser: boolean,
  ): Promise<UserSearchMatch[]> => {
    const { userId } = identity;
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.USER_PROFILE_SEARCH,
      resource: userResource(userId),
    });
    const users = await this.models.user.findUserByEmailOrUsername(
      this.db,
      keyword,
    );
    const normalizedKeyword = keyword.toLowerCase();
    return users
      .filter((u) => includeCurrentUser || u.id !== userId)
      .map((u) => ({
        username: u.ledger_username,
        // Mirrors the model's case-insensitive email match.
        email: u.email.toLowerCase() === normalizedKeyword ? u.email : null,
      }));
  };
}
