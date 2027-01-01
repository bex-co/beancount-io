import "./english";
import { LedgerPage, LedgerPageHeading } from "@/common/components/ledger-page";
import { RelatedLinks } from "@/common/components/related-links";
import { getLedgerFilesRootPath } from "@/common/hooks/use-file-navigate";
import { useQuery } from "@apollo/client/react";
import { Fragment, useId } from "react";
import { GetLedgerErrorsDocument } from "@/graphql/definitions";
import { Link, useParams } from "@tanstack/react-router";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/common/components/ui/table";
import { Skeleton } from "@/common/components/ui/skeleton";
import { AlertCircle, FileText, Hash } from "lucide-react";
import { createLedgerId } from "@/common/lib/utils/encode";
import { useRefreshFailedToast } from "@/common/hooks/use-refresh-failed-toast";
import { useTranslations } from "@/common/hooks/use-translations";
import { formatUngrouped } from "@/common/lib/format/format-number";
import { useLedger } from "@/common/providers/ledger-provider";
import { QueryView } from "@/common/components/query-view";

export default function LedgerErrorsPage() {
  const { t, i18n } = useTranslations();
  const titleId = useId();
  const { ledgerOwner, ledgerName } = useParams({
    from: "/ledger/$ledgerOwner/$ledgerName/errors",
  });
  const ledgerId = createLedgerId(ledgerOwner, ledgerName);
  const { ledgerName: ledgerDisplayName } = useLedger();
  const { data, loading, error, refetch } = useQuery(GetLedgerErrorsDocument, {
    variables: {
      ledgerId: ledgerId,
    },
  });

  const rows = data?.getLedgerErrors ?? [];
  // A failed refresh keeps the rows, as the sidebar keeps their count, and
  // one Try Again reads both. An empty list is not kept: it would go on
  // saying that the ledger has no errors.
  const hasRows = rows.length > 0;
  useRefreshFailedToast(data ? error : undefined, () => void refetch(), {
    reading: loading && Boolean(data),
  });

  return (
    <LedgerPage className="space-y-5 sm:space-y-6">
      <LedgerPageHeading
        title={<span id={titleId}>{t("page.errors.errors")}</span>}
        description={t("common.pageDescription.errors", {
          ledgerName: ledgerDisplayName ?? ledgerName,
        })}
      />

      <QueryView
        loading={loading && !hasRows}
        error={hasRows ? undefined : error}
        onRetry={refetch}
        data={data && rows}
        loadingSlot={
          <div className="space-y-4">
            <div className="rounded-md border">
              <Table
                role="table"
                aria-labelledby={titleId}
                className="max-sm:block"
              >
                <TableHeader className="hidden sm:table-header-group">
                  <TableRow>
                    <TableHead>{t("page.errors.errorMessage")}</TableHead>
                    <TableHead>{t("page.documents.filename")}</TableHead>
                    <TableHead>{t("page.errors.line")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody role="rowgroup" className="max-sm:block">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <TableRow key={i} role="row" className="max-sm:grid">
                      <TableCell role="cell">
                        <Skeleton className="h-4 w-full" />
                      </TableCell>
                      <TableCell role="cell" className="max-sm:pt-0">
                        <Skeleton className="h-4 w-32" />
                      </TableCell>
                      <TableCell role="cell" className="hidden sm:table-cell">
                        <Skeleton className="h-4 w-16" />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>
        }
        errorMessage={t("page.errors.failedToLoadErrors")}
        isEmpty={(r) => r.length === 0}
        emptySlot={
          <div className="space-y-4">
            <div className="flex items-center justify-center py-12">
              <div className="text-center">
                <AlertCircle className="h-12 w-12 text-muted-foreground/50 mx-auto mb-4" />
                <h2 className="text-lg font-medium text-foreground mb-2">
                  {t("page.errors.noErrorsFound")}
                </h2>
                <p className="text-muted-foreground">
                  {t("page.errors.allEntriesParsedSuccessfully")}
                </p>
              </div>
            </div>
          </div>
        }
      >
        {(r) => (
          <div className="rounded-md border">
            {/* Keep table semantics when its rows stack on a narrow screen. */}
            <Table
              role="table"
              aria-labelledby={titleId}
              className="max-sm:block"
            >
              <TableHeader className="hidden sm:table-header-group">
                <TableRow>
                  <TableHead className="w-[60%] min-w-40 px-3 py-2">
                    {t("page.errors.errorMessage")}
                  </TableHead>
                  <TableHead className="w-[25%] px-3 py-2">
                    {t("page.documents.filename")}
                  </TableHead>
                  <TableHead className="w-[15%] whitespace-nowrap px-3 py-2">
                    {t("page.errors.line")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody role="rowgroup" className="max-sm:block">
                {r.map((err, index) => {
                  const lineLabel = err.lineno
                    ? `${t("page.errors.line")} ${formatUngrouped(err.lineno, i18n.language)}`
                    : null;
                  const inlineLine = lineLabel && (
                    <>
                      {" "}
                      <span className="ms-1 inline-block whitespace-nowrap sm:hidden">
                        {lineLabel}
                      </span>
                    </>
                  );
                  return (
                    <TableRow
                      key={`${err.filename ?? ""}-${String(err.lineno ?? 0)}-${index}`}
                      role="row"
                      className="max-sm:grid"
                    >
                      <TableCell
                        role="cell"
                        className="min-w-0 px-2 py-1 font-medium sm:px-3 sm:py-2"
                      >
                        <div className="flex items-start gap-2">
                          <AlertCircle
                            aria-hidden="true"
                            className="h-4 w-4 text-destructive mt-0.5 shrink-0"
                          />
                          {/* The ledger's fix comes with its error, as REST,
                            MCP and mobile show it (w5/1380). */}
                          <div className="min-w-0 space-y-1 wrap-anywhere text-sm">
                            <p>{err.message}</p>
                            {err.hint && (
                              <p className="font-normal text-muted-foreground">
                                {err.hint}
                              </p>
                            )}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell
                        role="cell"
                        className="min-w-0 px-2 pb-1 pt-0 sm:px-3 sm:py-2"
                      >
                        <div className="flex items-start gap-2 text-sm text-muted-foreground">
                          <FileText
                            aria-hidden="true"
                            className="mt-0.5 h-4 w-4 shrink-0"
                          />
                          {err.filename ? (
                            // The source location is the row's only action, so it
                            // is a real link: keyboard users reach it, and
                            // ⌘/Ctrl-click opens it in a new tab (w5/1238).
                            <Link
                              to="/ledger/$ledgerOwner/$ledgerName/files/blob/$branch/$"
                              params={{
                                ledgerOwner,
                                ledgerName,
                                branch: "main",
                                _splat: err.filename,
                              }}
                              search={{
                                editMode: true,
                                lineNumber: err.lineno || undefined,
                              }}
                              dir="auto"
                              aria-label={
                                lineLabel
                                  ? `${err.filename}, ${lineLabel}`
                                  : undefined
                              }
                              className="min-w-0 rounded wrap-anywhere underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              <span>
                                {err.filename
                                  .split("/")
                                  .map((segment, index, segments) => (
                                    <Fragment key={index}>
                                      <span className="max-sm:inline-block max-sm:max-w-full max-sm:align-top">
                                        {segment}
                                        {index < segments.length - 1 && "/"}
                                      </span>
                                      {index < segments.length - 1 && <wbr />}
                                    </Fragment>
                                  ))}
                              </span>
                              {inlineLine}
                            </Link>
                          ) : (
                            <span className="min-w-0 wrap-anywhere">
                              {t("page.errors.unknownFile")}
                              {inlineLine}
                            </span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell
                        role="cell"
                        className="hidden px-3 py-2 sm:table-cell"
                      >
                        <div className="flex items-center gap-2 text-sm text-muted-foreground">
                          <Hash
                            aria-hidden="true"
                            className="h-4 w-4 shrink-0"
                          />
                          <span className="whitespace-nowrap">
                            {lineLabel ?? t("common.unknown")}
                          </span>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </QueryView>

      <RelatedLinks
        links={[
          {
            label: t("common.relatedLinks.files"),
            to: getLedgerFilesRootPath(ledgerOwner, ledgerName),
          },
          {
            label: t("common.relatedLinks.statistics"),
            to: `/ledger/${ledgerOwner}/${ledgerName}/statistics`,
          },
          {
            label: t("common.relatedLinks.journal"),
            to: `/ledger/${ledgerOwner}/${ledgerName}/journal`,
          },
        ]}
      />
    </LedgerPage>
  );
}
