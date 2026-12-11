import type { ReactNode } from "react";
import { useHidesBilling } from "@/common/hooks/use-hides-billing";
import { useIsLedgerOwner } from "@/common/hooks/use-is-ledger-owner";
import { LimitRefusalReaderContext } from "@/common/lib/errors/limit-refusal-reader";

/**
 * Tells every refusal on the open ledger's pages who reads it, so an owner
 * limit's words offer a plan only to the owner and only where billing shows
 * (`useErrorMessage`).
 */
export function LimitRefusalReaderProvider({
  children,
}: {
  children: ReactNode;
}) {
  const isOwner = useIsLedgerOwner();
  const hidesBilling = useHidesBilling();
  const reader = !isOwner
    ? "other"
    : hidesBilling
      ? "ownerWithoutBilling"
      : "owner";
  return (
    <LimitRefusalReaderContext value={reader}>
      {children}
    </LimitRefusalReaderContext>
  );
}
