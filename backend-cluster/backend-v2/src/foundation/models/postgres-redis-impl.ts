import { type NodePgDatabase } from "drizzle-orm/node-postgres";
import { type Cache } from "cache-manager";
import { AppConfig } from "@/config/config";
import { PaidCustomerPostgresModel } from "@/features/stripe/data/paid-customer-model";
import { SentBillingEmailPostgresModel } from "@/features/stripe/data/sent-billing-email-model";
import { BillingIdentityPostgresModel } from "@/features/store-billing/data/billing-identity-model";
import { StoreBillingEventPostgresModel } from "@/features/store-billing/data/store-billing-event-model";
import { StoreSubscriptionPostgresModel } from "@/features/store-billing/data/store-subscription-model";
import { ApiKeyPostgresModel } from "@/features/apikeys/data/api-key-model";
import { AuditEventPostgresModel } from "@/features/audit/data/audit-event-model";
import { JwtPostgresModel } from "@/features/auth/data/jwt-model";
import { EmailTokenRedisModel } from "@/features/auth/data/email-token-model";
import { AuthMailPostgresModel } from "@/features/auth/data/auth-mail-model";
import { MagicLinkTokenRedisModel } from "@/features/auth/data/magic-link-token-model";
import { OidcIdentityPostgresModel } from "@/features/auth/data/oidc-identity-model";
import { OidcLoginStateRedisModel } from "@/features/auth/data/oidc-login-state-model";
import { SignupOtpSessionRedisModel } from "@/features/auth/data/signup-otp-session-model";
import { UserPostgresModel } from "@/features/auth/data/user-model";
import { PlaidItemPostgresModel } from "@/features/plaid/data/plaid-item-model";
import { PlaidAccountPostgresModel } from "@/features/plaid/data/plaid-account-model";
import { PlaidTransactionPostgresModel } from "@/features/plaid/data/plaid-transaction-model";
import { PlaidSyncLogPostgresModel } from "@/features/plaid/data/plaid-sync-log-model";
import { FeatureUsagePostgresModel } from "@/features/feature-usage/data/feature-usage-model";
import { CliAuthSessionRedisModel } from "@/features/auth/data/cli-auth-session-model";
import { OauthGrantPostgresModel } from "@/features/oauth/data/oauth-grant-model";
import { ReceiptCleanupPostgresModel } from "@/features/s3/data/receipt-cleanup-model";
import { IModels } from "./types";

export class PostgresRedisImpl implements IModels {
  public paidCustomer: PaidCustomerPostgresModel;
  public sentBillingEmail: SentBillingEmailPostgresModel;
  public billingIdentity: BillingIdentityPostgresModel;
  public storeSubscription: StoreSubscriptionPostgresModel;
  public storeBillingEvent: StoreBillingEventPostgresModel;
  public apiKey: ApiKeyPostgresModel;
  public auditEvent: AuditEventPostgresModel;

  public jwt: JwtPostgresModel;

  public oauthGrant: OauthGrantPostgresModel;

  public emailToken: EmailTokenRedisModel;
  public authMail: AuthMailPostgresModel;

  public magicLinkToken: MagicLinkTokenRedisModel;

  public oidcIdentity: OidcIdentityPostgresModel;

  public oidcLoginState: OidcLoginStateRedisModel;

  public signupOtpSession: SignupOtpSessionRedisModel;

  public user: UserPostgresModel;

  public plaidItem: PlaidItemPostgresModel;

  public plaidAccount: PlaidAccountPostgresModel;

  public plaidTransaction: PlaidTransactionPostgresModel;

  public plaidSyncLog: PlaidSyncLogPostgresModel;

  public featureUsage: FeatureUsagePostgresModel;

  public receiptCleanup: ReceiptCleanupPostgresModel;

  public cliAuthSession: CliAuthSessionRedisModel;

  constructor(
    public postgres: NodePgDatabase,
    public cache: Cache,
    public config: AppConfig,
  ) {
    this.plaidItem = new PlaidItemPostgresModel();
    this.plaidAccount = new PlaidAccountPostgresModel();
    this.plaidTransaction = new PlaidTransactionPostgresModel();
    this.plaidSyncLog = new PlaidSyncLogPostgresModel();
    this.featureUsage = new FeatureUsagePostgresModel();
    this.receiptCleanup = new ReceiptCleanupPostgresModel();

    this.user = new UserPostgresModel();
    this.authMail = new AuthMailPostgresModel();
    this.paidCustomer = new PaidCustomerPostgresModel();
    this.sentBillingEmail = new SentBillingEmailPostgresModel();
    this.billingIdentity = new BillingIdentityPostgresModel();
    this.storeSubscription = new StoreSubscriptionPostgresModel();
    this.storeBillingEvent = new StoreBillingEventPostgresModel();
    this.apiKey = new ApiKeyPostgresModel();
    this.auditEvent = new AuditEventPostgresModel();

    this.oauthGrant = new OauthGrantPostgresModel();
    this.oidcIdentity = new OidcIdentityPostgresModel();

    this.jwt = new JwtPostgresModel({
      secret: this.config.jwt.secret,
      expMins: this.config.jwt.expMins,
    });

    // Initialize Redis models
    this.emailToken = new EmailTokenRedisModel({
      cache: this.cache,
      expMins: 5, // 5 mins
    });
    this.magicLinkToken = new MagicLinkTokenRedisModel({ cache: this.cache });
    this.signupOtpSession = new SignupOtpSessionRedisModel({
      cache: this.cache,
    });
    this.cliAuthSession = new CliAuthSessionRedisModel({ cache: this.cache });
    this.oidcLoginState = new OidcLoginStateRedisModel({ cache: this.cache });
  }
}
