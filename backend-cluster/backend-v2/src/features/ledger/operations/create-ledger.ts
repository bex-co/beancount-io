import { CALLER_ACCOUNT_NOT_FOUND_HINT } from "@/shared/errors/lookup-hints";
import {
  FavaApiError,
  LedgerCreate,
  FavaApiClient,
  favaApiErrorToDomainError,
  unwrapFavaResponse,
} from "@/foundation/fava";
import { generateGiteaUrl } from "@/shared/gitea-utils";
import type { OperationClass } from "@/server/api/identity";
import type { LedgerData } from "@/features/ledger/workflow/ledger-workflow.types";
import { AppConfig } from "@/config/config";
import type { IModels } from "@/foundation/models";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import {
  FavaLedgerPublic,
  mapFavaPermission,
} from "@/features/ledger/types/fava-api.types";
import {
  getTierLimits,
  TIER_DISPLAY_NAMES,
} from "@/features/stripe/service/stripe";
import {
  getUserTier,
  type TierDeps,
} from "@/features/stripe/operations/get-user-tier";
import { countOwnedLedgers } from "@/features/ledger/operations/owned-ledgers";
import {
  type EntryWriteRun,
  sendCommit,
} from "@/features/ledger/utils/entry-write-idempotency";
import {
  creationEvidence,
  type UnansweredCreate,
} from "@/features/ledger/utils/unanswered-create";
import {
  NotFoundError,
  ResourceLimitReachedError,
  ServiceUnavailableError,
} from "@/shared/errors";

function ledgerApiError(operation: string, cause?: unknown): Error {
  if (cause instanceof FavaApiError) {
    return favaApiErrorToDomainError(cause, operation);
  }
  return new ServiceUnavailableError("Ledger API");
}

/**
 * Params for {@link createLedger}. Deps are injected explicitly (not via
 * `IService`) so the operation is trivially testable. `favaApiClient` and the
 * plan sources (`stripe`, `stores`) are forwarded by the caller;
 * `src/__tests__/architecture.test.ts` holds the layering.
 */
export type CreateLedgerParams = TierDeps & {
  favaApiClient: FavaApiClient;
  models: Pick<IModels, "user" | "paidCustomer">;
  postgresDb: NodePgDatabase;
  config: Pick<AppConfig, "gitea">;
  ledgerCreate: LedgerCreate;
  userId: string;
  platform?: "web" | "mobile";
  capabilities?: ReadonlySet<OperationClass>;
  /** Keeps this creation when it is sent and gets no answer. */
  run?: EntryWriteRun<UnansweredCreate>;
};

/**
 * Cross-service operation: create a ledger for a user, enforcing their
 * subscription tier's ledger limit. Composes the Fava ledger API + the tier
 * lookup (`getUserTier` + pure `getTierLimits`). Lives in `operations/` because
 * it orchestrates more than one service.
 */
export async function createLedger({
  favaApiClient,
  models,
  postgresDb,
  stripe,
  stores,
  config,
  ledgerCreate,
  userId,
  platform = "web",
  capabilities,
  run,
}: CreateLedgerParams): Promise<LedgerData> {
  const user = await models.user.getById(postgresDb, userId);
  if (!user) {
    throw new NotFoundError("User", userId, CALLER_ACCOUNT_NOT_FOUND_HINT);
  }

  // The mobile app is exempt from the ledger limit (PRFAQ005) until
  // MOBILE_PLAN_LIMITS ends the exemption (`requestPlatform`, ADR 001 D2).
  if (platform !== "mobile") {
    const tier = await getUserTier({ stripe, stores, userId });
    const { maxLedgers } = getTierLimits(tier);
    if (maxLedgers !== -1) {
      const owned = await countOwnedLedgers(
        favaApiClient,
        user.ledger_username,
        {
          stopAt: maxLedgers,
          makeError: (cause) => ledgerApiError("list ledgers", cause),
        },
      );
      if (owned >= maxLedgers) {
        throw new ResourceLimitReachedError(
          "Ledger",
          maxLedgers,
          owned,
          // A downgrade can leave more than the limit, so state the limit.
          `Your ${TIER_DISPLAY_NAMES[tier]} plan allows ${maxLedgers} ${maxLedgers === 1 ? "ledger" : "ledgers"}, and you own ${owned}. Upgrade for more, or delete one you no longer need.`,
          { limitOwner: "REQUESTER", tier },
        );
      }
    }
  }

  const data = (await sendCommit(
    run,
    creationEvidence(ledgerCreate.files),
    () =>
      unwrapFavaResponse(
        favaApiClient.ledgers.createLedger(ledgerCreate),
        "create ledger",
        (cause) => ledgerApiError("create ledger", cause),
      ),
  )) as FavaLedgerPublic;

  const giteaUrl = generateGiteaUrl(config.gitea, data.full_name);

  return {
    id: data.full_name,
    name: data.name,
    fullName: data.full_name,
    sshUrl: giteaUrl.sshUrl,
    httpUrl: giteaUrl.httpUrl,
    empty: data.empty,
    private: data.private,
    size: data.size,
    createdAt: data.created_at,
    updatedAt: data.updated_at,
    description: data.description,
    permissions: mapFavaPermission(data.permissions, capabilities),
  };
}
