import { z } from "zod";
import { logger } from "@/shared/logger";
import { parseLedgerId } from "@/shared/str";
import { resolveEntryHash } from "@/features/ledger/utils/entry-hash-alias";
import {
  ERROR_PAGE_MAX,
  MCP_ERROR_PAGE,
} from "@/features/ledger/utils/error-page";
import type { ToolContext } from "./types";
import type { McpRequestContext } from "../api/mcp-context";
import { toolOutputSchema } from "./types";
import { runToolSafely } from "../utils/run-tool";
import {
  CUT_AT_CEILING,
  CUT_AT_RESULT_CEILING,
  LEAD_LINE_BYTES,
  MAX_TOOL_RESULT_BYTES,
  leadingItemsWithin,
  pageWithin,
  rowsWithin,
  serializedBytes,
} from "../utils/result-ceiling";
import { BadUserInputError } from "@/shared/errors";
import { countedRows } from "@/shared/page-info";

const toolLogger = logger.child({ module: "tool:ledger-context" });

/**
 * The four reads every audit agent needed first (w2/m27:t003).
 *
 * Each wraps the same service call as its resource twin, so the parity tests
 * keep one list and two adapters (ADR 0008 D5) — a read becomes a tool here
 * only because agent runs showed it is the first thing an agent looks for and
 * clients do not surface the resource (ADR 0008 D2 exception).
 */

// --- listLedgers --------------------------------------------------------

/**
 * What a ledger's `size` is, as the MCP ledger reads (this tool, the metadata
 * and catalog resources) say it: their results carry no per-field schema, so
 * the description is where the unit goes (w1/598). deleteLedger's preview
 * publishes the long form, `LEDGER_STORAGE_SIZE_DESCRIPTION`, on the field.
 */
export const MCP_LEDGER_SIZE_NOTE =
  "A ledger's `size` is its Git storage in KiB, history included, not the `bytes` its size limit measures (`beancount://{owner}/{name}/size`).";

export const listLedgersDescription = `List the ledgers this credential can reach — every one when \`page\` and \`limit\` are omitted (cut at 100 KB; offset). A pinned credential returns its one ledger; ledger tools take one as \`ledger: owner/name\`. ${MCP_LEDGER_SIZE_NOTE}`;

export const listLedgersInputSchema = z.object({
  page: z.number().int().min(1).optional().describe("1-based page."),
  limit: z.number().int().min(1).max(100).optional().describe("At most 100."),
  // No description: tools/list stays inside its byte gate, as
  // `listLedgerFiles`' offset does (w31-routine/637).
  offset: z.number().int().min(0).optional(),
});

export const listLedgersOutputSchema = toolOutputSchema(z.array(z.unknown()));

export async function executeListLedgers(
  ctx: Pick<McpRequestContext, "ledgerWorkflow" | "identity">,
  input: { page?: number; limit?: number; offset?: number },
): Promise<z.infer<typeof listLedgersOutputSchema>> {
  return runToolSafely({
    logger: toolLogger,
    message: "Failed to list ledgers",
    execute: async () => {
      // Two paging spells at once have no reading: `page`/`limit` page the
      // workflow's rows, `offset` resumes this tool's own cut listing.
      if (
        input.offset !== undefined &&
        (input.page !== undefined || input.limit !== undefined)
      ) {
        throw new BadUserInputError(
          "Pass offset or page/limit, not both.",
          "offset",
          "Read on from a cut listing with offset alone, or page with page and limit.",
        );
      }
      // The same workflow call as the `accessibleLedgers` resource twin, so
      // the pin restriction applies identically on both primitives.
      const rows = await ctx.ledgerWorkflow.listLedgers({
        identity: ctx.identity,
        args: { page: input.page, limit: input.limit },
      });
      // Unpaged, every reachable ledger comes back: past about 280 the
      // result passes what a host hands a model, so the tool's listing
      // stops at the ceiling and counts every row, like `listLedgerFiles`
      // (w31-routine/637). A page/limit call holds at most 100 rows and is
      // returned as the workflow pages it; the resource, REST and GraphQL
      // list every ledger unpaged, as before.
      if (input.page !== undefined || input.limit !== undefined) return rows;
      const sliced = rows.slice(input.offset ?? 0);
      const kept = rowsWithin(sliced);
      return kept.length < sliced.length || input.offset !== undefined
        ? countedRows(kept, rows.length)
        : rows;
    },
  });
}

// --- checkLedger ----------------------------------------------------------

export const checkLedgerDescription = `Check a ledger's validity: errorCount, bean-check errors with file and line (${MCP_ERROR_PAGE} per page, ${CUT_AT_CEILING}; limit, offset), entry counts per directive type, and the latest commit.`;

export const checkLedgerInputSchema = z.object({
  limit: z.number().int().min(1).max(ERROR_PAGE_MAX).optional(),
  offset: z.number().int().min(0).optional(),
});

export const checkLedgerOutputSchema = toolOutputSchema(
  z.object({
    errorCount: z.number(),
    errors: z.array(z.unknown()),
    entriesCount: z.array(z.unknown()),
    latestCommit: z.unknown(),
  }),
);

export async function executeCheckLedger(
  ctx: Pick<ToolContext, "services" | "identity" | "ledgerId">,
  input: z.infer<typeof checkLedgerInputSchema> = {},
): Promise<z.infer<typeof checkLedgerOutputSchema>> {
  const { services, identity, ledgerId } = ctx;
  return runToolSafely({
    logger: toolLogger,
    message: "Failed to check ledger",
    context: { ledgerId },
    execute: async () => {
      // One service call per resource twin, in parallel: the `errors`,
      // `entries-count`, and `latest-commit` reads an agent would otherwise
      // make as three round trips. Errors come a page at a time with the
      // whole count, as the errors resource reads them (w31-routine/470).
      const [page, entriesCount, latestCommit] = await Promise.all([
        services.ledgerData.getErrorPage({
          ledgerId,
          identity,
          limit: input.limit ?? MCP_ERROR_PAGE,
          offset: input.offset,
        }),
        services.ledgerData.getEntriesCountPerType({ ledgerId, identity }),
        services.ledgerRepo.getLatestCommit({ ledgerId, identity }),
      ]);
      // The tool's page also stops at 100 KB, keeping room for a lead line
      // that names the first error (w31-routine/635): 1,000 errors of an
      // import to an unopened account were 233 KB, so a host cut the result
      // before the agent read `page.hasMore`. `errorCount` still counts them
      // all; the errors resource, REST and GraphQL return the whole page.
      return pageWithin(
        {
          errorCount: page.total,
          errors: page.errors,
          entriesCount,
          latestCommit,
        },
        "errors",
        LEAD_LINE_BYTES,
      );
    },
  });
}

// --- getLedgerContext -----------------------------------------------------

export const getLedgerContextDescription = `Read a ledger's vocabulary in one call: open accounts, currencies, payees (payeeLimit of them, default 50), years, source files, and attributes (tags, links, closedAccounts). accountCount and payeeCount count all; lists are ${CUT_AT_CEILING}, accounts last, and beancount://{owner}/{name}/accounts?status=open lists them all.`;

export const getLedgerContextInputSchema = z.object({
  // Described by the tool: tools/list has no room to say it twice.
  payeeLimit: z.number().int().min(1).max(500).optional(),
});

export const getLedgerContextOutputSchema = toolOutputSchema(
  z.object({
    attributes: z.unknown(),
    accounts: z.array(z.string()),
    // Counts publish as plain numbers: `.int()` writes 56 bytes of
    // safe-integer bounds into tools/list for each (w31-routine/637).
    accountCount: z.number(),
    currencies: z.array(z.string()),
    payees: z.array(z.string()),
    payeeCount: z.number(),
    years: z.array(z.string()),
    sourceFiles: z.array(z.string()),
    sourceFileCount: z.number(),
  }),
);

type LedgerContext = {
  attributes: Record<string, unknown> & {
    tags?: string[];
    links?: string[];
    closedAccounts: string[];
  };
  accounts: string[];
  accountCount: number;
  currencies: string[];
  payees: string[];
  payeeCount: number;
  years: string[];
  sourceFiles: string[];
  sourceFileCount: number;
};

/**
 * The lists a context over the result ceiling shortens, in the order they
 * claim its room (w31-routine/638): the open accounts every write draws from,
 * then the attributes' closed accounts, tags, and links, which grow by one
 * for each git-stored receipt. The first list cut names the resource that
 * reads it whole.
 */
const CUT_LISTS = [
  { key: "accounts", noun: "open account", read: "accounts?status=open" },
  {
    key: "closedAccounts",
    noun: "closed account",
    read: "accounts?status=closed",
  },
  { key: "tags", noun: "tag", read: "tags" },
  { key: "links", noun: "link", read: "links" },
] as const;

type CutList = (typeof CUT_LISTS)[number]["key"];

function withLists(
  context: LedgerContext,
  lists: Record<CutList, string[]>,
): LedgerContext {
  const { accounts, ...attributes } = lists;
  return {
    ...context,
    attributes: { ...context.attributes, ...attributes },
    accounts,
  };
}

/**
 * The context within `MAX_TOOL_RESULT_BYTES` with room for its lead line, or
 * the context itself when it fits. A ledger with one account per vendor
 * passes 100 KB at about 2,400 accounts, so each list in `CUT_LISTS` keeps
 * its leading items while the result fits, the accounts at least one. The
 * counts still name every account and payee, and the cut result carries the
 * lead line that says which lists were cut and where the first is read whole.
 */
function contextWithin(
  context: LedgerContext,
  ledgerId: string,
): LedgerContext {
  const bytes = (value: LedgerContext) =>
    serializedBytes({ ok: true, result: value }) + LEAD_LINE_BYTES;
  if (bytes(context) <= MAX_TOOL_RESULT_BYTES) return context;
  const { accounts, attributes } = context;
  const whole: Record<CutList, string[]> = {
    accounts,
    closedAccounts: attributes.closedAccounts,
    tags: attributes.tags ?? [],
    links: attributes.links ?? [],
  };
  const kept: Record<CutList, string[]> = {
    accounts: [],
    closedAccounts: [],
    tags: [],
    links: [],
  };
  let used = bytes(withLists(context, kept));
  for (const { key } of CUT_LISTS) {
    let items = leadingItemsWithin(whole[key], used);
    // Each list's `[]` is already counted in `used`.
    const size = serializedBytes(items) - 2;
    // Only the accounts keep their first item past the ceiling.
    if (key !== "accounts" && used + size > MAX_TOOL_RESULT_BYTES) items = [];
    else used += size;
    kept[key] = items;
  }
  const [first, ...others] = CUT_LISTS.filter(
    ({ key }) => kept[key].length < whole[key].length,
  ).map(({ key, noun, read }) => {
    const total = whole[key].length;
    const shown = kept[key].length > 0 ? `1–${kept[key].length}` : "none";
    return { count: `${total} ${noun}${total === 1 ? "" : "s"}`, shown, read };
  });
  // Only lists too short to cut: the rest of the result is over on its own.
  if (!first) return context;
  const also = others.length
    ? `; also cut: ${others.map((o) => `${o.count} (showing ${o.shown})`).join(", ")}`
    : "";
  return Object.defineProperty(
    withLists(context, kept),
    CUT_AT_RESULT_CEILING,
    {
      value: `${first.count} (showing ${first.shown}, ${CUT_AT_CEILING}; beancount://${ledgerId}/${first.read} lists them all)${also}`,
    },
  );
}

export async function executeGetLedgerContext(
  ctx: Pick<ToolContext, "services" | "identity" | "ledgerId">,
  input: { payeeLimit?: number },
): Promise<z.infer<typeof getLedgerContextOutputSchema>> {
  const { services, identity, ledgerId } = ctx;
  const payeeLimit = input.payeeLimit ?? 50;
  return runToolSafely({
    logger: toolLogger,
    message: "Failed to read ledger context",
    context: { ledgerId },
    execute: async () => {
      const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
      const [attributes, accounts, currencies, payees, years, sourceFiles] =
        await Promise.all([
          services.ledgerData.getAttributes({ ledgerId, identity }),
          services.ledgerAccount.getAccounts(
            ledgerOwner,
            ledgerName,
            "open",
            identity,
          ),
          services.ledgerData.getCurrencies({ ledgerId, identity }),
          services.ledgerData.getPayees({ ledgerId, identity }),
          services.ledgerData.getYears({ ledgerId, identity }),
          services.ledgerData.getSourceFiles({ ledgerId, identity }),
        ]);
      // The attributes document repeats every account, currency, year and
      // payee the result already lists, which made 1,512 accounts 124 KB.
      // Its copy keeps only what the result does not: tags, links, and the
      // accounts that are not open (w31-routine/638). The payees it no
      // longer repeats were the ones w6/013 held to `payeeLimit`. The
      // attributes resource, REST and GraphQL stay whole.
      const {
        accounts: listed = [],
        currencies: _currencies,
        years: _years,
        payees: _payees,
        ...rest
      } = attributes;
      const open = new Set(accounts);
      return contextWithin(
        {
          attributes: {
            ...rest,
            closedAccounts: listed.filter((account) => !open.has(account)),
          },
          accounts,
          accountCount: accounts.length,
          currencies,
          payees: payees.slice(0, payeeLimit),
          payeeCount: payees.length,
          years,
          sourceFiles,
          sourceFileCount: sourceFiles.length,
        },
        ledgerId,
      );
    },
  });
}

// --- getEntryContext ------------------------------------------------------

export const getEntryContextDescription = `Read one entry's source context, by the entry_hash listLedgerEntries returns (as entryHash or entry_hash); updateEntrySource and deleteEntrySource take that hash and this result's sha256sum. Balances are ${CUT_AT_CEILING} (balances_counts counts all), never slice or sha256sum; the entry-context resource is whole. \`generated_from\` marks a copy a plugin or pad made (amortize_over, forecast, padding): it shares its source's slice and sha256sum, so editing or deleting it changes the source and every copy; address \`generated_from\` instead. \`document_file\` marks a file the documents folder supplies: it has no ledger line, so slice and sha256sum are empty and edits and deletes are refused; rename, move or delete that file. \`not_booked: true\` marks a transaction the ledger could not book (a sale with no matching lot): listed to be fixed; no balance counts it.`;

export const getEntryContextInputSchema = z.object({
  // Described by the tool: tools/list has no room to say it twice.
  entryHash: z.string().optional(),
  entry_hash: z
    .string()
    .optional()
    .describe("Alias of entryHash, as list output spells it."),
});

export const getEntryContextOutputSchema = toolOutputSchema(z.unknown());

type EntryContext = Awaited<
  ReturnType<ToolContext["services"]["ledgerJournal"]["getContext"]>
>;

/** Each account's whole count of positions, before and after the entry. */
type BalanceCounts = Record<string, { before: number; after: number }>;

/**
 * The context within `MAX_TOOL_RESULT_BYTES` with room for its lead line, or
 * the context itself when it fits (w31-routine/639). Its balances list every
 * position of each account the entry posts to, one per lot, before and after
 * the entry, so an account of 1,400 lots made a 119 KB result whose
 * `sha256sum` and `slice` came after the 100 KB a host hands a model.
 *
 * Everything but the balance lists stays whole. The lists share the room left,
 * each keeping its leading positions in order: the shortest take their share
 * first, and what they leave goes to the longer ones. A list whose first
 * position is over its share is left empty, so an entry over the ceiling on
 * its own keeps its text and no balances. `balances_counts` counts each
 * account's whole lists, and the cut result carries the lead line that names
 * the cut.
 */
function entryContextWithin(
  context: EntryContext,
): EntryContext & { balances_counts?: BalanceCounts } {
  const bytes = (value: EntryContext) =>
    serializedBytes({ ok: true, result: value }) + LEAD_LINE_BYTES;
  if (bytes(context) <= MAX_TOOL_RESULT_BYTES) return context;
  const { entry, balances_before, balances_after, ...rest } = context;
  const lists = (["before", "after"] as const).flatMap((side) =>
    Object.entries(
      (side === "before" ? balances_before : balances_after) ?? {},
    ).map(([account, positions]) => ({
      side,
      account,
      positions,
      kept: [] as string[],
    })),
  );
  const counts: BalanceCounts = {};
  for (const { side, account, positions } of lists)
    (counts[account] ??= { before: 0, after: 0 })[side] = positions.length;
  const keptOn = (side: "before" | "after") =>
    Object.fromEntries(
      lists
        .filter((list) => list.side === side)
        .map(({ account, kept }) => [account, kept]),
    );
  const cut = (): EntryContext & { balances_counts: BalanceCounts } => ({
    entry,
    // A side the ledger did not send stays as it came.
    balances_before: balances_before && keptOn("before"),
    balances_after: balances_after && keptOn("after"),
    balances_counts: counts,
    ...rest,
  });
  let room = MAX_TOOL_RESULT_BYTES - bytes(cut());
  const bySize = [...lists].sort(
    (a, b) => serializedBytes(a.positions) - serializedBytes(b.positions),
  );
  bySize.forEach((list, rank) => {
    const share = Math.floor(room / (bySize.length - rank));
    const items = leadingItemsWithin(
      list.positions,
      MAX_TOOL_RESULT_BYTES - share,
    );
    // Each list's `[]` is already counted. leadingItemsWithin always keeps
    // the first position, which may alone be over the share.
    const size = serializedBytes(items) - 2;
    if (size > share) return;
    list.kept = items;
    room -= size;
  });
  const shortened = [
    ...new Set(
      lists
        .filter(({ positions, kept }) => kept.length < positions.length)
        .map(({ account }) => account),
    ),
  ];
  // Only lists too short to cut: the rest of the result is over on its own.
  if (shortened.length === 0) return context;
  const [first, ...others] = shortened;
  const also = others.length
    ? ` (and ${others.length} more account${others.length === 1 ? "" : "s"})`
    : "";
  return Object.defineProperty(cut(), CUT_AT_RESULT_CEILING, {
    value: `balances ${CUT_AT_CEILING}, slice and sha256sum whole: ${first} holds ${counts[first].before} positions before, ${counts[first].after} after${also}; the entry-context resource lists them all`,
  });
}

export async function executeGetEntryContext(
  ctx: Pick<ToolContext, "services" | "identity" | "ledgerId">,
  input: { entryHash?: string; entry_hash?: string },
): Promise<z.infer<typeof getEntryContextOutputSchema>> {
  const { services, identity, ledgerId } = ctx;
  return runToolSafely({
    logger: toolLogger,
    message: "Failed to read entry context",
    context: { ledgerId },
    execute: async () =>
      // The same service call as the `ledgerEntryContext` resource twin,
      // which returns the context whole.
      entryContextWithin(
        await services.ledgerJournal.getContext({
          ledgerId,
          identity,
          entryHash: resolveEntryHash(input),
        }),
      ),
  });
}
