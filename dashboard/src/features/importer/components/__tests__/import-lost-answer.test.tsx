/**
 * Smart Import said "try again" when the answer to an import was lost, and not
 * that the rows could be in the ledger. The same rows are booked once, but
 * with one row taken out the others were booked twice (w31-routine/783). The
 * real container, parser, check, submit hook and router run here on a stand-in
 * ledger that keeps what was sent under each request id, as the server does.
 */
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { GraphQLError } from "graphql";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderAfterJournal } from "@/test/render-after-journal";
import { ImportWorkflowContainer } from "../import-workflow-container";

vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ primaryCurrency: "USD", ledgerData: { options: {} } }),
}));
vi.mock("@/common/analytics", () => ({ track: vi.fn() }));
vi.mock("@/common/hooks/use-write-outcome", () => ({
  useWriteOutcome: () => ({ snapshot: () => null, report: async () => false }),
}));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ canWrite: true }),
}));
vi.mock("@/common/components/ledger-comboboxes", () => {
  type Props = {
    placeholder?: string;
    value: string;
    onValueChange: (value: string) => void;
    disabled?: boolean;
  };
  const Field = ({ placeholder, value, onValueChange, disabled }: Props) => (
    <input
      aria-label={placeholder ?? "Currency"}
      value={value}
      disabled={disabled}
      onChange={(event) => onValueChange(event.target.value)}
    />
  );
  return { AccountCombobox: Field, CurrencyCombobox: Field };
});

const FILE = [
  ["2026-08-01", "Cafe", "-4.50"],
  ["2026-08-10", "Market", "-45.67"],
  ["2026-08-20", "Bus", "-2.75"],
] as const;
type Posting = { account: string; units: { number: string; currency: string } };
type Sent = { date: string; postings: Posting[] };
const MARKET: Sent = {
  date: "2026-08-10",
  postings: [
    { account: "Assets:Bank", units: { number: "-45.67", currency: "USD" } },
  ],
};
const ACCOUNTS = ["Assets:Bank", "Assets:Card", "Expenses:Food"].map(
  (account) => ({
    __typename: "LedgerAccountItem",
    account,
    openedAt: "2020-01-01",
    closedAt: null,
    balance: null,
    entryCount: 0,
    referenceCount: null,
    entryHash: account,
    closeEntryHash: null,
    currencies: [],
  }),
);

/** What becomes of an import: its rows are booked and the answer comes, or it
 * gets lost, before or after they are; or they are booked later, by `land`. */
type Outcome = "answers" | "loses" | "never sent" | "writes on" | Refused;
type Refused = "refuses" | "limits";
let outcomes: Outcome[];
let ledger: Sent[];
/** What the server has had under each id. */
let requests: Map<string, string>;
/** The id and the dates of each import that was sent. */
let imports: { id: string; dates: string[] }[];
let land: () => void;
let journal: "answers" | "fails" | "holds";
let held: (() => void)[];
let reads: number;
let client: ApolloClient;

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
/** The dates in the ledger, where a row that was booked twice is twice. */
const booked = () => ledger.map(({ date }) => date).sort();
const DATES = FILE.map(([date]) => date);

beforeEach(() => {
  outcomes = [];
  ledger = [];
  requests = new Map();
  imports = [];
  journal = "answers";
  held = [];
  reads = 0;
  vi.useFakeTimers({
    shouldAdvanceTime: true,
    toFake: ["setTimeout", "clearTimeout", "Date"],
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      ({ operationName, variables }) =>
        new Observable((observer) => {
          const send = (data: Record<string, unknown>) => {
            observer.next({ data });
            observer.complete();
          };
          const refuse = (code: string, extensions: object = {}) => {
            const error = new GraphQLError("The server's words", {
              extensions: { code, ...extensions },
            });
            observer.next({ data: null, errors: [error] });
            observer.complete();
          };
          const read = () => {
            if (journal === "fails") return refuse("SERVICE_UNAVAILABLE");
            const { account } = variables.query;
            const data = ledger
              .filter(({ postings }) =>
                postings.some((posting) => posting.account === account),
              )
              .sort((a, b) => b.date.localeCompare(a.date))
              .map((entry, nth) => ({
                directive_type: "Transaction",
                entry_hash: `${nth}`,
                flag: "*",
                tags: [],
                links: [],
                ...entry,
              }));
            send({
              getLedgerJournal: {
                __typename: "JournalResponse",
                total: data.length,
                data,
                is_empty: data.length === 0,
              },
            });
          };
          if (operationName === "GetLedgerJournal") {
            reads += 1;
            if (journal === "holds") held.push(read);
            else read();
          } else if (operationName === "BulkEntries") {
            const { requestId: id, entries } = variables;
            const rows = entries.map(
              ({ transaction }: { transaction: Sent }) => transaction,
            ) as Sent[];
            imports.push({ id, dates: rows.map(({ date }) => date) });
            const outcome = outcomes.shift() ?? "answers";
            const lose = () => observer.error(new TypeError("Failed to fetch"));
            const answer = (success = true) =>
              send({
                bulkEntries: {
                  __typename: "MutationResponse",
                  success,
                  message: success ? "" : "The ledger says no",
                },
              });
            if (outcome === "never sent") return lose();
            if (outcome === "limits") return refuse("RATE_LIMITED");
            const before = requests.get(id);
            const request = JSON.stringify(entries);
            if (before !== undefined && before !== request)
              return refuse("VALIDATION_FAILED", { field: "requestId" });
            if (before !== undefined) return answer();
            if (outcome === "refuses") return answer(false);
            requests.set(id, request);
            land = () => {
              ledger = [...ledger, ...rows];
            };
            if (outcome === "writes on") return lose();
            land();
            if (outcome === "loses") lose();
            else answer();
          } else
            send({ getLedgerAccountDirectives: ACCOUNTS, getLedger: null });
        }),
    ),
  });
});
afterEach(() => {
  client.stop();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const press = async (name: string | RegExp) => {
  const pressed = button(name);
  pressed.focus();
  await act(async () => {
    fireEvent.click(pressed);
    await flush();
  });
  await act(flush);
};
const IMPORT = /^Import \d+ Transaction/;
/** Presses Import, and waits until the attempt is over. */
const pressImport = async (name: string | RegExp = IMPORT) => {
  await press(name);
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: "Importing..." })).toBeNull(),
  );
};
const journalAnswers = async () => {
  journal = "answers";
  await act(async () => {
    held.splice(0).forEach((read) => read());
    await flush();
  });
};
const choose = (label: string, value: string, nth = 0) =>
  fireEvent.change(screen.getAllByLabelText(label)[nth], {
    target: { value },
  });
const SOURCE = "Select source account...";
const TARGET = "Select account...";
const row = (nth: number) =>
  screen.getByRole("checkbox", { name: `Select transaction ${nth}` });
const selected = () =>
  [1, 2, 3].filter((nth) => row(nth).getAttribute("aria-checked") === "true");
const marks = () =>
  screen
    .getAllByRole("row")
    .slice(1)
    .map((line) =>
      within(line).queryByText(/^Already in the ledger on /)
        ? "booked"
        : within(line).queryByText("Not checked against your ledger")
          ? "not checked"
          : "",
    );
const ALL_BOOKED = ["booked", "booked", "booked"];
const alertWith = (title: string | RegExp) =>
  screen.queryByText(title)?.closest<HTMLElement>('[role="alert"]') ?? null;
const unconfirmed = () => alertWith("Import not confirmed");
const question = () => alertWith(/may already be in your ledger$/);
const MAY_BE_THERE =
  "The transactions may have been added anyway, so check the Journal before importing them again.";
const onSuccess = async () => {
  await pass(2_500);
  await screen.findByRole("heading", { name: "Import Successful!" });
};

/** Uploads the file and says where its rows go. The ledger was read for them. */
async function configure() {
  await renderAfterJournal(
    {
      path: "/ledger/$ledgerOwner/$ledgerName/import",
      component: () => (
        <ApolloProvider client={client}>
          <ImportWorkflowContainer
            ledgerId="alice/books"
            ledgerOwner="alice"
            ledgerName="books"
          />
        </ApolloProvider>
      ),
    },
    "/ledger/alice/books/import",
  );
  const text = [
    "Date,Description,Amount",
    ...FILE.map((each) => each.join(",")),
  ];
  fireEvent.change(document.querySelector('input[type="file"]')!, {
    target: { files: [new File([text.join("\n")], "bank.csv")] },
  });
  await screen.findByRole("button", { name: "Continue to Configure" });
  await press("Continue to Configure");
  choose(SOURCE, "Assets:Bank");
  for (const nth of [0, 1, 2]) choose(TARGET, "Expenses:Food", nth);
  await waitFor(() => expect(reads).toBe(1));
  await act(flush);
}

describe("an import whose answer was lost", () => {
  it("says that the rows may be there, and marks them once it knows", async () => {
    outcomes = ["loses"];
    await configure();
    journal = "holds";
    await pressImport();

    expect(unconfirmed()).toHaveTextContent(
      `Import not confirmedConnection problem. Please check your internet connection and try again. ${MAY_BE_THERE}`,
    );
    expect(screen.queryByText("Import Failed")).toBeNull();
    expect(selected()).toEqual([1, 2, 3]);
    expect(button(IMPORT)).toHaveAccessibleDescription(
      expect.stringContaining(MAY_BE_THERE),
    );

    await journalAnswers();
    expect(marks()).toEqual(ALL_BOOKED);
    expect(selected()).toEqual([]);
    expect(unconfirmed()).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent(
      /^The import got no answer, but the marked rows are in your ledger\.$/,
    );
    expect(
      screen.getByText(/already in the ledger and were left unselected/),
    ).toHaveFocus();
  });

  it("does not book the others twice after one row was taken out", async () => {
    outcomes = ["loses"];
    await configure();
    journal = "holds";
    await pressImport();
    fireEvent.click(row(3));
    await press(IMPORT);
    expect(booked()).toEqual(DATES);
    expect(button("Importing...")).toBeDisabled();
    await journalAnswers();

    expect(marks()).toEqual(ALL_BOOKED);
    expect(selected()).toEqual([]);
    expect(imports).toHaveLength(1);
  });

  it("looks again at each Import, and sends what the ledger does not have", async () => {
    outcomes = ["never sent"];
    await configure();
    await pressImport();
    expect(unconfirmed()).toBeVisible();
    expect(marks()).toEqual(["", "", ""]);
    fireEvent.click(row(3));
    expect(question()).toBeNull();

    const before = reads;
    await press(IMPORT);
    expect(reads).toBe(before + 1);
    await onSuccess();
    expect(booked()).toEqual(DATES.slice(0, 2));
  });

  it("sends the same rows again without a question, also when the ledger cannot be read", async () => {
    outcomes = ["loses"];
    await configure();
    journal = "fails";
    await pressImport();
    expect(unconfirmed()).toBeVisible();
    expect(question()).toBeNull();
    expect(marks()).toEqual(["", "", ""]);

    await press(IMPORT);
    await onSuccess();
    expect(imports[1]).toEqual(imports[0]);
    expect(booked()).toEqual(DATES);
  });

  it("asks about other rows when the ledger cannot be read", async () => {
    outcomes = ["loses"];
    await configure();
    journal = "fails";
    await pressImport();
    fireEvent.click(row(3));
    expect(question()).toHaveTextContent(
      "2 selected transactions may already be in your ledger" +
        "Your ledger could not be checked. Try again in a moment.",
    );
    await pressImport();
    expect(question()).toHaveFocus();
    expect(imports).toHaveLength(1);

    // With all of them selected again it is the import that is booked once.
    fireEvent.click(row(3));
    expect(question()).toBeNull();
    fireEvent.click(row(3));
    await press("Import anyway");
    await onSuccess();
    expect(imports[1].id).not.toBe(imports[0].id);
  });
});

describe("an import that is still being written", () => {
  beforeEach(async () => {
    outcomes = ["writes on"];
    await configure();
    await pressImport();
    fireEvent.click(row(3));
  });

  it("is not overtaken by the other rows, and is found in the end", async () => {
    await pressImport();
    expect(imports.map(({ dates }) => dates.length)).toEqual([3, 2]);
    expect(booked()).toEqual([]);
    expect(unconfirmed()).toHaveTextContent(
      `Import not confirmed${MAY_BE_THERE}`,
    );
    expect(question()).toHaveTextContent(
      "2 selected transactions may already be in your ledger" +
        "An earlier import got no answer, and its transactions may still be added. Try again in a moment. If you import anyway, whatever is added will count twice.",
    );
    expect(marks()).toEqual(["", "", ""]);

    // Import asks as well from here on, and sends nothing.
    await pressImport();
    expect(question()).toHaveFocus();
    await press("Try Again");
    expect(question()).toBeVisible();
    expect(imports).toHaveLength(2);

    land();
    await press("Try Again");
    expect(marks()).toEqual(ALL_BOOKED);
    expect(selected()).toEqual([]);
    expect(question()).toBeNull();
    expect(unconfirmed()).toBeNull();
    expect(booked()).toEqual(DATES);
  });

  it("does not stop a user who wants the other rows all the same", async () => {
    await pressImport();
    await press("Import anyway");
    await onSuccess();
    expect(booked()).toEqual(DATES.slice(0, 2));
  });

  it("can still be sent again as it was", async () => {
    await pressImport();
    fireEvent.click(row(3));
    expect(question()).toBeNull();
    land();
    await press(IMPORT);
    expect(marks()).toEqual(ALL_BOOKED);
    expect(booked()).toEqual(DATES);
  });

  it("holds up each of its rows, also after another try without an answer", async () => {
    outcomes = ["never sent"];
    await pressImport();
    for (const nth of [1, 2, 3]) fireEvent.click(row(nth));
    expect(selected()).toEqual([3]);
    await pressImport();
    expect(booked()).toEqual([]);
    expect(question()).toHaveTextContent(/^1 selected transaction may/);
  });

  it("asks as well when the server takes the same rows for others", async () => {
    fireEvent.click(row(3));
    requests.set(imports[0].id, "with an account that is open by now");
    await pressImport();
    expect(question()).toBeVisible();
  });

  it("is remembered on the way back to Preview", async () => {
    await press("Back");
    await press("Continue to Configure");
    await pass(500);
    expect(selected()).toEqual([1, 2]);
    await pressImport();
    expect(booked()).toEqual([]);
    expect(question()).toBeVisible();
  });
});

describe("what the check cannot see", () => {
  it("is stopped by the server: the rows were booked on another account", async () => {
    outcomes = ["loses"];
    await configure();
    await pressImport();
    expect(marks()).toEqual(ALL_BOOKED);
    choose(SOURCE, "Assets:Card");
    await pass(500);
    expect(marks()).toEqual(["", "", ""]);
    expect(selected()).toEqual([1, 2, 3]);

    await pressImport();
    expect(booked()).toEqual(DATES);
    expect(question()).toBeVisible();
  });

  it("is stopped by the server: a marked row that went out on purpose", async () => {
    ledger = [MARKET];
    outcomes = ["loses"];
    await configure();
    expect(selected()).toEqual([1, 3]);
    fireEvent.click(row(2));
    await pressImport();
    expect(marks()).toEqual(ALL_BOOKED);
    expect(selected()).toEqual([2]);

    await pressImport();
    expect(booked()).toEqual([DATES[0], DATES[1], DATES[1], DATES[2]]);
    expect(question()).toHaveTextContent(/^1 selected transaction may/);
  });
});

describe("an import that was refused", () => {
  it("wrote nothing, says so, and holds up no other import", async () => {
    outcomes = ["refuses"];
    await configure();
    await press(IMPORT);
    await pass(2_500);
    expect(alertWith("Import Failed")).toHaveTextContent(
      /^Import FailedThe ledger says no$/,
    );
    fireEvent.click(row(3));
    const before = reads;
    await press(IMPORT);
    expect(imports).toHaveLength(2);
    expect(reads).toBe(before);
    await onSuccess();
    expect(booked()).toEqual(DATES.slice(0, 2));
  });

  it("settles an earlier one without an answer", async () => {
    outcomes = ["never sent", "refuses"];
    await configure();
    await pressImport();
    await press(IMPORT);
    await pass(2_500);
    expect(alertWith("Import Failed")).toBeVisible();
    expect(unconfirmed()).toBeNull();

    // So the others go out without another look at the ledger.
    journal = "fails";
    fireEvent.click(row(3));
    await press(IMPORT);
    await onSuccess();
    expect(booked()).toEqual(DATES.slice(0, 2));
  });

  it("does not when the server did not look at it", async () => {
    outcomes = ["writes on", "limits"];
    await configure();
    await pressImport();
    fireEvent.click(row(3));
    await pressImport();
    expect(unconfirmed()).toHaveTextContent(MAY_BE_THERE);
    expect(question()).toBeNull();

    await pressImport();
    expect(imports).toHaveLength(3);
    expect(booked()).toEqual([]);
    expect(question()).toBeVisible();
  });
});
