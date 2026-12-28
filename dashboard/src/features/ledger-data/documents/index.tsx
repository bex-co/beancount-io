import { LedgerPage, LedgerPageHeading } from "@/common/components/ledger-page";
import { RelatedLinks } from "@/common/components/related-links";
import {
  getLedgerFilesRootPath,
  useFileNavigate,
} from "@/common/hooks/use-file-navigate";
import { useQuery } from "@apollo/client/react";
import { Calendar } from "lucide-react";
import { EmptyState } from "@/common/components/empty-state";
import { QueryView } from "@/common/components/query-view";
import {
  GetLedgerDocumentsDocument,
  type GetLedgerDocumentsQuery,
} from "@/graphql/definitions";
import { Link, useParams } from "@tanstack/react-router";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/common/components/ui/table";
import { Badge } from "@/common/components/ui/badge";
import { MarkFilterLink } from "@/common/components/mark-filter-link";
import { Skeleton } from "@/common/components/ui/skeleton";
import { formatDateISO } from "@/common/lib/format/format-date-iso";
import { createLedgerId } from "@/common/lib/utils/encode";
import { useTranslations } from "@/common/hooks/use-translations";
import { useLedger } from "@/common/providers/ledger-provider";
import { useLedgerSearchParams } from "@/common/providers/ledger-search-params-provider";
import { getClickableRowProps } from "@/common/components/clickable-row";

type LedgerDocument = GetLedgerDocumentsQuery["getLedgerDocuments"][number];

interface DocumentRowProps {
  document: LedgerDocument;
  ledgerOwner: string;
  ledgerName: string;
  onActivate: () => void;
}

export function DocumentRow({
  document,
  ledgerOwner,
  ledgerName,
  onActivate,
}: DocumentRowProps) {
  const metadata = Object.entries(document.meta ?? {});

  return (
    <TableRow
      {...getClickableRowProps<HTMLTableRowElement>(onActivate, {
        className: "hover:bg-muted/30 [&>td]:align-top",
        preserveTableSemantics: true,
      })}
    >
      <TableCell className="w-64 font-medium px-2 sm:px-3 py-1.5 sm:py-2">
        <Link
          to="/ledger/$ledgerOwner/$ledgerName/files/blob/$branch/$"
          params={{
            ledgerOwner,
            ledgerName,
            branch: "main",
            _splat: document.filename,
          }}
          className="text-start font-medium text-primary hover:text-primary/80 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring forced-colors:focus-visible:[outline-style:solid] forced-colors:focus-visible:outline-2 forced-colors:focus-visible:outline-offset-2 forced-colors:focus-visible:outline-[CanvasText]"
          onClick={(event) => event.stopPropagation()}
        >
          {document.filename}
        </Link>
      </TableCell>
      <TableCell className="w-40 px-2 sm:px-3 py-1.5 sm:py-2">
        {document.account}
      </TableCell>
      <TableCell className="w-28 text-sm text-muted-foreground px-2 sm:px-3 py-1.5 sm:py-2">
        <div className="flex items-center gap-1">
          <Calendar className="h-3 w-3" />
          {formatDateISO(document.date)}
        </div>
      </TableCell>
      <TableCell className="w-32 px-2 sm:px-3 py-1.5 sm:py-2">
        <div className="flex flex-wrap gap-1">
          {document.tags && document.tags.length > 0 ? (
            document.tags.map((tag, tagIndex) => (
              <Badge
                key={tagIndex}
                asChild
                variant="secondary"
                className="text-xs"
              >
                <MarkFilterLink
                  mark={`#${tag}`}
                  ledgerOwner={ledgerOwner}
                  ledgerName={ledgerName}
                />
              </Badge>
            ))
          ) : (
            <span className="text-muted-foreground text-sm">-</span>
          )}
        </div>
      </TableCell>
      <TableCell className="w-32 px-2 sm:px-3 py-1.5 sm:py-2">
        <div className="flex flex-wrap gap-1">
          {document.links && document.links.length > 0 ? (
            document.links.map((link, linkIndex) => (
              <Badge
                key={linkIndex}
                asChild
                variant="outline"
                className="text-xs"
              >
                <MarkFilterLink
                  mark={`^${link}`}
                  ledgerOwner={ledgerOwner}
                  ledgerName={ledgerName}
                />
              </Badge>
            ))
          ) : (
            <span className="text-muted-foreground text-sm">-</span>
          )}
        </div>
      </TableCell>
      <TableCell className="w-40 px-2 sm:px-3 py-1.5 sm:py-2">
        {metadata.length > 0 ? (
          <ul
            role="list"
            className="max-w-56 space-y-0.5 [overflow-wrap:anywhere] text-sm text-muted-foreground"
          >
            {metadata.map(([key, value]) => (
              <li key={key} dir="auto">
                <span className="font-medium text-foreground">{key}:</span>{" "}
                <bdi>
                  {typeof value === "string" ? value : JSON.stringify(value)}
                </bdi>
              </li>
            ))}
          </ul>
        ) : (
          <span className="text-muted-foreground text-sm">-</span>
        )}
      </TableCell>
    </TableRow>
  );
}

/**
 * Ledger Documents Page Component
 * Displays a list of documents from the ledger with proper loading and error states
 */
export default function LedgerDocumentsPage() {
  const { t } = useTranslations();
  const { ledgerOwner, ledgerName } = useParams({
    from: "/ledger/$ledgerOwner/$ledgerName/documents",
  });
  const ledgerId = createLedgerId(ledgerOwner, ledgerName);
  const { ledgerName: ledgerDisplayName } = useLedger();
  const fileNavigate = useFileNavigate();

  // The header's Time, Account and filter scope narrows Documents as it does
  // its sidebar neighbours Events and Statistics (w5/1278).
  const { searchParams } = useLedgerSearchParams();
  const { data, loading, error, refetch } = useQuery(
    GetLedgerDocumentsDocument,
    {
      variables: {
        ledgerId: ledgerId,
        time: searchParams.time,
        filter: searchParams.filter,
        account: searchParams.account,
      },
    },
  );

  const documents = data?.getLedgerDocuments || [];
  const hasLedgerFilters = Boolean(
    searchParams.time || searchParams.filter || searchParams.account,
  );

  return (
    <LedgerPage className="space-y-5 sm:space-y-6">
      <LedgerPageHeading
        title={t("page.documents.documents")}
        description={t("common.pageDescription.documents", {
          ledgerName: ledgerDisplayName ?? ledgerName,
        })}
      />

      <QueryView
        loading={loading}
        error={error}
        onRetry={refetch}
        data={documents}
        loadingSlot={
          <div className="rounded-md border">
            {/* The six columns' preferred widths as a floor: on a phone the
                table scrolls inside its own container instead of squeezing
                filename, account and date to a character per line beside
                the non-wrapping tag and link badges (w4/243). */}
            <Table
              aria-label={t("page.documents.documents")}
              className="min-w-[59rem]"
            >
              <TableHeader>
                <TableRow>
                  <TableHead className="w-64">
                    {t("page.documents.filename")}
                  </TableHead>
                  <TableHead className="w-40">
                    {t("component.searchControls.account")}
                  </TableHead>
                  <TableHead className="w-28">{t("journal.date")}</TableHead>
                  <TableHead className="w-32">
                    {t("page.documents.tags")}
                  </TableHead>
                  <TableHead className="w-32">
                    {t("page.documents.links")}
                  </TableHead>
                  <TableHead className="w-40">
                    {t("page.documents.meta")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {Array.from({ length: 5 }).map((_, i) => (
                  <TableRow key={i}>
                    <TableCell className="w-64">
                      <Skeleton className="h-4 w-32" />
                    </TableCell>
                    <TableCell className="w-40">
                      <Skeleton className="h-4 w-24" />
                    </TableCell>
                    <TableCell className="w-28">
                      <Skeleton className="h-4 w-20" />
                    </TableCell>
                    <TableCell className="w-32">
                      <Skeleton className="h-4 w-16" />
                    </TableCell>
                    <TableCell className="w-32">
                      <Skeleton className="h-4 w-16" />
                    </TableCell>
                    <TableCell className="w-40">
                      <Skeleton className="h-4 w-24" />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        }
        isEmpty={(d) => d.length === 0}
        emptySlot={
          // An empty read under an active filter says nothing about the
          // ledger as a whole, so it must not claim the ledger has none.
          hasLedgerFilters ? (
            <EmptyState
              iconName="FileText"
              title={t("page.documents.noDocumentsMatchFilters")}
              description={t(
                "page.documents.noDocumentsMatchFiltersDescription",
              )}
            />
          ) : (
            <EmptyState
              iconName="FileText"
              title={t("page.documents.noDocumentsFound")}
              description={t("page.documents.noDocumentsFoundDescription")}
            />
          )
        }
      >
        {(docs) => (
          <div className="rounded-md border">
            {/* The six columns' preferred widths as a floor: on a phone the
                table scrolls inside its own container instead of squeezing
                filename, account and date to a character per line beside
                the non-wrapping tag and link badges (w4/243). */}
            <Table
              aria-label={t("page.documents.documents")}
              className="min-w-[59rem]"
            >
              <TableHeader>
                <TableRow>
                  <TableHead className="w-64 px-2 sm:px-3 py-1.5 sm:py-2">
                    {t("page.documents.filename")}
                  </TableHead>
                  <TableHead className="w-40 px-2 sm:px-3 py-1.5 sm:py-2">
                    {t("component.searchControls.account")}
                  </TableHead>
                  <TableHead className="w-28 px-2 sm:px-3 py-1.5 sm:py-2">
                    {t("journal.date")}
                  </TableHead>
                  <TableHead className="w-32 px-2 sm:px-3 py-1.5 sm:py-2">
                    {t("page.documents.tags")}
                  </TableHead>
                  <TableHead className="w-32 px-2 sm:px-3 py-1.5 sm:py-2">
                    {t("page.documents.links")}
                  </TableHead>
                  <TableHead className="w-40 px-2 sm:px-3 py-1.5 sm:py-2">
                    {t("page.documents.meta")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {docs.map((document, index) => (
                  <DocumentRow
                    key={`${document.filename}-${index}`}
                    document={document}
                    ledgerOwner={ledgerOwner}
                    ledgerName={ledgerName}
                    onActivate={() =>
                      fileNavigate(ledgerId, "file", document.filename)
                    }
                  />
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </QueryView>

      <RelatedLinks
        links={[
          {
            label: t("common.relatedLinks.journal"),
            to: `/ledger/${ledgerOwner}/${ledgerName}/journal`,
          },
          {
            label: t("common.relatedLinks.files"),
            to: getLedgerFilesRootPath(ledgerOwner, ledgerName),
          },
          {
            label: t("common.relatedLinks.events"),
            to: `/ledger/${ledgerOwner}/${ledgerName}/events`,
          },
        ]}
      />
    </LedgerPage>
  );
}
