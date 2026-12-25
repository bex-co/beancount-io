import fs from "fs";
import path from "path";

/**
 * In Persian, full-width UI text left at `natural` alignment sat on the
 * physical left beside correctly mirrored rows: Settings section titles, the
 * Spending subtitle, the Budget empty line, the drawer's row labels and Add
 * Budget's help and error lines, and the Invite Friends heading and summary
 * (w0/049, w21/019, w21/037). Each now takes
 * `LEADING_TEXT_ALIGN`; every style block of these names in these files must
 * keep it.
 */
const SURFACES: [string, string][] = [
  ["screens/setting/list-item.tsx", "title"],
  ["screens/home-screen/components/spending-card.tsx", "subtitle"],
  ["screens/home-screen/components/budget-card.tsx", "emptyText"],
  // The drawer's brand wordmark beside the app icon (w23-routine/286).
  ["components/ledger-drawer/ledger-drawer.tsx", "brandText"],
  ["components/ledger-drawer/ledger-drawer.tsx", "menuItemText"],
  ["screens/add-budget-screen/add-budget-screen.tsx", "help"],
  ["screens/add-budget-screen/add-budget-screen.tsx", "error"],
  ["screens/referral-screen/components/invite-section.tsx", "title"],
  ["screens/referral-screen/components/invite-section.tsx", "summary"],
  // Edit Transaction's instruction line and its save error (w22/049).
  ["screens/edit-transaction-screen/edit-transaction-screen.tsx", "hint"],
  ["screens/edit-transaction-screen/edit-transaction-screen.tsx", "errorText"],
  // The valuation sheet's title beside Done and each holding beside its price
  // date (w22/047).
  ["components/valuation-sheet/index.tsx", "title"],
  ["components/valuation-sheet/index.tsx", "holding"],
  // Notifications' section headers and empty-state copy, and the commit
  // detail's message, author line and section labels (w22/046, w23-routine/288).
  ["screens/notifications-screen/notifications-screen.tsx", "sectionHeader"],
  ["screens/notifications-screen/notifications-screen.tsx", "emptyText"],
  ["screens/commit-detail-screen/commit-detail-screen.tsx", "sectionLabel"],
  ["screens/commit-detail-screen/commit-detail-screen.tsx", "messageLine"],
  ["screens/commit-detail-screen/commit-detail-screen.tsx", "messageBody"],
  ["screens/commit-detail-screen/commit-detail-screen.tsx", "metaLine"],
  // The account detail's "Transactions" title over the mirrored rows (w22/045).
  ["screens/account-detail-screen/account-detail-screen.tsx", "sectionTitle"],
  // The transaction detail's section title, Details card subsection labels,
  // posting direction caption, and the Entry Context card's headings (w22/041,
  // w23-routine/281, w23-routine/290); the card is also Edit Transaction's.
  [
    "screens/transaction-detail-screen/transaction-detail-screen.tsx",
    "sectionTitle",
  ],
  [
    "screens/transaction-detail-screen/transaction-detail-screen.tsx",
    "metadataLabel",
  ],
  ["screens/transaction-detail-screen/components/posting-row.tsx", "direction"],
  ["screens/transactions-screen/entry-context/index.tsx", "contextHeaderText"],
  ["screens/transactions-screen/entry-context/index.tsx", "sectionTitle"],
  [
    "screens/transactions-screen/entry-context/balance-section.tsx",
    "balanceSectionHeaderText",
  ],
  // The shared text-input modal: title, message, toggle label, error (w22/040).
  ["components/text-input-modal/index.tsx", "title"],
  ["components/text-input-modal/index.tsx", "message"],
  ["components/text-input-modal/index.tsx", "toggleLabel"],
  ["components/text-input-modal/index.tsx", "inputError"],
  // Home's Latest Updates rows and the Recent Transactions empty line (w22/039).
  ["screens/home-screen/components/feed-card.tsx", "title"],
  ["screens/home-screen/components/feed-card.tsx", "metaText"],
  ["screens/home-screen/components/recent-transactions-card.tsx", "emptyText"],
  // The Transactions filter sheet's section titles and its range error (w22/038).
  [
    "screens/transaction-filters-screen/transaction-filters-screen.tsx",
    "sectionTitle",
  ],
  [
    "screens/transaction-filters-screen/transaction-filters-screen.tsx",
    "rangeError",
  ],
  // New Transaction's posting account label and inline save/format errors
  // (w23-routine/282).
  [
    "screens/multi-postings-transaction/multi-postings-transaction-screen.tsx",
    "postingAccount",
  ],
  [
    "screens/multi-postings-transaction/multi-postings-transaction-screen.tsx",
    "saveError",
  ],
  // Open Account's composed-name preview and validation/existing/submit errors
  // (w23-routine/284).
  ["screens/open-account-screen/open-account-screen.tsx", "preview"],
  ["screens/open-account-screen/open-account-screen.tsx", "error"],
  // Stacked Accounts rows move balance notes under the account name, where
  // they follow the leading edge in both LTR and RTL (w23-routine/287), and
  // the empty-state label sits beneath the leading Account header
  // (w23-routine/299).
  ["components/account-table/account-table.tsx", "amountNoteStacked"],
  ["components/account-table/account-table.tsx", "empty"],
  // Shared valuation caption above Home and Account Detail charts
  // (w23-routine/289).
  ["components/chart-caption/index.ts", "captionText"],
  // Ledger file browser subfolder breadcrumb beside the back chevron
  // (w23-routine/291).
  ["screens/ledger-file-browser-screen/index.tsx", "breadcrumbText"],
  // Stacked day section header date on Account Detail at accessibility sizes
  // (w23-routine/292).
  ["screens/transactions-screen/date-section-header.tsx", "date"],
  // Merchants section headers ("RECURRING" / "ALL MERCHANTS") over mirrored
  // merchant rows (w23-routine/293).
  ["screens/merchants-screen/merchants-screen.tsx", "sectionHeaderText"],
  // Account Picker empty-state copy and closed/opens-later match notes
  // beneath the mirrored search bar (w23-routine/294).
  ["screens/account-picker-screen/account-picker-screen.tsx", "emptyText"],
  // Reports CategoryBreakdown and AccountTransactionsCard empty-period
  // messages beneath mirrored card headers (w23-routine/300).
  ["screens/reports-screen/components/category-breakdown.tsx", "empty"],
  ["screens/reports-screen/components/account-transactions-card.tsx", "empty"],
  // BudgetHistoryRows entry dates (fixed-width column beside interval) and
  // delete failure banner beneath the mirrored toggle row (w23-routine/301).
  ["screens/budget-screen/components/budget-history-rows.tsx", "date"],
  ["screens/budget-screen/components/budget-history-rows.tsx", "error"],
  // Shared StaleDataBanner copy beside its leading border and cloud-offline
  // icon across all nine screens (w23-routine/304).
  ["components/stale-data-banner/index.tsx", "text"],
  // What `stretched-text-align.test.ts` cannot see (w23-routine/527): a toast
  // message that wraps, the Entry Context card's stale-data sentence, whose
  // other style is the line number's, and the server check's answers, whose
  // style is picked by a variable.
  ["common/providers/toast-provider/index.tsx", "messageText"],
  ["screens/transactions-screen/entry-context/index.tsx", "staleNote"],
  ["screens/welcome/server-settings-screen.tsx", "success"],
  ["screens/welcome/server-settings-screen.tsx", "warning"],
];

function styleBlocks(source: string, name: string): string[] {
  const blocks: string[] = [];
  const opener = new RegExp(`\\n\\s+${name}: \\{`, "g");
  for (const match of source.matchAll(opener)) {
    const start = match.index! + match[0].length;
    blocks.push(source.slice(start, source.indexOf("}", start)));
  }
  return blocks;
}

describe("full-width UI text follows the layout's leading edge", () => {
  for (const [file, style] of SURFACES) {
    it(`${file} ${style}`, () => {
      const source = fs.readFileSync(
        path.join(__dirname, "..", "..", file),
        "utf8",
      );
      const blocks = styleBlocks(source, style);
      expect(blocks.length > 0).toBe(true);
      for (const block of blocks) {
        expect(block.includes("textAlign: LEADING_TEXT_ALIGN")).toBe(true);
      }
    });
  }
});
