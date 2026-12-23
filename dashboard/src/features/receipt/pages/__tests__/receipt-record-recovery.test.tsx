import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { enUS } from "react-day-picker/locale/en-US";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  REFRESHED,
  UNTOUCHED,
  refreshAfterSeed,
  seedReadsBeforeWrite,
} from "@/test/ledger-write-refresh";
import ReceiptPage from "../receipt-page";

const uploads = vi.hoisted(() => ({ count: 0 }));

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useParams: () => ({ ledgerOwner: "owner", ledgerName: "books" }),
  useHydrated: () => true,
  Link: ({ to, children }: { to: string; children: React.ReactNode }) => (
    <a href={to}>{children}</a>
  ),
}));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ canWrite: true }),
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({
    primaryCurrency: "USD",
    // ReceiptReviewForm reads the ledger's own root names from here.
    ledgerData: {
      options: {
        nameAssets: "Assets",
        nameLiabilities: "Liabilities",
        nameExpenses: "Expenses",
      },
    },
  }),
}));
vi.mock("@/common/hooks/use-date-locale", () => ({
  useDateLocale: () => enUS,
}));
vi.mock("@/common/hooks/use-temp-asset-upload", () => ({
  useTempAssetUpload: () => ({
    uploadFile: async () => {
      uploads.count += 1;
      return { objectKey: "temp/receipt-1.png" };
    },
  }),
}));
// Plain inputs stand in for the ledger pickers; the review's lock must
// reach them like any other control.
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
      onChange={(e) => onValueChange(e.target.value)}
    />
  );
  return { AccountCombobox: Picker, CurrencyCombobox: Picker };
});

type Insert = {
  variables: Record<string, unknown>;
  answer: (
    outcome: "success" | "refused" | "network" | "fault" | "invalid",
  ) => void;
};

/** Parses one receipt, and holds every Record until the test answers it. */
function receiptClient(currency: string | null = "USD", amount = -12.5) {
  const inserts: Insert[] = [];
  let parses = 0;
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      (operation) =>
        new Observable((observer) => {
          if (operation.operationName === "ParseReceipt") {
            parses += 1;
            observer.next({
              data: {
                parseReceipt: {
                  __typename: "ReceiptParseResult",
                  date: "2026-08-01",
                  payee: "Corner Cafe",
                  description: "Coffee",
                  amount,
                  currency,
                  sourceAccount: "Assets:Checking",
                  targetAccount: "Expenses:Coffee",
                },
              },
            });
            observer.complete();
            return;
          }
          inserts.push({
            variables: operation.variables,
            answer: (outcome) => {
              if (outcome === "network") {
                observer.error(new TypeError("Failed to fetch"));
                return;
              }
              if (outcome === "fault" || outcome === "invalid") {
                observer.next({
                  data: null,
                  errors: [
                    {
                      message: outcome,
                      extensions: {
                        code:
                          outcome === "fault"
                            ? "INTERNAL_SERVER_ERROR"
                            : "BAD_USER_INPUT",
                      },
                    },
                  ],
                } as never);
                observer.complete();
                return;
              }
              observer.next({
                data: {
                  insertReceiptTransaction: {
                    __typename: "InsertReceiptTransactionResult",
                    success: outcome === "success",
                  },
                },
              });
              observer.complete();
            },
          });
        }),
    ),
  });
  return { client, inserts, parses: () => parses };
}

async function reviewReceipt(currency?: string | null, amount?: number) {
  const user = userEvent.setup();
  const receipt = receiptClient(currency, amount);
  const { container } = render(
    <ApolloProvider client={receipt.client}>
      <ReceiptPage />
    </ApolloProvider>,
  );
  await user.upload(
    container.querySelector<HTMLInputElement>("#receipt-file-input")!,
    new File(["png"], "receipt.png", { type: "image/png" }),
  );
  await screen.findByRole("button", { name: "Record Transaction" });
  return { user, ...receipt };
}

const field = (name: string) => screen.getByRole("textbox", { name });
const amount = () => screen.getByRole("spinbutton", { name: "Amount" });

async function correctReview(user: ReturnType<typeof userEvent.setup>) {
  await user.clear(field("Payee"));
  await user.type(field("Payee"), "Corrected Cafe");
  await user.clear(field("Description"));
  await user.type(field("Description"), "Team coffee");
  await user.clear(amount());
  await user.type(amount(), "18.75");
}

const postings = (insert: Insert) =>
  (
    insert.variables.input as {
      postings: { amountNumber: string; amountCurrency: string }[];
    }
  ).postings;

describe("Receipt direction", () => {
  it.each([
    [25, "Refund", "-25.00", "25.00"],
    [-25, "Purchase", "25.00", "-25.00"],
  ] as const)(
    "reviews %s as %s and records the same postings",
    async (total, direction, expense, payment) => {
      const { user, inserts } = await reviewReceipt("USD", total);
      expect(screen.getByRole("radio", { name: direction })).toBeChecked();
      expect(amount()).toHaveValue("25.00");
      const preview = document.querySelector("pre")?.textContent;
      expect(
        preview
          ?.split("\n")
          .slice(-2)
          .map((line) => line.trim().replace(/ +/g, " ")),
      ).toEqual([
        `Expenses:Coffee ${expense} USD`,
        `Assets:Checking ${payment} USD`,
      ]);
      await user.click(
        screen.getByRole("button", { name: "Record Transaction" }),
      );
      await waitFor(() => expect(inserts).toHaveLength(1));
      expect(postings(inserts[0])).toMatchObject([
        { amountNumber: expense, amountCurrency: "USD" },
        { amountNumber: payment, amountCurrency: "USD" },
      ]);
      inserts[0].answer("success");
      expect(
        await screen.findByText(direction, { selector: "dd" }),
      ).toBeVisible();
    },
  );

  it("lets the reader correct the direction and keeps the amount positive", async () => {
    const { user, inserts } = await reviewReceipt("USD", -25);
    await user.click(screen.getByRole("radio", { name: "Refund" }));
    expect(amount()).toHaveValue("25.00");
    await user.clear(amount());
    await user.type(amount(), "-25.00");
    expect(document.querySelector("pre")?.textContent).not.toContain("--");
    await user.click(
      screen.getByRole("button", { name: "Record Transaction" }),
    );
    expect(inserts).toHaveLength(0);
    await user.clear(amount());
    await user.type(amount(), "25.00");
    await user.click(
      screen.getByRole("button", { name: "Record Transaction" }),
    );
    await waitFor(() => expect(inserts).toHaveLength(1));
    expect(postings(inserts[0]).map((posting) => posting.amountNumber)).toEqual(
      ["-25.00", "25.00"],
    );
  });
});

describe("Receipt currency", () => {
  const hint =
    "Currency could not be read from the receipt. The default comes from your ledger.";

  it("reviews and records a JPY receipt on a USD ledger without conversion", async () => {
    const { user, inserts } = await reviewReceipt("JPY", -3800);
    expect(amount()).toHaveValue("3800");
    expect(field("Currency")).toHaveValue("JPY");
    expect(screen.queryByText(hint)).toBeNull();
    const preview = document.querySelector("pre")?.textContent;
    expect(
      preview
        ?.split("\n")
        .slice(-2)
        .map((line) => line.trim().replace(/ +/g, " ")),
    ).toEqual(["Expenses:Coffee 3800 JPY", "Assets:Checking -3800 JPY"]);

    await user.click(
      screen.getByRole("button", { name: "Record Transaction" }),
    );
    await waitFor(() => expect(inserts).toHaveLength(1));
    expect(postings(inserts[0])).toMatchObject([
      { amountNumber: "3800", amountCurrency: "JPY" },
      { amountNumber: "-3800", amountCurrency: "JPY" },
    ]);
    inserts[0].answer("success");
    expect(
      await screen.findByText("3800 JPY", { selector: "dd" }),
    ).toBeVisible();
  });

  it("explains the USD default when no receipt currency could be read", async () => {
    await reviewReceipt(null, -3800);
    expect(amount()).toHaveValue("3800.00");
    expect(field("Currency")).toHaveValue("USD");
    expect(screen.getByText(hint)).toBeVisible();
  });

  it("prefills a USD receipt in a USD ledger without a fallback hint", async () => {
    await reviewReceipt("USD", -12.5);
    expect(amount()).toHaveValue("12.50");
    expect(field("Currency")).toHaveValue("USD");
    expect(screen.queryByText(hint)).toBeNull();
  });
});

/** Answers the first Record with `outcome` and returns the alert's text. */
async function failRecord(outcome: "fault" | "invalid") {
  const { user, inserts } = await reviewReceipt();
  await user.click(screen.getByRole("button", { name: "Record Transaction" }));
  await waitFor(() => expect(inserts).toHaveLength(1));
  inserts[0].answer(outcome);
  return (await screen.findByRole("alert")).textContent;
}

/** The success card shows the snapshot that was recorded. */
async function recorded() {
  await waitFor(() =>
    expect(screen.queryByRole("textbox", { name: "Payee" })).toBeNull(),
  );
  expect(screen.getByText("Corrected Cafe", { selector: "dd" })).toBeVisible();
  expect(screen.getByText("18.75 USD", { selector: "dd" })).toBeVisible();
}

beforeEach(() => {
  uploads.count = 0;
});

/** Recording keeps the review it was sent from (w4/m48). */
describe("Receipt Record", () => {
  it("locks the review while Record is pending and shows the submitted snapshot", async () => {
    const { user, inserts } = await reviewReceipt();
    expect(screen.getByText("Receipt Details")).toHaveFocus();
    await correctReview(user);
    await user.click(
      screen.getByRole("button", { name: "Record Transaction" }),
    );
    await waitFor(() => expect(inserts).toHaveLength(1));

    // The whole review is locked, Upload Different Receipt included.
    expect(field("Payee")).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Upload Different Receipt" }),
    ).toBeDisabled();

    expect(inserts[0].variables.receiptObjectKey).toBe("temp/receipt-1.png");
    expect(inserts[0].variables.input).toMatchObject({
      payee: "Corrected Cafe",
      description: "Team coffee",
    });
    expect(postings(inserts[0]).map((p) => p.amountNumber)).toEqual([
      "18.75",
      "-18.75",
    ]);

    inserts[0].answer("success");
    await recorded();
    expect(
      screen.getByRole("heading", { name: "Transaction Recorded" }),
    ).toHaveFocus();
  });

  it("keeps the corrected review after a lost connection and records it on retry", async () => {
    const { user, inserts, parses } = await reviewReceipt();
    await correctReview(user);
    const record = screen.getByRole("button", { name: "Record Transaction" });
    record.focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(inserts).toHaveLength(1));

    inserts[0].answer("network");
    // The review stays, with what was sent and an honest outcome.
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /may have been recorded anyway.*check the Journal/i,
    );
    expect(field("Payee")).toHaveValue("Corrected Cafe");
    expect(field("Description")).toHaveValue("Team coffee");
    expect(amount()).toHaveValue("18.75");
    expect(field("Payee")).toBeEnabled();
    await waitFor(() => expect(record).toHaveFocus());

    // A deliberate retry sends the same review once, with no new upload or parse.
    await user.keyboard("{Enter}");
    await waitFor(() => expect(inserts).toHaveLength(2));
    expect(inserts[1].variables).toEqual(inserts[0].variables);
    expect(uploads.count).toBe(1);
    expect(parses()).toBe(1);

    inserts[1].answer("success");
    await recorded();
  });

  it("keeps the review after a refusal, without claiming it may exist", async () => {
    const { user, inserts } = await reviewReceipt();
    await correctReview(user);
    await user.click(
      screen.getByRole("button", { name: "Record Transaction" }),
    );
    await waitFor(() => expect(inserts).toHaveLength(1));

    inserts[0].answer("refused");
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Failed to record receipt transaction");
    expect(alert).not.toHaveTextContent(/Journal/);
    expect(field("Payee")).toHaveValue("Corrected Cafe");

    // Upload Different Receipt still starts over on purpose.
    await user.click(
      screen.getByRole("button", { name: "Upload Different Receipt" }),
    );
    expect(screen.queryByRole("textbox", { name: "Payee" })).toBeNull();
    expect(screen.getByText(/Choose File/)).toBeInTheDocument();
  });
  it("treats a server fault as possibly recorded, but not a refusal", async () => {
    expect(await failRecord("fault")).toMatch(/check the Journal/);
    cleanup();
    expect(await failRecord("invalid")).not.toMatch(/Journal/);
  });
});

/**
 * A recorded receipt is a commit: every page reads the ledger again, and Out
 * of date takes the commit as the reader's own (w5/1230).
 */
describe("Receipt Record and the ledger's other pages", () => {
  it.each([
    ["success", REFRESHED],
    ["refused", UNTOUCHED],
  ] as const)("after a %s Record", async (outcome, expected) => {
    const { user, inserts, client } = await reviewReceipt();
    const clearsBefore = seedReadsBeforeWrite(client, "owner/books");
    await user.click(
      screen.getByRole("button", { name: "Record Transaction" }),
    );
    await waitFor(() => expect(inserts).toHaveLength(1));

    inserts[0].answer(outcome);
    if (outcome === "success") {
      await waitFor(() =>
        expect(screen.queryByRole("textbox", { name: "Payee" })).toBeNull(),
      );
    } else {
      await screen.findByRole("alert");
    }
    expect(refreshAfterSeed(client, clearsBefore)).toEqual(expected);
  });
});
