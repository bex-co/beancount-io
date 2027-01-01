import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SupportedLanguage } from "@/i18n/config";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import type { PlaidItem } from "../../../../types";
import { PlaidManagementState } from "../plaid-management-state";

vi.unmock("react-i18next");
vi.unmock("@/common/hooks/use-translations");

const { mockToast, mockSyncAll, mockNavigate } = vi.hoisted(() => ({
  mockToast: vi.fn(),
  mockSyncAll: vi.fn(),
  mockNavigate: vi.fn(),
}));

vi.mock("@/common/hooks/use-toast", () => ({
  useToast: () => ({ toast: mockToast }),
}));

vi.mock("../../../../hooks/use-plaid-accounts", () => ({
  useRefreshBankLists: () => vi.fn().mockResolvedValue(undefined),
  useSyncAllTransactions: () => ({
    syncAllTransactions: mockSyncAll,
    loading: false,
  }),
}));

vi.mock("../../../../components/transaction-review-table", () => ({
  TransactionReviewTable: () => null,
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useNavigate: () => mockNavigate,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

async function syncAll(
  language: SupportedLanguage,
  result:
    | {
        transactionsAdded: number;
        institutionsSynced: number;
        skippedCount: number;
      }
    | { refusal: unknown },
  items = [{ id: "item-1" } as PlaidItem],
) {
  if ("refusal" in result) {
    mockSyncAll.mockRejectedValue(result.refusal);
  } else {
    mockSyncAll.mockResolvedValue(result);
  }
  const localization = createLocalization();
  await localization.changeLanguage(language);
  const { getByRole } = render(
    <LocalizationProvider localization={localization}>
      <PlaidManagementState items={items} ledgerId="alice/personal" />
    </LocalizationProvider>,
  );
  fireEvent.click(
    getByRole("button", { name: localization.i18n.t("plaid.management.sync") }),
  );
  await waitFor(() => expect(mockToast).toHaveBeenCalled());
  return mockToast.mock.calls.map(
    ([toast]) =>
      toast as {
        title: string;
        description: string;
        action?: { label: string; onClick: () => void };
      },
  );
}

describe("PlaidManagementState sync-all toast", () => {
  it("pluralizes the transaction and bank counts independently", async () => {
    const [one] = await syncAll("en", {
      transactionsAdded: 1,
      institutionsSynced: 1,
      skippedCount: 0,
    });
    expect(one.description).toBe("1 new transaction synced across 1 bank.");

    cleanup();
    mockToast.mockClear();
    const [many] = await syncAll("en", {
      transactionsAdded: 12,
      institutionsSynced: 1,
      skippedCount: 0,
    });
    expect(many.description).toBe("12 new transactions synced across 1 bank.");

    cleanup();
    mockToast.mockClear();
    const [banks] = await syncAll("en", {
      transactionsAdded: 1,
      institutionsSynced: 3,
      skippedCount: 0,
    });
    expect(banks.description).toBe("1 new transaction synced across 3 banks.");
  });

  it("uses each count's own Russian form", async () => {
    const [toast] = await syncAll("ru", {
      transactionsAdded: 5,
      institutionsSynced: 2,
      skippedCount: 0,
    });
    expect(toast.description).toBe(
      "Из 2 банков синхронизировано 5 новых транзакций.",
    );
  });

  it("pluralizes the skipped-banks title", async () => {
    const [, one] = await syncAll("en", {
      transactionsAdded: 0,
      institutionsSynced: 2,
      skippedCount: 1,
    });
    expect(one.title).toBe("1 bank needs reconnecting");

    cleanup();
    mockToast.mockClear();
    const [, many] = await syncAll("en", {
      transactionsAdded: 0,
      institutionsSynced: 2,
      skippedCount: 4,
    });
    expect(many.title).toBe("4 banks need reconnecting");
  });

  it.each([
    ["en", "2 banks need reconnecting", "1 bank cannot be synced"],
    [
      "ru",
      "2 банка требуют повторного подключения",
      "Не удаётся синхронизировать 1 банк",
    ],
  ] as const)(
    "asks to reconnect only the banks that a sign-in mends: %s",
    async (language, reconnect, stopped) => {
      const banks = ["requires_reauth", "disabled", "requires_reauth"].map(
        (status, index) => ({ id: `item-${index}`, status }) as PlaidItem,
      );
      const [, ...skipped] = await syncAll(
        language,
        { transactionsAdded: 0, institutionsSynced: 0, skippedCount: 3 },
        banks,
      );
      expect(skipped.map(({ title }) => title)).toEqual([reconnect, stopped]);
    },
  );
});

describe("PlaidManagementState sync-all refusal toast", () => {
  const loginRequired = new CombinedGraphQLErrors({
    errors: [
      {
        message: "The bank needs you to sign in again before it can sync.",
        extensions: {
          code: "BAD_USER_INPUT",
          reasonCode: "BANK_LOGIN_REQUIRED",
          hint: "Reconnect the bank in the web app.",
        },
      },
    ],
  });

  it("asks for a reconnect in the reader's language, with a way to Manage Banks", async () => {
    const [toast] = await syncAll("de", { refusal: loginRequired });
    expect(toast.description).toBe(
      "Eine Bank verlangt, dass Sie sich erneut anmelden. Verbinden Sie sie unter „Banken verwalten“ neu.",
    );
    expect(toast.action?.label).toBe("Banken verwalten");

    toast.action!.onClick();
    expect(mockNavigate).toHaveBeenCalledWith({
      to: "/ledger/$ledgerOwner/$ledgerName/plaid-connections",
      params: { ledgerOwner: "alice", ledgerName: "personal" },
    });
  });

  const unreadable = new CombinedGraphQLErrors({
    errors: [
      {
        message:
          "This server can no longer read its saved connection to this bank.",
        extensions: {
          code: "BAD_USER_INPUT",
          reasonCode: "BANK_LINK_UNREADABLE",
        },
      },
    ],
  });

  it("says a bank link is unreadable in the reader's language, with a way to Manage Banks", async () => {
    const [toast] = await syncAll("de", { refusal: unreadable });
    expect(toast.description).toBe(
      "Der Server kann seine gespeicherte Verbindung zur Bank nicht mehr lesen. Wenn der geheime Schlüssel des Servers versehentlich geändert wurde, kann der Betreiber den alten wiederherstellen, und nichts geht verloren. Andernfalls trennen Sie die Bank und verbinden Sie sie erneut. Dabei werden ihre Kontozuordnungen und die Transaktionen gelöscht, die noch auf Überprüfung warten.",
    );
    expect(toast.action?.label).toBe("Banken verwalten");
  });

  it("keeps the retry toast for a refusal of another kind", async () => {
    const [toast] = await syncAll("en", {
      refusal: new CombinedGraphQLErrors({
        errors: [
          {
            message: "Bank is disabled",
            extensions: { code: "BAD_USER_INPUT" },
          },
        ],
      }),
    });
    expect(toast.description).toBe(
      "Failed to sync transactions. Please try again.",
    );
    expect(toast.action).toBeUndefined();
  });
});
