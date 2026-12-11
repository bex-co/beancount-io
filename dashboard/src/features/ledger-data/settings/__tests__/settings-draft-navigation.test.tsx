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
import { Link, useParams } from "@tanstack/react-router";
import { act, screen, waitFor } from "@testing-library/react";
import { GraphQLError } from "graphql";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import {
  GetLatestLedgerCommitDocument,
  GetLedgerDocument,
  type GetLedgerQuery,
} from "@/graphql/definitions";
import { authErrorLink } from "@/common/apollo/links/auth-error-link";
import { hardNavigate } from "@/common/lib/navigation/hard-navigate";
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
vi.mock("@/common/lib/navigation/hard-navigate", () => ({
  hardNavigate: vi.fn(),
}));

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
      receiptStorage: null,
    },
  };
}

/** Whether the server still takes the session's cookie. */
const session = { signedIn: true, updates: 0 };

/** The ledger service: reads, and a rename or description change. */
const server = new ApolloLink(
  (operation) =>
    new Observable((observer) => {
      const variables = operation.variables as {
        ledgerId: string;
        name?: string;
        description?: string | null;
      };
      if (
        !session.signedIn &&
        ["GetLatestLedgerCommit", "UpdateLedger"].includes(
          operation.operationName ?? "",
        )
      ) {
        observer.next({
          errors: [
            new GraphQLError("Sign in required", {
              extensions: { code: "UNAUTHENTICATED" },
            }),
          ],
        });
      } else if (operation.operationName === "GetLatestLedgerCommit") {
        observer.next({
          data: {
            getLatestLedgerCommit: { __typename: "Commit", sha: "c1" },
          },
        });
      } else if (operation.operationName === "GetLedger") {
        observer.next({ data: { getLedger: ledger(variables.ledgerId) } });
      } else if (operation.operationName === "ListLedgers") {
        observer.next({ data: { listLedgers: [] } });
      } else if (operation.operationName === "UpdateLedger") {
        session.updates += 1;
        const before = ledgers.get(variables.ledgerId)!;
        const name = variables.name ?? before.name;
        const id = `alice/${name}`;
        ledgers.set(id, {
          name,
          description: variables.description ?? before.description,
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
    <>
      <Link
        to="/ledger/$ledgerOwner/$ledgerName/journal"
        params={{ ledgerOwner, ledgerName }}
      >
        Journal
      </Link>
      <GeneralSettingsSection ledger={data.getLedger} ledgerId={ledgerId} />
    </>
  ) : null;
}

async function renderSettings(
  savedDescription: string | null = "Household books",
  cache = new InMemoryCache(),
) {
  ledgers.set("alice/books", { name: "books", description: savedDescription });
  const client = new ApolloClient({
    cache,
    link: ApolloLink.from([authErrorLink, server]),
  });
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
  // The layout's check for new commits, every 30 seconds on every page.
  const poll = () =>
    act(async () => {
      await client
        .query({
          query: GetLatestLedgerCommitDocument,
          variables: { ledgerId: "alice/books" },
          fetchPolicy: "network-only",
        })
        .catch(() => {});
    });
  return { router, description, poll };
}

beforeEach(() => {
  session.signedIn = true;
  session.updates = 0;
  vi.mocked(hardNavigate).mockClear();
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.success).mockClear();
});

describe("Ledger Settings edits on Back and reload", () => {
  it.each([
    ["Household books", "Household books "],
    [" Household books ", "Household books"],
    [null, "  "],
  ])(
    "treats surrounding whitespace as unchanged (%j to %j)",
    async (saved, typed) => {
      const user = userEvent.setup();
      const { description } = await renderSettings(saved);
      await user.clear(description);
      await user.type(description, typed);

      expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
      expect(reloadIsWarned()).toBe(false);
      await user.click(screen.getByRole("link", { name: "Journal" }));
      expect(
        await screen.findByRole("heading", { name: "Journal" }),
      ).toBeVisible();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(session.updates).toBe(0);
    },
  );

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
    await user.type(description, " and receipts ");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    await waitFor(() => expect(reloadIsWarned()).toBe(false));
    expect(description).toHaveValue("Household books and receipts");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();

    pressBack();
    expect(
      await screen.findByRole("heading", { name: "Journal" }),
    ).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("clears the saved description and leaves no unsaved changes", async () => {
    const user = userEvent.setup();
    const { description } = await renderSettings();
    await user.clear(description);
    await user.type(description, "  ");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());

    expect(ledgers.get("alice/books")?.description).toBe("");
    expect(description).toHaveValue("");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(reloadIsWarned()).toBe(false);
  });

  it("uses the saved description even when the query snapshot still holds the old value", async () => {
    const user = userEvent.setup();
    const { description } = await renderSettings(
      "Household books",
      new InMemoryCache({ typePolicies: { Ledger: { keyFields: false } } }),
    );
    await user.type(description, " and receipts ");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());

    expect(description).toHaveValue("Household books and receipts");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(ledgers.get("alice/books")?.description).toBe(
      "Household books and receipts",
    );
    expect(reloadIsWarned()).toBe(false);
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

/**
 * The session ended while a description was typed: the next check for new
 * commits went to sign-in with no notice, and signing in brought back the
 * saved description (w5/1441). The page now stays, says so, and saves the
 * kept edit once the reader has signed in again.
 */
describe("Ledger Settings when the session ends", () => {
  const notice = () => screen.findByText(/signed out.*save what you typed/i);

  it("keeps a typed description through a refused check and Save, then saves it after sign-in", async () => {
    const user = userEvent.setup();
    const { description, poll } = await renderSettings();
    await user.type(description, " and receipts");

    session.signedIn = false;
    await poll();
    expect(await notice()).toBeVisible();
    expect(hardNavigate).not.toHaveBeenCalled();
    expect(description).toHaveValue("Household books and receipts");

    // Save is refused the same way: the edit and the notice stay.
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Save" })).toBeEnabled(),
    );
    expect(hardNavigate).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(await notice()).toBeVisible();
    expect(description).toHaveValue("Household books and receipts");
    expect(window.location.pathname).toBe("/ledger/alice/books/settings");
    expect(session.updates).toBe(0);

    session.signedIn = true;
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(session.updates).toBe(1);
    expect(ledgers.get("alice/books")?.description).toBe(
      "Household books and receipts",
    );
  });

  it("still goes to sign-in with nothing typed", async () => {
    const { poll } = await renderSettings();
    session.signedIn = false;
    await poll();
    await waitFor(() =>
      expect(hardNavigate).toHaveBeenCalledWith(
        `/auth/login?next=${encodeURIComponent("/ledger/alice/books/settings")}`,
      ),
    );
    expect(screen.queryByText(/signed out.*save what you typed/i)).toBeNull();
  });
});
