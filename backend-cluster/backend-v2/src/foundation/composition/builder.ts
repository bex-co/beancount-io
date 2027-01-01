import { CACHE_KEYS, TTL } from "@/shared/cache";
import {
  lookupLedgerLimits,
  type LedgerLimitsLookupDeps,
} from "@/features/ledger/operations/ledger-limits-lookup";
import { AccountRenameWorkflow } from "@/features/ledger/workflow/account-rename-workflow";
import { PlaidLedgerBankMappings } from "@/features/plaid/service/plaid-ledger-bank-mappings";
import { createLedgerPinResolver } from "@/features/ledger/utils/ledger-pin-resolver";
import { configureLedgerPinResolver } from "@/server/api/identity";
import { createDirectiveLimitPreview } from "@/features/ledger/operations/directive-limit-preview";
import { LegacyEntryWorkflow } from "@/features/ledger/workflow/legacy-entry-workflow";
import { LedgerArchiveService } from "@/features/ledger/service/ledger-archive-service";
import { PullRequestWorkflow } from "@/features/gitea/pull-request/workflow/pull-request-workflow";
import { type AppConfig } from "@/config/config";
import { PlaidItemService } from "@/features/plaid/service/plaid-item-service";
import { PlaidSyncService } from "@/features/plaid/service/plaid-sync-service";
import { AssetStorageService } from "@/features/s3/service/asset-storage-service";
import { StripeService } from "@/features/stripe/service/stripe-service";
import {
  stripePlanCounts,
  SubscriptionService,
} from "@/features/stripe/service/subscription-service";
import { StoreBillingService } from "@/features/store-billing/service/store-billing-service";
import { AppStoreVerifier } from "@/features/store-billing/client/app-store-verifier";
import { appStoreSubscriptionReader } from "@/features/store-billing/client/app-store-api";
import { APPLE_ROOT_CA_G3 } from "@/features/store-billing/client/apple-root-certificates";
import {
  googlePlayDeveloperApi,
  parseServiceAccountKey,
} from "@/features/store-billing/client/google-play-api";
import { GooglePushVerifier } from "@/features/store-billing/client/google-play-push-verifier";
import { GOOGLE_PLAY_NOTIFICATIONS_PATH } from "@/features/store-billing/api/google-play-notifications-route";
import {
  APP_STORE_APP_APPLE_ID,
  APP_STORE_BUNDLE_ID,
  GOOGLE_PLAY_PACKAGE,
} from "@/features/store-billing/service/store-catalog";
import { ApiKeyService } from "@/features/apikeys/service/api-key-service";
import { TokenIntrospectionService } from "@/features/apikeys/service/token-introspection-service";
import {
  getUserTier,
  type TierDeps,
} from "@/features/stripe/operations/get-user-tier";
import { SubscriptionTier } from "@/features/stripe/service/stripe";
import { FeatureUsageService } from "@/features/feature-usage/service/feature-usage-service";
import { AiCfoUsageService } from "@/features/feature-usage/service/ai-cfo-usage-service";
import { LLMService } from "@/features/llm/service/llm-service";
import { LedgerAccountService } from "@/features/ledger/service/ledger-account-service";
import { LedgerAssetService } from "@/features/ledger/service/ledger-asset-service";
import {
  createLedgerEntryWriter,
  LedgerEntryService,
} from "@/features/ledger/service/ledger-entry-service";
import { LedgerFinanceService } from "@/features/ledger/service/ledger-finance-service";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { LedgerPublicKeyService } from "@/features/ledger/service/ledger-public-key-service";
import { LedgerRepoService } from "@/features/ledger/service/ledger-repo-service";
import { LedgerWorkflow } from "@/features/ledger/workflow/ledger-workflow";
import { LedgerCollaboratorsWorkflow } from "@/features/ledger/workflow/ledger-collaborators-workflow";
import { LedgerReceiptWorkflow } from "@/features/ledger/workflow/ledger-receipt-workflow";
import { DirectiveAppendWorkflow } from "@/features/ledger/workflow/directive-append-workflow";
import { AccountService } from "@/features/auth/service/account-service";
import { AuthService } from "@/features/auth/service/auth-service";
import { OidcLoginService } from "@/features/auth/service/oidc-login-service";
import { accessAddedNotifier } from "@/features/auth/operations/access-added-mail";
import { AuthMailService } from "@/features/auth/service/auth-mail-service";
import { isPwnedPassword } from "@/features/auth/operations/is-pwned-password";
import { AuthSessionWorkflow } from "@/features/auth/workflow/auth-session-workflow";
import { OidcLoginWorkflow } from "@/features/auth/workflow/oidc-login-workflow";
import { CliAuthService } from "@/features/auth/service/cli-auth-service";
import { UserProfileService } from "@/features/gitea/user-profile/service/user-profile-service";
import { PullRequestService } from "@/features/gitea/pull-request/service/pull-request-service";
import { FeedService } from "@/features/gitea/feed/service/feed-service";
import { CommitsService } from "@/features/gitea/commits/service/commits-service";
import {
  AuthorizationService,
  SourceBackedRelationshipEvaluator,
} from "@/server/api/authorization";
import {
  type DatabaseLayer,
  type ClientFactoryLayer,
  type ServiceLayer,
  type WorkflowLayer,
} from "./layers";

/** Build the service layer from the layers below it + config. */
export function buildServiceLayer(input: {
  database: DatabaseLayer;
  clients: ClientFactoryLayer;
  config: AppConfig;
}): ServiceLayer {
  const stripe = new StripeService(input.database.models, input.database.db);
  const authorization = new AuthorizationService(
    new SourceBackedRelationshipEvaluator(
      input.database.db,
      input.database.models,
      input.clients.giteaClientFactory,
      input.clients.favaClientFactory,
    ),
  );
  const subscriptions = new SubscriptionService(
    stripe,
    input.database.models,
    input.database.db,
    authorization,
    {
      sendgrid: input.clients.sendgrid,
      sentBillingEmail: input.database.models.sentBillingEmail,
    },
  );
  const googlePlayAccount = parseServiceAccountKey(
    input.config.googlePlayApi.serviceAccountKey,
  );
  const storeBilling = new StoreBillingService(
    input.database.models,
    input.database.db,
    authorization,
    {
      appStore: {
        verifier: new AppStoreVerifier({
          rootCertificates: [APPLE_ROOT_CA_G3],
          bundleId: APP_STORE_BUNDLE_ID,
          appAppleId: APP_STORE_APP_APPLE_ID,
          // Apple's revocation check, and certificate dates against today.
          onlineChecks: true,
        }),
        reader: appStoreSubscriptionReader(
          input.config.appStoreApi,
          APP_STORE_BUNDLE_ID,
        ),
      },
      googlePlay: googlePlayAccount
        ? {
            publisher: googlePlayDeveloperApi(
              googlePlayAccount,
              GOOGLE_PLAY_PACKAGE,
            ),
            pushes: new GooglePushVerifier({
              // The push subscription's audience: this endpoint's public URL.
              audience: new URL(
                GOOGLE_PLAY_NOTIFICATIONS_PATH,
                input.config.oauth.issuer,
              ).href,
              serviceAccount:
                input.config.googlePlayApi.notificationServiceAccount ||
                googlePlayAccount.clientEmail,
            }),
          }
        : null,
    },
    () => new Date(),
    // A new store purchase is compared with the account's Stripe plans, for
    // the duplicate billing and switch overlap metrics (ADR 001 D5).
    async (userId) =>
      stripePlanCounts(
        await stripe.listSubscriptions(userId, { status: "current" }),
      ),
  );
  // Every plan source a tier check reads (ADR 001 D3).
  const tiers: TierDeps = { stripe, stores: storeBilling };
  // Credential pins identify a ledger by repository ID (w23-routine/065), and
  // follow a rename only for a holder who can still read the ledger.
  const pins = createLedgerPinResolver(input.clients.favaClientFactory);
  configureLedgerPinResolver(pins, authorization);
  const authMail = new AuthMailService(
    input.database.models,
    input.database.db,
    input.clients.sendgrid,
    input.config.jwt.secret,
    input.config.dashboard.url,
    input.clients.favaClientFactory,
  );
  const notifyAccessAdded = accessAddedNotifier({
    config: input.config,
    jwt: input.database.models.jwt,
    enqueue: authMail.enqueueAccessAdded,
  });
  const apiKey = new ApiKeyService({
    pins,
    db: input.database.db,
    models: input.database.models,
    authorization,
    notifyAccessAdded,
    // Minting is a paid feature (w1/m22). Injected as a predicate rather than
    // reached for inside the service, so the key service depends on a question
    // rather than on billing.
    isPremium: async (userId: string) =>
      input.config.api.developmentPremiumUserIds.has(userId) ||
      (await getUserTier({ ...tiers, userId })) !== SubscriptionTier.FREE,
  });
  const tokenIntrospection = new TokenIntrospectionService({
    database: input.database,
    config: input.config,
    authorization,
  });
  const assetStorage = new AssetStorageService(
    input.config.tempAssetS3,
    authorization,
    input.config,
  );
  const featureUsage = new FeatureUsageService(
    input.database.models,
    input.database.db,
  );
  const aiCfoUsage = new AiCfoUsageService(featureUsage, tiers, authorization);
  const ledgerEntryWriter = createLedgerEntryWriter(
    input.clients.favaClientFactory,
  );
  // Built ahead of the literal rather than inside it: appending directive text
  // coordinates over the repository service (w2/012), so `ledgerEntry` needs a
  // workflow that needs `ledgerRepo` — and a property of the object under
  // construction is not available to name.
  const ledgerRepo = new LedgerRepoService(
    input.clients.favaClientFactory,
    authorization,
  );
  // The one question the ledger service asks at commit, asked of a preview too (w5/904).
  const ledgerLimitsDeps: LedgerLimitsLookupDeps = {
    models: input.database.models,
    db: input.database.db,
    ...tiers,
    cacheHelper: input.clients.cacheHelper,
  };
  const directiveLimitPreview = createDirectiveLimitPreview(ledgerLimitsDeps);
  const directiveAppend = new DirectiveAppendWorkflow(
    ledgerRepo,
    input.clients.favaClientFactory,
    input.clients.giteaClientFactory,
    directiveLimitPreview,
  );
  const auth = new AuthService(
    input.database.models,
    input.database.db,
    input.clients.sendgrid,
    tiers,
    input.clients.favaClientFactory,
    input.config,
    isPwnedPassword,
    authMail.enqueue,
    authMail.enqueuePasswordChanged,
    {
      gitea: input.clients.giteaClientFactory,
      passwords: input.clients.cacheHelper,
    },
  );
  return {
    authMail,
    notifyAccessAdded,
    authorization,
    stripe,
    subscriptions,
    storeBilling,
    apiKey,
    ledgerPinCache: pins,
    tokenIntrospection,
    assetStorage,
    featureUsage,
    aiCfoUsage,
    llm: new LLMService(
      input.clients.favaClientFactory,
      assetStorage,
      aiCfoUsage,
      input.config,
      authorization,
    ),
    ledgerAccount: new LedgerAccountService(
      input.clients.favaClientFactory,
      authorization,
    ),
    ledgerArchive: new LedgerArchiveService(
      input.database.models,
      input.database.db,
      input.config,
      authorization,
    ),
    ledgerAsset: new LedgerAssetService(
      input.clients.favaClientFactory,
      assetStorage,
      input.config,
      authorization,
    ),
    ledgerEntry: new LedgerEntryService(
      ledgerEntryWriter,
      authorization,
      directiveAppend,
    ),
    ledgerEntryWriter,
    ledgerFinance: new LedgerFinanceService(
      input.clients.favaClientFactory,
      authorization,
    ),
    ledgerData: new LedgerDataService(
      input.clients.favaClientFactory,
      authorization,
      // The dashboard re-reads the size after every write, and a write cannot
      // change the owner's plan: the read answers the limit from a short
      // cache, not a second tier lookup per write (`getUserTier` reads Stripe
      // live). Writes and merges always look it up afresh.
      (owner) =>
        input.clients.cacheHelper.getOrSet(
          CACHE_KEYS.ledger.ownerLimits(owner),
          TTL.MIN_1,
          () => lookupLedgerLimits(ledgerLimitsDeps, owner),
        ),
    ),
    ledgerJournal: new LedgerJournalService(
      input.clients.favaClientFactory,
      authorization,
    ),
    ledgerShell: new LedgerShellService(
      input.clients.favaClientFactory,
      authorization,
    ),
    ledgerPublicKey: new LedgerPublicKeyService(
      input.clients.favaClientFactory,
      authorization,
      notifyAccessAdded,
    ),
    ledgerRepo,
    plaidItem: new PlaidItemService(
      input.clients.plaidClient,
      input.clients.favaClientFactory,
      input.database.models,
      input.database.db,
      authorization,
      aiCfoUsage,
    ),
    plaidSync: new PlaidSyncService(
      input.clients.plaidClient,
      input.clients.favaClientFactory,
      input.database.models,
      input.database.db,
      authorization,
      directiveLimitPreview,
    ),
    account: new AccountService(
      input.database.models,
      input.database.db,
      stripe,
      input.clients.favaClientFactory,
      input.clients.plaidClient,
      authorization,
      storeBilling,
      pins,
      input.config.receiptDeletion ? assetStorage : undefined,
      input.clients.cacheHelper,
      input.clients.giteaClientFactory,
    ),
    auth,
    oidcLogin: new OidcLoginService(
      input.database.models,
      input.database.db,
      auth,
      input.config,
    ),
    cliAuth: new CliAuthService(input.database.models, input.database.db),
    userProfile: new UserProfileService(
      input.clients.giteaClientFactory,
      input.database.models,
      input.database.db,
      authorization,
      input.clients.cacheHelper,
    ),
    pullRequest: new PullRequestService(
      input.clients.giteaClientFactory,
      authorization,
      {
        ...ledgerLimitsDeps,
        favaClientFactory: input.clients.favaClientFactory,
      },
      input.config,
    ),
    feed: new FeedService(
      input.clients.cacheHelper,
      input.clients.favaClientFactory,
      input.clients.giteaClientFactory,
      input.database.models,
      input.database.db,
      authorization,
    ),
    commits: new CommitsService(
      input.clients.giteaClientFactory,
      authorization,
    ),
  };
}

/** Build the workflow layer from the layers below it. */
export function buildWorkflowLayer(input: {
  database: DatabaseLayer;
  clients: ClientFactoryLayer;
  services: ServiceLayer;
  config: AppConfig;
}): WorkflowLayer {
  const tiers: TierDeps = {
    stripe: input.services.stripe,
    stores: input.services.storeBilling,
  };
  const ledger = new LedgerWorkflow(
    input.clients.favaClientFactory,
    input.clients.giteaClientFactory,
    input.clients.plaidClient,
    tiers,
    input.services.ledgerData,
    input.database.models,
    input.database.db,
    input.config,
    input.services.authorization,
    input.clients.cacheHelper,
    new AccountRenameWorkflow(
      input.services.ledgerRepo,
      input.services.ledgerData,
      input.services.ledgerAccount,
      input.services.authorization,
      new PlaidLedgerBankMappings(
        input.clients.favaClientFactory,
        input.database.models,
        input.database.db,
      ),
    ),
    input.services.ledgerPinCache,
  );
  const ledgerCollaborators = new LedgerCollaboratorsWorkflow(
    input.clients.favaClientFactory,
    tiers,
    input.services.authorization,
    input.database.models,
    input.database.db,
    input.services.notifyAccessAdded,
  );
  const ledgerReceipt = new LedgerReceiptWorkflow(
    input.clients.favaClientFactory,
    input.services.assetStorage,
    input.services.ledgerEntryWriter,
    input.config,
    input.services.authorization,
  );
  const authSession = new AuthSessionWorkflow(
    input.services.auth,
    input.services.userProfile,
    input.database.models,
    input.database.db,
  );
  return {
    ledger,
    ledgerCollaborators,
    ledgerReceipt,
    legacyEntry: new LegacyEntryWorkflow(
      input.clients.favaClientFactory,
      input.services.ledgerEntry,
      input.services.authorization,
    ),
    authSession,
    oidcLogin: new OidcLoginWorkflow(input.services.oidcLogin, authSession),
    pullRequest: new PullRequestWorkflow(
      input.services.pullRequest,
      input.database.models,
      input.database.db,
    ),
  };
}
