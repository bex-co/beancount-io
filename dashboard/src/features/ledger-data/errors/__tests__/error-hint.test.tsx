import { describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import * as apolloClient from "@apollo/client/react";
import { renderLedgerNavigation } from "@/test/render-ledger-navigation";
import LedgerErrorsPage from "../index";

vi.mock("@apollo/client/react", () => ({
  useQuery: vi.fn(),
}));

vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ ledgerName: "books" }),
}));

const error = (lineno: number, message: string, hint: string | null) => ({
  __typename: "BeancountError",
  filename: "main.bean",
  lineno,
  message,
  hint,
});

// The ledger's errors and hints for w5/1380's repro, and one error the
// ledger sends no hint with.
const UNREALIZED = error(
  94,
  'Unavailable plugin "beancount.plugins.unrealized" in Beancount 3',
  "The Balance Sheet's At Market Value view shows unrealized gains under Equity:Unrealized by default.",
);
const TYPO = error(
  95,
  'Unknown plugin "beancount.plugins.auto_acounts": Beancount.io can\'t run this plugin',
  'Did you mean "beancount.plugins.auto_accounts"?',
);
const NO_HINT = error(3, "Included file not found: ./prices.bean", null);

function renderErrors(rows: ReturnType<typeof error>[]) {
  vi.mocked(apolloClient.useQuery).mockReturnValue({
    data: { getLedgerErrors: rows },
    loading: false,
    error: undefined,
  } as never);
  return renderLedgerNavigation(<LedgerErrorsPage />, "errors");
}

/** The message cell of the row that names `message`. */
function messageCell(message: string) {
  return screen.getByText(message).closest("td")!;
}

describe("Errors shows the ledger's fix with each error (w5/1380)", () => {
  it("heads the empty state at level two", async () => {
    await renderErrors([]);

    expect(
      screen.getByRole("heading", { level: 2, name: "No Errors Found" }),
    ).toBeVisible();
  });

  it("puts a hint under its message, in the same cell", async () => {
    await renderErrors([UNREALIZED, TYPO, NO_HINT]);

    for (const { message, hint } of [UNREALIZED, TYPO]) {
      const cell = messageCell(message);
      expect(within(cell).getByText(hint!)).toBeVisible();
      expect(cell).toHaveTextContent(`${message}${hint}`);
    }
    // No column was added for it.
    expect(screen.getAllByRole("columnheader")).toHaveLength(3);
  });

  it("leaves an error without a hint as it was", async () => {
    await renderErrors([NO_HINT]);

    expect(messageCell(NO_HINT.message).textContent).toBe(NO_HINT.message);
  });
});
