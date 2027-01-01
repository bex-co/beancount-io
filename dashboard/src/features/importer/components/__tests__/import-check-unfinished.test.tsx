/**
 * Smart Import marks the rows that the ledger has already. While that check
 * ran, and after it had failed, no row was marked and Import booked them all
 * a second time without a word (w31-routine/782). The real container, parser,
 * check, submit hook and router run here on a stand-in ledger, whose journal
 * answers when a test says so; no model is asked.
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
import { pressBack, renderAfterJournal } from "@/test/render-after-journal";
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

/** What the journal API gives in one page. */
const PAGE = 1000;
const FILE = [
  ["2026-08-01", "Cafe", "-4.50"],
  ["2026-08-10", "Market", "-45.67"],
  ["2026-08-20", "Bus", "-2.75"],
] as const;
const booked = (date: string, number: string, nth = 0) => ({
  directive_type: "Transaction",
  date,
  entry_hash: `${date}|${number}|${nth}`,
  flag: "*",
  payee: "",
  narration: "",
  tags: [],
  links: [],
  postings: [{ account: "Assets:Bank", units: { number, currency: "USD" } }],
});
/** The ledger after the file was imported once, newest first. */
const IMPORTED = FILE.map(([date, , amount]) => booked(date, amount)).reverse();
/** The same with a busy 10 August, on which the first page ends. */
const BUSY = [
  IMPORTED[0],
  ...Array.from({ length: PAGE }, (_, nth) =>
    booked("2026-08-10", `-${nth + 1}.01`, nth),
  ),
  IMPORTED[1],
  IMPORTED[2],
];

const OPEN = ["Assets:Bank", "Expenses:Food", "Expenses:Mine"].map(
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

type Read = { offset: number; answer: () => void; fail: () => void };
let ledger: ReturnType<typeof booked>[];
/** Every page the journal was asked for, and those without an answer yet. */
let asked: number[];
let waiting: Read[];
/** The dates of the rows in each import. */
let imports: string[][];
let refusesImports: boolean;
/** Entries at the end that the journal counts and does not give. */
let missing: number;
let client: ApolloClient;

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  ledger = IMPORTED;
  asked = [];
  waiting = [];
  imports = [];
  refusesImports = false;
  missing = 0;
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
          if (operationName === "BulkEntries") {
            imports.push(
              variables.entries.map(
                (entry: { transaction: { date: string } }) =>
                  entry.transaction.date,
              ),
            );
            send({
              bulkEntries: {
                __typename: "MutationResponse",
                success: !refusesImports,
                message: refusesImports ? "The ledger says no" : "",
              },
            });
          } else if (operationName === "GetLedgerJournal") {
            const { offset } = variables.query;
            asked.push(offset);
            waiting.push({
              offset,
              answer: () =>
                send({
                  getLedgerJournal: {
                    __typename: "JournalResponse",
                    total: ledger.length,
                    data: ledger
                      .slice(0, ledger.length - missing)
                      .slice(offset, offset + PAGE),
                    is_empty: ledger.length === 0,
                  },
                }),
              fail: () => {
                observer.next({
                  data: null,
                  errors: [new GraphQLError("The server's words")],
                });
                observer.complete();
              },
            });
          } else send({ getLedgerAccountDirectives: OPEN, getLedger: null });
        }),
    ),
  });
});
afterEach(() => {
  client.stop();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Answers the page of the journal that waits for it. */
const journal = async (how: "answers" | "fails") => {
  await waitFor(() => expect(waiting).not.toHaveLength(0));
  await act(async () => {
    const read = waiting.shift()!;
    if (how === "answers") read.answer();
    else read.fail();
    await flush();
  });
};
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const press = async (name: string | RegExp) => {
  const pressed = button(name);
  pressed.focus();
  await act(async () => fireEvent.click(pressed));
};
const pressImport = () => press(/^Import \d+ Transaction/);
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
const question = () => screen.queryByText(/may already be in your ledger$/);
const notice = () => question()!.closest<HTMLElement>('[role="alert"]')!;
const flagged = () => screen.getByText(/already in the ledger and w/);
/** An import takes at least two seconds. */
const onSuccess = async () => {
  await pass(2_500);
  await screen.findByRole("heading", { name: "Import Successful!" });
};

/** Uploads the file and says where its rows go. The check begins. */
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
}

describe("Import while the check for doubles runs", () => {
  it("waits for it, and leaves out what the ledger has", async () => {
    await configure();
    await pressImport();
    expect(button("Importing...")).toBeDisabled();
    await journal("answers");

    expect(marks()).toEqual(["booked", "booked", "booked"]);
    expect(selected()).toEqual([]);
    expect(flagged()).toHaveFocus();
    expect(question()).toBeNull();
    expect(imports).toEqual([]);
  });

  it("lets the user see it when some of the rows are there", async () => {
    ledger = [IMPORTED[1]];
    await configure();
    await pressImport();
    await journal("answers");
    expect(selected()).toEqual([1, 3]);
    expect(imports).toEqual([]);

    await pressImport();
    await onSuccess();
    expect(imports).toEqual([["2026-08-01", "2026-08-20"]]);
  });

  it("goes on by itself when the ledger has none of them", async () => {
    ledger = [];
    await configure();
    await pressImport();
    await journal("answers");
    await onSuccess();
    expect(imports).toEqual([FILE.map(([date]) => date)]);
  });

  it("asks after some seconds, and can import all the same", async () => {
    await configure();
    choose(TARGET, "Expenses:Mine", 1);
    fireEvent.click(row(3));
    await pressImport();
    await pass(7_000);
    expect(question()).toBeNull();
    await pass(1_500);

    expect(notice()).toHaveTextContent(
      "2 selected transactions may already be in your ledger" +
        "Your ledger could not be checked. Try again in a moment. If you import anyway, whatever is in your ledger already will count twice.",
    );
    expect(notice()).toHaveFocus();
    expect(marks()).toEqual(["not checked", "not checked", "not checked"]);
    expect(selected()).toEqual([1, 2]);
    expect(screen.getAllByLabelText(TARGET)[1]).toHaveValue("Expenses:Mine");
    expect(imports).toEqual([]);

    await press("Import anyway");
    await onSuccess();
    expect(imports).toEqual([["2026-08-01", "2026-08-10"]]);
  });

  it("still marks the rows when the answer comes later", async () => {
    await configure();
    await pressImport();
    await pass(8_500);
    expect(notice()).toHaveFocus();
    await journal("answers");

    expect(question()).toBeNull();
    expect(marks()).toEqual(["booked", "booked", "booked"]);
    expect(selected()).toEqual([]);
    expect(flagged()).toHaveFocus();
    expect(asked).toEqual([0]);
  });

  it("waits on for a slow page, and asks for one again that got lost", async () => {
    await configure();
    await pressImport();
    await pass(8_500);
    await press("Try Again");
    await pass(8_500);
    expect(asked).toEqual([0]);

    await pass(15_000);
    await press("Try Again");
    await waitFor(() => expect(asked).toEqual([0, 0]));
    waiting.shift();
    await journal("answers");
    expect(marks()).toEqual(["booked", "booked", "booked"]);
  });

  it.each([
    ["sends nothing once the page is left", "Discard", []],
    ["sends it once after Keep editing", "Keep editing", [3]],
  ])("%s", async (_, answer, sent) => {
    ledger = [];
    await configure();
    await pressImport();
    pressBack();
    await screen.findByRole("button", { name: answer });
    await journal("answers");
    expect(imports).toEqual([]);

    await press(answer);
    await (sent.length > 0
      ? onSuccess()
      : screen.findByRole("heading", { name: "Journal" }));
    await pass(10_000);
    expect(imports.map((dates) => dates.length)).toEqual(sent);
  });
});

describe("a check that failed", () => {
  it("says so, marks no row as booked, and goes on with Try Again", async () => {
    await configure();
    await journal("fails");
    expect(marks()).toEqual(["not checked", "not checked", "not checked"]);
    expect(selected()).toEqual([1, 2, 3]);
    expect(question()).toHaveTextContent(/^3 selected/);

    await press("Try Again");
    expect(button("Try Again")).toBeDisabled();
    await journal("fails");
    expect(button("Try Again")).toBeEnabled();
    expect(button("Try Again")).toHaveFocus();

    await press("Try Again");
    await journal("answers");
    expect(question()).toBeNull();
    expect(marks()).toEqual(["booked", "booked", "booked"]);
    expect(flagged()).toHaveFocus();
  });

  it("is tried again by Import, which asks as long as it fails", async () => {
    ledger = [];
    await configure();
    await journal("fails");
    await pressImport();
    await journal("fails");
    expect(notice()).toHaveFocus();
    expect(imports).toEqual([]);

    await pressImport();
    await journal("answers");
    await onSuccess();
    expect(imports).toHaveLength(1);
  });

  it("asks again after an Import anyway that a field refused", async () => {
    await configure();
    choose(TARGET, "", 0);
    await journal("fails");
    await press("Import anyway");
    await act(flush);
    choose(TARGET, "Expenses:Food", 0);

    await pressImport();
    await journal("fails");
    expect(imports).toEqual([]);
    await press("Import anyway");
    await onSuccess();
    expect(imports).toHaveLength(1);
  });

  it("keeps the question after an import that the ledger refused", async () => {
    refusesImports = true;
    await configure();
    await journal("fails");
    await press("Import anyway");
    await pass(2_500);
    expect(screen.getByText("The ledger says no")).toBeVisible();
    expect(question()).toBeVisible();
    expect(selected()).toEqual([1, 2, 3]);
  });
});

describe("a later page that fails", () => {
  beforeEach(() => {
    ledger = BUSY;
  });

  it("leaves open only the days that it covers", async () => {
    await configure();
    await journal("answers");
    await journal("fails");
    // The first page ends on 10 August, so that day is not read to its end.
    expect(marks()).toEqual(["not checked", "not checked", "booked"]);
    expect(selected()).toEqual([1, 2]);
    expect(question()).toHaveTextContent(/^2 selected/);

    // The user wants the bus ride all the same, and chose another account.
    fireEvent.click(row(3));
    choose(TARGET, "Expenses:Mine", 2);
    await press("Try Again");
    await journal("answers");
    expect(asked).toEqual([0, 1000, 1000]);
    expect(marks()).toEqual(["booked", "booked", "booked"]);
    expect(selected()).toEqual([3]);
    expect(screen.getAllByLabelText(TARGET)[2]).toHaveValue("Expenses:Mine");
  });

  it("asks when the journal ends before the number of entries it gave", async () => {
    await configure();
    await journal("answers");
    missing = ledger.length - PAGE;
    await journal("answers");
    expect(asked).toEqual([0, 1000]);
    expect(marks()).toEqual(["not checked", "not checked", "booked"]);
    expect(question()).toBeVisible();
  });

  it("does not hold up the rows of the days that were read", async () => {
    ledger = BUSY.slice(1);
    await configure();
    await journal("answers");
    await journal("fails");
    fireEvent.click(row(1));
    fireEvent.click(row(2));
    expect(question()).toBeNull();

    await pressImport();
    await waitFor(() => expect(imports).toEqual([["2026-08-20"]]));
    expect(asked).toEqual([0, 1000]);
  });
});

describe("a check that is made again", () => {
  /** As after a write of this page, or Refresh. */
  const refresh = () =>
    act(async () => {
      void client.refetchQueries({ include: "active" }).catch(() => {});
      await flush();
    });

  it.each(["answers", "fails"] as const)(
    "keeps its marks and the user's choices meanwhile, and when it %s",
    async (how) => {
      await configure();
      await journal("answers");
      fireEvent.click(row(1));
      await refresh();
      const before = ["booked", "booked", "booked"];
      expect(marks()).toEqual(before);
      expect(selected()).toEqual([1]);

      await journal(how);
      expect(marks()).toEqual(before);
      expect(selected()).toEqual([1]);
      expect(question()).toBeNull();
    },
  );

  it("keeps them too between the pages of a busy account", async () => {
    ledger = BUSY;
    await configure();
    await journal("answers");
    await journal("answers");
    fireEvent.click(row(1));
    await refresh();
    await journal("answers");
    expect(marks()).toEqual(["booked", "booked", "booked"]);
    expect(selected()).toEqual([1]);

    // Import does not wait for the rest of it.
    await pressImport();
    await waitFor(() => expect(imports).toEqual([["2026-08-01"]]));
  });

  it("marks what was booked since", async () => {
    ledger = [];
    await configure();
    await journal("answers");
    expect(selected()).toEqual([1, 2, 3]);
    ledger = [IMPORTED[2]];
    await refresh();
    await journal("answers");
    expect(marks()).toEqual(["booked", "", ""]);
    expect(selected()).toEqual([2, 3]);
  });
});
