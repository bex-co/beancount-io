import { LedgerPage, LedgerPageHeading } from "@/common/components/ledger-page";
import { RelatedLinks } from "@/common/components/related-links";
import { getLedgerFilesRootPath } from "@/common/hooks/use-file-navigate";
import { useQuery } from "@apollo/client/react";
import { Fragment } from "react";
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
import { useTranslations } from "@/common/hooks/use-translations";
import { formatUngrouped } from "@/common/lib/format/format-number";
import { useLedger } from "@/common/hooks/use-ledger";
import { QueryView } from "@/common/components/query-view";

export default function LedgerErrorsPage() {
  const { t, i18n } = useTranslations();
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

  return (
    <LedgerPage className="space-y-5 sm:space-y-6">
      <LedgerPageHeading
        title={t("page.errors.errors")}
        description={t("common.pageDescription.errors", {
          ledgerName: ledgerDisplayName ?? ledgerName,
        })}
      />

      <QueryView
        loading={loading}
        error={error}
        onRetry={refetch}
        data={rows}
        loadingSlot={
          <div className="space-y-4">
            <div className="rounded-md border">
              <Table aria-label={t("page.errors.errors")}>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("page.errors.errorMessage")}</TableHead>
                    <TableHead>{t("page.documents.filename")}</TableHead>
                    <TableHead>{t("page.errors.line")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {Array.from({ length: 5 }).map((_, i) => (
                    <TableRow key={i}>
                      <TableCell>
                        <Skeleton className="h-4 w-full" />
                      </TableCell>
                      <TableCell>
                        <Skeleton className="h-4 w-32" />
                      </TableCell>
                      <TableCell>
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
            <Table aria-label={t("page.errors.errors")}>
              <TableHeader>
                <TableRow>
                  {/* A long path can otherwise take almost all of a narrow
                      table, leaving room for one letter of the message. */}
                  <TableHead className="w-[48%] min-w-40 px-2 py-1.5 sm:w-[60%] sm:px-3 sm:py-2">
                    {t("page.errors.errorMessage")}
                  </TableHead>
                  <TableHead className="px-1 py-1.5 max-[360px]:px-0.5 sm:w-[25%] sm:px-3 sm:py-2">
                    {t("page.documents.filename")}
                  </TableHead>
                  <TableHead className="w-px whitespace-nowrap px-1 py-1.5 max-[360px]:px-0.5 sm:w-[15%] sm:px-3 sm:py-2">
                    {t("page.errors.line")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {r.map((err, index) => (
                  <TableRow
                    key={`${err.filename ?? ""}-${String(err.lineno ?? 0)}-${index}`}
                    className="hover:bg-muted/50"
                  >
                    <TableCell className="px-2 py-1.5 align-top font-medium sm:px-3 sm:py-2 sm:align-middle">
                      <div className="flex items-start gap-2">
                        <AlertCircle className="h-4 w-4 text-destructive mt-0.5 shrink-0" />
                        {/* The ledger's fix comes with its error, as REST,
                            MCP and mobile show it (w5/1380). */}
                        <div className="space-y-1 text-sm">
                          <p>{err.message}</p>
                          {err.hint && (
                            <p className="font-normal text-muted-foreground">
                              {err.hint}
                            </p>
                          )}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="px-1 py-1.5 align-top max-[360px]:px-0.5 sm:px-3 sm:py-2 sm:align-middle">
                      <div className="flex items-start gap-1 text-sm text-muted-foreground max-[360px]:flex-col sm:gap-2">
                        <FileText className="mt-0.5 h-4 w-4 shrink-0" />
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
                            className="min-w-0 rounded wrap-anywhere underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            {err.filename.split("/").map((segment, index) => (
                              <Fragment key={index}>
                                {index > 0 && (
                                  <>
                                    /<wbr />
                                  </>
                                )}
                                {segment}
                              </Fragment>
                            ))}
                          </Link>
                        ) : (
                          <span className="min-w-0 wrap-anywhere">
                            {t("page.errors.unknownFile")}
                          </span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="px-1 py-1.5 align-top max-[360px]:px-0.5 sm:px-3 sm:py-2 sm:align-middle">
                      <div className="flex items-center gap-1 text-sm text-muted-foreground sm:gap-2">
                        <Hash className="h-4 w-4 shrink-0" />
                        <span className="whitespace-nowrap">
                          {err.lineno
                            ? `${t("page.errors.line")} ${formatUngrouped(err.lineno, i18n.language)}`
                            : t("common.unknown")}
                        </span>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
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
