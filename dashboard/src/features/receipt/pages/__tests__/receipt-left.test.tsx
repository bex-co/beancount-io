import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ServerError } from "@apollo/client/errors";
import { ApolloProvider } from "@apollo/client/react";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { GraphQLError } from "graphql";
import { enUS } from "react-day-picker/locale/en-US";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authErrorLink } from "@/common/apollo/links/auth-error-link";
import { registerProtectedDraft } from "@/common/lib/auth/draft-session";
import {
  REFRESHED,
  UNTOUCHED,
  refreshAfterSeed,
  seedReadsBeforeWrite,
} from "@/test/ledger-write-refresh";
import {
  pressBack,
  reloadIsWarned,
  renderAfterJournal,
} from "@/test/render-after-journal";
import ReceiptPage from "../receipt-page";

/**
 * w31-routine/714, with the real page, hooks and router on a stand-in server;
 * no file is uploaded and no model is asked. A Record that ended after the
 * reader had left Upload Receipt said nothing, and leaving a corrected review
 * dropped it without a question.
 */

const { toast, hardNavigate, ledger } = vi.hoisted(() => ({
  toast: { error: vi.fn(), success: vi.fn() },
  hardNavigate: vi.fn(),
  ledger: { receiptStorage: null as string | null },
}));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/common/lib/navigation/hard-navigate", () => ({ hardNavigate }));
vi.mock("@/common/apollo/client", () => ({ getClient: vi.fn() }));
vi.mock("@/common/server-fn/user", () => ({
  fetchUserProfile: async () => ({ status: "signed-out" }),
}));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ canWrite: true }),
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({
    primaryCurrency: "USD",
    ledgerData: {
      bcioOptions: { receiptStorage: ledger.receiptStorage },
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
    uploadFile: async () => ({ objectKey: "temp/receipt-1.png" }),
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

type Answer = object | Error;
const refused = (code: string): Answer => ({
  data: null,
  errors: [
    new GraphQLError("The server's own words", { extensions: { code } }),
  ],
});
const recorded = (success: boolean): Answer => ({
  data: {
    insertReceiptTransaction: {
      __typename: "InsertReceiptTransactionResult",
      success,
    },
  },
});
/** Each leaves it open whether the ledger was written. */
const LOST: [string, Answer][] = [
  ["a dropped connection", new TypeError("Failed to fetch")],
  [
    "a 504",
    new ServerError("status 504", {
      response: new Response(null, { status: 504 }),
      bodyText: "<html></html>",
    }),
  ],
  ["SERVICE_UNAVAILABLE", refused("SERVICE_UNAVAILABLE")],
  ["INTERNAL_SERVER_ERROR", refused("INTERNAL_SERVER_ERROR")],
];
const DOUBT =
  "It may have been recorded anyway, so check the Journal before recording it again.";
const INVALID = "Some of the information provided is invalid.";

/** The Records under way; each waits for its answer. */
let records: ((answer: Answer) => void)[];
let client: ApolloClient;
let router: Awaited<ReturnType<typeof renderAfterJournal>>;

beforeEach(() => {
  ledger.receiptStorage = null;
  records = [];
  const server = new ApolloLink(
    ({ operationName }) =>
      new Observable((observer) => {
        const answer = (value: Answer) => {
          if (value instanceof Error) {
            observer.error(value);
            return;
          }
          observer.next(value);
          observer.complete();
        };
        if (operationName === "InsertReceiptTransaction") records.push(answer);
        else if (operationName === "ParseReceipt")
          answer({
            data: {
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
            },
          });
        else throw new Error(`Unexpected ${operationName}`);
      }),
  );
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: ApolloLink.from([authErrorLink, server]),
  });
});
afterEach(() => {
  client.stop();
  vi.clearAllMocks();
});

const chooseFile = async () => {
  await screen.findByText(/Choose File/);
  await act(async () =>
    fireEvent.change(document.querySelector("#receipt-file-input")!, {
      target: { files: [new File(["png"], "receipt.png")] },
    }),
  );
  await screen.findByRole("button", { name: "Record Transaction" });
};
const review = async () => {
  router = await renderAfterJournal(
    {
      path: "/ledger/$ledgerOwner/$ledgerName/receipt",
      component: ReceiptPage,
    },
    "/ledger/alice/books/receipt",
    (page) => <ApolloProvider client={client}>{page}</ApolloProvider>,
  );
  await chooseFile();
};
const press = (name: string) =>
  act(async () => fireEvent.click(screen.getByRole("button", { name })));
const record = async () => {
  await press("Record Transaction");
  await waitFor(() => expect(records).toHaveLength(1));
};
const settle = (answer: Answer) =>
  act(async () => {
    records.shift()!(answer);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
const field = (name: string) =>
  name === "Date"
    ? document.querySelector("#receipt-date")!
    : screen.getByLabelText(name);
const type = (name: string, value: string) =>
  act(async () => fireEvent.change(field(name), { target: { value } }));

const onJournal = () => screen.findByRole("heading", { name: "Journal" });
const leave = async () => {
  pressBack();
  expect(await onJournal()).toBeInTheDocument();
};
const question = () =>
  screen.findByRole("dialog", { name: "Discard what you typed?" });
/** Long enough for a departure that nothing holds to land. */
const noDeparture = async () => {
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(router.state.location.pathname).toBe("/ledger/alice/books/receipt");
};

/** The only toast there was. */
const onlyToast = (kind: keyof typeof toast): string => {
  expect([toast.error, toast.success].flatMap((t) => t.mock.calls)).toEqual(
    toast[kind].mock.calls,
  );
  expect(toast[kind]).toHaveBeenCalledTimes(1);
  return toast[kind].mock.calls[0][0];
};
const noToast = () => {
  expect(toast.error).not.toHaveBeenCalled();
  expect(toast.success).not.toHaveBeenCalled();
};
/** Presses the button on the toast. */
const follow = async (label: string) => {
  const { action } = toast.error.mock.calls[0][1];
  expect(action.label).toBe(label);
  await act(async () => action.onClick());
};

describe("A Record that ends after the page was left", () => {
  const recordAndLeave = async () => {
    await review();
    await record();
    await leave();
  };

  it("says once that the receipt was recorded", async () => {
    await recordAndLeave();
    await settle(recorded(true));

    expect(onlyToast("success")).toBe(
      "Transaction Recorded: Your receipt has been saved to your ledger.",
    );
  });

  it("says why it was refused, and leads back", async () => {
    await recordAndLeave();
    const clears = seedReadsBeforeWrite(client, "alice/books");
    await settle(refused("BAD_USER_INPUT"));

    const says = onlyToast("error");
    expect(says).toContain(`Failed to record receipt transaction: ${INVALID}`);
    expect(says).not.toContain(DOUBT);
    expect(refreshAfterSeed(client, clears)).toEqual(UNTOUCHED);

    await follow("Upload Receipt");
    expect(router.state.location.pathname).toBe("/ledger/alice/books/receipt");
  });

  it("says that it was not recorded when the server gives no reason", async () => {
    await recordAndLeave();
    await settle(recorded(false));

    expect(onlyToast("error")).toBe("Failed to record receipt transaction");
  });

  it.each(LOST)(
    "says that it may be recorded when the answer was lost to %s",
    async (_, lost) => {
      await recordAndLeave();
      const clears = seedReadsBeforeWrite(client, "alice/books");
      await settle(lost);

      const says = onlyToast("error");
      expect(says).toMatch(/^Receipt transaction not confirmed: /);
      expect(says).toContain(DOUBT);
      expect(says).not.toMatch(/failed/i);
      // The Journal that it sends the reader to is read again.
      expect(refreshAfterSeed(client, clears)).toEqual(REFRESHED);

      await act(async () => window.history.forward());
      await screen.findByText(/Choose File/);
      await follow("View Journal");
      expect(await onJournal()).toBeInTheDocument();
    },
  );

  // The refusal is about the second try only: it came before the server
  // looked for the first.
  it("still says that it may be recorded when only the retry was refused", async () => {
    await review();
    await record();
    await settle(new TypeError("Failed to fetch"));
    await record();
    await leave();
    await settle(refused("RATE_LIMITED"));

    const says = onlyToast("error");
    expect(says).toContain("Too many requests.");
    expect(says).toContain(DOUBT);
    expect(says).not.toMatch(/failed/i);
  });

  it("is said by a toast, not by the page that the reader came back to", async () => {
    await recordAndLeave();
    await act(async () => window.history.forward());
    await chooseFile();
    await settle(refused("BAD_USER_INPUT"));

    expect(onlyToast("error")).toContain(INVALID);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(field("Payee")).toHaveValue("Corner Cafe");
  });

  // The notice of a draft on the new page only asks to sign in.
  it("is said over another page's draft when the session has ended", async () => {
    await recordAndLeave();
    const release = registerProtectedDraft();
    await settle(refused("UNAUTHENTICATED"));
    release();

    expect(onlyToast("error")).toBe(
      "Failed to record receipt transaction: Please sign in to continue.",
    );
    expect(hardNavigate).not.toHaveBeenCalled();
  });
});

describe("A Record that ends on the page", () => {
  it.each([
    ["refused", refused("BAD_USER_INPUT"), INVALID],
    ["refused without a reason", recorded(false), "Failed to record receipt"],
    ["lost", new TypeError("Failed to fetch"), DOUBT],
  ] as const)("and was %s is said there only", async (_, answer, text) => {
    await review();
    await record();
    await settle(answer);

    expect(await screen.findByRole("alert")).toHaveTextContent(text);
    noToast();
  });

  it("and was recorded is said there only", async () => {
    await review();
    await record();
    await settle(recorded(true));

    expect(
      await screen.findByRole("heading", { name: "Transaction Recorded" }),
    ).toBeInTheDocument();
    noToast();
  });

  it("keeps the doubt about an earlier try until the server has settled it", async () => {
    await review();
    await record();
    await settle(new TypeError("Failed to fetch"));
    // Another request: what is said of it says nothing of the first.
    await type("Payee", "Corrected Cafe");
    await record();
    await settle(refused("BAD_USER_INPUT"));
    expect(await screen.findByRole("alert")).toHaveTextContent(DOUBT);

    await type("Payee", "Corner Cafe");
    await record();
    await settle(refused("BAD_USER_INPUT"));
    expect(await screen.findByRole("alert")).not.toHaveTextContent(DOUBT);
  });
});

describe("Leaving a review", () => {
  it.each([
    ["Payee", "Corrected Cafe"],
    ["Description", "Team coffee"],
    ["Date", "2026-08-02"],
    ["Amount", "18.75"],
    ["Currency", "EUR"],
    ["Select expense account", "Expenses:Food"],
    ["Select payment account", "Liabilities:Card"],
  ])("asks when the reader corrected %s", async (name, value) => {
    await review();
    await type(name, value);
    expect(reloadIsWarned()).toBe(true);

    pressBack();
    await question();
    await press("Keep editing");
    await noDeparture();
    expect(field(name)).toHaveValue(value);

    pressBack();
    await question();
    await press("Discard");
    expect(await onJournal()).toBeInTheDocument();
    noToast();
  });

  it("asks when the reader turned a purchase into a refund", async () => {
    await review();
    await act(async () => fireEvent.click(field("Refund")));
    pressBack();
    expect(await question()).toBeInTheDocument();
  });

  it("asks when the reader chose the document's account, which else follows the expense", async () => {
    ledger.receiptStorage = "git";
    await review();
    expect(field("Select document account")).toHaveValue("Expenses:Coffee");
    expect(reloadIsWarned()).toBe(false);

    await type("Select document account", "Assets:Checking");
    expect(reloadIsWarned()).toBe(true);
    await type("Select document account", "Expenses:Coffee");
    expect(reloadIsWarned()).toBe(false);

    await type("Select expense account", "Expenses:Food");
    await type("Select expense account", "Expenses:Coffee");
    expect(reloadIsWarned()).toBe(false);
    await leave();
  });

  it("does not ask when nothing was changed, or all was put back", async () => {
    await review();
    expect(reloadIsWarned()).toBe(false);
    await type("Payee", "Corrected Cafe");
    await type("Payee", "Corner Cafe");
    expect(reloadIsWarned()).toBe(false);
    await leave();
  });

  it("does not ask once the corrected receipt is recorded", async () => {
    await review();
    await type("Payee", "Corrected Cafe");
    await record();
    await settle(recorded(true));
    await screen.findByRole("heading", { name: "Transaction Recorded" });
    expect(reloadIsWarned()).toBe(false);
    await leave();
    noToast();
  });

  it("waits for the answer while a corrected review is recorded, and asks if it was refused", async () => {
    await review();
    await type("Payee", "Corrected Cafe");
    await record();
    pressBack();
    await noDeparture();
    expect(screen.queryByRole("dialog")).toBeNull();

    await settle(refused("BAD_USER_INPUT"));
    expect(await screen.findByRole("alert")).toHaveTextContent(INVALID);
    expect(field("Payee")).toHaveValue("Corrected Cafe");
    noToast();
    pressBack();
    expect(await question()).toBeInTheDocument();
  });

  it("is not forced by a session that ends: the corrected review stays and asks to sign in", async () => {
    await review();
    await type("Payee", "Corrected Cafe");
    await record();
    await settle(refused("UNAUTHENTICATED"));

    const notice = await screen.findByRole("alert");
    expect(notice).toHaveTextContent(/signed out/);
    expect(
      within(notice).getByRole("link", { name: "Sign In" }),
    ).toBeInTheDocument();
    expect(field("Payee")).toHaveValue("Corrected Cafe");
    expect(hardNavigate).not.toHaveBeenCalled();
    noToast();
  });
});
