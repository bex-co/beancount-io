import path from "path";
import { randomBytes } from "crypto";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type { IModels } from "@/foundation/models/types";
import type { DbExecutor } from "@/drizzle/drizzle";
import type { AppConfig } from "@/config/config";
import type { IAccountService } from "@/features/auth/service/account-service";
import type { IStripeService } from "@/features/stripe/service/stripe-service";
import { stripePlanCounts } from "@/features/stripe/service/subscription-service";
import type { ClientSubscription } from "@/features/stripe/service/subscription-plan";
import type { IStoreBillingService } from "@/features/store-billing/service/store-billing-service";
import type { ReconciliationSummary } from "@/features/store-billing/service/store-reconciliation";
import type { StoreSubscription } from "@/features/store-billing/data/store-subscription-model";
import {
  type BillingSource,
  planBilling,
} from "@/features/store-billing/service/plan-billing";
import {
  grantedTier,
  renewsFromStore,
} from "@/features/store-billing/service/store-subscription-grant";
import type { ILedgerWorkflow } from "@/features/ledger/workflow/ledger-workflow";
import { lookupDirectiveLimit } from "@/features/ledger/operations/directive-limit-lookup";
import { TTL, type CacheHelper } from "@/shared/cache";
import {
  NotFoundError,
  BadUserInputError,
  OperationNotAllowedError,
  ServiceUnavailableError,
} from "@/shared/errors";

/**
 * How long an operator-issued reset link stays valid. Longer than the mailed
 * link's five minutes: the operator hands it over by hand, through whatever
 * channel they share with the user.
 */
const ADMIN_RESET_LINK_TTL_MS = TTL.HOUR_1;

// Gmail ignores dots in the local part (p.an@gmail.com === pan@gmail.com)
function normalizeGmailDots(email: string): string {
  const [localPart, domainPart] = email.split("@");
  if (domainPart === "gmail.com" || domainPart === "googlemail.com") {
    return `${localPart.replace(/\./g, "")}@${domainPart}`;
  }
  return email;
}

export interface AdminUser {
  id: string;
  email: string;
  firstName?: string;
  lastName?: string;
  username: string;
  isBlocked: boolean;
  lastSeenAt?: string;
  createAt?: string;
}

export interface AdminPaidUser extends AdminUser {
  stripeCustomerId: string;
  currentPeriodEnd: string;
}

interface AdminPaidCustomerDetail {
  clientId: string;
  stripeCustomerId: string;
  email?: string;
  name?: string;
  phone?: string;
  currentPeriodEnd?: string;
  createdAt: string;
  updatedAt: string;
}

interface AdminSubscriptionItemDetail {
  id: string;
  priceId: string;
  productId?: string;
  quantity: number;
  unitAmount?: number;
  currency: string;
  interval: string;
}

interface AdminSubscriptionDetail {
  id: string;
  clientId: string;
  status: string;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  cancelAtPeriodEnd: boolean;
  cancelAt?: string;
  canceledAt?: string;
  items: AdminSubscriptionItemDetail[];
}

/**
 * One App Store or Google Play purchase as Beancount last verified it (ADR
 * 001 D4). The store's own ID is left out: a Google purchase token claims an
 * unclaimed purchase.
 */
interface AdminStoreSubscriptionDetail {
  id: string;
  provider: string;
  environment: string;
  productId: string;
  basePlanId?: string;
  tier?: string;
  interval?: string;
  status: string;
  providerStatus: string;
  accessEndsAt?: string;
  willRenew: boolean;
  pendingProductId?: string;
  acknowledgedAt?: string;
  revokedAt?: string;
  replacedById?: string;
  /** It gives the account its plan right now. */
  grantsPlan: boolean;
  /** The store will bill it again. */
  renews: boolean;
  lastVerifiedAt: string;
  createdAt: string;
}

/** Who bills the account's plan, across Stripe and the stores (ADR 001 D5). */
interface AdminBillingSourceDetail {
  source: BillingSource;
  duplicateBilling: boolean;
}

/** An account's billing sources and store purchases, for support. */
interface AdminStoreBillingDetail {
  billing: AdminBillingSourceDetail;
  storeSubscriptions: AdminStoreSubscriptionDetail[];
}

export interface UserDetailFromAdminPerspective extends AdminStoreBillingDetail {
  user: AdminUser & { avatarUrl: string; locale: string };
  paidCustomers: AdminPaidCustomerDetail[];
  subscriptions: AdminSubscriptionDetail[];
}

export interface StoreBillingReconciliation extends AdminStoreBillingDetail {
  reconciliation: ReconciliationSummary;
}

const iso = (date: Date | null) => date?.toISOString();

function storeSubscriptionDetail(
  row: StoreSubscription,
  now: Date,
): AdminStoreSubscriptionDetail {
  return {
    id: row.id,
    provider: row.provider,
    environment: row.environment,
    productId: row.productId,
    basePlanId: row.basePlanId ?? undefined,
    tier: row.tier ?? undefined,
    interval: row.cycle ?? undefined,
    status: row.status,
    providerStatus: row.providerStatus,
    accessEndsAt: iso(row.accessEndsAt),
    willRenew: row.willRenew,
    pendingProductId: row.pendingProductId ?? undefined,
    acknowledgedAt: iso(row.acknowledgedAt),
    revokedAt: iso(row.revokedAt),
    replacedById: row.replacedById ?? undefined,
    grantsPlan: grantedTier(row, now) !== null,
    renews: renewsFromStore(row),
    lastVerifiedAt: row.lastVerifiedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  };
}

export interface AdminUserLedger {
  id: string;
  name: string;
  fullName: string;
  private: boolean;
  empty: boolean;
  size: number;
  createdAt: string;
  updatedAt: string;
  // null means the per-ledger directive count fetch failed.
  directiveCount: number | null;
}

export interface IAdminService {
  getSignupOtp(email: string): Promise<{ otp: string; expireAt: string }>;
  listRecentUsers(params: {
    limit: number;
    offset: number;
    sinceHours: number;
  }): Promise<{
    users: AdminUser[];
    pagination: { limit: number; offset: number; count: number };
  }>;
  listActivePaidUsers(params: {
    limit: number;
    offset: number;
    clientId: string;
  }): Promise<{
    users: AdminPaidUser[];
    pagination: { limit: number; offset: number; total: number };
  }>;
  getStats(): Promise<{ totalUsers: number; activePaidUsers: number }>;
  issuePasswordResetLink(
    email: string,
  ): Promise<{ resetUrl: string; expireAt: string }>;
  runMigrations(): Promise<void>;
  unblockUser(email: string): Promise<{ message: string }>;
  fixUserEmail(
    email: string,
    expectedEmail: string,
  ): Promise<{ message: string }>;
  getUserDetail(email: string): Promise<UserDetailFromAdminPerspective>;
  /**
   * Re-read the account's store purchases from the stores (ADR 001 D12) and
   * return its billing as it then stands. Support can correct a store plan
   * this way, never grant one.
   */
  reconcileStoreBilling(email: string): Promise<StoreBillingReconciliation>;
  getLedgerDirectiveLimit(
    ledgerUsername: string,
  ): Promise<{ maxDirectives: number }>;
  getUserLedgers(email: string): Promise<{ ledgers: AdminUserLedger[] }>;
}

export class AdminService implements IAdminService {
  constructor(
    private readonly models: Pick<
      IModels,
      | "user"
      | "signupOtpSession"
      | "paidCustomer"
      | "emailToken"
      | "storeSubscription"
    >,
    private readonly db: DbExecutor,
    private readonly config: Pick<AppConfig, "dashboard">,
    private readonly accountService: IAccountService,
    private readonly stripe: IStripeService,
    private readonly stores: Pick<
      IStoreBillingService,
      "grantedStoreTiers" | "reconcileAccount"
    >,
    private readonly ledgerWorkflow: ILedgerWorkflow,
    private readonly cacheHelper: CacheHelper,
  ) {}

  async getSignupOtp(
    email: string,
  ): Promise<{ otp: string; expireAt: string }> {
    const session = await this.models.signupOtpSession.getSessionByEmail(email);
    if (!session) {
      throw new NotFoundError("Signup session", email);
    }
    return { otp: session.otp, expireAt: session.expireAt };
  }

  async listRecentUsers(params: {
    limit: number;
    offset: number;
    sinceHours: number;
  }): Promise<{
    users: AdminUser[];
    pagination: { limit: number; offset: number; count: number };
  }> {
    const { limit, offset, sinceHours } = params;
    const { users, total } = await this.models.user.getRecentlySeenUsers(
      this.db,
      { sinceHours, limit, offset },
    );
    return {
      users: users.map((u) => ({
        id: u.id,
        email: u.email,
        firstName: u.firstName,
        lastName: u.lastName,
        username: u.ledger_username,
        isBlocked: u.isBlocked,
        lastSeenAt: u.lastSeenAt?.toISOString(),
        createAt: u.createAt?.toISOString(),
      })),
      pagination: { limit, offset, count: total },
    };
  }

  async listActivePaidUsers(params: {
    limit: number;
    offset: number;
    clientId: string;
  }): Promise<{
    users: AdminPaidUser[];
    pagination: { limit: number; offset: number; total: number };
  }> {
    const { limit, offset, clientId } = params;
    const { users, total } =
      await this.models.paidCustomer.listWithActivePeriod(this.db, {
        limit,
        offset,
        clientId,
      });
    return {
      users: users.map((u) => ({
        id: u.userId,
        email: u.email,
        firstName: u.firstName,
        lastName: u.lastName,
        username: u.ledgerUsername,
        isBlocked: u.isBlocked,
        lastSeenAt: u.lastSeenAt?.toISOString(),
        createAt: u.createAt?.toISOString(),
        stripeCustomerId: u.stripeCustomerId,
        currentPeriodEnd: u.currentPeriodEnd.toISOString(),
      })),
      pagination: { limit, offset, total },
    };
  }

  async getStats(): Promise<{ totalUsers: number; activePaidUsers: number }> {
    const [totalUsers, activePaidUsers] = await Promise.all([
      this.models.user.countUsers(this.db),
      this.models.paidCustomer.countWithActivePeriod(this.db),
    ]);
    return { totalUsers, activePaidUsers };
  }

  /**
   * A one-time password-reset link for a user, for a deployment that cannot
   * mail one (ADR029 Decision 4). It is the mailed flow's own token store and
   * reset page, so redeeming it ends the user's sessions exactly as a mailed
   * reset does, and a second use fails. The link is a live credential: it is
   * returned to the operator and never logged.
   */
  async issuePasswordResetLink(
    email: string,
  ): Promise<{ resetUrl: string; expireAt: string }> {
    const user = await this.models.user.getByMail(this.db, email);
    if (!user) {
      throw new NotFoundError("User", email);
    }
    if (user.isBlocked) {
      throw new OperationNotAllowedError(
        "password-reset-link",
        `User ${email} is blocked`,
      );
    }
    const token = await this.models.emailToken.issueToken(
      user.id,
      randomBytes(32).toString("hex"),
      new Date(Date.now() + ADMIN_RESET_LINK_TTL_MS),
    );
    if (!token) throw new ServiceUnavailableError("Email token storage", 5);
    const dashboard = this.config.dashboard.url.replace(/\/$/, "");
    return {
      resetUrl: `${dashboard}/auth/reset-password/?token=${encodeURIComponent(token.token)}`,
      expireAt: token.expireAt,
    };
  }

  async runMigrations(): Promise<void> {
    const migrationsFolder = path.resolve(
      __dirname,
      "../../../drizzle/migrations",
    );
    await migrate(this.db, { migrationsFolder });
  }

  async unblockUser(email: string): Promise<{ message: string }> {
    const user = await this.models.user.getByMail(this.db, email);
    if (!user) {
      throw new NotFoundError("User", email);
    }
    if (!user.isBlocked) {
      return { message: `User ${email} is already unblocked` };
    }
    await this.models.user.updateUser(this.db, user.id, { isBlocked: false });
    return { message: `User ${email} unblocked successfully` };
  }

  async fixUserEmail(
    email: string,
    expectedEmail: string,
  ): Promise<{ message: string }> {
    const normalizedEmail = email.toLowerCase().trim();
    const normalizedExpectedEmail = expectedEmail.toLowerCase().trim();

    if (
      normalizeGmailDots(normalizedExpectedEmail) !==
      normalizeGmailDots(normalizedEmail)
    ) {
      throw new BadUserInputError(
        "expectedEmail must be the same Gmail address as email, differing only by dots",
      );
    }

    const user = await this.models.user.getByMail(this.db, normalizedEmail);
    if (!user) {
      throw new NotFoundError("User", normalizedEmail);
    }

    if (user.email === normalizedExpectedEmail) {
      return { message: `User ${normalizedEmail} email is already correct` };
    }

    await this.accountService.updateEmail(user.id, normalizedExpectedEmail);

    return {
      message: `User email updated from ${normalizedEmail} to ${normalizedExpectedEmail}`,
    };
  }

  async getUserDetail(email: string): Promise<UserDetailFromAdminPerspective> {
    const normalizedEmail = email.toLowerCase().trim();

    const user = await this.models.user.getByMail(this.db, normalizedEmail);
    if (!user) {
      throw new NotFoundError("User", normalizedEmail);
    }

    const [paidCustomers, stripeSubscriptions] = await Promise.all([
      this.models.paidCustomer.findByUserId(this.db, user.id),
      this.stripe.listSubscriptions(user.id),
    ]);

    return {
      ...(await this.storeBillingDetail(user.id, stripeSubscriptions)),
      user: {
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        username: user.ledger_username,
        isBlocked: user.isBlocked,
        lastSeenAt: user.lastSeenAt?.toISOString(),
        createAt: user.createAt?.toISOString(),
        avatarUrl: user.avatarUrl,
        locale: user.locale,
      },
      paidCustomers: paidCustomers.map((pc) => ({
        clientId: pc.clientId,
        stripeCustomerId: pc.stripeCustomerId,
        email: pc.email,
        name: pc.name,
        phone: pc.phone,
        currentPeriodEnd: pc.currentPeriodEnd?.toISOString(),
        createdAt: pc.createdAt.toISOString(),
        updatedAt: pc.updatedAt.toISOString(),
      })),
      subscriptions: stripeSubscriptions.map((sub) => {
        const firstItem = sub.items.data[0];
        return {
          id: sub.id,
          clientId: sub.clientId,
          status: sub.status,
          currentPeriodStart: new Date(
            (firstItem?.current_period_start ?? sub.start_date) * 1000,
          ).toISOString(),
          currentPeriodEnd: new Date(
            (firstItem?.current_period_end ?? 0) * 1000,
          ).toISOString(),
          cancelAtPeriodEnd: sub.cancel_at_period_end,
          cancelAt: sub.cancel_at
            ? new Date(sub.cancel_at * 1000).toISOString()
            : undefined,
          canceledAt: sub.canceled_at
            ? new Date(sub.canceled_at * 1000).toISOString()
            : undefined,
          items: sub.items.data.map((item) => ({
            id: item.id,
            priceId: item.price.id,
            productId:
              typeof item.price.product === "string"
                ? item.price.product
                : item.price.product?.id,
            quantity: item.quantity ?? 1,
            unitAmount: item.price.unit_amount ?? undefined,
            currency: item.price.currency,
            interval: item.price.recurring?.interval ?? "month",
          })),
        };
      }),
    };
  }

  async reconcileStoreBilling(
    email: string,
  ): Promise<StoreBillingReconciliation> {
    const normalizedEmail = email.toLowerCase().trim();
    const user = await this.models.user.getByMail(this.db, normalizedEmail);
    if (!user) {
      throw new NotFoundError("User", normalizedEmail);
    }
    const [reconciliation, stripeSubscriptions] = await Promise.all([
      this.stores.reconcileAccount(user.id),
      this.stripe.listSubscriptions(user.id),
    ]);
    return {
      reconciliation,
      ...(await this.storeBillingDetail(user.id, stripeSubscriptions)),
    };
  }

  /** The account's store purchases, and who bills its plan. */
  private async storeBillingDetail(
    userId: string,
    stripeSubscriptions: ClientSubscription[],
  ): Promise<AdminStoreBillingDetail> {
    const rows = await this.models.storeSubscription.findByUserId(
      this.db,
      userId,
    );
    const now = new Date();
    const { source, duplicateBilling } = planBilling(
      rows,
      stripePlanCounts(stripeSubscriptions),
      now,
    );
    return {
      billing: { source, duplicateBilling },
      storeSubscriptions: rows.map((row) => storeSubscriptionDetail(row, now)),
    };
  }

  async getLedgerDirectiveLimit(
    ledgerUsername: string,
  ): Promise<{ maxDirectives: number }> {
    // Delegates so the git proxy can answer the same question in-process
    // without a second implementation drifting from this one (ADR 0005).
    return lookupDirectiveLimit(
      {
        models: this.models,
        db: this.db,
        stripe: this.stripe,
        stores: this.stores,
        cacheHelper: this.cacheHelper,
      },
      ledgerUsername,
    );
  }

  async getUserLedgers(email: string): Promise<{ ledgers: AdminUserLedger[] }> {
    const normalizedEmail = email.toLowerCase().trim();
    const user = await this.models.user.getByMail(this.db, normalizedEmail);
    if (!user) {
      throw new NotFoundError("User", normalizedEmail);
    }

    const ledgers =
      await this.ledgerWorkflow.listUserOwnedLedgersWithDirectiveCounts({
        userId: user.id,
      });

    return {
      ledgers: ledgers.map((ledger) => ({
        id: ledger.id,
        name: ledger.name,
        fullName: ledger.fullName,
        private: ledger.private,
        empty: ledger.empty,
        size: ledger.size,
        createdAt: ledger.createdAt,
        updatedAt: ledger.updatedAt,
        directiveCount: ledger.directiveCount,
      })),
    };
  }
}
