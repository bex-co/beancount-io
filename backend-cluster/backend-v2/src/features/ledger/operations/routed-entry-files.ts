import {
  rethrowFavaError,
  unwrapFavaResponse,
  type BcioOptionsPublic,
  type FavaApiClient,
} from "@/foundation/fava";
import {
  routeEntry,
  type EntryRoute,
} from "@/features/ledger/utils/entry-file-resolver";
import { LEDGER_ENTRY_POINT } from "@/features/ledger/utils/ledger-entry-point";
import { operationNotAllowedFromCause } from "@/features/ledger/utils/operation-not-allowed-from-cause";
import {
  ServiceUnavailableError,
  UnconfirmedWriteError,
} from "@/shared/errors";
import { logger } from "@/shared/logger";

/**
 * Which file each new entry goes to, and that file's creation: the one
 * implementation behind every caller of the ledger's bulk write, whose own
 * default is `main.bean` whatever the ledger's options say. A bank import
 * that called it without these wrote every row there (w31-routine/678).
 */
const routingLogger = logger.child({ module: "routed-entry-files" });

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
 * Each routed file must exist before the entries are committed. `check` asks
 * the ledger whether it accepts them, and runs before any file is created: a
 * refused write (unbalanced, a new bean-check error, the directive limit)
 * must not leave an empty routed file and a "chore: create file" commit
 * behind (w21/683, w31-routine/092).
 *
 * A preview passes no `check` and creates nothing. It still asks after a file
 * with an unportable path, so it is refused, naming the option, as its commit
 * is (w31-routine/451).
 */
export async function ensureRoutedFiles({
  client,
  owner,
  repo,
  routes,
  check,
}: RoutedLedger & {
  routes: EntryRoute[];
  check?: () => Promise<unknown>;
}): Promise<void> {
  const byPath = new Map(routes.map((route) => [route.path, route]));
  const missing: string[] = [];
  for (const { path, newFileRefusal } of byPath.values()) {
    if (!check && !newFileRefusal) continue;
    const existing = await client.ledgers
      .getLedgerFile(owner, repo, { path })
      .catch(rethrowFavaError("check for the ledger file"));
    if (existing.data.success && existing.data.data) continue;
    if (newFileRefusal) throw newFileRefusal;
    missing.push(path);
  }
  if (!check || missing.length === 0) return;
  await check();
  for (const path of missing) {
    routingLogger.info("Creating missing ledger file", {
      filename: path,
      ledgerOwner: owner,
      ledgerName: repo,
    });
    const operation = "create ledger file before inserting entry";
    await unwrapFavaResponse(
      client.ledgers.createLedgerFile(owner, repo, {
        path,
        content: "",
        message: "chore: create file",
      }),
      operation,
      (cause) => {
        const error = operationNotAllowedFromCause(operation, cause);
        // The entries have not been sent, and a repeat takes an empty file as
        // it finds it: to the caller this is an outage (w31-routine/791).
        return error instanceof UnconfirmedWriteError
          ? new ServiceUnavailableError("Ledger API")
          : error;
      },
    );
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
