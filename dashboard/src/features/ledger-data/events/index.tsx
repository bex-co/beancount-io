import "./english";
import { LedgerPage, LedgerPageHeading } from "@/common/components/ledger-page";
import { RelatedLinks } from "@/common/components/related-links";
import { getLedgerFilesRootPath } from "@/common/hooks/use-file-navigate";
import { useParams } from "@tanstack/react-router";
import { useQuery } from "@apollo/client/react";
import { useState, useMemo, useEffect, useRef } from "react";
import { useLedgerSearchParams } from "@/common/providers/ledger-search-params-provider";
import { Badge } from "@/common/components/ui/badge";
import { Button } from "@/common/components/ui/button";
import { Input } from "@/common/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/common/components/ui/table";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/common/components/ui/dropdown-menu";
import { Calendar, Filter, ChevronDown } from "lucide-react";
import { GetLedgerEventsDocument } from "@/graphql/definitions";
import { formatDateISO } from "@/common/lib/format/format-date-iso";
import { createLedgerId } from "@/common/lib/utils/encode";
import { useRefreshFailedToast } from "@/common/hooks/use-refresh-failed-toast";
import { useTranslations } from "@/common/hooks/use-translations";
import { EmptyState } from "@/common/components/empty-state";
import { QueryView } from "@/common/components/query-view";
import { useLedger } from "@/common/providers/ledger-provider";
import { Skeleton } from "@/common/components/ui/skeleton";
import { eventTypeLabel } from "./event-type-label";
import { useFormatCount } from "@/common/hooks/use-format-count";

/**
 * Events page component
 * Displays a timeline chart and event tables for ledger events
 */
export default function LedgerEventsPage() {
  const { t } = useTranslations();
  const formatCount = useFormatCount();
  const { ledgerOwner, ledgerName } = useParams({
    from: "/ledger/$ledgerOwner/$ledgerName/events",
  });
  const ledgerId = createLedgerId(ledgerOwner, ledgerName);
  const { ledgerName: ledgerDisplayName } = useLedger();
  // null is "no type constraint", never an authored type: a real event
  // type may be spelled "all" (w4/271).
  const [selectedEventType, setSelectedEventType] = useState<string | null>(
    null,
  );
  const [searchTerm, setSearchTerm] = useState<string>("");

  // Get ledger searchParams from topbar
  const ledgerFilters = useLedgerSearchParams();

  const { data, loading, error, refetch } = useQuery(GetLedgerEventsDocument, {
    variables: {
      ledgerId: ledgerId,
      time: ledgerFilters.searchParams.time,
      filter: ledgerFilters.searchParams.filter,
      account: ledgerFilters.searchParams.account,
    },
    skip: !ledgerId,
  });

  // Track topbar filter changes
  const topbarFilterKey = useMemo(
    () =>
      JSON.stringify({
        time: ledgerFilters.searchParams.time,
        filter: ledgerFilters.searchParams.filter,
        account: ledgerFilters.searchParams.account,
      }),
    [
      ledgerFilters.searchParams.time,
      ledgerFilters.searchParams.filter,
      ledgerFilters.searchParams.account,
    ],
  );
  const previousTopbarFilterKeyRef = useRef(topbarFilterKey);

  // Reset local searchParams when topbar searchParams change (scheduled asynchronously to avoid cascading renders)
  useEffect(() => {
    if (previousTopbarFilterKeyRef.current !== topbarFilterKey) {
      previousTopbarFilterKeyRef.current = topbarFilterKey;
      // Use queueMicrotask to schedule the state updates asynchronously
      queueMicrotask(() => {
        setSearchTerm("");
        setSelectedEventType(null);
      });
    }
  }, [topbarFilterKey]);

  const events = useMemo(
    () => data?.getLedgerEvents || [],
    [data?.getLedgerEvents],
  );
  // A failed refresh keeps the events, as Errors keeps its rows.
  const hasEvents = events.length > 0;
  useRefreshFailedToast(data ? error : undefined, () => void refetch(), {
    reading: loading && Boolean(data),
  });

  // Get unique event types for filter dropdown
  const eventTypes = useMemo(() => {
    return Array.from(new Set(events.map((event) => event.type))).sort();
  }, [events]);

  // Filter events based on selected type and search term
  const filteredEvents = useMemo(() => {
    return events.filter((event) => {
      const matchesType =
        selectedEventType === null || event.type === selectedEventType;
      const matchesSearch =
        searchTerm === "" ||
        event.description.toLowerCase().includes(searchTerm.toLowerCase()) ||
        event.type.toLowerCase().includes(searchTerm.toLowerCase());
      return matchesType && matchesSearch;
    });
  }, [events, selectedEventType, searchTerm]);

  const typeLabel = (type: string) =>
    eventTypeLabel(
      type,
      t("page.accounts.allTypes"),
      t("page.events.emptyType"),
    );

  const hasLedgerFilters = Boolean(
    ledgerFilters.searchParams.time ||
    ledgerFilters.searchParams.filter ||
    ledgerFilters.searchParams.account,
  );

  return (
    <LedgerPage className="space-y-5 sm:space-y-6">
      <LedgerPageHeading
        title={t("page.events.events")}
        description={t("common.pageDescription.events", {
          ledgerName: ledgerDisplayName ?? ledgerName,
        })}
      />

      <QueryView
        loading={loading && !hasEvents}
        error={hasEvents ? undefined : error}
        onRetry={refetch}
        data={data && events}
        loadingSlot={
          <div className="space-y-3">
            <div className="flex gap-4">
              <Skeleton className="h-9 w-64" />
              <Skeleton className="h-9 w-32" />
            </div>
            <div className="space-y-2">
              {Array.from({ length: 8 }).map((_, i) => (
                <Skeleton key={i} className="h-10 w-full" />
              ))}
            </div>
          </div>
        }
        isEmpty={(e) => e.length === 0}
        emptySlot={
          <EmptyState
            iconName="Calendar"
            title={t("page.events.noEventsFound")}
            // An empty read under an active topbar filter says nothing about
            // the ledger as a whole, so it must not claim the ledger has no
            // events. The nested local-search branch already makes the same
            // distinction.
            description={
              hasLedgerFilters
                ? t("page.events.noEventsMatchFilters")
                : t("page.events.noEventsFoundForLedger")
            }
          />
        }
      >
        {() => (
          <>
            {/* Filters and Table */}
            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row gap-4 items-start sm:items-center justify-between">
                <div className="flex flex-col sm:flex-row gap-4 flex-1">
                  {/* Search Input */}
                  <div className="relative flex-1 max-w-sm">
                    <Input
                      type="search"
                      aria-label={t("page.events.searchEvents")}
                      placeholder={t("page.events.searchEvents")}
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                    />
                  </div>

                  {/* Event Type Filter */}
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="outline">
                        <Filter className="h-4 w-4 mr-2" />
                        {selectedEventType === null ? (
                          t("page.accounts.allTypes")
                        ) : (
                          <span dir={selectedEventType ? "auto" : undefined}>
                            {typeLabel(selectedEventType)}
                          </span>
                        )}
                        <ChevronDown className="h-4 w-4 ml-2" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent>
                      <DropdownMenuItem
                        key="all-types"
                        onClick={() => setSelectedEventType(null)}
                      >
                        {t("page.accounts.allTypes")}
                      </DropdownMenuItem>
                      {eventTypes.map((type) => (
                        <DropdownMenuItem
                          key={`type:${type}`}
                          onClick={() => setSelectedEventType(type)}
                        >
                          <span dir={type ? "auto" : undefined}>
                            {typeLabel(type)}
                          </span>
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>

                {/* Results Count */}
                <div
                  aria-live="polite"
                  aria-atomic="true"
                  className="text-sm text-muted-foreground"
                >
                  {t("page.events.eventsCount", {
                    filtered: formatCount(filteredEvents.length),
                    total: formatCount(events.length),
                  })}
                </div>
              </div>

              <div>
                <div aria-live="polite" aria-atomic="true">
                  {filteredEvents.length === 0 && (
                    <div className="text-center py-8">
                      <Calendar className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
                      <h2 className="text-lg font-medium mb-2">
                        {t("page.events.noEventsFound")}
                      </h2>
                      <p className="text-muted-foreground">
                        {t("page.events.noEventsMatchFilters")}
                      </p>
                    </div>
                  )}
                </div>
                {filteredEvents.length > 0 && (
                  <div>
                    <Table aria-label={t("page.events.events")}>
                      <TableHeader className="bg-muted/50">
                        <TableRow>
                          <TableHead className="px-2 sm:px-3 py-1.5 sm:py-2">
                            {t("journal.date")}
                          </TableHead>
                          <TableHead className="min-w-22 px-2 sm:px-3 py-1.5 sm:py-2">
                            {t("page.accounts.type")}
                          </TableHead>
                          <TableHead className="px-2 sm:px-3 py-1.5 sm:py-2">
                            {t("page.events.description")}
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {filteredEvents.map((event, index) => (
                          <TableRow key={`${event.date}-${index}`}>
                            <TableCell className="font-mono text-sm whitespace-nowrap px-2 sm:px-3 py-1.5 sm:py-2">
                              {formatDateISO(event.date)}
                            </TableCell>
                            <TableCell className="px-2 sm:px-3 py-1.5 sm:py-2">
                              <Badge
                                dir={event.type ? "auto" : undefined}
                                variant="outline"
                                className="max-w-20 whitespace-normal [overflow-wrap:anywhere] sm:max-w-full"
                              >
                                {typeLabel(event.type)}
                              </Badge>
                            </TableCell>
                            <TableCell className="px-2 sm:px-3 py-1.5 sm:py-2">
                              <span dir="auto">{event.description}</span>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </QueryView>

      <RelatedLinks
        links={[
          {
            label: t("common.relatedLinks.documents"),
            to: `/ledger/${ledgerOwner}/${ledgerName}/documents`,
          },
          {
            label: t("common.relatedLinks.journal"),
            to: `/ledger/${ledgerOwner}/${ledgerName}/journal`,
          },
          {
            label: t("common.relatedLinks.files"),
            to: getLedgerFilesRootPath(ledgerOwner, ledgerName),
          },
        ]}
      />
    </LedgerPage>
  );
}
