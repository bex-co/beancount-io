import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DirectiveType, type JournalTransaction } from "@/common/types/journal";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import {
  LedgerProviderContext,
  type LedgerProviderContextType,
} from "@/common/providers/ledger-provider/context";
import { renderLedgerNavigation } from "@/test/render-ledger-navigation";
import { JournalTable } from "../journal-table";

/**
 * A `document:` value on a transaction opens its file, as Fava's statement
 * link does, when the ledger names the file it matches (`document_files`,
 * w31-routine/389). A value no `document` entry matches stays plain text. The rows
 * are the wire shapes the ledger gives for w31-routine/389's fixture: a `document`
 * entry in `main.bean` names `receipts/2024-01-05.pdf` under `Expenses:Food`.
 */
vi.unmock("@/common/hooks/use-translations");
vi.unmock("react-i18next");
vi.unmock("@/i18n");

const ledger = {
  ledgerData: { options: { renderCommas: true } },
} as unknown as LedgerProviderContextType;

const receipt = "receipts/2024-01-05.pdf";
const receiptUrl =
  "https://beancount.io/ledger_assets/fixture/static/receipt.png";
const documentUrl = "https://example.test/document.pdf";

function lunch(
  hash: string,
  narration: string,
  meta: Record<string, unknown>,
  documentFiles?: Record<string, string>,
): JournalTransaction {
  return {
    entry_hash: hash,
    directive_type: DirectiveType.TRANSACTION,
    date: "2024-01-05",
    flag: "*",
    payee: "Cafe",
    narration,
    postings: [
      {
        account: "Expenses:Food",
        units: { number: "12.50", currency: "USD" },
        meta: {},
      },
      {
        account: "Assets:Cash",
        units: { number: "-12.50", currency: "USD" },
        meta: {},
      },
    ],
    tags: [],
    links: [],
    meta,
    ...(documentFiles ? { document_files: documentFiles } : {}),
  };
}

const entries = [
  // main.bean: the value resolves from the entry's own file.
  lunch(
    "path",
    "Lunch by path",
    { document: receipt, reviewer: "sam" },
    { document: receipt },
  ),
  // basename plus an account the document is filed under.
  lunch(
    "basename",
    "Lunch by basename",
    { "document-scan": "2024-01-05.pdf" },
    { "document-scan": receipt },
  ),
  // books/2024.bean: Fava resolves it to books/receipts/…, which is no document.
  lunch("included", "Lunch in an included file", {
    document: "receipts/2024-01-05.pdf",
  }),
  // a bare date is not a string, so it names no document.
  lunch("bare", "Lunch with a bare date", { document: "2024-01-05" }),
  lunch(
    "receipt-link",
    "Lunch with a receipt URL",
    {
      receipt: receiptUrl,
      document: documentUrl,
      inbox: "mailto:office@example.test",
      count: 42,
    },
    { document: receipt },
  ),
];

async function renderJournal(layout: "lines" | "days") {
  const localization = createLocalization();
  await localization.changeLanguage("en");
  return renderLedgerNavigation(
    <LocalizationProvider localization={localization}>
      <LedgerProviderContext.Provider value={ledger}>
        <JournalTable
          layout={layout}
          data={entries.map((directive) => ({ directive }))}
          money={{
            primaryCurrency: "USD",
            incomeRoot: "Income",
            expensesRoot: "Expenses",
            accountFilter: "",
          }}
          showMetadata
          ledgerOwner="alice"
          ledgerName="books"
          onEntryClick={vi.fn()}
        />
      </LedgerProviderContext.Provider>
    </LocalizationProvider>,
    "journal",
    "?time=2024",
  );
}

/** The metadata list printed under the entry with this narration. */
function metadataOf(narration: string) {
  const opener = screen.getByRole("button", {
    name: new RegExp(narration),
  });
  const detailRow = opener.closest("tr")!.nextElementSibling as HTMLElement;
  // The postings list comes first; the metadata list closes the row.
  return within(detailRow).getAllByRole("list").at(-1)!;
}

describe.each(["lines", "days"] as const)(
  "journal document metadata (%s)",
  (layout) => {
    it("links a matched value to its file, as the Documents page opens it", async () => {
      const user = userEvent.setup();
      const { router } = await renderJournal(layout);

      const byPath = within(metadataOf("Lunch by path")).getByRole("link", {
        name: receipt,
      });
      expect(byPath).toHaveAttribute(
        "href",
        `/ledger/alice/books/files/blob/main/${receipt}?time=2024`,
      );

      // A basename names the file it matched, not a path of its own.
      const byBasename = within(metadataOf("Lunch by basename")).getByRole(
        "link",
        { name: "2024-01-05.pdf" },
      );
      expect(byBasename).toHaveAttribute(
        "href",
        `/ledger/alice/books/files/blob/main/${receipt}?time=2024`,
      );

      await user.click(byBasename);
      await waitFor(() =>
        expect(router.state.location.pathname).toBe(
          `/ledger/alice/books/files/blob/main/${receipt}`,
        ),
      );
    });

    it("leaves an unmatched value and every other key as plain text", async () => {
      await renderJournal(layout);

      for (const narration of [
        "Lunch in an included file",
        "Lunch with a bare date",
      ]) {
        const list = metadataOf(narration);
        expect(within(list).queryByRole("link")).toBeNull();
        expect(list).toHaveTextContent("document");
      }
      expect(metadataOf("Lunch with a bare date")).toHaveTextContent(
        "2024-01-05",
      );

      const matched = metadataOf("Lunch by path");
      expect(within(matched).getAllByRole("link")).toHaveLength(1);
      expect(matched).toHaveTextContent("reviewersam");
    });

    it("links web addresses and prefers matched ledger files", async () => {
      await renderJournal(layout);

      const metadata = within(metadataOf("Lunch with a receipt URL"));
      const receiptLink = metadata.getByRole("link", { name: receiptUrl });
      expect(receiptLink).toHaveAttribute("href", receiptUrl);
      expect(receiptLink).toHaveAttribute("target", "_blank");
      expect(receiptLink).toHaveAttribute("rel", "noopener noreferrer");
      expect(metadata.getByRole("link", { name: documentUrl })).toHaveAttribute(
        "href",
        `/ledger/alice/books/files/blob/main/${receipt}?time=2024`,
      );
      expect(metadata.getAllByRole("link")).toHaveLength(2);
      expect(metadata.getByText("mailto:office@example.test")).toBeVisible();
      expect(metadata.getByText("42")).toBeVisible();
    });
  },
);
