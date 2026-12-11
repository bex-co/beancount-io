import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DirectiveType, type JournalTransaction } from "@/common/types/journal";
import {
  LedgerProviderContext,
  type LedgerProviderContextType,
} from "@/common/providers/ledger-provider/context";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import { JournalTable } from "../journal-table";

/**
 * Metadata written under a posting (`lot-note: "…"`) reads under that posting
 * on every Journal row while Metadata is on, as the entry's own metadata reads
 * under the entry (w5/1264). The entry is the wire shape the ledger gives for
 * the note's fixture: the posting carries `lot-note`, the entry `qa-key`.
 */
vi.unmock("react-i18next");
vi.unmock("@/common/hooks/use-translations");
vi.unmock("@/i18n");
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));

afterEach(cleanup);

const invoiceUrl = "http://example.test/invoices/42";
const purchase: JournalTransaction = {
  directive_type: DirectiveType.TRANSACTION,
  entry_hash: "synthetic-broker-buy",
  date: "2026-09-01",
  flag: "*",
  payee: "qa-20261127-Broker",
  narration: "qa-20261127 buy with total cost",
  tags: ["qa-20261127-trip"],
  links: ["qa-20261127-link"],
  meta: { "qa-key": "qa-20261127-meta" },
  postings: [
    {
      account: "Assets:Broker:QAXX",
      units: { number: "10", currency: "QAXX" },
      cost: {
        number: "100.00",
        currency: "USD",
        date: "2026-09-01",
        label: null,
      },
      price: null,
      flag: null,
      meta: {
        "lot-note": "qa-20261127-posting-meta",
        invoice: invoiceUrl,
        archived: "data:text/plain,receipt",
      },
    },
    {
      account: "Assets:Bank:Checking",
      units: { number: "-1000.00", currency: "USD" },
      cost: null,
      price: null,
      flag: "!",
      meta: null,
    },
  ],
};

async function renderJournal(
  layout: "lines" | "days",
  showMetadata: boolean,
  registerAccount?: string,
) {
  const localization = createLocalization();
  await localization.changeLanguage("en");
  const ledger = {
    ledgerData: { options: { renderCommas: true } },
  } as unknown as LedgerProviderContextType;
  render(
    <LocalizationProvider localization={localization}>
      <LedgerProviderContext.Provider value={ledger}>
        <JournalTable
          layout={layout}
          data={[{ directive: purchase }]}
          money={{
            primaryCurrency: "USD",
            incomeRoot: "Income",
            expensesRoot: "Expenses",
            accountFilter: registerAccount ?? "",
          }}
          register={
            registerAccount
              ? { account: registerAccount, withChildren: true }
              : undefined
          }
          showMetadata={showMetadata}
          showPostings
          ledgerOwner="alice"
          ledgerName="books"
          onEntryClick={vi.fn()}
        />
      </LedgerProviderContext.Provider>
    </LocalizationProvider>,
  );
}

describe.each([
  ["lines", undefined],
  ["days", undefined],
  ["lines", "Assets:Broker:QAXX"],
  ["days", "Assets:Broker:QAXX"],
] as const)(
  "posting metadata on a Journal row (%s, register %s)",
  (layout, account) => {
    it("lists the posting's lot-note under that posting alone, and the entry's own key as before", async () => {
      await renderJournal(layout, true, account);

      const [key] = screen.getAllByText("lot-note", { exact: true });
      expect(screen.getAllByText("lot-note", { exact: true })).toHaveLength(1);
      expect(key!.parentElement).toHaveTextContent(
        /^lot-note qa-20261127-posting-meta$/,
      );
      const posting = key!.closest("li")!;
      expect(posting.closest("ul")).toHaveClass("postings");
      expect(posting).toHaveTextContent("Assets:Broker:QAXX");
      expect(posting).not.toHaveTextContent("Assets:Bank:Checking");

      const checking = within(posting.closest("ul")!)
        .getAllByRole("listitem")
        .find((item) => item.textContent?.includes("Assets:Bank:Checking"))!;
      expect(checking).not.toHaveTextContent(/lot-note|posting-meta/);

      // The entry's metadata list keeps its own key, and only that.
      const entryMetadata = document.querySelector("ul.metadata")!;
      expect(entryMetadata).toHaveTextContent("qa-key");
      expect(entryMetadata).toHaveTextContent("qa-20261127-meta");
      expect(entryMetadata).not.toHaveTextContent(/lot-note|posting-meta/);
    });

    it("shows no posting metadata with Metadata off", async () => {
      await renderJournal(layout, false, account);

      expect(document.querySelector("ul.postings")).toHaveTextContent(
        "Assets:Broker:QAXX",
      );
      expect(screen.queryByText("lot-note")).not.toBeInTheDocument();
      expect(screen.queryByText(/posting-meta/)).not.toBeInTheDocument();
      expect(screen.queryByText("qa-key")).not.toBeInTheDocument();
    });

    it("links a posting's invoice URL and keeps other schemes as text", async () => {
      await renderJournal(layout, true, account);
      const link = screen.getByRole("link", { name: invoiceUrl });
      expect(link).toHaveAttribute("href", invoiceUrl);
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
      expect(link.closest("ul")).toHaveClass("postings");
      expect(
        screen.getByText("data:text/plain,receipt").closest("a"),
      ).toBeNull();
    });
  },
);
