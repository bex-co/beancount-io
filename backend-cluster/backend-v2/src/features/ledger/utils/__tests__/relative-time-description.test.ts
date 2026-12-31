import "reflect-metadata";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { introspectionFromSchema } from "graphql";
import { buildGraphqlSchema } from "@/server/graphql/api-gateway";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import type { AppConfig } from "@/config/config";
import type { McpRequestContext } from "@/features/ai-agent/api/mcp-context";
import {
  BQL_TODAY_DESCRIPTION,
  RELATIVE_TIME_DESCRIPTION,
} from "../relative-time-description";

/**
 * w31-routine/339: the relative `time` words (`day`, `month`, `year`, …) and BQL
 * `today()` resolve against the ledger service's date, which is UTC. At 17:11
 * PST on 2026-12-04 `time=day` read 2026-12-05 on every surface, so an agent
 * asking for the user's day got an empty period and answered zero. No read
 * takes the caller's date or zone (that contract is w21/857's), so every
 * surface a caller reads a `time` or BQL description from says which date
 * applies and how to name the user's own period.
 */
describe("relative time words say whose date they resolve against (w31-routine/339)", () => {
  it("names the words, the UTC date, both directions it is off, and explicit dates", () => {
    for (const phrase of [
      "day, week, month, quarter, year, fiscal_year, fiscal_quarter",
      "+N/-N",
      "the server's date in UTC",
      "the user's tomorrow in an evening west of UTC",
      "their yesterday in a morning east of it",
      "pass explicit dates: 2026-12, 2026-12-04, 2026-11-01 - 2026-11-30",
    ]) {
      expect(RELATIVE_TIME_DESCRIPTION).toContain(phrase);
    }
    for (const phrase of [
      "today() is the server's date in UTC",
      "the user's tomorrow in an evening west of UTC",
      "write it as a literal such as 2026-12-04",
      // w31-routine/671: `date = '2026-12-04'` matches no row, without an error.
      "Dates and numbers take no quotes (date >= 2026-12-01, year = 2026)",
      "a quoted value silently matches no date or number",
    ]) {
      expect(BQL_TODAY_DESCRIPTION).toContain(phrase);
    }
  });

  it("is on every time parameter and the BQL route in the published OpenAPI snapshot", () => {
    const spec = JSON.parse(
      readFileSync(join(__dirname, "../../../../../docs/openapi/v1.json"), {
        encoding: "utf8",
      }),
    ) as {
      paths: Record<
        string,
        Record<
          string,
          {
            description?: string;
            parameters?: {
              name: string;
              description?: string;
              schema?: { description?: string };
            }[];
          }
        >
      >;
    };
    const described: string[] = [];
    const missing: string[] = [];
    for (const [path, operations] of Object.entries(spec.paths)) {
      for (const [method, operation] of Object.entries(operations)) {
        for (const parameter of operation.parameters ?? []) {
          if (parameter.name !== "time") continue;
          const at = `${method.toUpperCase()} ${path}`;
          const text = [
            parameter.description,
            parameter.schema?.description,
          ].join(" ");
          (text.includes(RELATIVE_TIME_DESCRIPTION) ? described : missing).push(
            at,
          );
        }
      }
    }
    expect(missing).toEqual([]);
    // The reads the note found answering tomorrow, so the walk is not vacuous.
    expect(described).toEqual(
      expect.arrayContaining([
        "GET /api-gateway/v1/ledgers/{owner}/{name}/statements/{statement}",
        "GET /api-gateway/v1/ledgers/{owner}/{name}/journal",
        "GET /api-gateway/v1/ledgers/{owner}/{name}/trial-balance",
        "GET /api-gateway/v1/ledgers/{owner}/{name}/interval-totals",
      ]),
    );
    expect(described.length).toBeGreaterThanOrEqual(15);
    expect(
      spec.paths["/api-gateway/v1/ledgers/{owner}/{name}/query"]!.post!
        .description,
    ).toContain(BQL_TODAY_DESCRIPTION);
  });

  it("is on every GraphQL time argument and input field, and on queryShell and queryShellText", async () => {
    const { __schema } = introspectionFromSchema(await buildGraphqlSchema());
    const described: string[] = [];
    const missing: string[] = [];
    const check = (at: string, description: string | null | undefined) =>
      (description?.includes(RELATIVE_TIME_DESCRIPTION)
        ? described
        : missing
      ).push(at);
    const queryFields = new Map<string, string | null | undefined>();
    for (const type of __schema.types) {
      if (type.kind === "OBJECT") {
        for (const field of type.fields) {
          if (type.name === "Query")
            queryFields.set(field.name, field.description);
          for (const arg of field.args) {
            if (arg.name === "time")
              check(`${type.name}.${field.name}(time)`, arg.description);
          }
        }
      }
      if (type.kind === "INPUT_OBJECT") {
        for (const field of type.inputFields) {
          if (field.name === "time")
            check(`${type.name}.time`, field.description);
        }
      }
    }
    expect(missing).toEqual([]);
    expect(described).toEqual(
      expect.arrayContaining([
        "Query.getLedgerIncomeStatement(time)",
        "Query.getLedgerBalanceSheet(time)",
        "Query.getLedgerEntriesCountPerType(time)",
        "JournalQueryInput.time",
      ]),
    );
    for (const name of ["queryShell", "queryShellText"]) {
      expect(queryFields.get(name)).toContain(BQL_TODAY_DESCRIPTION);
    }
  });

  it("is on every MCP time argument and template, both BQL tools, and the server instructions", async () => {
    const config = {
      api: { scopeEnforcement: "enforce" },
      gitea: { hostName: "gitea", httpPort: 3000 },
    } as unknown as AppConfig;
    const server = assembleMcpRegistry(
      {
        identity: {
          userId: "usr_alice",
          method: "oauth",
          scopes: new Set(["ledger.read", "ledger.write"]),
        },
        ledgerWorkflow: {},
        services: {},
      } as unknown as McpRequestContext,
      config,
    );
    const client = new Client({ name: "relative-time", version: "1" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([client.connect(a), server.connect(b)]);
    try {
      const { tools } = await client.listTools();
      const timeArguments = tools.flatMap((tool) =>
        propertyDescriptions(tool.inputSchema, "time").map((description) => ({
          tool: tool.name,
          description,
        })),
      );
      expect(timeArguments.map(({ tool }) => tool)).toContain(
        "listLedgerEntries",
      );
      for (const { description } of timeArguments) {
        expect(description).toContain(RELATIVE_TIME_DESCRIPTION);
      }
      for (const name of ["runBqlQuery", "runBqlQueryStructured"]) {
        expect(tools.find((tool) => tool.name === name)?.description).toContain(
          BQL_TODAY_DESCRIPTION,
        );
      }

      // A template has no parameter descriptions, so the one that takes
      // `time` in its query carries the sentence in its own.
      const { resourceTemplates } = await client.listResourceTemplates();
      const takesTime = resourceTemplates.filter((template) =>
        /\{\?[^}]*\btime\b/.test(template.uriTemplate),
      );
      expect(takesTime.map((template) => template.name)).toEqual(
        expect.arrayContaining([
          "ledgerIncomeStatement",
          "ledgerBalanceSheet",
          "ledgerJournal",
          "ledgerEvents",
          "ledgerTrialBalance",
          "ledgerIntervalTotals",
        ]),
      );
      for (const template of takesTime) {
        expect(template.description).toContain(
          `\`time\`: ${RELATIVE_TIME_DESCRIPTION}`,
        );
      }
      for (const template of resourceTemplates) {
        if (!takesTime.includes(template))
          expect(template.description).not.toContain(RELATIVE_TIME_DESCRIPTION);
      }

      expect(client.getInstructions()).toContain(
        "Relative `time` words (day, month, year…) and BQL `today()` resolve on the server's UTC date, not the user's; explicit dates such as 2026-12-04 are fixed.",
      );
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("is in docs/mcp.md, for the time filter and for BQL today()", () => {
    const doc = readFileSync(
      join(__dirname, "../../../../../docs/mcp.md"),
      "utf8",
    ).replace(/\s+/g, " ");
    expect(doc).toContain(
      "resolve against the server's date, and the server runs in UTC",
    );
    expect(doc).toContain(
      "A caller that knows the user's date names the period by explicit dates instead.",
    );
    expect(doc).toContain(
      "BQL `today()` is the server's date in UTC too, so in an evening west of UTC it is the user's tomorrow.",
    );
  });
});

/** Every `field` property's description anywhere in a JSON schema. */
function propertyDescriptions(schema: unknown, field: string): unknown[] {
  const found: unknown[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (node === null || typeof node !== "object") return;
    const record = node as Record<string, unknown>;
    const properties = record.properties as Record<string, unknown> | undefined;
    const property = properties?.[field] as
      | { description?: unknown }
      | undefined;
    if (property) found.push(property.description);
    Object.values(record).forEach(walk);
  };
  walk(schema);
  return found;
}
