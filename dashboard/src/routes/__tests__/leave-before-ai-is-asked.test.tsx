/**
 * A file is uploaded first, and the request to read it follows. That request
 * spends AI tokens, and went out also when the user had left during the upload.
 * AI Fill was lost without a question (w31-routine/737). The real pages, hooks,
 * session link and router run here on a stand-in server, which counts the
 * requests; no file leaves the test and no model is asked.
 */
import {
  ApolloClient,
  ApolloLink,
  gql,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { GraphQLError } from "graphql";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authErrorLink } from "@/common/apollo/links/auth-error-link";
import { MAIN_CONTENT_ID } from "@/common/lib/main-content";
import ImportPage from "@/features/importer/pages/import-page";
import { AI_CATEGORIZATION_BATCH_SIZE } from "@/features/importer/utils/categorize-in-batches";
import ReceiptPage from "@/features/receipt/pages/receipt-page";
import {
  pressBack,
  reloadIsWarned,
  renderAfterJournal,
} from "@/test/render-after-journal";

const { hardNavigate } = vi.hoisted(() => ({ hardNavigate: vi.fn() }));
vi.mock("@/common/lib/navigation/hard-navigate", () => ({ hardNavigate }));
vi.mock("@/common/apollo/client", () => ({ getClient: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/common/components/ai-cfo-upgrade-panel", () => ({
  AiCfoUpgradePanel: () => null,
}));
vi.mock("@/common/hooks/use-user-limits", () => ({
  useUserLimits: () => ({}),
}));
vi.mock("@/common/hooks/use-hides-billing", () => ({
  useHidesBilling: () => true,
}));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ canWrite: true }),
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ primaryCurrency: "USD", ledgerData: { options: {} } }),
}));
vi.mock("@/common/components/ledger-comboboxes", () => ({
  AccountCombobox: (props: {
    placeholder?: string;
    value: string;
    onValueChange: (value: string) => void;
  }) => (
    <input
      aria-label={props.placeholder ?? "account"}
      value={props.value}
      onChange={(event) => props.onValueChange(event.target.value)}
    />
  ),
  CurrencyCombobox: () => null,
}));
// More rows than one request takes are parsed and sent, and two of them shown:
// a full page of 100 brought those tests near the time limit in CI.
vi.mock("@/features/importer/lib/row-pages", async (original) => ({
  ...(await original<object>()),
  ROWS_PER_PAGE: 2,
}));

type Answer = { data: object | null; errors?: GraphQLError[] };
const refused = (code: string): Answer => ({
  data: null,
  errors: [new GraphQLError("The server's words", { extensions: { code } })],
});
const ROW = {
  date: "2026-08-01",
  payee: "Corner Cafe",
  description: "Coffee",
  amount: -12.5,
};
const UPLOAD = "GenerateTempAssetUploadUrl";
const AI_FILL = "SuggestTransactionCategories";
const PROBE = gql`
  query Probe {
    probe
  }
`;

/** The requests that wait for their answer. */
let waiting: { name: string; answer: (value: Answer) => void }[];
let asked: string[];
let client: ApolloClient;
const times = (name: string) => asked.filter((each) => each === name).length;

beforeEach(() => {
  waiting = [];
  asked = [];
  const server = new ApolloLink(
    ({ operationName }) =>
      new Observable((observer) => {
        asked.push(operationName!);
        waiting.push({
          name: operationName!,
          answer: (value) => {
            observer.next(value);
            observer.complete();
          },
        });
      }),
  );
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: ApolloLink.from([authErrorLink, server]),
  });
  vi.stubGlobal("fetch", async () => new Response(null));
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  client.stop();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.mocked(toast.success).mockReset();
  vi.mocked(toast.error).mockReset();
  hardNavigate.mockReset();
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
/** Answers a request that waits, also one whose page has gone. */
const reply = async (name: string, value: Answer) => {
  const index = waiting.findIndex((each) => each.name === name);
  expect(index).not.toBe(-1);
  waiting.splice(index, 1)[0].answer(value);
  await settle();
};
const answer = async (name: string, value: Answer) => {
  await waitFor(() => expect(waiting.map((w) => w.name)).toContain(name));
  await act(() => reply(name, value));
};
const uploaded: Answer = {
  data: {
    generateTempAssetUploadUrl: {
      __typename: "TempAssetUploadUrl",
      uploadUrl: "https://storage.test/put",
      objectKey: "temp/file-1",
      expiresIn: 60,
    },
  },
};
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const press = (name: string | RegExp) =>
  act(async () => fireEvent.click(button(name)));
const choose = async (file: File) => {
  await waitFor(() =>
    expect(document.querySelector('input[type="file"]')).toBeEnabled(),
  );
  await act(async () =>
    fireEvent.change(document.querySelector('input[type="file"]')!, {
      target: { files: [file] },
    }),
  );
};
const open = async (page: string, Page: () => React.ReactNode) => {
  const router = await renderAfterJournal(
    {
      path: `/ledger/$ledgerOwner/$ledgerName/${page}`,
      component: () => (
        <main id={MAIN_CONTENT_ID} tabIndex={-1}>
          <Page />
        </main>
      ),
    },
    `/ledger/alice/books/${page}`,
    (shown) => <ApolloProvider client={client}>{shown}</ApolloProvider>,
  );
  return router;
};
const question = () =>
  screen.findByRole("dialog", {
    name: "Leave while AI is working?",
  });
const back = async () => {
  pressBack();
  await question();
};
const stay = async () => {
  await press("Stay");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
};
const onJournal = () => screen.findByRole("heading", { name: "Journal" });

const RECEIPT = {
  page: "receipt",
  component: ReceiptPage,
  start: () => choose(new File(["png"], "receipt.png")),
  reads: "ParseReceipt",
  result: {
    data: {
      parseReceipt: {
        ...ROW,
        __typename: "ReceiptParseResult",
        currency: "USD",
        sourceAccount: "Assets:Checking",
        targetAccount: "Expenses:Coffee",
      },
    },
  },
  /** What the page shows once the file is read. */
  shown: () => screen.findByRole("button", { name: "Record Transaction" }),
};
const STATEMENT = {
  page: "import",
  component: ImportPage,
  start: () => choose(new File(["%PDF"], "statement.pdf")),
  reads: "ParseFile",
  result: {
    data: {
      parseFile: {
        __typename: "FileParseResult",
        rows: [{ ...ROW, __typename: "ParsedRow" }],
      },
    },
  },
  shown: () => screen.findByRole("button", { name: "Continue to Configure" }),
};

describe.each([
  ["a receipt", RECEIPT],
  ["a statement", STATEMENT],
  [
    "a CSV that only AI can read",
    {
      ...STATEMENT,
      start: async () => {
        await choose(new File(["nothing, known\nx\n"], "bank.csv"));
        await screen.findByText(/uses AI tokens/);
        await press("Parse with AI (uses AI tokens)");
      },
    },
  ],
])("Leaving during the upload of %s", (_, kind) => {
  const start = async () => {
    const router = await open(kind.page, kind.component);
    await kind.start();
    await waitFor(() => expect(asked).toContain(UPLOAD));
    return router;
  };

  it("does not send the file to AI once the page was left", async () => {
    await start();
    await back();
    await press("Leave page");
    await onJournal();
    await answer(UPLOAD, uploaded);
    expect(times(kind.reads)).toBe(0);
  });

  it("does not either when the upload ends while the next page is loading", async () => {
    const router = await start();
    let load = () => {};
    const files =
      router.routesByPath[
        "/ledger/$ledgerOwner/$ledgerName/files/tree/$branch/$"
      ];
    files.options.loader = () =>
      new Promise<void>((resolve) => (load = resolve));
    act(
      () =>
        void router.navigate({
          to: "/ledger/alice/books/files/tree/main/" as "/",
        }),
    );
    await question();
    await press("Leave page");
    await answer(UPLOAD, uploaded);
    expect(times(kind.reads)).toBe(0);
    // Still here, and ready for another file.
    await waitFor(() =>
      expect(document.querySelector('input[type="file"]')).toBeEnabled(),
    );
    expect(reloadIsWarned()).toBe(false);

    await act(async () => load());
    expect(
      await screen.findByRole("heading", { name: "Files" }),
    ).toBeInTheDocument();
    expect(times(kind.reads)).toBe(0);
  });

  it("does not either when the page was left without its question", async () => {
    const router = await start();
    // As a dialog in front does, which has asked or saved by itself.
    await act(() =>
      router.navigate({
        to: "/ledger/alice/books/journal" as "/",
        ignoreBlocker: true,
      }),
    );
    await onJournal();
    await answer(UPLOAD, uploaded);
    expect(times(kind.reads)).toBe(0);
  });

  it("waits for the answer when the upload ends behind the question, and Leave page sends nothing", async () => {
    await start();
    await back();
    await answer(UPLOAD, uploaded);
    expect(times(kind.reads)).toBe(0);
    await press("Leave page");
    await onJournal();
    expect(times(kind.reads)).toBe(0);
    expect(reloadIsWarned()).toBe(false);
  });

  it.each([
    ["before", ["stay", "upload"]],
    ["behind", ["upload", "stay"]],
  ])(
    "sends it once after Stay, when the question was answered %s the end of the upload",
    async (_when, steps) => {
      await start();
      await back();
      // A second Back asks the same question, not another one.
      pressBack();
      for (const step of steps) {
        await (step === "stay" ? stay() : answer(UPLOAD, uploaded));
      }
      await waitFor(() => expect(times(kind.reads)).toBe(1));
      await answer(kind.reads, kind.result);
      expect(await kind.shown()).toBeInTheDocument();
      expect(times(kind.reads)).toBe(1);
      expect(times(UPLOAD)).toBe(1);
    },
  );

  it("goes by the last answer when it asks twice", async () => {
    await start();
    await back();
    await stay();
    await back();
    await answer(UPLOAD, uploaded);
    expect(times(kind.reads)).toBe(0);
    await press("Leave page");
    await onJournal();
    expect(times(kind.reads)).toBe(0);
  });

  it("reads the next file after an earlier upload was left", async () => {
    const router = await start();
    await back();
    await press("Leave page");
    await onJournal();
    await answer(UPLOAD, uploaded);

    await act(() =>
      router.navigate({ to: `/ledger/alice/books/${kind.page}` as "/" }),
    );
    await kind.start();
    await answer(UPLOAD, uploaded);
    await waitFor(() => expect(times(kind.reads)).toBe(1));
    await answer(kind.reads, kind.result);
    expect(await kind.shown()).toBeInTheDocument();
  });
});

describe("Leaving while AI Fill is running", () => {
  const categories = (confidence: number, rows = [0, 1]): Answer => ({
    data: {
      suggestTransactionCategories: rows.map((rowIndex) => ({
        __typename: "TransactionCategorySuggestion",
        rowIndex,
        targetAccount: "Expenses:Food",
        confidence,
        reasoning: null,
        source: "ai",
      })),
    },
  });
  const configure = async (rowCount = 2) => {
    const router = await open("import", ImportPage);
    const rows = Array.from(
      { length: rowCount },
      (_, index) => `2026-08-01,Cafe ${index},Coffee,-${index + 1}.50`,
    );
    await choose(
      new File(
        [["Date,Payee,Description,Amount", ...rows, ""].join("\n")],
        "bank.csv",
      ),
    );
    await screen.findByRole("button", { name: "Continue to Configure" });
    await press("Continue to Configure");
    // An untouched CSV leaves at once.
    expect(reloadIsWarned()).toBe(false);
    return router;
  };
  const fill = async () => {
    await press("AI Fill");
    await waitFor(() => expect(times(AI_FILL)).toBe(1));
  };
  const targets = () =>
    screen
      .getAllByLabelText("Select account...")
      .map((input) => (input as HTMLInputElement).value);

  it("asks, and Stay brings the suggestions", async () => {
    await configure();
    await fill();
    expect(reloadIsWarned()).toBe(true);
    await back();
    expect(screen.getByRole("dialog")).toHaveAccessibleDescription(
      /the result is lost.*uses AI tokens again/,
    );
    await stay();
    expect(window.location.pathname).toBe("/ledger/alice/books/import");

    await answer(AI_FILL, categories(0.9));
    expect(targets()).toEqual(["Expenses:Food", "Expenses:Food"]);
    expect(times(AI_FILL)).toBe(1);
  });

  it("gives the focus back to the page after Stay", async () => {
    await configure();
    // Its button is off while AI Fill runs, and cannot take it.
    button("AI Fill").focus();
    await fill();
    await back();
    await stay();
    await waitFor(() => expect(screen.getByRole("main")).toHaveFocus());
  });

  it("leaves with Leave page, and says nothing afterwards", async () => {
    await configure();
    await fill();
    await back();
    await press("Leave page");
    await onJournal();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(reloadIsWarned()).toBe(false);
    await answer(AI_FILL, categories(0.9));
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("asks once, also when the suggestions arrive behind the question", async () => {
    await configure();
    await fill();
    await back();
    await answer(AI_FILL, categories(0.9));
    await press("Leave page");
    await onJournal();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each([
    ["filled nothing", categories(0.1)],
    ["was refused", refused("INTERNAL_SERVER_ERROR")],
  ])("leaves at once when it %s", async (_what, value) => {
    await configure();
    await fill();
    await answer(AI_FILL, value);
    expect(reloadIsWarned()).toBe(false);
    pressBack();
    await onJournal();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("asks about the choices once the suggestions are there", async () => {
    await configure();
    await fill();
    await answer(AI_FILL, categories(0.9));
    pressBack();
    expect(
      await screen.findByRole("dialog", { name: "Discard what you typed?" }),
    ).toBeVisible();
  });

  it("asks one question when the user has made choices too", async () => {
    await configure();
    fireEvent.change(screen.getByLabelText("Select source account..."), {
      target: { value: "Assets:Checking" },
    });
    await fill();
    await back();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    await press("Leave page");
    await onJournal();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("holds the page without a question while the import is written", async () => {
    await configure();
    for (const input of [
      screen.getByLabelText("Select source account..."),
      ...screen.getAllByLabelText("Select account..."),
    ]) {
      fireEvent.change(input, { target: { value: "Assets:Checking" } });
    }
    await fill();
    await press(/^Import \d/);
    // The import waits for the check for doubles (w31-routine/782).
    await answer("GetLedgerJournal", {
      data: {
        getLedgerJournal: {
          __typename: "JournalResponse",
          total: 0,
          data: [],
          is_empty: true,
        },
      },
    });
    await waitFor(() => expect(times("BulkEntries")).toBe(1));
    const go = vi.spyOn(window.history, "go");
    pressBack();
    await waitFor(() => expect(go).toHaveBeenCalledWith(1));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("goes to sign in when AI Fill was refused because the session has ended", async () => {
    await configure();
    await fill();
    await answer(AI_FILL, refused("UNAUTHENTICATED"));
    await waitFor(() => expect(hardNavigate).toHaveBeenCalledOnce());
  });

  it("keeps the choices then, and says once that the session has ended", async () => {
    await configure();
    fireEvent.change(screen.getByLabelText("Select source account..."), {
      target: { value: "Assets:Checking" },
    });
    await fill();
    const other = client.query({ query: PROBE }).catch(() => {});
    await answer("Probe", refused("UNAUTHENTICATED"));
    await other;
    expect(screen.getAllByText(/signed out/)).toHaveLength(1);

    await answer(AI_FILL, refused("UNAUTHENTICATED"));
    expect(screen.getAllByText(/signed out/)).toHaveLength(1);
    expect(hardNavigate).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Select source account...")).toHaveValue(
      "Assets:Checking",
    );
  });

  describe("with more rows than one request takes", () => {
    const first = Array.from(
      { length: AI_CATEGORIZATION_BATCH_SIZE },
      (_, index) => index,
    );

    it("sends the next request only after Stay", async () => {
      await configure(AI_CATEGORIZATION_BATCH_SIZE + 1);
      await fill();
      await back();
      await answer(AI_FILL, categories(0.9, first));
      expect(times(AI_FILL)).toBe(1);
      expect(reloadIsWarned()).toBe(true);
      await stay();
      await waitFor(() => expect(times(AI_FILL)).toBe(2));
      await answer(AI_FILL, categories(0.9, [AI_CATEGORIZATION_BATCH_SIZE]));
      await waitFor(() => expect(toast.success).toHaveBeenCalledOnce());
      expect(times(AI_FILL)).toBe(2);
    });

    it("sends none after Leave page", async () => {
      await configure(AI_CATEGORIZATION_BATCH_SIZE + 1);
      await fill();
      await back();
      await answer(AI_FILL, categories(0.9, first));
      await press("Leave page");
      await onJournal();
      expect(times(AI_FILL)).toBe(1);
      expect(toast.error).not.toHaveBeenCalled();
    });
  });
});
