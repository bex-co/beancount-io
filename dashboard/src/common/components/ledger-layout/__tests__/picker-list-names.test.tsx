import { matchesViewport } from "@/test/viewport-media";
import type { ReactNode } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as apolloClient from "@apollo/client/react";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import { SidebarProvider } from "@/common/components/ui/sidebar";
import { AccountCombobox } from "../go-to-account";
import { LedgerSwitcher } from "../ledger-switcher";

// cmdk names an unlabelled list "Suggestions" in English, whatever the
// reader's language (w5/1224). Both sidebar pickers name theirs.

vi.unmock("@/common/hooks/use-translations");
vi.unmock("react-i18next");

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({ children }: { children: ReactNode }) => <a href="#">{children}</a>,
  useLocation: () => ({ pathname: "/ledger/open_ledger/example/journal" }),
  useNavigate: () => vi.fn(),
  useParams: () => ({ ledgerOwner: "open_ledger", ledgerName: "example" }),
}));

vi.mock("@apollo/client/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@apollo/client/react")>()),
  useApolloClient: vi.fn(),
  useMutation: vi.fn(),
  useQuery: vi.fn(),
}));

vi.mock("@/common/components/authenticated", () => ({
  Authenticated: ({ children }: { children: ReactNode }) => children,
}));

vi.mock("@/common/providers/react-native-bridge-provider", () => ({
  useReactNativeContext: () => ({ isReactNative: false }),
}));

async function renderIn(language: string, picker: ReactNode) {
  const localization = createLocalization();
  await localization.changeLanguage(language);
  render(
    <LocalizationProvider localization={localization}>
      <SidebarProvider>{picker}</SidebarProvider>
    </LocalizationProvider>,
  );
}

const switcher = (
  <LedgerSwitcher
    currentLedgerId="open_ledger/example"
    currentLedgerName="example"
    currentLedgerFullName="open_ledger/example"
  />
);

const accountSearch = (
  <AccountCombobox>
    <button type="button">open account search</button>
  </AccountCombobox>
);

describe("sidebar picker list names", () => {
  beforeEach(() => {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: matchesViewport(query),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
    vi.mocked(apolloClient.useQuery).mockReturnValue({
      data: {
        listLedgers: [
          {
            __typename: "Ledger",
            id: "open_ledger/example",
            name: "example",
            fullName: "open_ledger/example",
            private: false,
            permissions: { __typename: "Permission", admin: false },
          },
        ],
        getLedgerAccounts: ["Assets:Bank:Checking", "Expenses:Groceries"],
      },
      loading: false,
      error: undefined,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof apolloClient.useQuery>);
    vi.mocked(apolloClient.useMutation).mockReturnValue([
      vi.fn(),
      { loading: false },
    ] as unknown as ReturnType<typeof apolloClient.useMutation>);
  });

  it.each([
    ["en", "Ledgers"],
    ["de", "Hauptbücher"],
  ])("names the ledger switcher's list in %s", async (language, name) => {
    const user = userEvent.setup();
    await renderIn(language, switcher);
    await user.click(screen.getByRole("combobox"));
    const list = await screen.findByRole("listbox");
    expect(list).toHaveAccessibleName(name);
  });

  it.each([
    ["en", "Accounts"],
    ["de", "Konten"],
  ])("names the account search's list in %s", async (language, name) => {
    const user = userEvent.setup();
    await renderIn(language, accountSearch);
    await user.click(
      screen.getByRole("button", { name: "open account search" }),
    );
    const list = await screen.findByRole("listbox");
    expect(list).toHaveAccessibleName(name);
  });
});
