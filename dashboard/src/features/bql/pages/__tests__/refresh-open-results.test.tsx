import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GraphQLError } from "graphql";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authErrorLink } from "@/common/apollo/links/auth-error-link";
import { repeatRefusedReads } from "@/common/apollo/refused-reads";
import { LedgerOutOfDateIndicator } from "@/common/components/ledger-layout/ledger-out-of-date-indicator";
import { RefreshFailedPrintNotice } from "@/common/components/refresh-failed-print-notice";
import { Toaster } from "@/common/components/ui/sonner";
import { TooltipProvider } from "@/common/components/ui/tooltip";
import { useLedgerWriteRefresh } from "@/common/hooks/use-apollo-cache";
import { clearDraftSignInRequirement } from "@/common/lib/auth/draft-session";
import { GetLatestLedgerCommitDocument } from "@/graphql/definitions";
import en from "@/i18n/locales/en";
import LedgerQueryPage from "../index";

/**
 * w31-routine/743. After a Refresh the open results went on showing the old
 * answer, with nothing said. The page, its cards, the header's Refresh, the
 * Apollo cache and the toaster are real; the editor is a text field.
 */

const { downloadBlob, navigate, stored } = vi.hoisted(() => ({
  downloadBlob: vi.fn(),
  navigate: vi.fn(),
  stored: { history: [] as string[] },
}));
vi.mock("@/common/lib/export/download-blob", () => ({ downloadBlob }));
vi.mock("@tanstack/react-router", () => ({
  useBlocker: () => ({ status: "idle" }),
  useParams: () => ({ ledgerOwner: "demo", ledgerName: "books" }),
  useSearch: () => ({}),
  useNavigate: () => navigate,
  ClientOnly: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ ledgerName: "books" }),
}));
vi.mock("@/common/hooks/use-root-context", () => ({
  useRootContext: () => ({ userProfile: null }),
}));
vi.mock("@/common/hooks/use-local-storage-state", () => ({
  useLocalStorageState: () => {
    const [state, setState] = useState(stored.history);
    return [state, setState, vi.fn()];
  },
}));
vi.mock("@/common/analytics", () => ({ track: vi.fn() }));
vi.mock("@/common/components/related-links", () => ({
  RelatedLinks: () => null,
}));
vi.mock("@/common/components/monaco-editor", () => ({
  MonacoEditor: ({
    value,
    onChange,
  }: {
    value: string;
    onChange: (value: string) => void;
  }) => (
    <textarea
      aria-label="editor"
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));

/** What each query asks, and one that no reader has run. */
const [A, B, CLOSED, UNREAD, REFUSED, NOTHING] = [
  "SELECT 'a', number",
  "SELECT 'b', number",
  "SELECT 'closed', number",
  "SELECT 'unread', number",
  "SELECT 'refused', number",
  "SELECT 'nothing', number",
];
const code = (name: string) =>
  new GraphQLError(name, { extensions: { code: name } });

const server = {
  sha: "one",
  cash: "4100.00",
  down: false,
  /** Each query that the ledger now refuses, and how. */
  refuses: {} as Record<string, string>,
  /** The queries that wait for an answer, while it is set. Each has read the
   * ledger as it was when it was asked. */
  held: undefined as (() => void)[] | undefined,
  asked: [] as string[],
};
/** The queries sent since the last look. */
const asked = () => server.asked.splice(0).sort();

const link = new ApolloLink(
  ({ operationName, variables }) =>
    new Observable((observer) => {
      if (operationName === "GetLatestLedgerCommit") {
        const { sha } = server;
        const commit = { sha, message: "", created: "2026-12-31T00:00:00Z" };
        observer.next({ data: { getLatestLedgerCommit: commit } });
        observer.complete();
        return;
      }
      const query = String(variables.query);
      server.asked.push(query);
      const { cash, down, refuses } = server;
      const respond = () => {
        if (down) return observer.error(new TypeError("Failed to fetch"));
        observer.next(
          refuses[query]
            ? { errors: [code(refuses[query])] }
            : {
                data: {
                  queryShell: {
                    resultType: "table",
                    text: null,
                    table: {
                      types: [{ name: "number", dtype: "Decimal" }],
                      rows: query === NOTHING ? [] : [[cash]],
                    },
                  },
                },
              },
        );
        observer.complete();
      };
      if (server.held) server.held.push(respond);
      else setTimeout(respond, 5);
    }),
);

let client: ApolloClient;
let write: () => void;
function Writer() {
  write = useLedgerWriteRefresh();
  return null;
}
const user = userEvent.setup();
const settle = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 40)));
async function release() {
  const { held = [] } = server;
  server.held = undefined;
  act(() => held.forEach((respond) => respond()));
  await settle();
}

const summaries = () =>
  Array.from(document.querySelectorAll<HTMLElement>("summary"));
const card = (query: string) => {
  const summary = summaries().find((item) => item.textContent === query)!;
  return summary.closest("details")!.parentElement!;
};
const isOpen = (query: string) => card(query).querySelector("details")!.open;
const press = async (query: string) => {
  await user.click(card(query).querySelector("summary")!);
  await settle();
};
const button = (name: string, query?: string) =>
  (query ? within(card(query)) : screen).queryByRole("button", { name });
/** The figure a card holds, if any. */
const figure = (query: string) =>
  within(card(query)).queryByRole("cell", { hidden: true })?.textContent;
const isReading = (query: string) =>
  within(card(query)).queryByRole("img") !== null;
const layout = () =>
  summaries().map(({ textContent }) => [textContent, isOpen(textContent!)]);

const NOTICE = en["reports.export.outOfDateNotice"];
const OLD_FILE = (cash: string) => [
  "number,out_of_date_notice",
  `${cash},${NOTICE}`,
];
/** The lines of a card's CSV. */
async function file(query: string) {
  downloadBlob.mockClear();
  await user.click(button("Download CSV", query)!);
  // jsdom's Blob has no text().
  const text = await new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.readAsText(downloadBlob.mock.calls[0][0] as Blob);
  });
  return text.replace("\uFEFF", "").split("\n");
}
const isPrintedAsOld = () =>
  screen
    .getByText(en["common.printoutOutOfDate"])
    .matches("[data-refresh-failed] *");

/** The page with `open` queries on screen, others from the history closed, and
 * a query typed that was not run. */
async function start(open: string[], ...closed: string[]) {
  stored.history = [...open, ...closed];
  render(
    <ApolloProvider client={client}>
      <TooltipProvider>
        <LedgerOutOfDateIndicator ledgerId="demo/books" />
        <RefreshFailedPrintNotice />
        <Writer />
        <LedgerQueryPage />
        <Toaster />
      </TooltipProvider>
    </ApolloProvider>,
  );
  await settle();
  for (const query of open) if (!isOpen(query)) await press(query);
  fireEvent.change(screen.getByLabelText("editor"), {
    target: { value: "SELECT half typed" },
  });
  navigate.mockClear();
  asked();
}
/** Someone else, or the reader in another tab, changes the ledger. */
async function changeElsewhere(cash: string) {
  server.sha += "+";
  server.cash = cash;
  await act(() =>
    client.refetchQueries({ include: [GetLatestLedgerCommitDocument] }),
  );
  await screen.findByRole("button", { name: en["common.outOfDateRefresh"] });
}
async function refresh() {
  fireEvent.click(button(en["common.outOfDateRefresh"])!);
  await settle();
}

beforeEach(() => {
  Object.assign(server, {
    sha: "one",
    cash: "4100.00",
    down: false,
    refuses: {},
    held: undefined,
    asked: [],
  });
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: ApolloLink.from([authErrorLink, link]),
  });
  // sonner follows the system colour scheme through matchMedia.
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
});
afterEach(async () => {
  act(() => void toast.dismiss());
  await waitFor(() =>
    expect(document.querySelector("[data-sonner-toast]")).toBeNull(),
  );
  cleanup();
  client.stop();
  // The header's Out of date has gone with it.
  await settle();
  vi.unstubAllGlobals();
});

describe("a Refresh of the Query page", () => {
  it("reads what is open again, once, and drops what is closed", async () => {
    await start([A, B, CLOSED], UNREAD);
    await press(CLOSED);
    const before = layout();
    expect(await file(A)).toEqual(["number", "4100.00"]);
    expect(button("Download CSV", CLOSED)).toBeInTheDocument();

    await changeElsewhere("7300.00");
    expect(await file(A)).toEqual(OLD_FILE("4100.00"));
    expect(isPrintedAsOld()).toBe(true);
    await refresh();

    expect(asked()).toEqual([A, B]);
    expect([A, B].map(figure)).toEqual(["7300.00", "7300.00"]);
    expect(await file(A)).toEqual(["number", "7300.00"]);
    expect(isPrintedAsOld()).toBe(false);
    // The page is as the reader left it.
    expect(layout()).toEqual(before);
    expect(screen.getByLabelText("editor")).toHaveValue("SELECT half typed");
    expect(navigate).not.toHaveBeenCalled();

    // The closed one offers no file of the old answer, and is read when opened.
    expect(figure(CLOSED)).toBeUndefined();
    expect(button("Download CSV", CLOSED)).toBeNull();
    await press(CLOSED);
    expect(asked()).toEqual([CLOSED]);
    expect(figure(CLOSED)).toBe("7300.00");
  });

  it("keeps the old answer until the new one is here, and says so", async () => {
    await start([A]);
    await changeElsewhere("7300.00");
    server.held = [];
    await refresh();

    expect(button(en["common.outOfDateRefresh"])).toBeNull();
    expect(figure(A)).toBe("4100.00");
    expect(isReading(A)).toBe(true);
    expect(await file(A)).toEqual(OLD_FILE("4100.00"));
    expect(isPrintedAsOld()).toBe(true);
    // The reader can run another query meanwhile.
    expect(button("Execute Query")).toBeEnabled();

    await release();
    expect(figure(A)).toBe("7300.00");
    expect(isReading(A)).toBe(false);
    expect(await file(A)).toEqual(["number", "7300.00"]);
  });

  it("that fails keeps the results and says so, until Try Again", async () => {
    await start([A, B], UNREAD);
    await changeElsewhere("7300.00");
    server.down = true;
    await refresh();

    expect(asked()).toEqual([A, B]);
    expect([A, B].map(figure)).toEqual(["4100.00", "4100.00"]);
    // One toast for both cards.
    await screen.findByRole("button", { name: "Try Again" });
    expect(await file(A)).toEqual(OLD_FILE("4100.00"));
    expect(isPrintedAsOld()).toBe(true);

    // A query run since is not old. The page with the others still is.
    server.down = false;
    await press(UNREAD);
    expect(await file(UNREAD)).toEqual(["number", "7300.00"]);
    expect(await file(B)).toEqual(OLD_FILE("4100.00"));
    expect(isPrintedAsOld()).toBe(true);

    asked();
    fireEvent.click(button("Try Again")!);
    await settle();
    expect(asked()).toEqual([A, B]);
    expect([A, B].map(figure)).toEqual(["7300.00", "7300.00"]);
    expect(await file(A)).toEqual(["number", "7300.00"]);
    expect(isPrintedAsOld()).toBe(false);
    await waitFor(() => expect(button("Try Again")).toBeNull());
  });

  it("leaves an error and a query that still runs as they are", async () => {
    server.refuses = { [REFUSED]: "BAD_USER_INPUT" };
    await start([REFUSED], A);
    server.held = [];
    await press(A);
    expect(asked()).toEqual([A]);

    await changeElsewhere("7300.00");
    await refresh();
    expect(asked()).toEqual([]);
    expect(within(card(REFUSED)).getByRole("alert")).toBeVisible();
    expect(within(card(A)).getByText(/^Executing/)).toBeVisible();

    await release();
    expect(asked()).toEqual([]);
    expect(figure(A)).toBeDefined();
    expect(within(card(REFUSED)).getByRole("alert")).toBeVisible();
  });

  it("shows a refusal, and any failure where there were no rows, in their place", async () => {
    await start([A, NOTHING]);
    await changeElsewhere("7300.00");
    server.refuses = {
      [A]: "BAD_USER_INPUT",
      [NOTHING]: "SERVICE_UNAVAILABLE",
    };
    await refresh();
    for (const query of [A, NOTHING]) {
      expect(within(card(query)).getByRole("alert")).toBeVisible();
      expect(button("Download CSV", query)).toBeNull();
    }
    expect(button("Try Again", A)).toBeNull();
    expect(button("Try Again", NOTHING)).toBeVisible();
    expect(isPrintedAsOld()).toBe(false);
  });

  it("refused because the session has ended is made again after signing in", async () => {
    await start([A]);
    await changeElsewhere("7300.00");
    server.refuses = { [A]: "UNAUTHENTICATED" };
    await refresh();
    // The typed query keeps the page, and its notice asks to sign in.
    expect(screen.getByText(/signed out/i)).toBeVisible();
    expect(figure(A)).toBe("4100.00");
    expect(await file(A)).toEqual(OLD_FILE("4100.00"));

    server.refuses = {};
    act(() => {
      clearDraftSignInRequirement();
      repeatRefusedReads(client);
    });
    await settle();
    expect(figure(A)).toBe("7300.00");
    expect(await file(A)).toEqual(["number", "7300.00"]);
  });
});

describe("an open result", () => {
  it("is read again after a write, and a closed one is dropped", async () => {
    await start([A, B, CLOSED]);
    await press(CLOSED);
    server.cash = "7300.00";
    act(() => write());
    await settle();
    expect(asked()).toEqual([A, B]);
    expect([A, B].map(figure)).toEqual(["7300.00", "7300.00"]);
    expect(button("Download CSV", CLOSED)).toBeNull();
  });

  it("takes no answer from before a second change", async () => {
    await start([A]);
    server.cash = "7300.00";
    server.held = [];
    act(() => write());
    await settle();
    server.cash = "9900.00";
    act(() => write());
    await settle();
    expect(asked()).toEqual([A, A]);

    const [first, second] = server.held;
    server.held = undefined;
    act(() => first());
    await settle();
    expect(figure(A)).toBe("4100.00");
    expect(isReading(A)).toBe(true);
    act(() => second());
    await settle();
    expect(figure(A)).toBe("9900.00");
  });

  it("belongs to the reader's own run when that comes later", async () => {
    await start([A, B]);
    server.held = [];
    act(() => write());
    await settle();
    const [repeat] = server.held;
    server.held = undefined;

    // Run again, and deleted, while the old answer is on its way.
    server.cash = "9900.00";
    fireEvent.change(screen.getByLabelText("editor"), {
      target: { value: A },
    });
    await user.click(button("Execute Query")!);
    await settle();
    await user.click(button(en["bql.deleteQuery"], B)!);
    act(() => repeat());
    await settle();
    expect(figure(A)).toBe("9900.00");
    expect(layout()).toEqual([[A, true]]);
  });
});
