/**
 * Whose permissions a page with a draft keeps when an answer names none. What
 * comes of it on the pages is in
 * `routes/__tests__/public-ledger-signed-out.test.tsx` (w31-routine/718).
 */
import { render, screen } from "@testing-library/react";
import { expect, it, onTestFinished } from "vitest";
import { registerProtectedDraft } from "@/common/lib/auth/draft-session";
import { LedgerProvider, useLedger } from "..";
import type { LedgerProviderContextType } from "../context";

type Ledger = LedgerProviderContextType["ledgerData"];
const ledger = (id: string, push: boolean | null) =>
  ({
    id,
    name: id,
    permissions: push === null ? null : { admin: false, pull: true, push },
    options: { operatingCurrency: ["USD"] },
    favaOptions: { conversionCurrencies: [] as string[] },
  }) as Ledger;

function Shown() {
  const { ledgerData } = useLedger();
  return (
    <p>{`${ledgerData.id} ${ledgerData.permissions?.push ?? "unnamed"}`}</p>
  );
}
const page = (id: string, push: boolean | null) => (
  <LedgerProvider
    ledgerName={id}
    ledgerOwner="alice"
    ledgerData={ledger(id, push)}
  >
    <Shown />
  </LedgerProvider>
);

it("keeps those of this ledger only, and only when none are named", () => {
  onTestFinished(registerProtectedDraft());
  const { rerender } = render(page("books", true));
  rerender(page("books", null));
  expect(screen.getByText("books true")).toBeVisible();
  rerender(page("books", false));
  expect(screen.getByText("books false")).toBeVisible();

  rerender(page("books", true));
  rerender(page("other", null));
  expect(screen.getByText("other unnamed")).toBeVisible();
  rerender(page("books", null));
  expect(screen.getByText("books unnamed")).toBeVisible();
});
