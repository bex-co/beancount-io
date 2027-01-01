import { assertNoNul } from "@/shared/assert-no-nul";
import { assertUsernameSegment } from "@/shared/ledger-slug";
import { assertHostPage } from "@/shared/host-page";
import { type IFavaClientFactory } from "@/foundation/clients/fava-client-factory";
import {
  getTierLimits,
  TIER_DISPLAY_NAMES,
} from "@/features/stripe/service/stripe";
import {
  getUserTier,
  type TierDeps,
} from "@/features/stripe/operations/get-user-tier";
import { parseLedgerId } from "@/shared/str";
import {
  BadUserInputError,
  DomainError,
  ErrorCategory,
  InternalServerError,
  NotFoundError,
  OperationNotAllowedError,
  ResourceLimitReachedError,
  UnconfirmedWriteError,
} from "@/shared/errors";
import type { DbExecutor } from "@/drizzle/drizzle";
import type { NotifyAccessAdded } from "@/features/auth/operations/access-added-mail";
import type { IModels } from "@/foundation/models";
import {
  FavaApiError,
  rethrowFavaError,
  UserPublic,
  unwrapFavaResponse,
} from "@/foundation/fava";
import { logger } from "@/shared/logger";
import type { Identity } from "@/server/api/identity";
import {
  readCurrentPermission,
  readLedgerCollaborators,
} from "@/features/ledger/operations/ledger-collaborators";
import { REPEATABLE_HINT } from "@/features/ledger/utils/unconfirmed-write";
import { PERMISSION_RANK } from "@/features/ledger/utils/ledger-access-check";
import { revokePinnedCredentials } from "@/features/ledger/operations/revoke-pinned-credentials";
import {
  AUTHORIZATION_ACTIONS,
  ledgerResource,
  type IAuthorizationService,
} from "@/server/api/authorization";

const moduleLogger = logger.child({ module: "ledger-collaborators-workflow" });

/**
 * Gitea reports an unknown username as "user does not exist
 * [uid: 0, name: …]" — an internal shape no agent can act on. The
 * collaborator name came from the caller, so this is their input error.
 * Anything else is {@link translateLostAnswer}'s.
 */
function translateUnknownUser(error: unknown, collaborator: string): unknown {
  const message = error instanceof Error ? error.message : String(error);
  return /user does not exist/i.test(message)
    ? new BadUserInputError(`No such user: ${collaborator}`)
    : translateLostAnswer(error);
}

/**
 * A change that may have been made although its answer was lost says so, and
 * that it can be sent again (w31-routine/791). Any other failure is returned
 * unchanged for the caller to rethrow.
 */
function translateLostAnswer(error: unknown): unknown {
  return error instanceof FavaApiError && error.mayHaveLanded
    ? new UnconfirmedWriteError("Ledger API", REPEATABLE_HINT)
    : error;
}

/**
 * What an owner who tries to leave its own ledger is told. Giving up an
 * owner's access means deleting the ledger, which each surface spells its own
 * way; it named only `deleteLedger`, which REST has no operation called
 * (w31-routine/408).
 */
export const OWNER_LEAVE_HINT =
  "An owner's access comes with owning the ledger. To give it up, delete the ledger: MCP and GraphQL `deleteLedger`, or REST `DELETE /api-gateway/v1/ledgers/{owner}/{name}`.";

/**
 * A permission read answers only for the owner and the collaborators
 * (docs/mcp.md "Resources"). The ledger service refuses an account that is
 * not a member with a 404, and the host refuses a name no account has with
 * "user does not exist". Both become this one refusal, so the answer never
 * tells which accounts exist (w31-routine/010). Any other upstream failure keeps its
 * own meaning.
 */
function collaboratorNotFound(
  error: unknown,
  collaborator: string,
): NotFoundError | undefined {
  const message = error instanceof Error ? error.message : String(error);
  if (
    !(error instanceof FavaApiError && error.status === 404) &&
    !/user does not exist/i.test(message)
  ) {
    return undefined;
  }
  return new NotFoundError(
    `Collaborator '${collaborator}'`,
    undefined,
    "A permission read answers only for the ledger's owner and its collaborators. List them with MCP `beancount://{owner}/{name}/collaborators`, GraphQL `listLedgerCollaborators`, or REST `GET /api-gateway/v1/ledgers/{owner}/{name}/collaborators`.",
  );
}

const COLLABORATOR_PERMISSIONS = ["read", "write", "admin"] as const;
type CollaboratorPermission = (typeof COLLABORATOR_PERMISSIONS)[number];

/** What the host grants when no permission is named, to a member too. */
const HOST_DEFAULT_PERMISSION: CollaboratorPermission = "write";

function isCollaboratorPermission(
  value: unknown,
): value is CollaboratorPermission {
  return (
    typeof value === "string" &&
    (COLLABORATOR_PERMISSIONS as readonly string[]).includes(value)
  );
}

/**
 * GraphQL takes `permission` as a plain `String`, so arbitrary values used to
 * pass through to previews and the ledger service while REST and MCP refused
 * them via Zod (w31-routine/550). Refusing here aligns all three surfaces
 * without a breaking GraphQL enum rename.
 */
function assertCollaboratorPermission(
  permission: unknown,
): asserts permission is CollaboratorPermission | null | undefined {
  if (permission === undefined || permission === null) return;
  if (!isCollaboratorPermission(permission)) {
    throw new BadUserInputError(
      'permission must be one of "read", "write", or "admin"',
      "permission",
      'Pass "read", "write", or "admin", or omit permission to use the repository default.',
    );
  }
}

/**
 * A blank collaborator name is refused here rather than only in the adapters'
 * schemas, because GraphQL hands its string argument over unvalidated. Sent
 * upstream it fails opaquely and reads as a server fault.
 */
function assertCollaboratorName(collaborator: string): void {
  assertNoNul(collaborator, "collaborator");
  if (collaborator.trim() === "") {
    throw new BadUserInputError(
      "collaborator must be a non-empty username",
      "collaborator",
    );
  }
  assertUsernameSegment(collaborator, "collaborator");
}

/**
 * The owner is not a collaborator (w23-routine/025). The repository host no-ops a
 * grant or removal naming the owner and still reports success, so "give the
 * owner read access" or "remove me" read as done while nothing changed — and
 * nothing could: an owner's access is not a collaborator grant. Logins are
 * case-insensitive, as the limit check compares them.
 */
function assertNotOwner(
  operation: string,
  collaborator: string,
  ledgerOwner: string,
): void {
  if (collaborator.toLowerCase() === ledgerOwner.toLowerCase()) {
    throw new OperationNotAllowedError(
      operation,
      `${collaborator} owns this ledger; an owner's access can't be granted or removed as a collaborator`,
      "Name another user: the owner already has full access, which comes with owning the ledger.",
    );
  }
}

/**
 * Who a collaborator is, by login and name only: never their email or account
 * activity (see `utils/collaborator-field-descriptions.ts`).
 */
type CollaboratorAccount = {
  id?: number;
  login?: string;
  fullName?: string;
  created?: string;
};

function toCollaboratorAccount(user: UserPublic): CollaboratorAccount {
  return {
    id: user.id ?? undefined,
    login: user.login ?? undefined,
    fullName: user.full_name ?? undefined,
    created: user.created ?? undefined,
  };
}

export type CollaboratorData = CollaboratorAccount & {
  permission?: CollaboratorPermission;
};

export type CollaboratorPermissionData = {
  permission?: string;
  roleName?: string;
  user?: CollaboratorAccount;
};

/**
 * What a collaborator mutation preview renders (w23-routine/m13/t004): whose access
 * would change, from what to what. `current` is null when they hold no
 * grant; `requested` is null for removals.
 */
type CollaboratorPreview = {
  collaborator: string;
  current: CollaboratorPermission | null;
  requested: CollaboratorPermission | null;
  warnings: string[];
};

export type CollaboratorMutationResult = {
  success: boolean;
  message?: string;
  dryRun?: boolean;
  preview?: CollaboratorPreview;
};

export interface ILedgerCollaboratorsWorkflow {
  addOrUpdateCollaborator(params: {
    identity: Identity;
    ledgerId: string;
    collaborator: string;
    permission?: CollaboratorPermission | null;
    input?: { dryRun?: boolean };
  }): Promise<CollaboratorMutationResult>;

  deleteCollaborator(params: {
    identity: Identity;
    ledgerId: string;
    collaborator: string;
    input?: { dryRun?: boolean };
  }): Promise<CollaboratorMutationResult>;

  listCollaborators(params: {
    identity: Identity;
    ledgerId: string;
    page?: number;
    limit?: number;
  }): Promise<CollaboratorData[]>;

  getCollaboratorPermission(params: {
    identity: Identity;
    ledgerId: string;
    collaborator: string;
  }): Promise<CollaboratorPermissionData>;

  leaveLedger(params: {
    identity: Identity;
    ledgerId: string;
    input?: { dryRun?: boolean };
  }): Promise<CollaboratorMutationResult>;
}

export class LedgerCollaboratorsWorkflow implements ILedgerCollaboratorsWorkflow {
  constructor(
    private readonly favaClientFactory: IFavaClientFactory,
    private readonly tiers: TierDeps,
    private readonly authorization: IAuthorizationService,
    private readonly models: Pick<IModels, "user" | "apiKey" | "oauthGrant">,
    private readonly db: DbExecutor,
    private readonly notifyAccessAdded: NotifyAccessAdded,
  ) {}

  /**
   * End the API keys and OAuth grants a former member holds pinned to the
   * ledger, now that they are off it: an owner who removes someone ends that
   * person's agents and keys there with their access, and adding them back
   * restores none of it. Their other credentials, and everyone else's, stay.
   * Best-effort and after the change, which has already ended their access:
   * a failure is logged, never thrown.
   */
  private async revokeFormerMemberCredentials(
    member: { userId: string } | { username: string },
    ledgerId: string,
  ): Promise<void> {
    try {
      const userId =
        "userId" in member
          ? member.userId
          : (await this.models.user.getUserByUsername(this.db, member.username))
              ?.id;
      // A login no account here holds has no credentials of ours.
      if (userId === undefined) return;
      const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
      const ledger = await unwrapFavaResponse(
        this.favaClientFactory
          .getAdminClient()
          .ledgers.getLedger(ledgerOwner, ledgerName),
        "get ledger",
      );
      await revokePinnedCredentials(
        this.models,
        this.db,
        { ledgerRepoId: ledger.id, ledgerId },
        { holder: userId },
      );
    } catch (error) {
      moduleLogger.warn(
        "Could not revoke a former member's credentials pinned to the ledger",
        { ledgerId, error },
      );
    }
  }

  /**
   * The leave authorization with its concealed-denial translation, shared
   * by the commit and the preview: previewing a leave requires leave
   * authority, and gets the same real reason when it is missing.
   */
  private async authorizeLeave(
    identity: Identity,
    ledgerId: string,
  ): Promise<void> {
    try {
      await this.authorization.authorizeOrThrow({
        principal: identity,
        action: AUTHORIZATION_ACTIONS.LEDGER_COLLABORATORS_LEAVE,
        resource: ledgerResource(ledgerId),
      });
    } catch (error) {
      if (
        error instanceof DomainError &&
        error.category === ErrorCategory.NOT_FOUND
      ) {
        await this.refuseUnleavable(identity, ledgerId);
      }
      throw error;
    }
  }

  /**
   * The collaborator limit is the ledger owner's plan, whoever adds the
   * collaborator (PRFAQ005). A ledger owned by an organization with no
   * account behind it falls back to the acting user's plan, and has no
   * `ownerId`.
   */
  private async ownerPlan(ledgerOwner: string, actingUserId: string) {
    const owner = await this.models.user.getUserByUsername(
      this.db,
      ledgerOwner,
    );
    if (!owner) {
      moduleLogger.info("No account owns the ledger; using the actor's plan", {
        ledgerOwner,
      });
    }
    const ownerTier = await getUserTier({
      ...this.tiers,
      userId: owner?.id ?? actingUserId,
    });
    return { ownerId: owner?.id, ownerTier };
  }

  async addOrUpdateCollaborator(params: {
    identity: Identity;
    ledgerId: string;
    collaborator: string;
    permission?: CollaboratorPermission | null;
    input?: { dryRun?: boolean };
  }): Promise<CollaboratorMutationResult> {
    const { identity, ledgerId, collaborator, permission, input } = params;
    assertCollaboratorName(collaborator);
    assertCollaboratorPermission(permission);
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.LEDGER_COLLABORATORS_UPDATE,
      resource: ledgerResource(ledgerId),
    });
    const userId = identity.userId;
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    assertNotOwner("setLedgerCollaborator", collaborator, ledgerOwner);
    const [favaApiClient, { ownerId, ownerTier }] = await Promise.all([
      this.favaClientFactory.getPublicApiClient(ledgerId, userId),
      this.ownerPlan(ledgerOwner, userId),
    ]);
    const { maxCollaboratorsPerLedger: max } = getTierLimits(ownerTier);

    // Gitea logins are case-insensitive.
    const is = (login: string | null | undefined, name: string) =>
      login?.toLowerCase() === name.toLowerCase();
    // The limit check needs the members only on a limited plan, so an
    // unlimited commit never lists them. A preview lists them on every plan:
    // without the list it cannot tell a permission change from a new grant
    // (w31-routine/415). A list that cannot be read refuses the change or the
    // preview, rather than skipping the limit or guessing.
    const listed = max !== -1 || input?.dryRun === true;
    const existing = listed
      ? await readLedgerCollaborators(favaApiClient, ledgerOwner, ledgerName)
      : [];
    const isNew = !existing.some((c) => is(c.login, collaborator));
    // Read before the grant replaces it: the preview shows it, and the commit
    // mails the owner only about more access than this.
    const current =
      listed && isNew
        ? null
        : await readCurrentPermission(
            favaApiClient,
            ledgerOwner,
            ledgerName,
            collaborator,
          );

    // The preview renders the would-be grant — new or changed — under the
    // commit's authority, and runs the same limit check, so "would grant"
    // never promises what the commit would refuse (w23-routine/m13/t004). Nothing
    // below the preview branch runs: no grant, no write of any kind.
    if (input?.dryRun === true) {
      const requested = permission ?? null;
      const warnings = isNew
        ? [
            `This would add ${collaborator} to ${ledgerId} with ${requested ?? "the repository default"} access.`,
            `If ${collaborator} names no known user, applying this would fail.`,
          ]
        : [
            current === null
              ? `This would grant ${collaborator} ${requested ?? "default"} access to ${ledgerId}, but their current access could not be confirmed.`
              : `This would change ${collaborator}'s access to ${ledgerId} from ${current} to ${requested ?? current}.`,
          ];
      this.assertWithinLimit(ownerTier, max, existing, ledgerOwner, isNew);
      return {
        success: true,
        message: "Preview only; no changes were made.",
        dryRun: true,
        preview: { collaborator, current, requested, warnings },
      };
    }

    // Changing an existing collaborator's permission never counts.
    this.assertWithinLimit(ownerTier, max, existing, ledgerOwner, isNew);

    let response;
    try {
      response =
        await favaApiClient.collaborators.addOrUpdateLedgerCollaborator(
          ledgerOwner,
          ledgerName,
          collaborator,
          { permission: permission ?? null },
        );
    } catch (error) {
      throw translateUnknownUser(error, collaborator);
    }

    if (response.data?.success) {
      const granted = permission ?? HOST_DEFAULT_PERMISSION;
      const raised =
        current === null || PERMISSION_RANK[granted] > PERMISSION_RANK[current];
      if (ownerId !== undefined && raised) {
        this.notifyAccessAdded(identity, ownerId, {
          kind: "collaborator",
          ledgerId,
          collaborator,
          permission: granted,
          previousPermission: current ?? undefined,
        });
      }
      return {
        success: true,
        message: "Collaborator added/updated successfully",
        dryRun: false,
      };
    }

    throw new InternalServerError("Failed to add/update collaborator");
  }

  /**
   * The collaborator limit both the commit and the set preview enforce: a
   * new grant at the cap refuses, whatever the path. Unlimited plans
   * (`max === -1`) skip the check, and their commit never lists.
   */
  private assertWithinLimit(
    ownerTier: Parameters<typeof getTierLimits>[0],
    max: number,
    existing: readonly { login?: string | null }[],
    ledgerOwner: string,
    isNew: boolean,
  ): void {
    if (max === -1) return;
    const is = (login: string | null | undefined, name: string) =>
      login?.toLowerCase() === name.toLowerCase();
    const count = existing.filter((c) => !is(c.login, ledgerOwner)).length;
    if (isNew && count >= max) {
      throw new ResourceLimitReachedError(
        "Collaborator",
        max,
        count,
        `This ledger's owner is on the ${TIER_DISPLAY_NAMES[ownerTier]} plan, which allows ${max} ${max === 1 ? "collaborator" : "collaborators"} per ledger, and it already has ${count}. The ledger owner can upgrade for more.`,
        { limitOwner: "LEDGER_OWNER", tier: ownerTier },
      );
    }
  }

  async deleteCollaborator(params: {
    identity: Identity;
    ledgerId: string;
    collaborator: string;
    input?: { dryRun?: boolean };
  }): Promise<CollaboratorMutationResult> {
    const { identity, ledgerId, collaborator, input } = params;
    assertCollaboratorName(collaborator);
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.LEDGER_COLLABORATORS_DELETE,
      resource: ledgerResource(ledgerId),
    });
    const userId = identity.userId;
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    assertNotOwner("removeLedgerCollaborator", collaborator, ledgerOwner);
    const favaApiClient = await this.favaClientFactory.getPublicApiClient(
      ledgerId,
      userId,
    );

    // The preview renders the would-be revocation under the commit's
    // authority; nothing below the preview branch runs — no revocation,
    // no write of any kind (w23-routine/m13/t004).
    if (input?.dryRun === true) {
      const current = await readCurrentPermission(
        favaApiClient,
        ledgerOwner,
        ledgerName,
        collaborator,
      );
      const warnings = [
        current === null
          ? `This would revoke ${collaborator}'s access to ${ledgerId}, but no current access could be confirmed — the removal may fail if they hold no grant.`
          : `This would revoke ${collaborator}'s ${current} access to ${ledgerId}.`,
      ];
      return {
        success: true,
        message: "Preview only; no changes were made.",
        dryRun: true,
        preview: { collaborator, current, requested: null, warnings },
      };
    }

    let response;
    try {
      response = await favaApiClient.collaborators.deleteLedgerCollaborator(
        ledgerOwner,
        ledgerName,
        collaborator,
      );
    } catch (error) {
      throw translateUnknownUser(error, collaborator);
    }

    if (response.data?.success) {
      await this.revokeFormerMemberCredentials(
        { username: collaborator },
        ledgerId,
      );
      return {
        success: true,
        message: "Collaborator deleted successfully",
        dryRun: false,
      };
    }

    throw new InternalServerError("Failed to delete collaborator");
  }

  async listCollaborators(params: {
    identity: Identity;
    ledgerId: string;
    page?: number;
    limit?: number;
  }): Promise<CollaboratorData[]> {
    const { identity, ledgerId, page = 1, limit = 10 } = params;
    assertHostPage(page, limit);
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.LEDGER_COLLABORATORS_LIST,
      resource: ledgerResource(ledgerId),
    });
    const userId = identity.userId;
    const favaApiClient = await this.favaClientFactory.getPublicApiClient(
      ledgerId,
      userId,
    );
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);

    const response = await favaApiClient.collaborators
      .listLedgerCollaborators(ledgerOwner, ledgerName, { page, limit })
      .catch(rethrowFavaError("list collaborators"));

    if (!response.data?.success || !response.data.data) {
      throw new InternalServerError("Failed to fetch collaborators");
    }

    const permissionResults = await Promise.allSettled(
      response.data.data.map(async (user: UserPublic) => {
        const permission =
          await favaApiClient.collaborators.getLedgerCollaboratorPermission(
            ledgerOwner,
            ledgerName,
            user.login ?? "",
          );
        return { user, permission };
      }),
    );

    return permissionResults
      .map((result) => {
        if (result.status === "rejected") {
          moduleLogger.error("Failed to fetch collaborator permission", {
            reason: result.reason,
          });
          return null;
        }

        const { user, permission } = result.value;
        const permissionValue = permission.data?.data?.permission;
        const validatedPermission = isCollaboratorPermission(permissionValue)
          ? permissionValue
          : undefined;

        return {
          ...toCollaboratorAccount(user),
          permission: validatedPermission,
        };
      })
      .filter((c): c is NonNullable<typeof c> => c !== null);
  }

  async getCollaboratorPermission(params: {
    identity: Identity;
    ledgerId: string;
    collaborator: string;
  }): Promise<CollaboratorPermissionData> {
    const { identity, ledgerId, collaborator } = params;
    assertCollaboratorName(collaborator);
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.LEDGER_COLLABORATORS_PERMISSION_READ,
      resource: ledgerResource(ledgerId),
    });
    const userId = identity.userId;
    const favaApiClient = await this.favaClientFactory.getPublicApiClient(
      ledgerId,
      userId,
    );
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);

    const data = await unwrapFavaResponse(
      favaApiClient.collaborators
        .getLedgerCollaboratorPermission(ledgerOwner, ledgerName, collaborator)
        .catch((error: unknown) => {
          throw collaboratorNotFound(error, collaborator) ?? error;
        }),
      "fetch collaborator permission",
    );
    if (!data) {
      throw new InternalServerError("Failed to fetch collaborator permission");
    }

    return {
      permission: data.permission ?? undefined,
      roleName: data.role_name ?? undefined,
      user: data.user ? toCollaboratorAccount(data.user) : undefined,
    };
  }

  async leaveLedger(params: {
    identity: Identity;
    ledgerId: string;
    input?: { dryRun?: boolean };
  }): Promise<CollaboratorMutationResult> {
    const { identity, ledgerId, input } = params;
    await this.authorizeLeave(identity, ledgerId);
    const userId = identity.userId;

    // The preview renders the would-be self-removal under leave authority;
    // nothing below the preview branch runs — the grant stays (w23-routine/m13/t004).
    if (input?.dryRun === true) {
      const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
      const [{ favaUser }, favaApiClient] = await Promise.all([
        this.favaClientFactory.getApiContext(userId),
        this.favaClientFactory.getPublicApiClient(ledgerId, userId),
      ]);
      const current = await readCurrentPermission(
        favaApiClient,
        ledgerOwner,
        ledgerName,
        favaUser.username,
      );
      const warnings = [
        current === null
          ? `This would remove your (${favaUser.username}) access to ${ledgerId}, but no current access could be confirmed.`
          : `This would remove your (${favaUser.username}) ${current} access to ${ledgerId}.`,
      ];
      return {
        success: true,
        message: "Preview only; no changes were made.",
        dryRun: true,
        preview: {
          collaborator: favaUser.username,
          current,
          requested: null,
          warnings,
        },
      };
    }

    const { favaUser } = await this.favaClientFactory.getApiContext(userId);
    const favaAdminApiClient = this.favaClientFactory.getAdminClient();
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);

    const response = await favaAdminApiClient.collaborators
      .deleteLedgerCollaborator(ledgerOwner, ledgerName, favaUser.username)
      .catch((error: unknown) => {
        throw translateLostAnswer(error);
      });

    if (response.data?.success) {
      await this.revokeFormerMemberCredentials({ userId }, ledgerId);
      return {
        success: true,
        message: "Removed self from repository successfully",
        dryRun: false,
      };
    }

    throw new InternalServerError("Failed to remove self from repository");
  }

  /**
   * Only an explicit collaborator can leave; anyone else is denied, and the
   * denial is concealed as "Ledger not found" so a ledger stays invisible
   * to who cannot see it. A caller who can read it — its owner, or a reader
   * of a public ledger — was told it did not exist, and an agent concluded
   * it was gone (w23-routine/063). Those callers get the real reason.
   */
  private async refuseUnleavable(
    identity: Identity,
    ledgerId: string,
  ): Promise<void> {
    const readable = await this.authorization.authorize({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.LEDGER_METADATA_READ,
      resource: ledgerResource(ledgerId),
    });
    if (!readable.allowed) return;
    const { favaUser } = await this.favaClientFactory.getApiContext(
      identity.userId,
    );
    const { ledgerOwner } = parseLedgerId(ledgerId);
    if (favaUser.username.toLowerCase() === ledgerOwner.toLowerCase()) {
      throw new OperationNotAllowedError(
        "leave ledger",
        `${favaUser.username} owns this ledger; an owner can't leave it`,
        OWNER_LEAVE_HINT,
      );
    }
    throw new OperationNotAllowedError(
      "leave ledger",
      `${favaUser.username} is not a collaborator on this ledger, so there is nothing to leave`,
      "Leaving removes your own collaborator grant; you can read this ledger without one.",
    );
  }
}
