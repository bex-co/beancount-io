/**
 * An unsaved ledger name or description was lost to Back or a reload without
 * a word (w3-routine/675). Ledger Settings now asks first, as New Entry does
 * (w5/1166). A saved edit, and a rename's move to the ledger's new address,
 * leave at once.
 */
import type { ReactNode } from "react";
import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider, useQuery } from "@apollo/client/react";
import { useParams } from "@tanstack/react-router";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { GetLedgerDocument, type GetLedgerQuery } from "@/graphql/definitions";
import {
  pressBack,
  reloadIsWarned,
  renderAfterJournal,
} from "@/test/render-after-journal";
import { GeneralSettingsSection } from "../general-settings-section";

vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ isAdmin: true, canWrite: true, canRead: true }),
}));
vi.mock("@/common/components/ledger-permission/admin", () => ({
  LedgerAdminPermission: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

type Ledger = NonNullable<GetLedgerQuery["getLedger"]>;

const ledgers = new Map<string, { name: string; description: string | null }>([
  ["alice/books", { name: "books", description: "Household books" }],
]);

function ledger(id: string): Ledger {
  const saved = ledgers.get(id)!;
  return {
    __typename: "Ledger",
    id,
    name: saved.name,
    fullName: id,
    httpUrl: "",
    sshUrl: "",
    private: true,
    empty: false,
    size: 1,
    createdAt: "2026-01-01",
    updatedAt: "2026-01-01",
    description: saved.description,
    isStarred: false,
    permissions: {
      __typename: "Permission",
      admin: true,
      pull: true,
      push: true,
    },
    options: {
      __typename: "LedgerOptions",
      title: id,
      nameAssets: "Assets",
      nameEquity: "Equity",
      nameExpenses: "Expenses",
      nameIncome: "Income",
      nameLiabilities: "Liabilities",
      accountCurrentConversions: "Conversions",
      accountCurrentEarnings: "Earnings",
      renderCommas: false,
      operatingCurrency: ["USD"],
    },
    favaOptions: {
      __typename: "FavaOptions",
      accountJournalIncludeChildren: true,
      autoReload: false,
      collapsePattern: [],
      conversionCurrencies: [],
      currencyColumn: 1,
      defaultPage: "income-statement",
      fiscalYearEnd: { __typename: "FiscalYearEnd", month: 12, day: 31 },
      indent: 2,
      invertIncomeLiabilitiesEquity: true,
      language: "en",
      locale: "en-US",
      showAccountsWithZeroBalance: true,
      showAccountsWithZeroTransactions: true,
      showClosedAccounts: false,
      sidebarShowQueries: 5,
      unrealized: "Unrealized",
      upcomingEvents: 7,
      uptodateIndicatorGreyLookbackDays: 7,
      useExternalEditor: false,
    },
    bcioOptions: {
      __typename: "BcioOptions",
      defaultFile: "main.bean",
      transactionFile: null,
      accountFile: null,
      priceFile: null,
      balanceFile: null,
      noteFile: null,
      padFile: null,
    },
  };
}

/** The ledger service: reads, and a rename or description change. */
const server = new ApolloLink(
  (operation) =>
    new Observable((observer) => {
      const variables = operation.variables as Record<string, string>;
      if (operation.operationName === "GetLedger") {
        observer.next({ data: { getLedger: ledger(variables.ledgerId) } });
      } else if (operation.operationName === "ListLedgers") {
        observer.next({ data: { listLedgers: [] } });
      } else if (operation.operationName === "UpdateLedger") {
        const before = ledgers.get(variables.ledgerId)!;
        const name = variables.name ?? before.name;
        const id = `alice/${name}`;
        ledgers.set(id, {
          name,
          description:
            variables.description === undefined
              ? before.description
              : variables.description,
        });
        observer.next({ data: { updateLedger: ledger(id) } });
      }
      observer.complete();
    }),
);

function SettingsRoute() {
  const { ledgerOwner, ledgerName } = useParams({ strict: false }) as {
    ledgerOwner: string;
    ledgerName: string;
  };
  const ledgerId = `${ledgerOwner}/${ledgerName}`;
  const { data } = useQuery(GetLedgerDocument, { variables: { ledgerId } });
  return data?.getLedger ? (
    <GeneralSettingsSection ledger={data.getLedger} ledgerId={ledgerId} />
  ) : null;
}

async function renderSettings() {
  ledgers.set("alice/books", { name: "books", description: "Household books" });
  const client = new ApolloClient({ cache: new InMemoryCache(), link: server });
  const router = await renderAfterJournal(
    {
      path: "/ledger/$ledgerOwner/$ledgerName/settings",
      component: SettingsRoute,
    },
    "/ledger/alice/books/settings",
    (children) => <ApolloProvider client={client}>{children}</ApolloProvider>,
  );
  const description = await screen.findByRole("textbox", {
    name: "Description",
  });
  return { router, description };
}

describe("Ledger Settings edits on Back and reload", () => {
  it("asks before Back or a reload throws away an unsaved description", async () => {
    const user = userEvent.setup();
    const { description } = await renderSettings();
    expect(reloadIsWarned()).toBe(false);

    await user.type(description, " and receipts");
    expect(reloadIsWarned()).toBe(true);

    pressBack();
    expect(
      await screen.findByRole("dialog", { name: "Discard what you typed?" }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    await waitFor(() =>
      expect(window.location.pathname).toBe("/ledger/alice/books/settings"),
    );
    expect(description).toHaveValue("Household books and receipts");
    await waitFor(() => expect(description).toHaveFocus());

    pressBack();
    await user.click(await screen.findByRole("button", { name: "Discard" }));
    expect(
      await screen.findByRole("heading", { name: "Journal" }),
    ).toBeVisible();
  });

  it("leaves without asking once the description is saved", async () => {
    const user = userEvent.setup();
    const { description } = await renderSettings();
    await user.type(description, " and receipts");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    await waitFor(() => expect(reloadIsWarned()).toBe(false));
    expect(description).toHaveValue("Household books and receipts");

    pressBack();
    expect(
      await screen.findByRole("heading", { name: "Journal" }),
    ).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("moves a renamed ledger to its new address without asking", async () => {
    const user = userEvent.setup();
    await renderSettings();
    const name = screen.getByRole("textbox", { name: "Ledger Name" });
    await user.clear(name);
    await user.type(name, "my-books");
    expect(reloadIsWarned()).toBe(true);

    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(window.location.pathname).toBe("/ledger/alice/my-books/settings"),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "Ledger Name" })).toHaveValue(
        "my-books",
      ),
    );
    expect(reloadIsWarned()).toBe(false);
  });
});
