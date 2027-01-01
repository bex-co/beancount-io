import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation } from "@apollo/client/react";
import { requestIdLedger } from "@/test/request-id-ledger";
import { OpenAccountDialog } from "../open-account-dialog";

/**
 * The answer to an account open was lost, the user corrected the account name
 * and opened it again: the ledger then held both opens. The dialog runs here
 * on a stand-in server that takes one entry under each request id, as New
 * Entry's Open form does since w31-routine/784 and mobile's Open Account
 * since w31-routine/785.
 */
vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => ({ refetchQueries: async () => [] }),
  useMutation: vi.fn(),
  useQuery: () => ({
    data: {
      getLedger: {
        options: {
          nameAssets: "Assets",
          nameLiabilities: "Liabilities",
          nameEquity: "Equity",
          nameIncome: "Income",
          nameExpenses: "Expenses",
        },
      },
      getLedgerAccountDirectives: [],
    },
    loading: false,
  }),
}));
vi.mock("@/common/lib/errors/error-message", async (original) => ({
  ...(await original<typeof import("@/common/lib/errors/error-message")>()),
  useErrorMessage: () => () => "Network error",
}));
vi.mock("@/common/hooks/use-write-outcome", () => ({
  useWriteOutcome: () => ({ snapshot: () => null, report: async () => false }),
}));
vi.mock("@/common/hooks/use-date-locale", async () => {
  const { enUS } = await import("react-day-picker/locale/en-US");
  return { useDateLocale: () => enUS };
});

let server: ReturnType<typeof requestIdLedger>;
const account = () => screen.getByLabelText("Account Name");
const openButton = () => screen.getByRole("button", { name: "Open Account" });

async function save() {
  await waitFor(() => expect(openButton()).toBeEnabled());
  fireEvent.click(openButton());
  await waitFor(() => expect(openButton()).toBeEnabled());
}

const question = () =>
  screen
    .queryByText("An earlier save of this entry may already be in your ledger")
    ?.closest('[role="alert"]') ?? null;

describe("An account opened again after a lost answer, corrected", () => {
  beforeEach(() => {
    server = requestIdLedger();
    vi.mocked(useMutation).mockReturnValue([
      async ({
        variables: { requestId, ...request },
      }: {
        variables: { requestId: string };
      }) => {
        await server.write({ requestId, request });
        return { data: { bulkEntries: { success: true } } };
      },
      { loading: false },
    ] as unknown as ReturnType<typeof useMutation>);
  });

  it("is not opened beside the first one, and nothing typed is lost", async () => {
    server.outcomes.push("answer lost");
    render(
      <OpenAccountDialog
        open
        onOpenChange={vi.fn()}
        ledgerId="o/l"
        onSuccess={vi.fn()}
      />,
    );
    fireEvent.change(account(), { target: { value: "Assets:Bnk" } });
    await save();
    expect(server.entries).toHaveLength(1);
    expect(question()).toBeNull();

    fireEvent.change(account(), { target: { value: "Assets:Bank" } });
    await save();

    expect(server.entries).toHaveLength(1);
    expect(question()).not.toBeNull();
    expect(account()).toHaveValue("Assets:Bank");

    // The Journal lists transactions and balances at first: the link asks for
    // the kind in question too.
    expect(
      screen.getByRole("link", { name: /View Journal/ }).getAttribute("href"),
    ).toMatch(
      /^\/ledger\/o\/l\/journal\?time=\d{4}-\d\d-\d\d&showEntryType=Open$/,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Save as another entry" }),
    );
    await waitFor(() => expect(server.entries).toHaveLength(2));
  });
});
