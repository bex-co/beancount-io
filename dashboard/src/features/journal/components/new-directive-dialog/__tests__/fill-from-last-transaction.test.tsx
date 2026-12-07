import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionForm } from "../transaction-form";

vi.mock("@/common/hooks/use-ledger", () => ({
  useLedger: () => ({ primaryCurrency: "USD" }),
}));
vi.mock("@/common/components/ui/date-picker", () => ({
  DatePicker: ({ value }: { value?: string }) => (
    <input aria-label="Date" value={value ?? ""} readOnly />
  ),
}));

const posting = (account: string, amount: string, commodity = "USD") => ({
  __typename: "Posting",
  account,
  amount,
  commodity,
  price: null,
});
const transaction = (
  payee: string | null,
  narration: string,
  postings: ReturnType<typeof posting>[],
) => ({ __typename: "Transaction", payee, narration, postings });

/** The fixture ledger's last transaction for each payee and narration. */
const LAST_BY_PAYEE: Record<string, ReturnType<typeof transaction>> = {
  "WHOLE FOODS": transaction("WHOLE FOODS", "Groceries", [
    posting("Assets:Bank:Checking", "-62.10"),
    posting("Expenses:Food:Groceries", "62.10"),
  ]),
  "OLD CARD SHOP": transaction("OLD CARD SHOP", "Gift", [
    posting("Liabilities:OldCard", "-20.00"),
    posting("Expenses:Gifts", "20.00"),
  ]),
};
const LAST_BY_NARRATION: Record<string, ReturnType<typeof transaction>> = {
  "Buying groceries": transaction("Farmer Fresh", "Buying groceries", [
    posting("Liabilities:US:Chase:Slate", "-86.31"),
    posting("Expenses:Food:Groceries", "86.31"),
  ]),
};
const directive = (account: string, closedAt: string | null = null) => ({
  __typename: "LedgerAccountItem",
  account,
  openedAt: "2020-01-01",
  closedAt,
  balance: null,
  entryCount: 1,
  referenceCount: null,
  entryHash: `open-${account}`,
  closeEntryHash: null,
});

type Lookup = "answer" | "fail" | "hold";

const clients: ApolloClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.stop());
  vi.useRealTimers();
});
beforeEach(() => {
  // Only Date is faked, so the entry date is fixed and user-event still runs.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 8, 8, 12));
});

function renderForm(lookup: Lookup = "answer") {
  const requests: { name: string; variables: Record<string, unknown> }[] = [];
  const held: Array<() => void> = [];
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      (operation) =>
        new Observable((observer) => {
          const name = operation.operationName ?? "";
          const variables = operation.variables;
          requests.push({ name, variables });
          const answer = (data: Record<string, unknown>) => {
            observer.next({ data });
            observer.complete();
          };
          const answerLookup = (data: Record<string, unknown>) => {
            if (lookup === "fail") {
              observer.error(new Error("lookup failed"));
            } else if (lookup === "hold") {
              held.push(() => answer(data));
            } else {
              answer(data);
            }
          };
          switch (name) {
            case "GetLedgerPayees":
              return answer({
                getLedgerPayees: ["WHOLE FOODS", "OLD CARD SHOP", "NEW SHOP"],
              });
            case "GetLedgerNarrations":
              return answer({
                getLedgerNarrations: ["Groceries", "Buying groceries"],
              });
            case "GetLedgerAccounts":
              return answer({
                getLedgerAccounts: [
                  "Assets:Bank:Checking",
                  "Assets:Cash",
                  "Expenses:Food:Groceries",
                ],
              });
            case "GetLedgerCurrencies":
              return answer({ getLedgerCurrencies: ["USD"] });
            case "GetLedgerAccountDirectives":
              return answer({
                getLedgerAccountDirectives: [
                  directive("Assets:Bank:Checking"),
                  directive("Assets:Cash"),
                  directive("Expenses:Food:Groceries"),
                  directive("Expenses:Gifts"),
                  directive("Liabilities:OldCard", "2025-12-31"),
                ],
              });
            case "GetLedger":
              return answer({ getLedger: null });
            case "GetLedgerPayeeTransactions":
              return answerLookup({
                getLedgerPayeeTransactions:
                  LAST_BY_PAYEE[variables.payee as string] ?? null,
              });
            case "GetLedgerNarrationTransactions":
              return answerLookup({
                getLedgerNarrationTransactions:
                  LAST_BY_NARRATION[variables.narration as string] ?? null,
              });
            case "BulkEntries":
              return answer({
                bulkEntries: {
                  __typename: "AddLedgerEntryResponse",
                  success: true,
                  message: null,
                },
              });
            default:
              observer.error(new Error(`Unexpected operation ${name}`));
          }
        }),
    ),
  });
  clients.push(client);
  render(
    <ApolloProvider client={client}>
      <TransactionForm ledgerId="owner/ledger" />
    </ApolloProvider>,
  );
  return {
    user: userEvent.setup(),
    requests,
    lookups: () =>
      requests.filter((request) => request.name.endsWith("Transactions")),
    release: () => act(async () => held.splice(0).forEach((send) => send())),
  };
}

const field = (role: "combobox" | "textbox" | "spinbutton", name: string) =>
  screen.getByRole(role, { name });
const postingFields = (number: number) => [
  field("combobox", `Posting ${number} account`),
  field("spinbutton", `Posting ${number} amount`),
  field("combobox", `Posting ${number} currency`),
];
const shown = (number: number) =>
  postingFields(number).map((input) => (input as HTMLInputElement).value);

/** Waits for every suggestions read the form starts with. */
async function ready() {
  await screen.findByRole("combobox", { name: "Narration" });
  await screen.findByRole("combobox", { name: "Posting 2 account" });
}

async function pick(
  user: ReturnType<typeof userEvent.setup>,
  name: "Payee" | "Narration",
  typed: string,
  option: string,
) {
  await user.click(field("combobox", name));
  await user.keyboard(typed);
  await user.click(await screen.findByRole("option", { name: option }));
}

/**
 * Fava fills New Entry from the last transaction of a payee or narration the
 * reader picks; the web form kept whatever was typed, so every repeat
 * purchase needed its accounts picked by hand (w5/1270).
 */
describe("New Entry fills from a picked payee's last transaction (w5/1270)", () => {
  it("fills the narration and postings, keeps the date, and books it balanced", async () => {
    const { user, requests } = renderForm();
    await ready();

    await pick(user, "Payee", "WHOLE", "WHOLE FOODS");

    await waitFor(() =>
      expect(field("combobox", "Narration")).toHaveValue("Groceries"),
    );
    expect(shown(1)).toEqual(["Assets:Bank:Checking", "-62.10", "USD"]);
    expect(shown(2)).toEqual(["Expenses:Food:Groceries", "62.10", "USD"]);
    expect(field("textbox", "Date")).toHaveValue("2026-09-08");
    expect(screen.getByRole("combobox", { name: "Status" })).toHaveTextContent(
      "*",
    );
    expect(
      requests.find((request) => request.name === "GetLedgerPayeeTransactions")
        ?.variables,
    ).toEqual({ ledgerId: "owner/ledger", payee: "WHOLE FOODS" });

    await user.click(
      screen.getByRole("button", { name: "Create Transaction Entry" }),
    );
    await waitFor(() =>
      expect(requests.map((request) => request.name)).toContain("BulkEntries"),
    );
    const write = requests.find((request) => request.name === "BulkEntries");
    expect(write?.variables.entries).toEqual([
      {
        type: "TRANSACTION",
        transaction: {
          date: "2026-09-08",
          flag: "*",
          payee: "WHOLE FOODS",
          narration: "Groceries",
          postings: [
            {
              account: "Assets:Bank:Checking",
              units: { number: "-62.10", currency: "USD" },
            },
            {
              account: "Expenses:Food:Groceries",
              units: { number: "62.10", currency: "USD" },
            },
          ],
        },
      },
    ]);
  });

  it("keeps a typed account and fills nothing else", async () => {
    const { user, lookups } = renderForm();
    await ready();
    await user.click(field("combobox", "Posting 1 account"));
    await user.keyboard("Assets:Cash");

    await pick(user, "Payee", "WHOLE", "WHOLE FOODS");

    expect(field("combobox", "Payee")).toHaveValue("WHOLE FOODS");
    expect(field("combobox", "Narration")).toHaveValue("");
    expect(shown(1)).toEqual(["Assets:Cash", "", "USD"]);
    expect(shown(2)).toEqual(["", "", "USD"]);
    expect(lookups()).toEqual([]);
  });

  it("fills only on a pick, not on a payee typed out in full", async () => {
    const { user, lookups } = renderForm();
    await ready();
    await user.click(field("combobox", "Payee"));
    await user.keyboard("WHOLE FOODS{Tab}");

    expect(lookups()).toEqual([]);
    expect(shown(1)).toEqual(["", "", "USD"]);
  });

  it.each([
    ["has no history", "answer" as const, "NEW SHOP"],
    ["cannot be looked up", "fail" as const, "WHOLE FOODS"],
  ])(
    "leaves the form as it is, without an error, when the payee %s",
    async (_, lookup, payee) => {
      const { user, lookups } = renderForm(lookup);
      await ready();

      await pick(user, "Payee", payee.slice(0, 3), payee);

      await waitFor(() => expect(lookups()).toHaveLength(1));
      await act(async () => {});
      expect(field("combobox", "Narration")).toHaveValue("");
      expect(shown(1)).toEqual(["", "", "USD"]);
      expect(shown(2)).toEqual(["", "", "USD"]);
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    },
  );

  it("never overwrites a narration typed while the lookup ran", async () => {
    const { user, lookups, release } = renderForm("hold");
    await ready();
    await pick(user, "Payee", "WHOLE", "WHOLE FOODS");
    await waitFor(() => expect(lookups()).toHaveLength(1));

    await user.click(field("combobox", "Narration"));
    await user.keyboard("Snacks");
    await release();

    expect(field("combobox", "Narration")).toHaveValue("Snacks");
    expect(shown(1)).toEqual(["", "", "USD"]);
  });

  it("leaves out an account closed by the entry's date, with its amount", async () => {
    const { user } = renderForm();
    await ready();

    await pick(user, "Payee", "OLD", "OLD CARD SHOP");

    await waitFor(() =>
      expect(field("combobox", "Narration")).toHaveValue("Gift"),
    );
    expect(shown(1)).toEqual(["", "", "USD"]);
    expect(shown(2)).toEqual(["Expenses:Gifts", "20.00", "USD"]);
  });
});

describe("New Entry fills from a picked narration's last transaction (w5/1270)", () => {
  it("fills the payee and postings", async () => {
    const { user } = renderForm();
    await ready();

    await pick(user, "Narration", "Buying groc", "Buying groceries");

    await waitFor(() =>
      expect(field("combobox", "Payee")).toHaveValue("Farmer Fresh"),
    );
    expect(shown(1)).toEqual(["Liabilities:US:Chase:Slate", "-86.31", "USD"]);
    expect(shown(2)).toEqual(["Expenses:Food:Groceries", "86.31", "USD"]);
  });

  it("keeps a typed payee and fills nothing else", async () => {
    const { user, lookups } = renderForm();
    await ready();
    await user.click(field("combobox", "Payee"));
    await user.keyboard("Corner Shop");

    await pick(user, "Narration", "Buying groc", "Buying groceries");

    expect(field("combobox", "Payee")).toHaveValue("Corner Shop");
    expect(shown(1)).toEqual(["", "", "USD"]);
    expect(lookups()).toEqual([]);
  });
});
