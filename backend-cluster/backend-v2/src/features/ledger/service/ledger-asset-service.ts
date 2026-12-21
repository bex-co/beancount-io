import { assertSafeRepoPath } from "@/features/ledger/utils/safe-repo-path";
import {
  NotFoundError,
  BadUserInputError,
  ForbiddenError,
  UnauthenticatedError,
  type DomainError,
} from "@/shared/errors";
import { buildLedgerRepoAssetKey } from "@/features/s3/service/asset-storage-service";
import { parseLedgerId } from "@/shared/str";
import { unwrapFavaResponse } from "@/foundation/fava";
import type { IFavaClientFactory } from "@/foundation/clients/fava-client-factory";
import type { IAssetStorageService } from "@/features/s3/service/asset-storage-service";
import type { AppConfig } from "@/config/config";
import { identityHasCapability, type Identity } from "@/server/api/identity";
import {
  AuthorizationDeniedError,
  type IAuthorizationService,
} from "@/server/api/authorization";
import {
  authorizeLedger,
  AuthorizedLedgerService,
} from "@/features/ledger/utils/authorize-ledger";
import { AUTHORIZATION_ACTIONS } from "@/server/api/authorization/authorization-contract";
import { getCredentialRejection } from "@/shared/async-context";

const CONTROL_CHAR_RE = /[\p{Cc}\u2028\u2029]/u;

/**
 * Validate a ledger asset filename under `assets/repo_{repoId}/`.
 *
 * `assertSafeRepoPath` keeps whitespace-only and control-character names
 * readable for legacy Git repository files, whereas S3 asset keys are never
 * arbitrary legacy Git filenames and would otherwise reach admin ledger lookup
 * and presign invalid S3 keys (w31-routine/077).
 */
function assertSafeAssetFilename(filename: string): void {
  assertSafeRepoPath(filename, "filename");
  if (filename.trim() === "") {
    throw new BadUserInputError("File path must not be empty", "filename");
  }
  if (CONTROL_CHAR_RE.test(filename)) {
    throw new BadUserInputError(
      "filename must not contain control characters",
      "filename",
    );
  }
  for (const segment of filename.split("/")) {
    if (segment.trim() === "") {
      throw new BadUserInputError("Invalid file path", "filename");
    }
  }
}

/**
 * The refusal for a repository ID this caller cannot use, whether a ledger has
 * that ID or not. The ID is opaque and enumerable, so a lookup miss and a
 * denial on another user's ledger must read the same, and neither may echo the
 * `owner/name` the lookup resolved (w23-routine/066). It depends on the caller alone,
 * checked in the PDP's order: what a path-addressed read answers for a ledger
 * outside the caller's reach.
 */
function unusableRepoIdError(identity: Identity | undefined): DomainError {
  if (!identity) {
    return new UnauthenticatedError(
      getCredentialRejection() ?? "Authentication required",
    );
  }
  if (!identityHasCapability(identity, "read")) {
    return new ForbiddenError(
      'This operation requires the "ledger.read" scope',
    );
  }
  if (identity.ledgerScope !== undefined) {
    return new ForbiddenError(
      "This credential is not authorized for this ledger",
    );
  }
  return new NotFoundError("Ledger");
}

export interface ILedgerAssetService {
  getAssetDownloadUrl(
    ledgerRepoId: number,
    filename: string,
    identity?: Identity,
  ): Promise<string>;
  getLedgerArchiveDownloadUrl(
    ledgerId: string,
    identity?: Identity,
    options?: { mcp?: boolean },
  ): Promise<string>;
}

export class LedgerAssetService
  extends AuthorizedLedgerService
  implements ILedgerAssetService
{
  constructor(
    favaClientFactory: IFavaClientFactory,
    private readonly assetStorage: IAssetStorageService,
    private readonly config: Pick<AppConfig, "oauth">,
    authorization: IAuthorizationService,
  ) {
    super(favaClientFactory, authorization);
  }

  /**
   * Validate that the caller has access to the ledger identified by its stable
   * numeric repoId, then return a presigned S3 download URL for the asset.
   * The URL is opened by a person (the journal's receipt link) or a client,
   * so it is presigned with `view`: PDFs, images, text and HTML e-receipts
   * preview, and any other file downloads as an attachment.
   *
   * `ledgerRepoId` has to be resolved to the `owner/name` id `authorizeLedger`
   * expects before the seam can run — that resolution is itself one Fava
   * admin lookup, unavoidable given the two identifiers' different shapes.
   * A miss and a denial both leave as {@link unusableRepoIdError}.
   */
  async getAssetDownloadUrl(
    ledgerRepoId: number,
    filename: string,
    identity?: Identity,
  ): Promise<string> {
    if (!Number.isInteger(ledgerRepoId) || ledgerRepoId <= 0) {
      throw new BadUserInputError("Invalid ledgerRepoId");
    }
    assertSafeAssetFilename(filename);
    const adminClient = this.favaClientFactory.getAdminClient();
    const ledger = await unwrapFavaResponse(
      adminClient.admin.getLedgerByRepoId(ledgerRepoId),
      "get ledger",
      () => unusableRepoIdError(identity),
    );

    try {
      await authorizeLedger(
        identity,
        ledger.full_name,
        AUTHORIZATION_ACTIONS.LEDGER_FILES_READ,
        this.authDeps,
      );
    } catch (error) {
      if (
        error instanceof AuthorizationDeniedError ||
        error instanceof UnauthenticatedError
      ) {
        throw unusableRepoIdError(identity);
      }
      throw error;
    }

    const objectKey = buildLedgerRepoAssetKey(ledgerRepoId, filename);
    const { downloadUrl } = await this.assetStorage.generateDownloadUrl(
      objectKey,
      { view: true },
    );
    return downloadUrl;
  }

  /**
   * Return a URL that downloads the ledger's `main.zip` archive.
   *
   * An authenticated caller gets the stable v1 URL. Browser navigation sends
   * the HttpOnly session cookie to that endpoint; CLI and API callers send
   * their personal API key or application-API bearer token directly to it.
   * An MCP OAuth token is scoped to the MCP endpoint (ADR 0007) and is refused
   * there, so an MCP caller (`options.mcp`) gets the streaming route under
   * the MCP resource instead (w23-routine/026). No credential is embedded in the URL.
   *
   * Anonymous callers can only be reading a public ledger (authorizeLedger
   * refuses everything else), so they get the credential-free legacy URL,
   * preserving the existing public archive behavior while the v1 resource
   * surface remains authenticated by default.
   */
  async getLedgerArchiveDownloadUrl(
    ledgerId: string,
    identity?: Identity,
    options: { mcp?: boolean } = {},
  ): Promise<string> {
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    const adminClient = this.favaClientFactory.getAdminClient();
    await unwrapFavaResponse(
      adminClient.ledgers.getLedger(ledgerOwner, ledgerName),
      "get ledger",
      () => new NotFoundError("Ledger", ledgerId),
    );

    await authorizeLedger(
      identity,
      ledgerId,
      AUTHORIZATION_ACTIONS.LEDGER_ARCHIVE_READ,
      this.authDeps,
    );

    // The public origin MCP tokens are minted for, not the backend's own
    // host, so a client sees one host across every URL this server names
    // (w23-routine/023). Production serves the v1 routes under it too.
    const baseUrl = this.config.oauth.issuer.replace(/\/$/, "");

    if (identity?.userId && options.mcp) {
      return `${baseUrl}/api-gateway/mcp/archive/${encodeURIComponent(ledgerOwner)}/${encodeURIComponent(ledgerName)}/main.zip`;
    }
    if (identity?.userId) {
      return `${baseUrl}/api-gateway/v1/ledgers/${encodeURIComponent(ledgerOwner)}/${encodeURIComponent(ledgerName)}/archive/main.zip`;
    }

    // The legacy route addresses the ledger as one `owner%2Fname` segment.
    return `${baseUrl}/api-gateway/ledgers/${encodeURIComponent(ledgerId)}/archive/main.zip`;
  }
}
