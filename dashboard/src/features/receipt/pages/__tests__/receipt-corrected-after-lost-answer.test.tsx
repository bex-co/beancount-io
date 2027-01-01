import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { ApolloProvider } from "@apollo/client/react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { enUS } from "react-day-picker/locale/en-US";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requestIdLedger } from "@/test/request-id-ledger";
import ReceiptPage from "../receipt-page";

/**
 * The answer to a Record was lost, the user corrected the review and recorded
 * it again: the ledger then held both (w31-routine/784). The real page and
 * hooks run here on a stand-in server that takes one receipt under each
 * request id and deletes an upload once it is recorded. No model is asked.
 */
const uploads = vi.hoisted(() => ({
  files: [] as File[],
  fails: false,
}));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<object>()),
  useParams: () => ({ ledgerOwner: "alice", ledgerName: "books" }),
  useHydrated: () => true,
  Link: ({ to, children }: { to: string; children: React.ReactNode }) => (
    <a href={to}>{children}</a>
  ),
}));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ canWrite: true }),
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ primaryCurrency: "USD", ledgerData: { options: {} } }),
}));
vi.mock("@/common/hooks/use-date-locale", () => ({
  useDateLocale: () => enUS,
}));
vi.mock("@/common/hooks/use-temp-asset-upload", () => ({
  useTempAssetUpload: () => ({
    uploadFile: async (file: File) => {
      if (uploads.fails) throw new TypeError("Failed to fetch");
      uploads.files.push(file);
      return { objectKey: `temp/receipt-${uploads.files.length}.png` };
    },
  }),
}));
vi.mock("@/common/components/ledger-comboboxes", () => {
  const Picker = ({
    value,
    onValueChange,
    placeholder,
  }: {
    value: string;
    onValueChange: (value: string) => void;
    placeholder?: string;
  }) => (
    <input
      aria-label={placeholder ?? "Currency"}
      value={value}
      onChange={(event) => onValueChange(event.target.value)}
    />
  );
  return { AccountCombobox: Picker, CurrencyCombobox: Picker };
});

type Receipt = { receiptObjectKey: string; input: { payee: string } };
let server: ReturnType<typeof requestIdLedger>;
let client: ApolloClient;
let parses: number;
const recorded = () =>
  (server.entries as Receipt[]).map(({ input }) => input.payee);

beforeEach(() => {
  uploads.files = [];
  uploads.fails = false;
  parses = 0;
  server = requestIdLedger();
  const insert = async ({
    requestId,
    ledgerId: _,
    ...request
  }: Receipt & { requestId: string; ledgerId: string }) => {
    const isNew = !server.sent.some((write) => write.requestId === requestId);
    const isGone = (server.entries as Receipt[]).some(
      ({ receiptObjectKey }) => receiptObjectKey === request.receiptObjectKey,
    );
    if (isNew && isGone)
      throw new CombinedGraphQLErrors({
        errors: [{ message: "", extensions: { code: "NOT_FOUND" } }],
      });
    await server.write({ requestId, request });
    return {
      insertReceiptTransaction: {
        __typename: "InsertReceiptTransactionResult",
        success: true,
      },
    };
  };
  const parse = async () => {
    parses += 1;
    return {
      parseReceipt: {
        __typename: "ReceiptParseResult",
        date: "2026-08-01",
        payee: "Corner Cafe",
        description: "Coffee",
        amount: -12.5,
        currency: "USD",
        sourceAccount: "Assets:Checking",
        targetAccount: "Expenses:Coffee",
      },
    };
  };
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      ({ operationName, variables }) =>
        new Observable((observer) => {
          const answer: Promise<Record<string, unknown>> =
            operationName === "ParseReceipt"
              ? parse()
              : insert(variables as never);
          answer.then(
            (data) => {
              observer.next({ data });
              observer.complete();
            },
            (error: unknown) => observer.error(error),
          );
        }),
    ),
  });
});
afterEach(() => {
  client.stop();
});

const upload = async () => {
  await userEvent.upload(
    document.querySelector<HTMLInputElement>("#receipt-file-input")!,
    new File(["png"], "receipt.png", { type: "image/png" }),
  );
  await screen.findByRole("button", { name: "Record Transaction" });
};
const open = async () => {
  render(
    <ApolloProvider client={client}>
      <ReceiptPage />
    </ApolloProvider>,
  );
  await upload();
};
const payee = () => screen.getByRole("textbox", { name: "Payee" });
const correct = (to = "Corrected Cafe") =>
  fireEvent.change(payee(), { target: { value: to } });
const press = async (name: string) => {
  await userEvent.click(screen.getByRole("button", { name }));
  await waitFor(() =>
    expect(document.querySelector('[aria-busy="true"]')).toBeNull(),
  );
};
const record = () => press("Record Transaction");
const recordAnother = () => press("Record as another transaction");
const question = () =>
  screen
    .queryByText("This receipt may already be in your ledger")
    ?.closest('[role="alert"]') ?? null;
const succeeded = () =>
  screen.findByRole("heading", { name: "Transaction Recorded" });

describe("A receipt that is corrected after a lost answer (w31-routine/784)", () => {
  it("is not recorded beside the first one, and the review stays", async () => {
    server.outcomes.push("answer lost");
    await open();
    await record();
    expect(question()).toBeNull();
    correct();
    await record();

    expect(recorded()).toEqual(["Corner Cafe"]);
    expect(question()).toHaveFocus();
    expect(question()).toHaveTextContent(/nothing was recorded this time/);
    expect(screen.getByRole("link", { name: "View Journal" })).toHaveAttribute(
      "href",
      "/ledger/alice/books/journal?time=2026-08-01",
    );
    expect(payee()).toHaveValue("Corrected Cafe");

    await record();
    expect(server.sent).toHaveLength(3);
    expect(recorded()).toEqual(["Corner Cafe"]);
    expect(question()).toBeInTheDocument();
  });

  it("is recorded as another one, with a file of its own, when the user says so", async () => {
    server.outcomes.push("answer lost");
    await open();
    await record();
    correct();
    await record();
    await recordAnother();

    await succeeded();
    expect(recorded()).toEqual(["Corner Cafe", "Corrected Cafe"]);
    expect(server.entries).toMatchObject([
      { receiptObjectKey: "temp/receipt-1.png" },
      { receiptObjectKey: "temp/receipt-2.png" },
    ]);
    expect(uploads.files[1]).toBe(uploads.files[0]);
    expect(parses).toBe(1);
  });

  it("is recorded as another one once, also when that gets no answer either", async () => {
    server.outcomes.push("answer lost", "answered", "answer lost");
    await open();
    await record();
    correct();
    await record();
    uploads.fails = true;
    await recordAnother();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Connection problem/,
    );
    expect(recorded()).toEqual(["Corner Cafe"]);

    uploads.fails = false;
    await record();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /may have been recorded anyway/,
    );
    await record();
    await succeeded();
    expect(recorded()).toEqual(["Corner Cafe", "Corrected Cafe"]);
    expect(uploads.files).toHaveLength(2);
  });

  it("is recorded once, without a question, when the first one never arrived", async () => {
    server.outcomes.push("never arrives");
    await open();
    await record();
    correct();
    await record();

    await succeeded();
    expect(recorded()).toEqual(["Corrected Cafe"]);
    expect(server.sent).toHaveLength(2);
  });

  it("asks nothing after a refusal, which wrote nothing", async () => {
    server.outcomes.push("refused");
    await open();
    await record();
    correct();
    await record();

    await succeeded();
    expect(recorded()).toEqual(["Corrected Cafe"]);
  });

  it("does not hold back another receipt", async () => {
    server.outcomes.push("answer lost");
    await open();
    await record();
    await press("Upload Different Receipt");
    await upload();
    correct("Book Shop");
    await record();

    await succeeded();
    expect(recorded()).toEqual(["Corner Cafe", "Book Shop"]);
  });
});
