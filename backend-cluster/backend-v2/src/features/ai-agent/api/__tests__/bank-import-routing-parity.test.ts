import "reflect-metadata";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  createLedgerEntryWriter,
  type LedgerEntryInput,
} from "@/features/ledger/service/ledger-entry-service";
import { PlaidSyncService } from "@/features/plaid/service/plaid-sync-service";
import { PlaidMutationResolver } from "@/features/plaid/api/resolvers/plaid-resolver.mutation";
import { HealthResolver } from "@/features/healthz/api/health-resolver";
import { FavaApiError } from "@/foundation/fava/api-client";
import { AuthorizationService } from "@/server/api/authorization";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { formatError } from "@/server/graphql/format-error";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import type { Identity } from "@/server/api/identity";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "../mcp-context";

/**
 * w31-routine/678. A bank import read none of the ledger's routing options, so
 * on a ledger that keeps its transactions in `txns/{year}.bean` every imported
 * row went to `main.bean`, while `addLedgerEntries` wrote the same transaction
 * to its year's file. Every case here runs the real import service behind each
 * surface's own adapter, over a ledger that keeps its files.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const LEDGER = "alice/main";
const identity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write"]),
  tokenId: "tok_write",
};
const ITEM = { id: "pitm_1", userId: identity.userId, ledgerRepoId: 1 };
const ACCOUNT = {
  id: "pacc_1",
  plaidItemId: ITEM.id,
  ledgerAccount: "Assets:Bank:Checking",
  currency: "USD",
};
/** One row each side of New Year, the later one sent first. */
const ROWS = [
  { transactionId: "jan", date: "2027-01-02" },
  { transactionId: "dec", date: "2026-12-30" },
].map(({ transactionId, date }) => ({
  id: `ptxn_${transactionId}`,
  transactionId,
  plaidAccountId: ACCOUNT.id,
  name: `Shop ${transactionId}`,
  merchantName: null,
  amount: "12.50",
  date: new Date(`${date}T00:00:00Z`),
  isPending: false,
  syncedToLedger: false,
}));

type Files = Record<string, string>;
type Options = Record<string, string>;
interface BulkBody {
  entries: {
    item: { date: string; narration: string; postings: { account: string }[] };
    filename?: string;
  }[];
  filename?: string;
  dryRun?: boolean;
}

/** The entry point of a ledger that sets these options. */
const mainWith = (options: Options) =>
  Object.entries(options)
    .map(
      ([name, value]) =>
        `2000-01-01 custom "beancountio-option" "${name}" "${value}"\n`,
    )
    .join("");

/**
 * A ledger service over `files`. Its bulk write follows the real one's
 * contract (`backend-cluster/ledger/src/api/entries.ts`): an entry goes to its
 * own file, else the request's, else `main.bean`; a commit needs the file to
 * exist; one that nothing includes is included from `main.bean`; and an entry
 * on an account the ledger lacks refuses the batch.
 */
function ledgerOver(files: Files) {
  const envelope = (data: unknown) => ({ data: { success: true, data } });
  const getLedger = async () => envelope({ id: 1, full_name: LEDGER });
  return {
    getAdminClient: () => ({
      ledgers: { getLedger },
      admin: { getLedgerByRepoId: getLedger },
    }),
    getPublicApiClient: async () => ({
      shell: { queryShellPost: async () => envelope({ result: { rows: [] } }) },
      reports: {
        getLedgerBcioOptions: async () =>
          envelope(
            Object.fromEntries(
              [
                ...files["main.bean"].matchAll(
                  /"beancountio-option" "(\w+)" "([^"]*)"/g,
                ),
              ].map(([, name, value]) => [name, value]),
            ),
          ),
      },
      ledgers: {
        getLedgerFile: async (_o: string, _r: string, query: Files) =>
          envelope(query.path in files ? { content: files[query.path] } : null),
        createLedgerFile: async (_o: string, _r: string, body: Files) => {
          files[body.path] = body.content;
          return envelope({});
        },
      },
      entries: {
        addBulkEntries: async (_o: string, _r: string, body: BulkBody) => {
          if (JSON.stringify(body).includes("Expenses:Nope"))
            throw new FavaApiError("not open", 400, {
              code: "NEW_LEDGER_ERRORS",
              message: "adding these entries would introduce 1 new error",
              details: { detail: "Expenses:Nope is not open", count: 1 },
            } as never);
          const targets = body.entries.map(
            (entry) => entry.filename ?? body.filename ?? "main.bean",
          );
          if (body.dryRun) return envelope({ entry_hashes: [] });
          const included = [...new Set(targets)].filter(
            (path) =>
              path !== "main.bean" &&
              !files["main.bean"].includes(`include "${path}"`),
          );
          body.entries.forEach(({ item }, index) => {
            if (!(targets[index] in files))
              throw new FavaApiError("not found", 404, {
                error: "not found",
              });
            files[targets[index]] += `${item.date} * "${item.narration}"\n`;
          });
          for (const path of included)
            files["main.bean"] += `include "${path}"\n`;
          return envelope({
            entry_hashes: body.entries.map(({ item }) => item.narration),
            included_files: included,
          });
        },
      },
    }),
  };
}

interface Refusal {
  code: string;
  message: string;
  hint?: string;
}
interface Answer {
  refusal?: Refusal;
  message?: string;
  preview?: ({ filename: string } & LedgerEntryInput["entry"])[] | null;
  /** The files the write names: `wrote` on MCP, `files` elsewhere. */
  files?: string[] | null;
  targetFile?: string;
}
interface Request {
  filename?: string;
  targetAccount?: string;
}

let resolver: PlaidMutationResolver;
let schema: Awaited<ReturnType<typeof buildSchema>>;
beforeAll(async () => {
  schema = await buildSchema({
    resolvers: [PlaidMutationResolver, HealthResolver],
    container: {
      get: (ctor) =>
        ctor === PlaidMutationResolver ? resolver : new HealthResolver(),
    },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
});

const surfaces = ["mcp", "rest", "gql"] as const;
type Surface = (typeof surfaces)[number];

/** The import of both rows, on one surface, over a ledger of these files. */
async function importInto(
  files: Files,
  surface: Surface,
  dryRun: boolean,
  { filename, targetAccount = "Expenses:Food" }: Request = {},
): Promise<Answer> {
  const models = {
    plaidItem: { getById: async () => ITEM },
    plaidAccount: { getById: async () => ACCOUNT },
    plaidTransaction: {
      getByTransactionIds: async () => ROWS,
      markAsSyncedForAccounts: async (_db: unknown, ids: string[]) =>
        ids.length,
    },
  };
  const plaidSync = new PlaidSyncService(
    {} as never,
    ledgerOver(files) as never,
    models as never,
    {} as never,
    new AuthorizationService({ check: async () => true }, jest.fn()),
  );
  const services = { plaidSync, ledgerData: { getErrors: async () => [] } };
  const transactions = ROWS.map(({ transactionId }) => ({
    transactionId,
    targetAccount,
  }));

  if (surface === "gql") {
    resolver = new PlaidMutationResolver({} as never, plaidSync);
    const { data, errors } = await graphql({
      schema,
      source: `mutation($transactions: [PlaidTransactionSubmitInput!]!, $filename: String, $dryRun: Boolean) {
        submitPlaidTransactionsToLedger(ledgerId: "${LEDGER}", transactions: $transactions, filename: $filename, dryRun: $dryRun) { message files preview }
      }`,
      variableValues: { transactions, filename, dryRun },
      contextValue: { identity, getCurrentIdentity: () => identity },
    });
    if (!errors) return data!.submitPlaidTransactionsToLedger as Answer;
    const { message, extensions } = formatError(errors[0].toJSON(), errors[0]);
    return { refusal: { message, ...extensions } as unknown as Refusal };
  }

  if (surface === "rest") {
    const rest = await startV1TestServer(
      { services } as unknown as AppLayers,
      config,
    );
    rest.setIdentity(identity);
    try {
      const response = await fetch(
        `${rest.url}/api-gateway/v1/ledgers/${LEDGER}/bank-transactions/submit?dry_run=${dryRun}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ transactions, filename }),
        },
      );
      const answer = await response.json();
      return response.status === 200
        ? answer
        : { refusal: { ...answer.error, ...answer.error.metadata } };
    } finally {
      await rest.close();
    }
  }

  const server = assembleMcpRegistry(
    { identity, services } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "bank-import-routing", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  try {
    const tool = await client.callTool({
      name: "importStagedBankTransactions",
      arguments: { ledger: LEDGER, transactions, filename, dry_run: dryRun },
    });
    const { error, result } = tool.structuredContent as {
      error: Refusal;
      result: Answer & { wrote: { path: string }[] };
    };
    if (tool.isError) return { refusal: error };
    return { ...result, files: result.wrote.map(({ path }) => path) };
  } finally {
    await client.close();
    await server.close();
  }
}

const YEARLY = { transaction_file: "txns/{year}.bean" };
const previewedFiles = ({ preview }: Answer) =>
  preview?.map(({ filename }) => filename);

describe.each(surfaces)("a bank import without a filename on %s", (surface) => {
  it("puts each row in its year's file, which the ledger then loads", async () => {
    const start = { "main.bean": mainWith(YEARLY) };
    const files: Files = { ...start };

    const preview = await importInto(files, surface, true);
    expect(previewedFiles(preview)).toEqual([
      "txns/2027.bean",
      "txns/2026.bean",
    ]);
    expect(files).toEqual(start);

    const answer = await importInto(files, surface, false);
    expect(files).toEqual({
      "main.bean": `${start["main.bean"]}include "txns/2027.bean"\ninclude "txns/2026.bean"\n`,
      "txns/2027.bean": '2027-01-02 * "Shop jan"\n',
      "txns/2026.bean": '2026-12-30 * "Shop dec"\n',
    });
    expect(answer.files).toEqual(["txns/2027.bean", "txns/2026.bean"]);
    expect(answer.targetFile).toBeUndefined();
    expect(answer.message).toMatch(
      /; main\.bean now includes txns\/2027\.bean, txns\/2026\.bean$/,
    );
  });

  it("writes every row to a filename that is given, whatever the options say", async () => {
    // The option is unusable too, and is never read.
    const start = {
      "main.bean": `${mainWith({ transaction_file: "../{year}.bean" })}include "bank.bean"\n`,
      "bank.bean": "",
    };
    const files: Files = { ...start };
    const request = { filename: "bank.bean" };
    expect(
      previewedFiles(await importInto(files, surface, true, request)),
    ).toEqual(["bank.bean", "bank.bean"]);
    expect(files).toEqual(start);

    const answer = await importInto(files, surface, false, request);
    expect(answer.files).toEqual(["bank.bean"]);
    expect(files).toEqual({
      ...start,
      "bank.bean": '2027-01-02 * "Shop jan"\n2026-12-30 * "Shop dec"\n',
    });
  });

  it.each([
    ["leads outside the ledger", "../{year}.bean"],
    ["names a new file not every system can store", "txns-<year>.bean"],
  ])("refuses an option that %s, previewed or not", async (_what, value) => {
    const start = { "main.bean": mainWith({ transaction_file: value }) };
    const files: Files = { ...start };
    const { refusal } = await importInto(files, surface, true);
    expect(refusal).toMatchObject({
      code: "BAD_USER_INPUT",
      message: expect.stringContaining("`transaction_file` option"),
      // Appended as text, a row would stay staged and be booked again.
      hint: expect.stringMatching(/or import with `filename` naming a file/),
    });
    expect((await importInto(files, surface, false)).refusal).toEqual(refusal);
    expect(files).toEqual(start);
  });

  it("creates no file for rows the ledger refuses", async () => {
    const start = { "main.bean": mainWith(YEARLY) };
    const files: Files = { ...start };
    const { refusal } = await importInto(files, surface, false, {
      targetAccount: "Expenses:Nope",
    });
    expect(refusal?.code).toBe("VALIDATION_FAILED");
    expect(files).toEqual(start);
  });
});

it.each<[string, Options, Files]>([
  ["no option", {}, {}],
  ["transaction_file by year", YEARLY, {}],
  [
    "transaction_file by month, from the root",
    { transaction_file: "./{year}/{month}.bean" },
    {},
  ],
  ["default_file", { default_file: "journal.bean" }, {}],
  [
    "transaction_file over default_file",
    { default_file: "journal.bean", ...YEARLY },
    {},
  ],
  [
    "an empty transaction_file",
    { default_file: "journal.bean", transaction_file: "" },
    {},
  ],
  ["another type's option", { note_file: "notes.bean" }, {}],
  [
    "an existing file no new one may be named as",
    { transaction_file: "a<b.bean" },
    { "a<b.bean": "" },
  ],
])(
  "leaves the ledger as addLedgerEntries does: %s",
  async (_name, options, others) => {
    const start = { "main.bean": mainWith(options), ...others };
    const imported: Files = { ...start };
    const { preview } = await importInto(imported, "mcp", true);
    const { files } = await importInto(imported, "mcp", false);

    const added: Files = { ...start };
    const result = await createLedgerEntryWriter(
      ledgerOver(added) as never,
    ).writeBulkEntries(
      identity.userId,
      "alice",
      "main",
      preview!.map(({ filename: _filename, ...entry }) => ({
        type: "transaction",
        entry,
      })) as LedgerEntryInput[],
      "web",
    );

    expect(imported).toEqual(added);
    expect(files).toEqual(result.files);
    expect(new Set(previewedFiles({ preview }))).toEqual(new Set(files));
  },
);
