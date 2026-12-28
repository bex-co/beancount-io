import { act, fireEvent, waitFor } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { SerializableTreeNode } from "@/graphql/definitions";
import { HierarchyList } from "../hierarchy-list";

/**
 * Balance Sheet, Income Statement and Trial Balance server-render their
 * account tree with its "Toggle children of …" expanders. A click before
 * hydration attaches onClick was dropped and not replayed (w3-routine/673), and the
 * "+N more" amounts toggle had the same window. Both stay disabled, named and
 * showing their state in server markup, and the first click once hydrated
 * takes effect. Real SSR markup, real hydration.
 */

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  // The real useHydrated: false on the server and through hydration's first
  // pass, true once hydrated.
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({ children }: { children: React.ReactNode }) => (
    <a href="#">{children}</a>
  ),
}));

vi.mock("@apollo/client/react", () => ({
  useQuery: () => ({ data: { getLedgerAccounts: [] } }),
}));

vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({
    ledgerOwner: "alice",
    ledgerName: "books",
    ledgerData: { options: { renderCommas: true } },
  }),
}));

const node = (
  account: string,
  balanceChildren: Record<string, string>,
  children: SerializableTreeNode[] = [],
): SerializableTreeNode => ({
  __typename: "SerializableTreeNode",
  account,
  balance: {},
  balanceChildren,
  cost: null,
  costChildren: null,
  children: children as unknown as Record<string, unknown>[],
  hasTxns: false,
});

// Assets holds four other commodities, so its row offers "+1 more".
const data = [
  node("Assets", { USD: "100", EUR: "1", GBP: "2", JPY: "3", CHF: "4" }, [
    node("Assets:Bank", { USD: "100" }),
  ]),
];

describe("statement tree toggles before and after hydration", () => {
  it("are unavailable in server markup and respond to the first click once hydrated", async () => {
    const view = <HierarchyList data={data} primaryCurrency="USD" />;
    const container = document.createElement("div");
    document.body.appendChild(container);
    container.innerHTML = renderToString(view);

    const toggle = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Toggle children of Assets"]',
    )!;
    const more = container.querySelector<HTMLButtonElement>(
      'button[aria-label="All amounts for Assets"]',
    )!;
    expect(toggle).not.toBeNull();
    expect(more).not.toBeNull();

    // Before hydration: named, showing the expanded tree, honestly unavailable.
    expect(toggle).toBeDisabled();
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(container.textContent).toContain("Bank");
    expect(more).toBeDisabled();
    expect(more).toHaveAttribute("aria-expanded", "false");

    const recoverable = vi.fn();
    await act(async () => {
      hydrateRoot(container, view, { onRecoverableError: recoverable });
    });
    await waitFor(() => expect(toggle).toBeEnabled());
    expect(more).toBeEnabled();

    // The first ordinary click after readiness collapses the branch, no retry.
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(container.textContent).not.toContain("Bank");

    fireEvent.click(more);
    expect(more).toHaveAttribute("aria-expanded", "true");
    expect(container.textContent).toContain("CHF");
    expect(recoverable).not.toHaveBeenCalled();
    container.remove();
  });
});
