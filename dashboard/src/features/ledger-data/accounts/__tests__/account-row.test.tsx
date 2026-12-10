import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { renderLedgerNavigation } from "@/test/render-ledger-navigation";
import { AccountRow } from "../index";
import type { AccountDirective } from "../types";

vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ canWrite: true }),
}));

async function renderRow(
  overrides: Partial<AccountDirective>,
  subtotal?: Record<string, string>,
) {
  await renderLedgerNavigation(
    <table>
      <tbody>
        <AccountRow
          ledgerOwner="alice"
          ledgerName="books"
          account={{
            account: "Income:US:Hoogle:Salary",
            openedAt: "2015-01-01",
            closedAt: null,
            balance: null,
            entryCount: 71,
            referenceCount: 71,
            entryHash: "entry-1",
            closeEntryHash: null,
            ...overrides,
          }}
          subtotal={subtotal}
          onAccountClick={vi.fn()}
          onDelete={vi.fn()}
          onClose={vi.fn()}
        />
      </tbody>
    </table>,
  );
  const cells = screen.getAllByRole("cell");
  return { balanceCell: cells[3]! };
}

describe("AccountRow", () => {
  it("keeps native row structure and activates from the row or prefix controls", async () => {
    const user = userEvent.setup();
    const onAccountClick = vi.fn();

    const { router } = await renderLedgerNavigation(
      <table>
        <tbody>
          <AccountRow
            ledgerOwner="alice"
            ledgerName="books"
            account={{
              account: "Assets:Bank:Checking",
              openedAt: "2024-01-01",
              closedAt: null,
              balance: { USD: "100.00" },
              entryCount: 1,
              referenceCount: 1,
              entryHash: "entry-1",
              closeEntryHash: null,
            }}
            onAccountClick={onAccountClick}
            onDelete={vi.fn()}
            onClose={vi.fn()}
          />
        </tbody>
      </table>,
    );

    const accountRow = screen
      .getByRole("link", { name: "Assets:Bank:Checking" })
      .closest("tr");
    expect(accountRow).not.toHaveAttribute("role");
    expect(accountRow).not.toHaveAttribute("tabindex");
    expect(accountRow?.querySelectorAll("td").length).toBeGreaterThan(0);

    fireEvent.click(accountRow!, { metaKey: true });
    expect(onAccountClick).not.toHaveBeenCalled();
    await user.click(accountRow!);
    expect(onAccountClick).toHaveBeenCalledTimes(1);
    expect(onAccountClick).toHaveBeenLastCalledWith("Assets:Bank:Checking");

    await user.click(screen.getByRole("link", { name: "Assets" }));
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        "/ledger/alice/books/account/Assets",
      ),
    );
    expect(onAccountClick).toHaveBeenCalledTimes(1);
  });
});

describe("AccountRow balance states", () => {
  it.each(["balance", "subtotal"])(
    "rounds an ISO quotient in the %s and keeps the recorded precision",
    async (placement) => {
      const inventory = {
        USD: "3.333333333333333333333333333",
        EUR: "0.0040",
        ETH: "0.002345678901234567",
      };
      const { balanceCell } = await renderRow(
        { balance: placement === "balance" ? inventory : {} },
        placement === "subtotal" ? inventory : undefined,
      );

      const amounts = [...balanceCell.querySelectorAll("bdi")];
      expect(amounts.map((amount) => amount.textContent)).toEqual([
        "0.002345678901234567 ETH",
        "0.0040 EUR",
        "3.33 USD",
      ]);
      for (const amount of amounts) expect(amount).toBeVisible();
    },
  );

  it.each([
    ["2026-12-31", "Closes", false],
    ["2026-12-07", "Closed", true],
    ["2026-09-10", "Closed", true],
  ])(
    "shows the close on %s with the matching row and menu",
    async (closedAt, label, isClosed) => {
      vi.setSystemTime(new Date("2026-12-07T12:00:00"));
      try {
        const account = "Assets:Bank";
        await renderRow({
          account,
          balance: {},
          closedAt,
          closeEntryHash: "scheduled-close",
        });

        const row = screen.getByRole("row");
        expect(within(row).getByText(label, { exact: true })).toBeVisible();
        expect(within(row).getByText(closedAt)).toHaveAttribute(
          "datetime",
          closedAt,
        );
        expect(row.classList.contains("bg-muted/30")).toBe(isClosed);

        await userEvent
          .setup()
          .click(
            within(row).getByRole("button", { name: `Actions for ${account}` }),
          );
        await screen.findByRole("menuitem", { name: "Open register" });
        const close = screen.queryByRole("menuitem", {
          name: /^Close Account/,
        });
        const source = screen.queryByRole("menuitem", {
          name: "Open close directive",
        });
        if (isClosed) {
          expect(close).not.toBeInTheDocument();
          expect(source).not.toBeInTheDocument();
        } else {
          expect(close).toBeVisible();
          expect(close).toHaveAttribute("aria-disabled", "true");
          expect(close).toHaveTextContent(
            "Closes on 2026-12-31. Edit the close directive to change the date.",
          );
          expect(source).toHaveAttribute(
            "href",
            "/ledger/alice/books/entry/scheduled-close",
          );
        }
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("labels a balance the server did not compute instead of showing a zero", async () => {
    const { balanceCell } = await renderRow({ balance: null });

    expect(balanceCell).toHaveTextContent("Not computed");
    expect(balanceCell).not.toHaveTextContent("0");
  });

  it.each([
    {
      account: "Assets:Qa:Frozen",
      balance: { USD: "10.00" },
      shown: "10.00 USD",
    },
    { account: "Assets:Qa:Retired", balance: {}, shown: "0" },
  ])(
    "shows the computed balance for closed account $account",
    async ({ account, balance, shown }) => {
      const { balanceCell } = await renderRow({
        account,
        balance,
        closedAt: "2024-05-01",
        closeEntryHash: "closed",
      });

      expect(screen.getByText("Closed", { exact: true })).toBeInTheDocument();
      expect(balanceCell.textContent).toBe(shown);
    },
  );

  async function openMenu(account: string) {
    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", { name: `Actions for ${account}` }),
    );
    return {
      close: await screen.findByRole("menuitem", { name: /^Close/ }),
      remove: screen.getByRole("menuitem", { name: /^Delete/ }),
    };
  }

  const manualCloseReason =
    "Only asset and liability accounts can be closed here. To close this account, add a close directive to the ledger file.";

  it.each([
    "Income:Salary",
    "Expenses:Clearing",
    "Equity:Opening",
    "Costs:Supplies",
  ])(
    "explains how to close %s when its balance is not computed",
    async (account) => {
      await renderRow({
        account,
        balance: null,
        entryCount: 2,
        referenceCount: 2,
      });
      const { close, remove } = await openMenu(account);
      expect(close).toHaveAttribute("aria-disabled", "true");
      expect(close).toHaveTextContent(manualCloseReason);
      expect(remove).toHaveAttribute("aria-disabled", "true");
      expect(remove).toHaveTextContent(
        "An account can only be deleted if no other entry refers to it.",
      );
    },
  );

  it("offers Delete but not Close for an unused account whose balance was not computed", async () => {
    await renderRow({ balance: null, entryCount: 0, referenceCount: 0 });
    const { close, remove } = await openMenu("Income:US:Hoogle:Salary");
    expect(remove).not.toHaveAttribute("aria-disabled");
    expect(close).toHaveAttribute("aria-disabled", "true");
    expect(close).toHaveTextContent(manualCloseReason);
  });

  it("shows a computed zero balance as 0 and offers Close", async () => {
    const { balanceCell } = await renderRow({
      account: "Liabilities:AccountsPayable",
      balance: {},
      entryCount: 6,
      referenceCount: 6,
    });

    expect(balanceCell).toHaveTextContent(/^0$/);
    const { close } = await openMenu("Liabilities:AccountsPayable");
    expect(close).not.toHaveAttribute("aria-disabled");
    expect(close).toHaveTextContent(/^Close Account$/);
  });

  // Every other balance and count on the row is in the reader's digits, so
  // the zero is too: Persian read a Latin "0" beside "۷۴" postings (w5/1220).
  describe("in the reader's language", () => {
    afterEach(() => i18n.changeLanguage("en"));

    it.each([
      ["fa", "۰"],
      ["en", "0"],
    ])("writes a computed zero in %s as %s", async (language, shown) => {
      await i18n.changeLanguage(language);
      const { balanceCell } = await renderRow({
        account: "Liabilities:AccountsPayable",
        balance: {},
        entryCount: 6,
        referenceCount: 6,
      });

      expect(balanceCell.textContent).toBe(shown);
    });
  });

  it("shows a computed nonzero balance and keeps Close blocked", async () => {
    const { balanceCell } = await renderRow({
      account: "Liabilities:US:Chase:Slate",
      balance: { USD: "-8123.35" },
      entryCount: 528,
      referenceCount: 528,
    });

    expect(balanceCell.querySelector("bdi")?.textContent).toBe("-8,123.35 USD");
    const { close } = await openMenu("Liabilities:US:Chase:Slate");
    expect(close).toHaveAttribute("aria-disabled", "true");
    expect(close).toHaveTextContent(
      "Only an account with a zero balance can be closed.",
    );
  });

  it("lists its own currency amounts in code order", async () => {
    const { balanceCell } = await renderRow({
      account: "Assets:Wallet",
      balance: { USD: "100.00", EUR: "50.0000" },
    });
    expect(
      [...balanceCell.querySelectorAll("bdi")].map((line) => line.textContent),
    ).toEqual(["50.0000 EUR", "100.00 USD"]);
  });
});

describe("AccountRow for a parent account", () => {
  it("lists a parent's sub-account totals in currency-code order", async () => {
    const { balanceCell } = await renderRow(
      {
        account: "Assets:US:Vanguard",
        balance: {},
        entryCount: 0,
        referenceCount: 0,
      },
      { USD: "-0.02", RGAGX: "597.748", VBMPX: "193.442" },
    );
    expect(
      [...balanceCell.querySelectorAll("bdi")].map((line) => line.textContent),
    ).toEqual(["597.748 RGAGX", "-0.02 USD", "193.442 VBMPX"]);
    expect(balanceCell).toHaveTextContent("with sub-accounts");
    expect(balanceCell).not.toHaveTextContent(/^0$/);
  });
});
