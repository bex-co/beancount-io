import {
  rethrowFavaError,
  type BcioOptionsPublic,
  type FavaApiClient,
} from "@/foundation/fava";
import {
  routeEntry,
  type EntryRoute,
} from "@/features/ledger/utils/entry-file-resolver";
import { LEDGER_ENTRY_POINT } from "@/features/ledger/utils/ledger-entry-point";

/**
 * Which file each new entry goes to: the one implementation behind every
 * caller of the ledger's bulk write, whose own default is `main.bean` whatever
 * the ledger's options say. A bank import that called it without these wrote
 * every row there (w31-routine/678).
 */

interface RoutedLedger {
  client: Pick<FavaApiClient, "ledgers" | "reports">;
  owner: string;
  repo: string;
}

/**
 * Each entry's route by the ledger's `custom "beancountio-option"` lines, in
 * order. Refused when an option names no usable file; `wayAround` is what the
 * refusal offers besides fixing the option ({@link routeEntry}).
 */
export async function routeEntries({
  client,
  owner,
  repo,
  entries,
  wayAround,
}: RoutedLedger & {
  entries: { type: Parameters<typeof routeEntry>[0]; date: Date }[];
  wayAround?: string;
}): Promise<EntryRoute[]> {
  const response = await client.reports
    .getLedgerBcioOptions(owner, repo)
    .catch(rethrowFavaError("get the ledger's Beancount.io options"));
  const options: BcioOptionsPublic | undefined = response.data.success
    ? response.data.data
    : undefined;
  return entries.map(({ type, date }) =>
    options
      ? routeEntry(type, date, options, wayAround)
      : { path: LEDGER_ENTRY_POINT },
  );
}

/**
 * Refuse a route to a new file whose path not every system can store, naming
 * the option, in a preview as in the write (w31-routine/451). Any other file
 * that is not there yet is created by the entries' own commit, so undoing that
 * commit leaves nothing behind, and nor does a write the ledger refuses
 * (w21/683, w31-routine/092, w31-routine/789).
 */
export async function refuseUnstorableRoutes({
  client,
  owner,
  repo,
  routes,
}: RoutedLedger & { routes: EntryRoute[] }): Promise<void> {
  const byPath = new Map(routes.map((route) => [route.path, route]));
  for (const { path, newFileRefusal } of byPath.values()) {
    if (!newFileRefusal) continue;
    const existing = await client.ledgers
      .getLedgerFile(owner, repo, { path })
      .catch(rethrowFavaError("check for the ledger file"));
    if (!existing.data.success || !existing.data.data) throw newFileRefusal;
  }
}

/**
 * What a write's message adds when it routed to files nothing included: the
 * same commit includes them from the entry point (w23-routine/062).
 */
export function includedFilesNote(
  includedFiles: readonly string[],
  dryRun = false,
): string {
  return includedFiles.length > 0
    ? `; ${LEDGER_ENTRY_POINT} ${dryRun ? "would include" : "now includes"} ${includedFiles.join(", ")}`
    : "";
}
