import { graphQLErrorCodes } from "./graphql-error-codes";

export function canWriteLedger(
  permissions?: { push: boolean; admin: boolean } | null,
): boolean {
  return permissions?.push === true || permissions?.admin === true;
}

/** The answers that mean the caller has lost the ledger, not the network. */
const ACCESS_LOST = new Set(["FORBIDDEN", "NOT_FOUND", "UNAUTHENTICATED"]);

export const isAccessLost = (error: unknown): boolean =>
  graphQLErrorCodes(error).some((code) => ACCESS_LOST.has(code));

/** The selected ledger's permission read, as `useLedgerAccess` holds it. */
type LedgerAccessRead = {
  guest: boolean;
  ledgerId: string | null | undefined;
  data:
    | {
        getLedger: {
          id: string;
          permissions?: { push: boolean; admin: boolean } | null;
        };
      }
    | undefined;
  error: unknown;
};

/**
 * Whether the selected ledger can be written, from its permission read. A
 * refetch that fails in transit keeps the cached permissions: Apollo leaves
 * the last data and sets `error`, so returning offline used to flip the
 * editor and every write surface to read-only mid-edit (w21/151). Only an
 * answer that access is gone reads as read-only; a save made while still
 * offline fails with its own offline copy.
 */
export function selectCanWrite(read: LedgerAccessRead): boolean {
  if (read.guest) return false;
  if (!read.data || read.data.getLedger.id !== read.ledgerId) return false;
  if (isAccessLost(read.error)) return false;
  return canWriteLedger(read.data.getLedger.permissions);
}

/**
 * Why `selectCanWrite` is false when the app does not know the answer:
 * "loading" while the first permission read is on its way, "failed" when it
 * got no answer (in transit, or a server error). Null once it is known: the
 * permissions were read, access was refused, or the reader is a guest. The
 * file editor called an owner's own ledger read-only on a failed read
 * (w23-routine/363); only a known answer may say so.
 */
export function selectUnknownAccess(
  read: LedgerAccessRead & { loading: boolean },
): "loading" | "failed" | null {
  if (read.guest) return null;
  if (read.data && read.data.getLedger.id === read.ledgerId) return null;
  if (read.error) return isAccessLost(read.error) ? null : "failed";
  return read.loading ? "loading" : null;
}
