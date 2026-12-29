import {
  type FavaApiClient,
  type UserPublic,
  unwrapFavaResponse,
} from "@/foundation/fava";
import {
  asLedgerPermission,
  type LedgerPermission,
} from "@/features/ledger/utils/ledger-access-check";
import { readGiteaPages } from "@/shared/gitea-pages";

type CollaboratorsClient = Pick<FavaApiClient, "collaborators">;
/** `signal` ends the read. */
type ReadOptions = { signal?: AbortSignal };

/** Everyone who holds a grant on a ledger, every page. */
export function readLedgerCollaborators(
  favaApiClient: CollaboratorsClient,
  ledgerOwner: string,
  ledgerName: string,
  { signal }: ReadOptions = {},
): Promise<UserPublic[]> {
  return readGiteaPages((query) =>
    unwrapFavaResponse(
      favaApiClient.collaborators.listLedgerCollaborators(
        ledgerOwner,
        ledgerName,
        query,
        { signal },
      ),
      "list collaborators",
    ),
  );
}

/**
 * Best-effort current permission (w23-routine/m13/t004): the value when the
 * host answers with one, null when it cannot say — an unknown user, a
 * non-collaborator, or an unreadable grant all read as "no confirmed access".
 * A preview's warnings say so, and the owner's mail treats it as a new grant.
 */
export async function readCurrentPermission(
  favaApiClient: CollaboratorsClient,
  ledgerOwner: string,
  ledgerName: string,
  collaborator: string,
  { signal }: ReadOptions = {},
): Promise<LedgerPermission | null> {
  try {
    const grant = await unwrapFavaResponse(
      favaApiClient.collaborators.getLedgerCollaboratorPermission(
        ledgerOwner,
        ledgerName,
        collaborator,
        { signal },
      ),
      "fetch collaborator permission",
    );
    return asLedgerPermission(grant.permission);
  } catch {
    return null;
  }
}
