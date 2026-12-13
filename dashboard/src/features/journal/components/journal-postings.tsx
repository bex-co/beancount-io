import type {
  JournalAmount,
  JournalCost,
  JournalPosting,
  JournalTransaction,
} from "@/common/types/journal";
import { Link } from "@tanstack/react-router";
import { AccountPath } from "@/common/components/account-name";
import { LedgerAmount } from "@/common/components/ledger-amount";
import { usePartSeparator } from "@/common/hooks/use-part-separator";
import { useTranslations } from "@/common/hooks/use-translations";
import { formatLedgerDate } from "@/common/lib/format/ledger-date";
import {
  formatDerivedDecimal,
  formatDerivedIsoDecimal,
} from "@/common/lib/format/format-derived-decimal";
import { cn } from "@/common/lib/utils/utils";
import { JournalMetadataValue } from "./journal-metadata";
import { displayableMetadataEntries } from "./journal-metadata-entries";

interface JournalPostingsProps {
  directive: JournalTransaction;
  showPostings: boolean;
  /** Each posting's own metadata under it, as the entry's shows under the entry. */
  showMetadata?: boolean;
  ledgerOwner?: string;
  ledgerName?: string;
  /**
   * Indented under its entry's name, with no columns to line up beside it:
   * the account and its amount share one row at every width.
   */
  compact?: boolean;
  /** In a card of its own (an entry's dialog): even padding, no indent. */
  card?: boolean;
  /**
   * Which list the postings open under: the day layout's entries, or the
   * compact lines, whose entry column starts after the date and status.
   */
  inset?: "days" | "lines";
}

function PostingUnits({ units }: { units: JournalAmount }) {
  const { number, currency } = units;
  return (
    <LedgerAmount
      number={formatDerivedIsoDecimal(number, currency)}
      currency={currency}
    />
  );
}

function PostingCost({ cost }: { cost: JournalCost }) {
  const { t, i18n } = useTranslations();
  // Persian's "، ": a middle dot beside the date's digits read as its zero
  // `۰` (w23-routine/391).
  const separator = usePartSeparator();
  const date = formatLedgerDate(cost.date, i18n.language, {
    dateStyle: "medium",
  });

  return (
    <>
      <span>{t("journal.postingCost")}:</span>{" "}
      <LedgerAmount
        number={formatDerivedDecimal(cost.number, cost.currency)}
        currency={cost.currency}
        className="whitespace-nowrap"
      />
      {(date || cost.label) && (
        <>
          {" ("}
          {date && <time dateTime={cost.date}>{date}</time>}
          {date && cost.label && separator}
          {cost.label && <bdi>{cost.label}</bdi>}
          {")"}
        </>
      )}
    </>
  );
}

function PostingPrice({ price }: { price: JournalAmount }) {
  const { t } = useTranslations();
  return (
    <>
      <span>{t("journal.price")}:</span>{" "}
      <LedgerAmount
        number={formatDerivedDecimal(price.number, price.currency)}
        currency={price.currency}
        className="whitespace-nowrap"
      />
    </>
  );
}

/**
 * A posting's own metadata (`lot-note: "…"` written under the posting), a key
 * and its value a line under the account, as the entry's metadata reads.
 * Spans, as the cost line is: the account column holds phrasing content.
 */
function PostingMetadata({ meta }: { meta: JournalPosting["meta"] }) {
  return displayableMetadataEntries(meta).map(([key, value]) => (
    <span key={key} className="mt-0.5 flex gap-2 font-sans">
      <span className="shrink-0 text-muted-foreground">{key}</span>{" "}
      <bdi className="min-w-0 [overflow-wrap:anywhere]">
        <JournalMetadataValue value={value} />
      </bdi>
    </span>
  ));
}

export function JournalPostings({
  directive,
  showPostings,
  showMetadata = false,
  ledgerOwner,
  ledgerName,
  compact = false,
  card = false,
  inset = "days",
}: JournalPostingsProps) {
  // The cost line's parts join as its lot's do (`PostingCost`).
  const separator = usePartSeparator();
  if (!showPostings || !directive.postings || directive.postings.length === 0)
    return null;

  const accountLink = (account: string) =>
    ledgerOwner && ledgerName ? (
      <Link
        to="/ledger/$ledgerOwner/$ledgerName/account/$accountName"
        params={{ ledgerOwner, ledgerName, accountName: account }}
        // Quiet in a list of postings: the account reads first as a name,
        // and shows it is a link on hover and focus.
        className="rounded-sm text-foreground outline-none hover:text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring"
      >
        <AccountPath account={account} />
      </Link>
    ) : (
      <AccountPath account={account} />
    );

  if (compact) {
    return (
      <ul
        className={cn(
          "postings text-sm",
          card
            ? "divide-y divide-border/50"
            : "border-t border-border/50 bg-muted/35 py-1",
        )}
      >
        {directive.postings.map((posting, index) => (
          <li
            key={index}
            // Amounts end where the entry's amount ends, clear of the
            // postings toggle's column.
            className={
              card
                ? "flex items-baseline gap-3 px-3 py-2"
                : inset === "lines"
                  ? // Under the entry column; amounts end where the line's do.
                    "flex items-baseline gap-3 py-1.5 pe-2 ps-14 sm:pe-[4.5rem] sm:ps-[6.25rem] md:ps-[9.75rem]"
                  : "flex items-baseline gap-3 py-1.5 pr-14 pl-8 sm:pr-[5.5rem] sm:pl-9"
            }
          >
            <span
              className={cn(
                "min-w-0 flex-1 font-mono text-xs leading-5",
                // Under a compact line, no larger than the line itself.
                inset === "lines" && !card
                  ? "sm:text-[0.8125rem]"
                  : "sm:text-sm",
              )}
            >
              {posting.flag && (
                <span className="mr-1.5 text-muted-foreground">
                  {posting.flag}
                </span>
              )}
              {accountLink(posting.account)}
              {(posting.cost || posting.price) && (
                <span className="block text-muted-foreground">
                  {posting.cost && <PostingCost cost={posting.cost} />}
                  {posting.cost && posting.price && separator}
                  {posting.price && <PostingPrice price={posting.price} />}
                </span>
              )}
              {showMetadata && <PostingMetadata meta={posting.meta} />}
            </span>
            <span
              className={cn(
                "shrink-0 text-end font-mono text-xs leading-5 tabular-nums",
                inset === "lines" && !card
                  ? "sm:text-[0.8125rem]"
                  : "sm:text-sm",
              )}
            >
              {posting.units && <PostingUnits units={posting.units} />}
            </span>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <ul className="postings border-t border-border/50 bg-muted/35 text-sm">
      {directive.postings.map((posting, index) => (
        <li key={index} className="border-b border-border/40 last:border-b-0">
          <div className="flex items-start py-1.5 sm:items-center">
            <span className="w-32 sm:w-48 text-center text-muted-foreground text-xs sm:text-sm">
              {posting.flag || ""}
            </span>
            <span
              translate="no"
              className="min-w-0 flex-1 break-all px-1 font-mono text-xs sm:px-2 sm:text-sm"
            >
              {ledgerOwner && ledgerName ? (
                <Link
                  to="/ledger/$ledgerOwner/$ledgerName/account/$accountName"
                  params={{
                    ledgerOwner,
                    ledgerName,
                    accountName: posting.account,
                  }}
                  className="rounded-sm text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {posting.account}
                </Link>
              ) : (
                posting.account
              )}
              {posting.units && (
                <span className="mt-0.5 block text-muted-foreground sm:hidden">
                  <PostingUnits units={posting.units} />
                </span>
              )}
              {posting.cost && (
                <span className="mt-0.5 block text-muted-foreground sm:hidden">
                  <PostingCost cost={posting.cost} />
                </span>
              )}
              {posting.price && (
                <span className="mt-0.5 block text-muted-foreground sm:hidden">
                  <PostingPrice price={posting.price} />
                </span>
              )}
              {showMetadata && <PostingMetadata meta={posting.meta} />}
            </span>
            <span className="w-20 sm:w-32 text-end font-mono text-xs sm:text-sm hidden sm:block">
              {posting.units && <PostingUnits units={posting.units} />}
            </span>
            <span className="hidden w-32 text-end font-mono text-sm [overflow-wrap:anywhere] sm:block">
              {posting.cost && <PostingCost cost={posting.cost} />}
            </span>
            <span className="hidden w-32 text-end font-mono text-sm [overflow-wrap:anywhere] sm:block">
              {posting.price && <PostingPrice price={posting.price} />}
            </span>
          </div>
        </li>
      ))}
    </ul>
  );
}
