import type { QueryResult } from "@rustledger/wasm";
import { parseLedgerId } from "@/shared/str";
import type { IGiteaClientFactory } from "@/foundation/clients/gitea-client-factory";
import {
  failedBalanceDiffs,
  parseLedgerFiles,
  queryLedgerFilesResult,
  type LedgerSnapshot,
  type LoadedLedger,
} from "@/foundation/rustledger";
import {
  loadCachedFileMapForRepo,
  type GiteaCommitClient,
} from "@/foundation/clients/load-cached-ledger-file-map";
import {
  isPlainPrint,
  stockPrintText,
} from "@/foundation/rustledger/stock-print";
import type { CacheHelper } from "@/shared/cache";
import { BadUserInputError } from "@/shared/errors";
import { MAX_DROPPED } from "@/foundation/rustledger/stock-integer-arguments";
import {
  queryResultToShellResult,
  queryResultToText,
} from "./ledger-shell-mappers";
import { bqlComplexityRefusal } from "./bql-complexity";
import { bqlQuoteRefusal } from "./bql-quote-refusal";
import { readStoredQueryCommand, resolveStoredQuery } from "./stored-query";
import { stripBqlBlockComments } from "./bql-comments";
import { withMetaAsWritten } from "./bql-meta-order";
import {
  extractSelectAliasInfo,
  sourceSelectHeaders,
  type SelectAliasInfo,
} from "./bql-select-aliases";
import { planStockStrings, type StockStringPlan } from "./bql-stock-strings";
import { foldBqlColumnFrom } from "./bql-from-fold";
import { dropPostingsFromForWindows } from "./bql-from-windows";
import { rescueInnerTableFrom } from "./bql-from-inner-tables";
import { routeIntegerLiterals } from "./bql-int-literals";
import { unquoteBqlFromTables } from "./bql-from-quotes";
import { stripBqlStatementTerminator } from "./bql-terminator";
import { unquoteBqlAliases } from "./bql-alias-quotes";
import { rewriteBqlBetween } from "./bql-between";
import { foldBqlIdentifierCase } from "./bql-identifier-case";
import { foldBqlWhitespace } from "./bql-whitespace";
import {
  applyDiscrepancy,
  discrepancyKey,
  planDiscrepancy,
} from "./bql-balances-discrepancy";

/**
 * The ONE BQL text pipeline — every shell mode normalizes through it, and
 * `verify:rustledger` pins it against the live engine, so the order exists in
 * exactly one place. Whitespace first (every later stage — and the engine's
 * own ASCII-only tokenizer — sees plain gaps), then comments (a `;` or `FROM`
 * inside one is not syntax), then quoted aliases (`AS "p"` is `AS p`), then
 * identifier case (columns and aliases resolve exactly in the engine,
 * case-insensitively in stock), then BETWEEN (the engine refuses it over a
 * NULL where it accepts the ordering pair), then unquote (quoted names classify as their
 * bare selves), then the window rescue (a top-level window over `FROM
 * postings` drops to the bare form the engine numbers, before any stage reads
 * the FROM), then the terminator (a trailing `;` breaks bare-table
 * resolution), then the integer routing (dead-zone literals join the decimal
 * path and huge LIMITs cap before any stage reads magnitude), then the
 * inner-table rescue (a `)`-terminated bare table resolves column-first),
 * then the fold last (it must see the unterminated query so trailing-`;` and
 * bare-EOF fold columns join the parenthesized entry-filter form).
 */
export function normalizeBqlQueryForEngine(query: string): string {
  return foldBqlColumnFrom(
    rescueInnerTableFrom(
      routeIntegerLiterals(
        stripBqlStatementTerminator(
          dropPostingsFromForWindows(
            unquoteBqlFromTables(
              rewriteBqlBetween(
                foldBqlIdentifierCase(
                  unquoteBqlAliases(
                    stripBqlBlockComments(foldBqlWhitespace(query)),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

/**
 * Names each unaliased expression column with its source text, as stock
 * beanquery does (w23-routine/216), instead of the engine's re-rendering of it. Only
 * when the SELECT list lines up with the engine's columns one for one: a
 * wildcard, a PIVOT (`sourceSelectHeaders` gives up on both, w31-routine/159), or
 * anything the scan cannot place keeps the engine's names.
 */
function withSourceHeaders(result: QueryResult, folded: string): QueryResult {
  const headers = sourceSelectHeaders(
    stripBqlStatementTerminator(stripBqlBlockComments(folded)),
  );
  if (headers === undefined || headers.length !== result.columns.length) {
    return result;
  }
  return {
    ...result,
    columns: result.columns.map((name, index) => headers[index] ?? name),
  };
}

/**
 * Compatibility DTO shared with existing dashboard/generated clients.
 * Rustledger 0.21 exposes BQL table results only, so `queryShell()` currently
 * returns the `table` arm. Named `run` and `.run` commands return the stored
 * statement's result. An empty command lists the available names in a user
 * input error. Keep the text arm until a coordinated contract migration.
 */
export type ShellQueryResult = {
  resultType: "table" | "text";
  table?: {
    types: { name: string; dtype: string }[];
    rows: (string | number | boolean | null | Record<string, unknown>)[][];
    t?: string;
  };
  text?: {
    contents: string;
    t?: string;
  };
};

export type ShellTextResult = { text: string; rowCount: number };

/**
 * BQL query shell backed by the in-process rustledger WASM engine — replacing
 * the Python fava_api `shell.queryShell*` HTTP calls. Loads the ledger's
 * `.bean` files straight from Gitea into a FileMap and runs the query
 * in-process. Access control is preserved: `getPublicApiClient(ledgerId,
 * userId)` resolves the same public/private access the fava path did.
 */
export class LedgerShellService {
  constructor(
    private readonly giteaClientFactory: IGiteaClientFactory,
    private readonly cacheHelper: CacheHelper,
  ) {}

  private async loadLedger(
    ledgerId: string,
    userId: string | undefined,
  ): Promise<LoadedLedger> {
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    const client = await this.giteaClientFactory.getPublicApiClient(
      ledgerId,
      userId,
    );
    return loadCachedFileMapForRepo(
      client as GiteaCommitClient,
      this.cacheHelper,
      ledgerOwner,
      ledgerName,
    );
  }

  /**
   * Runs the query on the engine, answers `balances.discrepancy`, which the
   * engine leaves NULL, from the validator's differences (w23-routine/196), and
   * lists metadata keys as written (w5/1246). Returns the SELECT aliases the
   * renderers type columns by.
   */
  private async runQuery(
    ledgerId: string,
    userId: string | undefined,
    query: string,
  ): Promise<{
    result: QueryResult;
    aliases: SelectAliasInfo;
    stockStrings: StockStringPlan | undefined;
    normalized: string;
  }> {
    const command = readStoredQueryCommand(query);
    // Direct BQL is checked before fetching a FileMap. A named query needs the
    // authorized snapshot first so we can check its stored BQL before execution.
    if (!command) assertBqlReady(query);
    const { files, entryPoint, repoPaths } = await this.loadLedger(
      ledgerId,
      userId,
    );
    let parsed: Promise<LedgerSnapshot> | undefined;
    const snapshot = () =>
      (parsed ??= parseLedgerFiles(files, entryPoint, { repoPaths }));
    if (command) {
      query = resolveStoredQuery(command.name, (await snapshot()).directives);
      assertBqlReady(query);
    }
    const folded = foldBqlWhitespace(query);
    // Plan on the normalized text, not the folded one: the comment, alias-
    // quote and table-quote stages rewrite supported spellings (`AS "d"`,
    // `/* … */`, `FROM "balances"`) into the bare forms the planner
    // recognizes, and planning before them refuses those spellings — or, for
    // a quoted table, leaves the cell silently NULL — where the engine
    // answers exactly like the bare form (w23-routine/188, w23-routine/115).
    // Every later stage is a proven no-op for the decision (ordinals are
    // exempt from integer routing, the fold never targets balances, the
    // window rescue only touches inner FROMs), so planning last sees the
    // same decision on every other query. The appended key columns are
    // lowercase bare names, already normalized; the second pass only
    // collapses the whitespace the append leaves behind.
    const normalized = normalizeBqlQueryForEngine(query);
    const plan = planDiscrepancy(normalized);
    const result = await queryLedgerFilesResult(
      files,
      entryPoint,
      plan.kind === "fill"
        ? normalizeBqlQueryForEngine(plan.query)
        : normalized,
      { repoPaths },
    );
    assertQuerySucceeded(result);
    const answer =
      plan.kind === "fill"
        ? applyDiscrepancy(result, plan, balanceDiffs(await snapshot()))
        : result;
    // Aliases extract from whitespace-folded text: the scan's gaps are ASCII
    // (w23-routine/162), while the full pipeline's rewrites would hide the list.
    const aliases = extractSelectAliasInfo(folded);
    // Stock-string rewrites resolve positionally on the normalized query the
    // engine ran (w31-routine/617), so unquoted tables, window FROM drops, and
    // duplicate aliases match the exact result columns.
    const stockStrings = planStockStrings(normalized);
    const ordered = await withMetaAsWritten(
      withSourceHeaders(answer, folded),
      aliases,
      async () => (await snapshot()).directives,
    );
    return { result: ordered, aliases, stockStrings, normalized };
  }

  async queryShell(params: {
    ledgerId: string;
    userId: string | undefined;
    query: string;
  }): Promise<ShellQueryResult> {
    const { ledgerId, userId, query } = params;
    const { result, aliases, stockStrings } = await this.runQuery(
      ledgerId,
      userId,
      query,
    );
    return queryResultToShellResult(
      result,
      aliases.roots,
      aliases.heads,
      stockStrings,
    );
  }

  async queryShellText(params: {
    ledgerId: string;
    userId: string | undefined;
    query: string;
  }): Promise<ShellTextResult> {
    const { ledgerId, userId, query } = params;
    const { result, aliases, stockStrings, normalized } = await this.runQuery(
      ledgerId,
      userId,
      query,
    );
    // The engine answers the same normalized text from the snapshot's
    // entries; as text it is Beancount, not a one-column table (w31-routine/418).
    if (isPlainPrint(normalized)) {
      return { text: stockPrintText(result), rowCount: result.rows.length };
    }
    return {
      text: queryResultToText(
        result,
        aliases.roots,
        aliases.heads,
        stockStrings,
      ),
      rowCount: result.rows.length,
    };
  }
}

function assertBqlReady(query: string): void {
  const refusal = bqlQuoteRefusal(query) ?? bqlComplexityRefusal(query);
  if (refusal !== undefined) throw new BadUserInputError(refusal, "query");
}

/**
 * An invalid BQL query does NOT throw in the WASM — rustledger reports
 * syntax/execution failures in `QueryResult.errors` alongside empty
 * columns/rows, so silently mapping it reads as "query ran, zero matches" to
 * the dashboard AND to the AI/MCP BQL tools (which are prompted to retry on
 * error but never see one). Surface severity-`error` entries as
 * BadUserInputError; warnings pass through.
 */
function assertQuerySucceeded(result: QueryResult): void {
  const failures = result.errors.filter((error) => error.severity === "error");
  if (failures.length > 0) {
    throw new BadUserInputError(
      `Invalid BQL query: ${failures.map((error) => withSupportedSpelling(error.message)).join("; ")}`,
      "query",
    );
  }
}

const NULL_ARGUMENT =
  "This engine rejects a NULL argument here, where stock (and upper, year, month, day) pass NULL through, so one NULL payee, narration, or date fails the whole query. Drop the NULL rows first (WHERE payee IS NOT NULL), or apply the function after aggregating.";

const COMPUTED_INTEGER =
  "This engine takes only an integer value here, and reads an integer computed with +, - or * as a decimal, where stock keeps it an integer. This service wraps the ones it can type: wrap any other (a subquery's column, a metadata value) in int(…).";

/**
 * Documented beanquery forms the pinned engine (rustledger 0.24.0) refuses,
 * and the spelling it does accept (w23-routine/016). The refusal is the engine's own
 * type error, which names no way forward, while the tool descriptions point
 * agents at the upstream BQL reference. Only the message carries this: the
 * error envelope has no hint field. Drop an entry when an engine bump accepts
 * the upstream form — `scripts/verify-rustledger.ts` checks each one.
 */
const ENGINE_GAPS: ReadonlyArray<{ match: RegExp; supported: string }> = [
  {
    match: /NEG expects a number or amount|negation requires numeric value/,
    supported:
      "This engine negates numbers and amounts, not inventories: negate each posting with sum(neg(units(position))), or a number with neg(sum(number)) grouped by currency.",
  },
  {
    // `BALANCES FROM <window>` books the window's reductions against lots
    // opened before it and fails (w23-routine/020).
    match: /No matching lot for /,
    supported:
      "BALANCES with a FROM window fails on this engine when the window sells a lot bought before it: sum the window's postings with SELECT account, sum(position) FROM <the same filter> GROUP BY account.",
  },
  {
    // The strict camp (w23-routine/m14/t004): these builtins error on a NULL argument
    // where `upper`, `year`, `month`, and `day` read NULL as NULL, as stock
    // does. A NULL payee, narration, or date makes the whole query fail.
    match:
      /DATE: argument must be a string or date|WEEKDAY expects a date|SUBST expects \(pattern|STARTSWITH expects two strings|MAXWIDTH: first argument must be a string/,
    supported: NULL_ARGUMENT,
  },
  {
    // The engine's words for a NULL text and for a position that is not an
    // integer, such as a computed one the query path cannot type
    // (w31-routine/641).
    match: /SUBSTR expects \(string/,
    supported: `Either a position is not an integer or the text is NULL. ${COMPUTED_INTEGER} ${NULL_ARGUMENT}`,
  },
  {
    match: /(?:ROUND|ROOT) second arg must be integer/,
    supported: COMPUTED_INTEGER,
  },
  {
    // A literal count runs as stock reads it (w31-routine/641).
    match: /ROOT second arg must be a non-negative integer/,
    supported: `Stock drops that many components from the end. This service answers a literal count from -1 to -${MAX_DROPPED} as stock does (root(account, -1)); for any other, nest parent() once for each component to drop.`,
  },
  {
    match: /FILTER_CURRENCY expects \(inventory, string\)/,
    supported:
      "This engine filters an inventory, not a position: use filter_currency(sum(position), 'USD').",
  },
];

/** Each failing balance assertion's difference, by its discrepancy key. */
function balanceDiffs(
  snapshot: LedgerSnapshot,
): Map<string, { number: string; currency: string }> {
  const diffs = new Map<string, { number: string; currency: string }>();
  for (const [directive, diff] of failedBalanceDiffs(
    snapshot.directives,
    snapshot.errors,
  )) {
    const key =
      directive.type === "balance"
        ? discrepancyKey(directive.date, directive.account, directive.amount)
        : undefined;
    if (key !== undefined) diffs.set(key, diff);
  }
  return diffs;
}

function withSupportedSpelling(message: string): string {
  const gap = ENGINE_GAPS.find(({ match }) => match.test(message));
  return gap ? `${message}. ${gap.supported}` : message;
}
