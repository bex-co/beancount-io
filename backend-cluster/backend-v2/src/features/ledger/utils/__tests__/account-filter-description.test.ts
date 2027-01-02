import "reflect-metadata";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { GraphQLArgument } from "graphql";
import { buildGraphqlSchema } from "@/server/graphql/api-gateway";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import type { AppConfig } from "@/config/config";
import type { McpRequestContext } from "@/features/ai-agent/api/mcp-context";
import {
  ACCOUNT_ONLY_DESCRIPTION,
  ACCOUNT_REPORT_FILTER_DESCRIPTION,
  ACCOUNT_TOTALS_DESCRIPTION,
  ENTRIES_COUNT_ACCOUNT_DESCRIPTION,
  EVENTS_ACCOUNT_DESCRIPTION,
  GAINS_ACCOUNT_DESCRIPTION,
  INTERVAL_ACCOUNT_NAME_DESCRIPTION,
  LAST_ENTRIES_ACCOUNT_DESCRIPTION,
  LAST_ENTRIES_FILTER_DESCRIPTION,
  POSTINGS_COUNT_ACCOUNT_DESCRIPTION,
  REPORT_ACCOUNT_NAME_DESCRIPTION,
  REPORT_UNKNOWN_ACCOUNT_DESCRIPTION,
  SUMMARY_UNKNOWN_ACCOUNT_DESCRIPTION,
} from "../account-filter-description";

/**
 * w31-routine/673: `account` keeps whole entries on most reads, so their
 * totals hold the other accounts' postings too, and every surface called it
 * "Restrict to one account and its children" or said nothing. Asked what one
 * brokerage account was worth, the balance sheet answered 24,000 USD short.
 */
const V1_LEDGER = "/api-gateway/v1/ledgers/{owner}/{name}/";
const DOCS = join(__dirname, "../../../../../docs");

/** Each read whose `account` keeps whole entries, and what the argument says. */
const ENTRY_LEVEL: Record<string, { text: string; queries: string[] }> = {
  "statements/{statement}": {
    text: ACCOUNT_TOTALS_DESCRIPTION,
    queries: ["getLedgerBalanceSheet", "getLedgerIncomeStatement"],
  },
  overview: {
    text: ACCOUNT_TOTALS_DESCRIPTION,
    queries: ["getLedgerOverview"],
  },
  "trial-balance": {
    text: ACCOUNT_TOTALS_DESCRIPTION,
    queries: ["getLedgerTrialBalance"],
  },
  "interval-totals": {
    text: ACCOUNT_TOTALS_DESCRIPTION,
    queries: ["getLedgerIntervalTotals"],
  },
  "account-report": {
    text: ACCOUNT_REPORT_FILTER_DESCRIPTION,
    queries: ["getLedgerAccountReport"],
  },
  "account-last-entries": {
    text: LAST_ENTRIES_ACCOUNT_DESCRIPTION,
    queries: ["getLedgerAccountLastEntries"],
  },
  "entries-count": {
    text: ENTRIES_COUNT_ACCOUNT_DESCRIPTION,
    queries: ["getLedgerEntriesCountPerType"],
  },
  "postings-per-account": {
    text: POSTINGS_COUNT_ACCOUNT_DESCRIPTION,
    queries: ["getLedgerPostingsPerAccount"],
  },
  events: { text: EVENTS_ACCOUNT_DESCRIPTION, queries: ["getLedgerEvents"] },
};
/** The reads whose rows are the matching accounts' own. */
const RESTRICTING = ["holdings", "documents"];
/** Whose rows are the sales of the account that held the lot (w31-routine/674). */
const GAINS = "capital-gains";
/** The reads that list entries or one account's register, and total neither. */
const LISTING = ["journal", "plaintext-journal", "account-journal", "register"];

interface Parameter {
  name: string;
  in: string;
  description?: string;
}
interface Operation {
  description?: string;
  parameters?: Parameter[];
}

/** Every v1 ledger read, by the path under the ledger. */
function publishedOperations(): Map<string, Operation> {
  const { paths } = JSON.parse(
    readFileSync(join(DOCS, "openapi/v1.json"), "utf8"),
  ) as { paths: Record<string, { get?: Operation }> };
  return new Map(
    Object.entries(paths).flatMap(([path, { get }]) =>
      path.startsWith(V1_LEDGER) && get
        ? [[path.slice(V1_LEDGER.length), get] as const]
        : [],
    ),
  );
}

/** Their query parameters. */
const publishedReads = () =>
  new Map(
    [...publishedOperations()].map(([read, { parameters = [] }]) => [
      read,
      parameters.filter((parameter) => parameter.in === "query"),
    ]),
  );

async function resourceTemplates() {
  const server = assembleMcpRegistry(
    {
      identity: {
        userId: "usr_alice",
        method: "oauth",
        scopes: new Set(["ledger.read"]),
      },
      ledgerWorkflow: {},
      services: {},
    } as unknown as McpRequestContext,
    {
      api: { scopeEnforcement: "enforce" },
      gitea: { hostName: "gitea", httpPort: 3000 },
    } as unknown as AppConfig,
  );
  const client = new Client({ name: "account-filter", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  try {
    return (await client.listResourceTemplates()).resourceTemplates;
  } finally {
    await client.close();
    await server.close();
  }
}

describe("each read says what its account argument counts (w31-routine/673)", () => {
  it("names the other accounts' postings and the reads that answer for one account", () => {
    for (const phrase of [
      "Keeps the entries that touch this account or one under it",
      "Totals count every posting of those entries, the other accounts' too",
      "not this account's balance",
      "its register",
      "its holdings (lots only)",
      "its account report",
      "the interval totals with `accountName`",
    ]) {
      expect(ACCOUNT_TOTALS_DESCRIPTION).toContain(phrase);
    }
    for (const phrase of [
      "`account`, `filter` and `time` change `balance` alone",
      "the date and entry hash of its last entry in the whole ledger",
      "the balance is not the balance on that date",
      "read its register",
    ]) {
      expect(LAST_ENTRIES_FILTER_DESCRIPTION).toContain(phrase);
    }
  });

  it("is on every account parameter in the published OpenAPI snapshot", () => {
    const reads = publishedReads();
    const described = new Map(
      [...reads].flatMap(([read, parameters]) =>
        parameters
          .filter(({ name }) => name === "account")
          .map(({ description }) => [read, description] as const),
      ),
    );
    // A new read with an `account` says here which kind it is.
    expect([...described.keys()].sort()).toEqual(
      [...Object.keys(ENTRY_LEVEL), ...RESTRICTING, GAINS, ...LISTING].sort(),
    );
    for (const [read, { text }] of Object.entries(ENTRY_LEVEL)) {
      expect({ read, text: described.get(read) }).toEqual({ read, text });
    }
    for (const [read, description] of described) {
      if (description?.includes(ACCOUNT_ONLY_DESCRIPTION))
        expect(RESTRICTING).toContain(read);
    }
    expect(described.get("holdings")).toBe(ACCOUNT_ONLY_DESCRIPTION);
    expect(
      reads.get("interval-totals")?.find(({ name }) => name === "accountName")
        ?.description,
    ).toBe(INTERVAL_ACCOUNT_NAME_DESCRIPTION);
  });

  it("is on every GraphQL account argument of those reads", async () => {
    const queries = (await buildGraphqlSchema()).getQueryType()!.getFields();
    const descriptionOf = (query: string, argument: string) =>
      queries[query]?.args.find(
        ({ name }: GraphQLArgument) => name === argument,
      )?.description;
    for (const { text, queries: names } of Object.values(ENTRY_LEVEL)) {
      for (const query of names) {
        expect({ query, text: descriptionOf(query, "account") }).toEqual({
          query,
          text,
        });
      }
    }
    expect(descriptionOf("getLedgerIntervalTotals", "accountName")).toBe(
      INTERVAL_ACCOUNT_NAME_DESCRIPTION,
    );
    expect(queries.getLedgerAccountLastEntries?.description).toContain(
      LAST_ENTRIES_FILTER_DESCRIPTION,
    );
  });

  it("is in every MCP template that takes one, which has no parameter descriptions", async () => {
    const templates = new Map(
      (await resourceTemplates()).map(({ uriTemplate, description }) => [
        uriTemplate
          .replace("beancount://{owner}/{name}/", "")
          .replace(/(\/\{\w+\})?(\{\?.*)?$/, ""),
        description ?? "",
      ]),
    );
    const said: Record<string, string> = {
      // These two say it in the read's own description.
      "account-last-entries": LAST_ENTRIES_FILTER_DESCRIPTION,
      "postings-per-account":
        "counts every posting on those entries, including counterpart accounts",
    };
    for (const [read, { text }] of Object.entries(ENTRY_LEVEL)) {
      const names =
        read === "statements/{statement}"
          ? ["statements/balance-sheet", "statements/income-statement"]
          : [read];
      for (const name of names) {
        expect(templates.get(name)).toContain(
          said[name] ?? `\`account\`: ${text}`,
        );
      }
    }
    expect(templates.get("interval-totals")).toContain(
      `\`accountName\`: ${INTERVAL_ACCOUNT_NAME_DESCRIPTION}`,
    );
  });

  it("says on every surface that the capital gains go by the account of the lot (w31-routine/674)", async () => {
    expect(GAINS_ACCOUNT_DESCRIPTION).toContain(
      "Selects the account that held what was sold (this account or one under it), not the one that took the gain, the cash or a fee.",
    );
    expect(
      publishedReads()
        .get(GAINS)
        ?.find(({ name }) => name === "account")?.description,
    ).toBe(GAINS_ACCOUNT_DESCRIPTION);
    const query = (await buildGraphqlSchema())
      .getQueryType()!
      .getFields().getLedgerCapitalGains!;
    expect(query.args.find(({ name }) => name === "account")?.description).toBe(
      GAINS_ACCOUNT_DESCRIPTION,
    );
    const template = (await resourceTemplates()).find(({ uriTemplate }) =>
      uriTemplate.includes(`/${GAINS}`),
    );
    for (const description of [query.description, template?.description]) {
      expect(description).toContain(
        `\`account\`: ${GAINS_ACCOUNT_DESCRIPTION}`,
      );
    }
  });

  it("says on each surface what an account that the ledger does not have answers (w31-routine/812)", async () => {
    const said: Record<string, string> = {
      "statements/balance-sheet": SUMMARY_UNKNOWN_ACCOUNT_DESCRIPTION,
      "statements/income-statement": SUMMARY_UNKNOWN_ACCOUNT_DESCRIPTION,
      overview: SUMMARY_UNKNOWN_ACCOUNT_DESCRIPTION,
      "interval-totals": SUMMARY_UNKNOWN_ACCOUNT_DESCRIPTION,
      "account-report": REPORT_UNKNOWN_ACCOUNT_DESCRIPTION,
    };
    const published = publishedOperations();
    const templates = await resourceTemplates();
    for (const [read, text] of Object.entries(said)) {
      expect(text).toContain("`warnings`");
      const path = read.replace(/^statements\/.+/, "statements/{statement}");
      expect(published.get(path)?.description).toContain(text);
      expect(
        templates.find(({ uriTemplate }) =>
          uriTemplate.startsWith(`beancount://{owner}/{name}/${read}`),
        )?.description,
      ).toContain(text);
    }
    const queries = (await buildGraphqlSchema()).getQueryType()!.getFields();
    expect(queries.getLedgerIntervalTotals?.description).toContain(
      "`warnings` of getLedgerAccountReport tells them apart",
    );
    expect(
      queries.getLedgerAccountReport?.args.find(
        ({ name }) => name === "accountName",
      )?.description,
    ).toBe(REPORT_ACCOUNT_NAME_DESCRIPTION);
  });

  it("is in docs/mcp.md, beside how the value is matched", () => {
    const doc = readFileSync(join(DOCS, "mcp.md"), "utf8").replace(/\s+/g, " ");
    for (const claim of [
      "keep the entries that touch the account, as Fava's Account filter does, and total every posting of those entries, the other accounts' too",
      "`accountName` picks the account whose totals `interval-totals` returns, with the accounts under it. Without it, all accounts are added together.",
      "`account`, `filter` and `time` change `balance` alone; `date` and `entry_hash` stay those of the account's last entry in the whole ledger",
      "No account matches Expenses:Food:Grocery, so these totals are 0. Closest: Expenses:Food:Groceries.",
    ]) {
      expect(doc).toContain(claim);
    }
  });
});
