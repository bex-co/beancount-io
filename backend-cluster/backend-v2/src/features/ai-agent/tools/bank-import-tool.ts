import { z } from "zod";
import { logger } from "@/shared/logger";
import type { ToolContext } from "./types";
import {
  toolOutputSchema,
  writeValidationSchema,
  wroteFileSchema,
} from "./types";
import { runToolSafely } from "../utils/run-tool";
import {
  resolveBankIdAlias,
  resolveOptionalBankIdAlias,
} from "./bank-id-alias";
import { assertValidBankTransactionSubmission } from "@/features/plaid/utils/assert-bank-account";
import {
  DRY_RUN_NAMES,
  resolveFlagAlias,
} from "@/features/ledger/utils/flag-alias";
import {
  readBeanCheckErrors,
  summarizeWrite,
  toWriteValidation,
  withPostWriteValidation,
} from "@/features/ledger/utils/write-validation";
import { normalizeAgentRepoPath } from "./agent-repo-path";

const toolLogger = logger.child({ module: "tool:bank" });

/**
 * One MCP tool per bank operation (ADR 019, 2026-10-18; w1/m38), each with
 * only that operation's fields, required where the operation needs them.
 *
 * The operations began as two grouped tools split by op class (ADR 0008 D3):
 * importing transactions is `write` and controlling a connection is `admin`,
 * so a credential that may import cannot sever a bank link. The classes still
 * hold per tool; OpenAI's app directory required the grouping itself to go.
 *
 * Linking a *new* bank has no tool: the operation is a hosted browser widget,
 * so there is no API to expose (ADR 0008 D4).
 */

const dryRunField = z
  .boolean()
  .optional()
  .describe(
    "Validate and report what would change, without changing anything.",
  );

const dryRunAliasField = z
  .boolean()
  .optional()
  .describe("Alias of dry_run, as REST and GraphQL spell it.");

/**
 * The bank-import payload is service-defined per operation, so the schema
 * stays open — but `submit` (the one operation that writes ledger entries)
 * carries the same write outcome as every other write tool (w2/m26), and
 * those fields are published here so `tools/list` advertises them.
 */
const bankImportOutputSchema = toolOutputSchema(
  z
    .object({
      summary: z.string().optional(),
      wrote: z.array(wroteFileSchema).optional(),
      entryHashes: z.array(z.string()).optional(),
      validation: writeValidationSchema.optional(),
    })
    .catchall(z.unknown()),
);
const bankConnectionOutputSchema = toolOutputSchema(z.unknown());

/** Importing transactions is a write; controlling a connection is admin. */
const FAMILIES = {
  import: { failure: "Bank import failed", output: bankImportOutputSchema },
  connection: {
    failure: "Bank connection operation failed",
    output: bankConnectionOutputSchema,
  },
} as const;

type BankCtx = Pick<ToolContext, "services" | "identity" | "ledgerId">;

/**
 * One bank operation: what its tool publishes, and how it runs. The tool's
 * strict schema already refused a missing field or an unsupported `dry_run`
 * before `run` is reached.
 */
function bankOperation<S extends z.ZodObject>(
  operation: string,
  family: keyof typeof FAMILIES,
  schema: S,
  description: string,
  run: (ctx: BankCtx, input: z.output<S>) => Promise<unknown>,
) {
  const { failure, output } = FAMILIES[family];
  return {
    schema: schema as z.ZodObject,
    description,
    outputSchema: output,
    execute: (ctx: BankCtx, input: unknown) => {
      toolLogger.debug("Bank operation", { operation });
      return runToolSafely({
        logger: toolLogger,
        message: failure,
        context: { operation },
        execute: () => run(ctx, schema.parse(input)),
      });
    },
  };
}

// Both spellings accepted (w23-routine/m8/t002); executors resolve to the camelCase
// id before the service so it never sees the alias.
const itemIdFields = {
  itemId: z
    .string()
    .optional()
    .describe(
      "The connection's `id` (pitm_…) from listBankConnections, not its `itemId` field, which is Plaid's.",
    ),
  item_id: z.string().optional().describe("Alias of itemId; one is required."),
};
const ITEM_ID_NAMES = {
  primary: "itemId",
  legacy: "item_id",
  what: "bank item ids",
} as const;
const accountIdFields = {
  accountId: z
    .string()
    .optional()
    .describe(
      "The account's `id` (pacc_…) from listBankConnections, not its `accountId` field, which is Plaid's.",
    ),
  account_id: z
    .string()
    .optional()
    .describe("Alias of accountId; one is required."),
};
const ACCOUNT_ID_NAMES = {
  primary: "accountId",
  legacy: "account_id",
  what: "bank account ids",
} as const;
const transactionIdsFields = {
  transactionIds: z
    .array(z.string())
    .min(1)
    .optional()
    .describe(
      "The staged transactions to remove, each by its `transactionId` from listStagedBankTransactions — not its `id`.",
    ),
  transaction_ids: z
    .array(z.string())
    .min(1)
    .optional()
    .describe("Alias of transactionIds; one is required."),
};
const TRANSACTION_IDS_NAMES = {
  primary: "transactionIds",
  legacy: "transaction_ids",
  what: "staged transaction lists",
} as const;

const TRANSACTION_ITEM_NAMES = {
  id: {
    primary: "transactionId",
    legacy: "transaction_id",
    what: "staged transaction ids",
  },
  target: {
    primary: "targetAccount",
    legacy: "target_account",
    what: "target accounts",
  },
  source: {
    primary: "sourceAccount",
    legacy: "source_account",
    what: "source accounts",
  },
  allowDuplicate: { primary: "allowDuplicate", legacy: "allow_duplicate" },
} as const;
const LEDGER_ACCOUNT_NAMES = {
  primary: "ledgerAccount",
  legacy: "ledger_account",
  what: "ledger accounts",
} as const;
const submitInput = z.object({
  transactions: z
    .array(
      z.object({
        transactionId: z
          .string()
          .optional()
          .describe(
            "The staged row's `transactionId` from listStagedBankTransactions — not its `id`.",
          ),
        transaction_id: z
          .string()
          .optional()
          .describe("Alias of transactionId; one is required."),
        targetAccount: z
          .string()
          .optional()
          .describe("The ledger account to book this against."),
        target_account: z
          .string()
          .optional()
          .describe("Alias of targetAccount; one is required."),
        sourceAccount: z
          .string()
          .optional()
          .describe(
            "Overrides the source account normally derived from the mapping.",
          ),
        source_account: z
          .string()
          .optional()
          .describe("Alias of sourceAccount."),
        allowDuplicate: z
          .boolean()
          .optional()
          .describe(
            "Import it although it looks like an entry the ledger has: only once the user has compared the two.",
          ),
        allow_duplicate: z
          .boolean()
          .optional()
          .describe("Alias of allowDuplicate."),
      }),
    )
    .min(1)
    .describe("The staged transactions to write."),
  filename: z
    .string()
    .optional()
    .describe(
      "Which ledger file to append to; must exist. Omitted, the ledger's options route each row by date.",
    ),
  dry_run: dryRunField,
  dryRun: dryRunAliasField,
});

export const BANK_OPERATIONS = {
  sync: bankOperation(
    "sync",
    "import",
    z.object({
      ...itemIdFields,
      dry_run: dryRunField,
      dryRun: dryRunAliasField,
    }),
    "Synchronize linked bank transactions into staging, adding, replacing or deleting staged rows. Never writes ledger entries. dry_run previews the changes.",
    ({ services, identity, ledgerId }, { itemId, item_id, dry_run, dryRun }) =>
      services.plaidSync.syncItemTransactions(
        identity,
        resolveBankIdAlias({ primary: itemId, legacy: item_id }, ITEM_ID_NAMES),
        "manual",
        ledgerId,
        resolveFlagAlias({ primary: dry_run, legacy: dryRun }, DRY_RUN_NAMES),
      ),
  ),
  submit: bankOperation(
    "submit",
    "import",
    submitInput,
    "Write staged bank transactions into the ledger as directives, each booked against the given target account. The preview, each file and `entryHashes` keep the order of `transactions`. dry_run returns the transactions it would write without committing; its validation is the ledger's current bean-check errors, not a projection.",
    submitTransactions,
  ),
  discard: bankOperation(
    "discard",
    "import",
    z.object({
      ...transactionIdsFields,
      dry_run: dryRunField,
      dryRun: dryRunAliasField,
    }),
    "Remove staged bank transactions so they are never imported. dry_run reports what would be removed.",
    (
      { services, identity, ledgerId },
      { transactionIds, transaction_ids, dry_run, dryRun },
    ) =>
      services.plaidSync.deleteTransactions(
        identity,
        ledgerId,
        resolveBankIdAlias(
          { primary: transactionIds, legacy: transaction_ids },
          TRANSACTION_IDS_NAMES,
        ),
        resolveFlagAlias({ primary: dry_run, legacy: dryRun }, DRY_RUN_NAMES),
      ),
  ),
  reconcile: bankOperation(
    "reconcile",
    "connection",
    z.object({
      ...itemIdFields,
      dry_run: dryRunField,
      dryRun: dryRunAliasField,
    }),
    "Re-read which accounts a linked bank shares; accounts the bank no longer shares are deleted along with their staged transactions. dry_run reports the changes without applying them.",
    ({ services, identity, ledgerId }, { itemId, item_id, dry_run, dryRun }) =>
      services.plaidItem.reconcileItemAccounts(
        identity,
        resolveBankIdAlias({ primary: itemId, legacy: item_id }, ITEM_ID_NAMES),
        ledgerId,
        resolveFlagAlias({ primary: dry_run, legacy: dryRun }, DRY_RUN_NAMES),
      ),
  ),
  map_account: bankOperation(
    "map_account",
    "connection",
    z.object({
      ...accountIdFields,
      ledgerAccount: z
        .string()
        .optional()
        .describe("The ledger account to map it to."),
      ledger_account: z
        .string()
        .optional()
        .describe("Alias of ledgerAccount; one is required."),
    }),
    "Point a linked bank account at a ledger account; replaces any existing mapping.",
    (
      { services, identity, ledgerId },
      { accountId, account_id, ledgerAccount, ledger_account },
    ) =>
      services.plaidItem.updateAccountMapping(
        identity,
        resolveBankIdAlias(
          { primary: accountId, legacy: account_id },
          ACCOUNT_ID_NAMES,
        ),
        resolveBankIdAlias(
          { primary: ledgerAccount, legacy: ledger_account },
          LEDGER_ACCOUNT_NAMES,
        ),
        ledgerId,
      ),
  ),
  set_currency: bankOperation(
    "set_currency",
    "connection",
    z.object({
      ...accountIdFields,
      currency: z.string().describe("The account's currency, e.g. USD."),
    }),
    "Set a linked bank account's currency; replaces the current value.",
    ({ services, identity, ledgerId }, { accountId, account_id, currency }) =>
      services.plaidItem.updateAccountCurrency(
        identity,
        resolveBankIdAlias(
          { primary: accountId, legacy: account_id },
          ACCOUNT_ID_NAMES,
        ),
        currency,
        ledgerId,
      ),
  ),
  refresh: bankOperation(
    "refresh",
    "connection",
    z.object({ ...itemIdFields }),
    "Re-read a linked bank connection's health status from the bank.",
    ({ services, identity, ledgerId }, { itemId, item_id }) =>
      services.plaidItem.refreshItemStatus(
        identity,
        resolveBankIdAlias({ primary: itemId, legacy: item_id }, ITEM_ID_NAMES),
        ledgerId,
      ),
  ),
  unlink: bankOperation(
    "unlink",
    "connection",
    z.object({
      ...itemIdFields,
      dry_run: dryRunField,
      dryRun: dryRunAliasField,
    }),
    "Sever a linked bank connection. Linking a new bank happens in a browser through the bank's own widget, not here. dry_run reports what would be removed, and your other ledgers where the bank may stop too.",
    ({ services, identity, ledgerId }, { itemId, item_id, dry_run, dryRun }) =>
      services.plaidItem.unlinkItem(
        identity,
        resolveBankIdAlias({ primary: itemId, legacy: item_id }, ITEM_ID_NAMES),
        ledgerId,
        resolveFlagAlias({ primary: dry_run, legacy: dryRun }, DRY_RUN_NAMES),
      ),
  ),
};

/**
 * Writes staged transactions into the ledger, reporting the same write outcome
 * as every other write tool. A dry run projects nothing new, so its validation
 * repeats the ledger's current errors.
 */
async function submitTransactions(
  { services, identity, ledgerId }: BankCtx,
  { transactions, filename, dry_run, dryRun }: z.output<typeof submitInput>,
) {
  const [owner, name] = ledgerId.split("/");
  const preview = resolveFlagAlias(
    { primary: dry_run, legacy: dryRun },
    DRY_RUN_NAMES,
  );
  const resolvedTransactions = transactions.map((t) => ({
    ...(resolveFlagAlias(
      { primary: t.allowDuplicate, legacy: t.allow_duplicate },
      TRANSACTION_ITEM_NAMES.allowDuplicate,
    ) && { allowDuplicate: true }),
    transactionId: resolveBankIdAlias(
      { primary: t.transactionId, legacy: t.transaction_id },
      TRANSACTION_ITEM_NAMES.id,
    ),
    targetAccount: resolveBankIdAlias(
      { primary: t.targetAccount, legacy: t.target_account },
      TRANSACTION_ITEM_NAMES.target,
    ),
    sourceAccount: resolveOptionalBankIdAlias(
      { primary: t.sourceAccount, legacy: t.source_account },
      TRANSACTION_ITEM_NAMES.source,
    ),
  }));
  const normalizedFilename =
    filename !== undefined ? normalizeAgentRepoPath(filename) : undefined;
  assertValidBankTransactionSubmission(
    resolvedTransactions,
    normalizedFilename,
  );
  const submit = () =>
    services.plaidSync.submitTransactionsToLedger(
      identity,
      owner,
      name,
      resolvedTransactions,
      normalizedFilename,
      preview,
    );
  if (preview) {
    const submitted = await submit();
    const errorsBefore = await readBeanCheckErrors(
      services,
      identity,
      ledgerId,
    );
    return {
      ...submitted,
      summary: `Dry run: would submit ${transactions.length} bank transaction(s) — not committed.`,
      wrote: [],
      entryHashes: [],
      validation: toWriteValidation(errorsBefore, errorsBefore),
    };
  }
  const { written, validation } = await withPostWriteValidation(
    services,
    identity,
    ledgerId,
    submit,
  );
  // The files and hashes the write reports, so an agent need not query to find
  // the entries it just added (w5/942).
  const { entryHashes, files, targetFile: _targetFile, ...submitted } = written;
  return {
    ...submitted,
    summary: summarizeWrite(
      `Submitted ${transactions.length} bank transaction(s)${normalizedFilename ? ` to ${normalizedFilename}` : ""}`,
      validation,
    ),
    wrote: (files ?? []).map((path) => ({ path })),
    entryHashes: entryHashes ?? [],
    validation,
  };
}
