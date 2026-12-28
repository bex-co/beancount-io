/**
 * A Smart Import holds a parsed file, a source account and one target per
 * row. A refusal from the ledger used to swap all of it for "Import Failed"
 * and a lone Start Over (w5/1276), and Back, a sidebar link, a reload or a
 * session ending elsewhere dropped it without a word (w5/1311). These cases
 * drive the real container, steps, submit hook and router; only the ledger's
 * reads and writes, the AI and the account pickers are stubbed.
 */
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link } from "@tanstack/react-router";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearDraftSignInRequirement,
  notifySignedOutDraft,
} from "@/common/lib/auth/draft-session";
import {
  pressBack,
  reloadIsWarned,
  renderAfterJournal,
} from "@/test/render-after-journal";
import { ImportWorkflowContainer } from "../import-workflow-container";

const { mutate, track, parseLLMFile } = vi.hoisted(() => ({
  mutate: vi.fn(),
  track: vi.fn(),
  parseLLMFile: vi.fn(),
}));

vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => ({
    refetchQueries: async () => [],
    query: async () => ({ data: undefined }),
  }),
  useMutation: () => [mutate, { loading: false }],
  // No account directory: the account-availability check stays out of the way.
  useQuery: () => ({ data: undefined, loading: false }),
}));
// The refresh after a write has its own suite (w5/1230).
vi.mock("@/common/hooks/use-apollo-cache", () => ({
  useLedgerWriteRefresh: () => () => {},
}));
vi.mock("@/common/analytics", () => ({ track }));
vi.mock("../../hooks/use-llm-parser", () => ({
  useLLMParser: () => ({ parseFile: parseLLMFile }),
}));
// The duplicate check reads the ledger; these rows are new (w2/122).
vi.mock("../../hooks/use-import-duplicates", () => ({
  useImportDuplicates: () => new Set<string>(),
}));
vi.mock("../../hooks/use-ai-categorization", () => ({
  useAICategorization: () => ({
    categorizeTransactions: vi.fn(),
    loading: false,
  }),
}));
// The post-write error check (w3-routine/640) has its own suite.
vi.mock("@/common/hooks/use-write-outcome", () => ({
  useWriteOutcome: () => ({ snapshot: () => null, report: async () => false }),
}));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ canWrite: true }),
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ primaryCurrency: "USD", ledgerData: { options: {} } }),
}));
// Like the real Combobox, `disabled` reaches the input.
vi.mock("@/common/components/ledger-comboboxes", () => {
  const Field = (props: {
    label: string;
    value: string;
    onValueChange: (value: string) => void;
    disabled?: boolean;
  }) => (
    <input
      aria-label={props.label}
      value={props.value}
      disabled={props.disabled}
      onChange={(event) => props.onValueChange(event.target.value)}
    />
  );
  return {
    AccountCombobox: (props: {
      placeholder?: string;
      value: string;
      onValueChange: (value: string) => void;
      disabled?: boolean;
    }) => <Field label={props.placeholder ?? "account"} {...props} />,
    CurrencyCombobox: (props: {
      value: string;
      onValueChange: (value: string) => void;
      disabled?: boolean;
    }) => <Field label="Currency" {...props} />,
  };
});

/** The repro's statement: the first row predates every account's open. */
const CSV = [
  "Date,Payee,Description,Amount",
  "2025-12-15,qa-m61 Cafe,Coffee,-4.50",
  "2026-09-02,qa-m61 Market,Groceries,-45.67",
  "",
].join("\n");
const NEVER_OPENED =
  "Account Assets:Bank:Checking used on 2025-12-15 but not opened until 2026-01-01 (main.bean:89)";
const refusal = () =>
  new CombinedGraphQLErrors({
    errors: [
      {
        message: `Validation failed for entries: adding these entries would introduce 1 new bean-check error: ${NEVER_OPENED}`,
        extensions: {
          code: "VALIDATION_FAILED",
          field: "entries",
          newLedgerErrors: NEVER_OPENED,
        },
      },
    ],
  });
const accepted = { data: { bulkEntries: { success: true, message: null } } };

function ImportPage() {
  return (
    <>
      {/* Stands in for the sidebar's Journal link. */}
      <Link
        to="/ledger/$ledgerOwner/$ledgerName/journal"
        params={{ ledgerOwner: "alice", ledgerName: "books" }}
      >
        Journal
      </Link>
      <ImportWorkflowContainer
        ledgerId="alice/books"
        ledgerOwner="alice"
        ledgerName="books"
      />
    </>
  );
}

const IMPORT_PATH = "/ledger/alice/books/import";

async function renderImport() {
  const router = await renderAfterJournal(
    {
      path: "/ledger/$ledgerOwner/$ledgerName/import",
      component: ImportPage,
      validateSearch: (search) => ({
        lang: typeof search.lang === "string" ? search.lang : undefined,
      }),
    },
    IMPORT_PATH,
  );
  return { router, user: userEvent.setup() };
}

async function choose(name: string, content: string) {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error("file input missing");
  fireEvent.change(input, { target: { files: [new File([content], name)] } });
  await screen.findByRole("button", { name: "Continue to Configure" });
}

const source = () => screen.getByLabelText("Select source account...");
const targets = () => screen.getAllByLabelText("Select account...");
const rowBox = (row: number) =>
  screen.getByRole("checkbox", { name: `Select transaction ${row}` });
const importButton = () => screen.getByRole("button", { name: /^Import \d/ });
const discardQuestion = () =>
  screen.findByRole("dialog", { name: "Discard what you typed?" });

/** Upload the statement, continue, and pick the source and both targets. */
async function configure(user: ReturnType<typeof userEvent.setup>) {
  await choose("statement.csv", CSV);
  await user.click(
    screen.getByRole("button", { name: "Continue to Configure" }),
  );
  fireEvent.change(source(), { target: { value: "Assets:Bank:Checking" } });
  fireEvent.change(targets()[0], { target: { value: "Expenses:Food:Coffee" } });
  fireEvent.change(targets()[1], {
    target: { value: "Expenses:Food:Groceries" },
  });
}

function expectDraftIntact() {
  expect(source()).toHaveValue("Assets:Bank:Checking");
  expect(targets().map((input) => (input as HTMLInputElement).value)).toEqual([
    "Expenses:Food:Coffee",
    "Expenses:Food:Groceries",
  ]);
  expect(rowBox(1)).toBeChecked();
  expect(rowBox(2)).toBeChecked();
  expect(screen.queryByText("Drop your file here")).toBeNull();
}

beforeEach(() => {
  mutate.mockReset();
  track.mockReset();
  parseLLMFile.mockReset();
  // Skip the importer's minimum two-second "Importing…" state.
  let clock = 0;
  vi.spyOn(Date, "now").mockImplementation(() => (clock += 10_000));
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("A refused Smart Import keeps every choice (w5/1276)", () => {
  it("shows the refusal once beside Import, then imports the corrected batch without a new upload", async () => {
    mutate.mockRejectedValueOnce(refusal()).mockResolvedValueOnce(accepted);
    const { user } = await renderImport();
    await configure(user);

    await user.click(importButton());

    const alert = (
      await screen.findByText("Import Failed")
    ).closest<HTMLElement>('[role="alert"]')!;
    expect(
      within(alert).getByText(
        new RegExp(NEVER_OPENED.replace(/[()]/g, "\\$&")),
      ),
    ).toBeVisible();
    // Once on the page, not a second time under "Error Details".
    expect(document.body.textContent?.split(NEVER_OPENED)).toHaveLength(2);
    expectDraftIntact();
    // Focus is back on Import, which the refusal now describes.
    await waitFor(() => expect(importButton()).toHaveFocus());
    expect(importButton()).toBeEnabled();
    expect(importButton()).toHaveAccessibleDescription(
      expect.stringContaining(NEVER_OPENED),
    );
    expect(track.mock.calls).toEqual([["import_failed", {}]]);

    // Leave the early row out and import the rest.
    await user.click(rowBox(1));
    await user.click(importButton());

    expect(
      await screen.findByRole("heading", { name: "Import Successful!" }),
    ).toBeVisible();
    expect(screen.queryByText("Import Failed")).toBeNull();
    expect(mutate).toHaveBeenCalledTimes(2);
    const entries = mutate.mock.calls[1]![0].variables.entries;
    expect(entries).toHaveLength(1);
    expect(entries[0].transaction).toMatchObject({
      date: "2026-09-02",
      payee: "qa-m61 Market",
      postings: [
        { account: "Assets:Bank:Checking", units: { number: "-45.67" } },
        { account: "Expenses:Food:Groceries", units: { number: "45.67" } },
      ],
    });
    expect(track.mock.calls).toEqual([
      ["import_failed", {}],
      ["import_completed", {}],
    ]);
    expect(parseLLMFile).not.toHaveBeenCalled();
  });

  it("names a refusal the ledger reports without a message", async () => {
    mutate.mockResolvedValueOnce({
      data: { bulkEntries: { success: false, message: null } },
    });
    const { user } = await renderImport();
    await configure(user);

    await user.click(importButton());

    expect(
      await screen.findByText("An error occurred while importing transactions"),
    ).toBeVisible();
    expectDraftIntact();
  });
});

describe("Leaving Smart Import asks first (w5/1311)", () => {
  it("asks before Back drops a configured import: Keep editing keeps it, Discard leaves", async () => {
    const { user } = await renderImport();
    await configure(user);
    expect(reloadIsWarned()).toBe(true);

    pressBack();
    await user.click(
      within(await discardQuestion()).getByRole("button", {
        name: "Keep editing",
      }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(window.location.pathname).toBe(IMPORT_PATH);
    expectDraftIntact();

    pressBack();
    await user.click(
      within(await discardQuestion()).getByRole("button", { name: "Discard" }),
    );
    expect(
      await screen.findByRole("heading", { name: "Journal" }),
    ).toBeVisible();
  });

  it("asks before a link or Upload Different File only once there is work to lose", async () => {
    const { user } = await renderImport();
    // Nothing chosen yet, and then an untouched CSV: both leave at once.
    expect(reloadIsWarned()).toBe(false);
    await choose("statement.csv", CSV);
    expect(reloadIsWarned()).toBe(false);
    await user.click(
      screen.getByRole("button", { name: "Upload Different File" }),
    );
    expect(await screen.findByText("Drop your file here")).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();

    // A deleted Preview row is work a new upload does not give back.
    await choose("statement.csv", CSV);
    await user.click(screen.getByRole("button", { name: "Delete row 1" }));
    expect(screen.queryByText("qa-m61 Cafe")).toBeNull();
    expect(reloadIsWarned()).toBe(true);
    await user.click(
      screen.getByRole("button", { name: "Upload Different File" }),
    );
    await user.click(
      within(await discardQuestion()).getByRole("button", {
        name: "Keep editing",
      }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByText("qa-m61 Market")).toBeVisible();
    expect(screen.queryByText("qa-m61 Cafe")).toBeNull();

    await user.click(screen.getByRole("link", { name: "Journal" }));
    await user.click(
      within(await discardQuestion()).getByRole("button", { name: "Discard" }),
    );
    expect(
      await screen.findByRole("heading", { name: "Journal" }),
    ).toBeVisible();
  });

  it("counts rows the AI read as work to lose, even untouched", async () => {
    parseLLMFile.mockResolvedValue({
      rows: [
        {
          id: "ai-1",
          date: "2026-09-02",
          payee: "qa-m61 Scanned",
          description: "Receipt",
          amount: -12.5,
          amountInput: "-12.50",
        },
      ],
      validCount: 1,
      errorCount: 0,
      hasErrors: false,
    });
    const { user } = await renderImport();
    await choose("statement.pdf", "%PDF-1.4");
    expect(parseLLMFile).toHaveBeenCalledOnce();

    expect(reloadIsWarned()).toBe(true);
    await user.click(
      screen.getByRole("button", { name: "Upload Different File" }),
    );
    expect(await discardQuestion()).toBeVisible();
  });

  it("keeps the draft through a language change without asking", async () => {
    const { router, user } = await renderImport();
    await configure(user);

    // How useChangeLanguage moves `?lang=` into the address.
    act(() => {
      window.history.replaceState(
        window.history.state,
        "",
        `${IMPORT_PATH}?lang=fr`,
      );
      window.dispatchEvent(
        new PopStateEvent("popstate", { state: window.history.state }),
      );
    });
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({ lang: "fr" }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expectDraftIntact();
  });

  it("holds Back without asking while the batch is sent, then shows its refusal", async () => {
    let refuse: (error: unknown) => void = () => {};
    mutate.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          refuse = reject;
        }),
    );
    const { user } = await renderImport();
    await configure(user);
    await user.click(importButton());
    await waitFor(() => expect(mutate).toHaveBeenCalledOnce());

    // A held Back is undone by stepping forward again.
    const go = vi.spyOn(window.history, "go");
    pressBack();
    await waitFor(() => expect(go).toHaveBeenCalledWith(1));
    await waitFor(() => expect(window.location.pathname).toBe(IMPORT_PATH));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: /^Importing/ })).toBeDisabled();

    await act(async () => refuse(refusal()));
    expect(await screen.findByText("Import Failed")).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();
    expectDraftIntact();
  });

  it("leaves without asking once the import has landed", async () => {
    mutate.mockResolvedValueOnce(accepted);
    const { user } = await renderImport();
    await configure(user);
    await user.click(importButton());
    await screen.findByRole("heading", { name: "Import Successful!" });
    expect(reloadIsWarned()).toBe(false);

    await user.click(screen.getByRole("button", { name: "View Journal" }));
    expect(
      await screen.findByRole("heading", { name: "Journal" }),
    ).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("stays with its draft when the session ends elsewhere, and imports after signing in again", async () => {
    mutate
      .mockRejectedValueOnce(
        new CombinedGraphQLErrors({
          errors: [
            {
              message: "Not authenticated",
              extensions: { code: "UNAUTHENTICATED" },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(accepted);
    const { user } = await renderImport();
    await configure(user);

    // What the auth link asks when a background request comes back signed
    // out: a registered draft keeps the page instead of going to sign-in.
    let kept = false;
    act(() => {
      kept = notifySignedOutDraft();
    });
    expect(kept).toBe(true);
    expect(
      await screen.findByText(/You've been signed out\. Sign in again/),
    ).toBeVisible();
    expectDraftIntact();

    // Import while signed out is refused, and the draft stays for the retry.
    await user.click(importButton());
    expect(await screen.findByText("Import Failed")).toBeVisible();
    expectDraftIntact();

    // Signed in again in another tab; the notice confirms and clears.
    act(() => clearDraftSignInRequirement());
    await user.click(importButton());
    expect(
      await screen.findByRole("heading", { name: "Import Successful!" }),
    ).toBeVisible();
    expect(mutate).toHaveBeenCalledTimes(2);
  });
});
