import { createContext } from "react";

/**
 * Who reads a refusal of a limit the ledger owner's plan sets (ADR 001 D13,
 * D14). The ledger service cannot tell who asked, so the ledger layout says:
 *
 * - `owner`: the signed-in user owns the open ledger and billing is shown, so
 *   the words may offer a higher plan;
 * - `ownerWithoutBilling`: the owner, where billing stays hidden (the app's
 *   web view, a page an app opened);
 * - `other`: a collaborator, or a page outside a ledger, where the words must
 *   read true for anyone: only the owner's plan raises the limit.
 */
export type LimitRefusalReader = "owner" | "ownerWithoutBilling" | "other";

export const LimitRefusalReaderContext =
  createContext<LimitRefusalReader>("other");
