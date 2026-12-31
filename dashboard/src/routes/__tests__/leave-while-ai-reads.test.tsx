/**
 * AI reads a receipt in up to 30 seconds and a statement in minutes. Leaving
 * the page meanwhile threw the result away without a word, and another try
 * spends AI tokens again (w31-routine/725). The real pages, hooks, session link
 * and router run here on a stand-in server; no file leaves the test and no
 * model is asked.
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
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authErrorLink } from "@/common/apollo/links/auth-error-link";
import { MAIN_CONTENT_ID } from "@/common/lib/main-content";
import ImportPage from "@/features/importer/pages/import-page";
import ReceiptPage from "@/features/receipt/pages/receipt-page";
import {
  pressBack,
  reloadIsWarned,
  renderAfterJournal,
} from "@/test/render-after-journal";

const { hardNavigate } = vi.hoisted(() => ({ hardNavigate: vi.fn() }));
vi.mock("@/common/lib/navigation/hard-navigate", () => ({ hardNavigate }));
vi.mock("@/common/apollo/client", () => ({ getClient: vi.fn() }));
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
  AccountCombobox: () => null,
  CurrencyCombobox: () => null,
}));

type Answer = { data: object | null; errors?: GraphQLError[] } | Error;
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
const UPLOADED: Answer = {
  data: {
    generateTempAssetUploadUrl: {
      __typename: "TempAssetUploadUrl",
      uploadUrl: "https://storage.test/put",
      objectKey: "temp/file-1",
      expiresIn: 60,
    },
  },
};
const PROBE = gql`
  query Probe {
    probe
  }
`;

/** The requests that wait for their answer. */
let waiting: { name: string; answer: (value: Answer) => void }[];
let asked: string[];
let client: ApolloClient;
let router: Awaited<ReturnType<typeof renderAfterJournal>>;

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
            if (value instanceof Error) return observer.error(value);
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
  hardNavigate.mockReset();
});

const answer = async (name: string, value: Answer) => {
  await waitFor(() => expect(waiting.map((w) => w.name)).toContain(name));
  await act(async () => {
    const [request] = waiting.splice(
      waiting.findIndex((w) => w.name === name),
      1,
    );
    request.answer(value);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};
const press = (name: string) =>
  act(async () => fireEvent.click(screen.getByRole("button", { name })));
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
        // Reading it here spends nothing, and neither does the offer.
        expect(reloadIsWarned()).toBe(false);
        await press("Parse with AI (uses AI tokens)");
      },
    },
  ],
])("Leaving while AI reads %s", (_, kind) => {
  const path = `/ledger/alice/books/${kind.page}`;
  const open = async () => {
    router = await renderAfterJournal(
      {
        path: `/ledger/$ledgerOwner/$ledgerName/${kind.page}`,
        component: () => (
          <main id={MAIN_CONTENT_ID} tabIndex={-1}>
            <kind.component />
          </main>
        ),
      },
      path,
      (page) => <ApolloProvider client={client}>{page}</ApolloProvider>,
    );
    expect(reloadIsWarned()).toBe(false);
    await kind.start();
  };
  const openAndUpload = async () => {
    await open();
    await answer("GenerateTempAssetUploadUrl", UPLOADED);
    await waitFor(() => expect(asked).toContain(kind.reads));
  };
  const question = () =>
    screen.findByRole("dialog", {
      name: "Leave while AI is reading your file?",
    });
  const onJournal = () => screen.findByRole("heading", { name: "Journal" });
  const stay = async () => {
    await press("Stay");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(window.location.pathname).toBe(path);
  };

  it("asks, and Stay brings the result", async () => {
    await openAndUpload();
    expect(reloadIsWarned()).toBe(true);
    pressBack();
    expect(await question()).toHaveAccessibleDescription(
      /the result is lost.*uses AI tokens again/,
    );
    await stay();

    await answer(kind.reads, kind.result);
    expect(await kind.shown()).toBeInTheDocument();
    expect(asked.filter((name) => name === kind.reads)).toHaveLength(1);
  });

  it("asks during the upload too, and Leave leaves", async () => {
    await open();
    expect(reloadIsWarned()).toBe(true);
    pressBack();
    await question();
    await press("Leave page");
    expect(await onJournal()).toBeInTheDocument();
    expect(reloadIsWarned()).toBe(false);
  });

  it("still takes the answer when the reading ends behind the question", async () => {
    await openAndUpload();
    pressBack();
    await question();
    await answer(kind.reads, kind.result);
    await stay();
    expect(await kind.shown()).toBeInTheDocument();
    expect(document.body).not.toHaveFocus();
  });

  it("asks once, also when the reading ends behind the question", async () => {
    await openAndUpload();
    pressBack();
    await question();
    await answer(kind.reads, kind.result);
    await press("Leave page");
    expect(await onJournal()).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each([
    ["the upload", "GenerateTempAssetUploadUrl"],
    ["the reading", kind.reads],
  ])("does not ask once %s was refused", async (_what, name) => {
    await (name === kind.reads ? openAndUpload() : open());
    expect(reloadIsWarned()).toBe(true);
    await answer(name, refused("INTERNAL_SERVER_ERROR"));

    await screen.findByRole("button", { name: /^(Try Again|Upload)/ });
    expect(reloadIsWarned()).toBe(false);
    expect(hardNavigate).not.toHaveBeenCalled();
    pressBack();
    expect(await onJournal()).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each([
    ["the upload", "GenerateTempAssetUploadUrl"],
    ["the reading", kind.reads],
  ])(
    "goes to sign in, without asking, when %s was refused because the session has ended",
    async (_what, name) => {
      let warned: boolean | undefined;
      hardNavigate.mockImplementation(() => (warned = reloadIsWarned()));
      await (name === kind.reads ? openAndUpload() : open());
      await answer(name, refused("UNAUTHENTICATED"));

      await waitFor(() =>
        expect(hardNavigate.mock.calls).toEqual([
          [`/auth/login?next=${encodeURIComponent(path)}`],
        ]),
      );
      expect(warned).toBe(false);
    },
  );

  it("keeps the reading when another request finds the session ended", async () => {
    await openAndUpload();
    const other = client.query({ query: PROBE }).catch(() => {});
    await answer("Probe", refused("UNAUTHENTICATED"));
    await other;
    expect(screen.getByRole("alert")).toHaveTextContent(/signed out/);

    await answer(kind.reads, kind.result);
    expect(await kind.shown()).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(/signed out/);
    expect(hardNavigate).not.toHaveBeenCalled();
    expect(router.state.location.pathname).toBe(path);
  });
});
