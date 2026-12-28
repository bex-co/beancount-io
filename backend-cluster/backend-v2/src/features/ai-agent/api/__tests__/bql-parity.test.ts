import "reflect-metadata";
import { MAX_BQL_QUERY_BYTES } from "@/features/ledger/utils/bql-query-size-limit";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { LedgerShellQueryResolver } from "@/features/ledger/api/resolvers/ledger-shell-resolver.query";
import {
  LedgerShellService,
  type ShellQueryResult,
  type ShellTextResult,
} from "@/features/ledger/service/ledger-shell-service";
import type { IFavaClientFactory } from "@/foundation/clients/fava-client-factory";
import type { IAuthorizationService } from "@/server/api/authorization";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import {
  startV1TestServer,
  pinnedReadToken,
} from "@/server/rest/__tests__/v1-test-server";
import { BadUserInputError, ForbiddenError } from "@/shared/errors";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "../mcp-context";

const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const query = "SELECT account, sum(position) GROUP BY account";

async function fixture(
  result: unknown,
  textResult: ShellTextResult = { text: "" },
) {
  const authorizeOrThrow = jest.fn().mockResolvedValue(undefined);
  const queryShellPost = jest
    .fn()
    .mockResolvedValue({ data: { success: true, data: { result } } });
  const queryShellTextPost = jest
    .fn()
    .mockResolvedValue({ data: { success: true, data: textResult } });
  const service = new LedgerShellService(
    {
      getPublicApiClient: async () => ({
        shell: { queryShellPost, queryShellTextPost },
      }),
    } as unknown as IFavaClientFactory,
    { authorizeOrThrow } as unknown as IAuthorizationService,
  );
  const resolver = new LedgerShellQueryResolver(service);
  const schema = await buildSchema({
    resolvers: [LedgerShellQueryResolver],
    container: { get: () => resolver },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
  const services = { ledgerShell: service };
  const rest = await startV1TestServer(
    { services } as unknown as AppLayers,
    config,
    { apiKeys: false },
  );
  rest.setIdentity(pinnedReadToken);
  const server = assembleMcpRegistry(
    { services, identity: pinnedReadToken } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "bql-parity", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  const restQuery = (queryValue: unknown, accept: string) =>
    fetch(`${rest.url}/api-gateway/v1/ledgers/alice/main/query`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: accept },
      body: JSON.stringify({ query: queryValue }),
    });
  return {
    client,
    authorizeOrThrow,
    queryShellPost,
    queryShellTextPost,
    rest: (queryValue: unknown = query) =>
      restQuery(queryValue, "application/json"),
    restText: (queryValue: unknown = query) =>
      restQuery(queryValue, "text/plain"),
    gql: (selection: string, queryValue: unknown = query) =>
      graphql({
        schema,
        source: `query($query: String!) { queryShell(ledgerId: "alice/main", query: $query) { resultType ${selection} } }`,
        variableValues: { query: queryValue },
        contextValue: { identity: pinnedReadToken },
      }),
    gqlText: (queryValue: unknown = query) =>
      graphql({
        schema,
        source:
          'query($query: String!) { queryShellText(ledgerId: "alice/main", query: $query) { text rowCount } }',
        variableValues: { query: queryValue },
        contextValue: { identity: pinnedReadToken },
      }),
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

describe("structured BQL across actual adapters", () => {
  it.each([
    {
      result: {
        types: [
          { name: "amount", dtype: "number" },
          { name: "position", dtype: "inventory" },
        ],
        rows: [
          [42.5, { USD: "9007199254740993.12" }],
          [false, "café"],
        ],
        t: "table",
      },
      selection: "table { types { name dtype } rows t }",
      expected: {
        resultType: "table",
        table: {
          types: [
            { name: "amount", dtype: "number" },
            { name: "position", dtype: "inventory" },
          ],
          rows: [
            [42.5, { USD: "9007199254740993.12" }],
            [false, "café"],
          ],
          t: "table",
        },
      },
    },
    {
      result: { contents: "No matching entries\n", t: "text" },
      selection: "text { contents t }",
      expected: {
        resultType: "text",
        text: { contents: "No matching entries\n", t: "text" },
      },
    },
  ])(
    "preserves $expected.resultType results through REST, GraphQL, and MCP",
    async ({ result, selection, expected }) => {
      const f = await fixture(result);
      try {
        const rest = await f.rest();
        expect(rest.status).toBe(200);
        expect(await rest.json()).toEqual(expected);
        const gql = await f.gql(selection);
        expect(gql.errors).toBeUndefined();
        expect(gql.data?.queryShell).toEqual(expected);
        const mcp = await f.client.callTool({
          name: "runBqlQueryStructured",
          arguments: { query },
        });
        expect(mcp.isError).not.toBe(true);
        // MCP alone adds the row count and the truncation flag (w2/m28:t001):
        // an agent needs to know whether it has seen the whole result, and
        // REST/GraphQL clients page for themselves.
        expect(mcp.structuredContent).toEqual({
          ok: true,
          result: {
            ...expected,
            rowCount: expected.table?.rows.length ?? 0,
            truncated: false,
          },
        });
        expect(f.queryShellPost).toHaveBeenCalledTimes(3);
        for (const call of f.queryShellPost.mock.calls)
          expect(call).toEqual(["alice", "main", { query }]);
        expect(f.authorizeOrThrow).toHaveBeenCalledTimes(3);
      } finally {
        await f.close();
      }
    },
  );

  // w23-routine/075 option b1: a NULL cell is `null` on REST and MCP structured rows,
  // while GraphQL keeps the empty string its generated clients were built on.
  it("carries a NULL cell as null on REST and MCP and as an empty string on GraphQL", async () => {
    const result = {
      types: [
        { name: "payee", dtype: "str" },
        { name: "sum(number)", dtype: "Decimal" },
      ],
      rows: [
        [null, null],
        ["", "12.50"],
      ],
      t: "table",
    };
    const f = await fixture(result);
    try {
      const rest = await (await f.rest()).json();
      expect(rest.table.rows).toEqual([
        [null, null],
        ["", "12.50"],
      ]);
      const gql = await f.gql("table { rows }");
      expect(gql.errors).toBeUndefined();
      expect(
        (gql.data?.queryShell as { table: { rows: unknown[][] } }).table.rows,
      ).toEqual([
        ["", ""],
        ["", "12.50"],
      ]);
      const mcp = await f.client.callTool({
        name: "runBqlQueryStructured",
        arguments: { query },
      });
      expect(mcp.isError).not.toBe(true);
      expect(
        (mcp.structuredContent as { result: { table: { rows: unknown[][] } } })
          .result.table.rows,
      ).toEqual([
        [null, null],
        ["", "12.50"],
      ]);
    } finally {
      await f.close();
    }
  });

  // w23-routine/m5/t003: a 60 KB query — past the GET parser cliff that 431'd as a
  // 500 — travels intact to the POST hop on every surface, with identical
  // results.
  it("runs a 60 KB structured query identically on REST, GraphQL, and MCP", async () => {
    const longQuery = `SELECT '${"A".repeat(60_000)}'`;
    const table = { types: [], rows: [] as unknown[][], t: "table" };
    const expected = { resultType: "table", table };
    const f = await fixture(table);
    try {
      const rest = await f.rest(longQuery);
      expect(rest.status).toBe(200);
      expect(await rest.json()).toEqual(expected);
      const gql = await f.gql(
        "table { types { name dtype } rows t }",
        longQuery,
      );
      expect(gql.errors).toBeUndefined();
      expect(gql.data?.queryShell).toEqual(expected);
      const mcp = await f.client.callTool({
        name: "runBqlQueryStructured",
        arguments: { query: longQuery },
      });
      expect(mcp.isError).not.toBe(true);
      expect(mcp.structuredContent).toEqual({
        ok: true,
        result: { ...expected, rowCount: 0, truncated: false },
      });
      expect(f.queryShellPost).toHaveBeenCalledTimes(3);
      for (const call of f.queryShellPost.mock.calls)
        expect(call).toEqual(["alice", "main", { query: longQuery }]);
    } finally {
      await f.close();
    }
  });

  // The transport backstop: a payload no legitimate caller sends is refused
  // on every surface, before authorization and before the ledger hop. The
  // engine-shape protection lives in the ledger service; this only stops an
  // absurd body from being forwarded and parsed at all.
  it("refuses an over-cap query on every surface before domain work", async () => {
    const overCap = `SELECT '${"A".repeat(MAX_BQL_QUERY_BYTES)}'`;
    const f = await fixture({ contents: "must not read" });
    try {
      const rest = await f.rest(overCap);
      expect(rest.status).toBe(400);
      expect(await rest.json()).toMatchObject({
        error: { code: "BAD_USER_INPUT" },
      });
      expect((await f.gql("text { contents }", overCap)).errors).toHaveLength(
        1,
      );
      const mcp = await f.client.callTool({
        name: "runBqlQueryStructured",
        arguments: { query: overCap },
      });
      expect(mcp.isError).toBe(true);
      expect(mcp.structuredContent).toMatchObject({
        ok: false,
        error: { code: "BAD_USER_INPUT" },
      });

      const textRest = await f.restText(overCap);
      expect(textRest.status).toBe(400);
      expect(await textRest.json()).toMatchObject({
        error: { code: "BAD_USER_INPUT" },
      });
      expect((await f.gqlText(overCap)).errors).toHaveLength(1);
      const textMcp = await f.client.callTool({
        name: "runBqlQuery",
        arguments: { query: overCap },
      });
      expect(textMcp.isError).toBe(true);

      // Nothing downstream was touched on any of the six calls.
      expect(f.authorizeOrThrow).not.toHaveBeenCalled();
      expect(f.queryShellPost).not.toHaveBeenCalled();
      expect(f.queryShellTextPost).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  it.each([42, null])(
    "refuses a query of the wrong type (%s) on every surface before domain work",
    async (queryValue) => {
      const f = await fixture({ contents: "must not read" });
      try {
        const rest = await f.rest(queryValue);
        expect(rest.status).toBe(400);
        expect(await rest.json()).toMatchObject({
          error: { code: "VALIDATION_FAILED" },
        });
        expect(
          (await f.gql("text { contents }", queryValue)).errors,
        ).toHaveLength(1);
        const mcp = await f.client.callTool({
          name: "runBqlQueryStructured",
          arguments: { query: queryValue },
        });
        expect(mcp.isError).toBe(true);
        expect(mcp.structuredContent).toMatchObject({
          ok: false,
          error: { code: "BAD_USER_INPUT" },
        });
        expect(f.authorizeOrThrow).not.toHaveBeenCalled();
        expect(f.queryShellPost).not.toHaveBeenCalled();
        const textRest = await f.restText(queryValue);
        expect(textRest.status).toBe(400);
        expect(await textRest.json()).toMatchObject({
          error: { code: "VALIDATION_FAILED" },
        });
        expect((await f.gqlText(queryValue)).errors).toHaveLength(1);
        const textMcp = await f.client.callTool({
          name: "runBqlQuery",
          arguments: { query: queryValue },
        });
        expect(textMcp.isError).toBe(true);
        expect(textMcp.structuredContent).toMatchObject({
          ok: false,
          error: { code: "BAD_USER_INPUT" },
        });
        expect(f.authorizeOrThrow).not.toHaveBeenCalled();
        expect(f.queryShellTextPost).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );

  it("refuses revoked access on every surface before querying", async () => {
    const f = await fixture({ contents: "must not read" });
    f.authorizeOrThrow.mockRejectedValue(new ForbiddenError("Access revoked"));
    try {
      const deniedRest = await f.rest();
      expect(deniedRest.status).toBe(403);
      await deniedRest.text();
      expect((await f.gql("text { contents }")).errors).toHaveLength(1);
      expect(
        (
          await f.client.callTool({
            name: "runBqlQueryStructured",
            arguments: { query },
          })
        ).isError,
      ).toBe(true);
      expect(f.queryShellPost).not.toHaveBeenCalled();
      const deniedTextRest = await f.restText();
      expect(deniedTextRest.status).toBe(403);
      await deniedTextRest.text();
      expect((await f.gqlText()).errors).toHaveLength(1);
      const deniedTextMcp = await f.client.callTool({
        name: "runBqlQuery",
        arguments: { query },
      });
      expect(deniedTextMcp.isError).toBe(true);
      expect(deniedTextMcp.structuredContent).toMatchObject({
        ok: false,
        error: { code: "FORBIDDEN" },
      });
      expect(f.queryShellTextPost).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
});

type CanonicalTable = NonNullable<ShellQueryResult["table"]>;
const printOpen = "2016-01-01 open Assets:Cash USD";
const printTransaction =
  '2016-01-02 * "Pay"\n  Assets:Cash  10 USD\n  Income:Work  -10 USD';
const textCases: {
  name: string;
  query: string;
  table: CanonicalTable;
  text: string;
}[] = [
  {
    name: "multiline literal",
    query: "SELECT 'qa\nline' AS qa_text LIMIT 1",
    table: {
      types: [{ name: "qa_text", dtype: "str" }],
      rows: [["qa\nline"]],
      t: "table",
    },
    text: "qa_text\n-------\nqa\nline\n",
  },
  {
    name: "literal backslash control",
    query: "SELECT 'qa\\nline' AS qa_text LIMIT 1",
    table: {
      types: [{ name: "qa_text", dtype: "str" }],
      rows: [["qa\\nline"]],
      t: "table",
    },
    text: "qa_text \n--------\nqa\\nline\n",
  },
  {
    name: "empty result",
    query: "SELECT account WHERE FALSE",
    table: { types: [{ name: "account", dtype: "str" }], rows: [], t: "table" },
    text: "",
  },
  // w6/014: postings match both of these, yet no row is returned — the
  // summary must not say nothing matched.
  {
    name: "LIMIT 0 over matching postings",
    query:
      "SELECT DISTINCT payee WHERE payee IS NOT NULL ORDER BY payee LIMIT 0",
    table: { types: [{ name: "payee", dtype: "str" }], rows: [], t: "table" },
    text: "",
  },
  {
    name: "HAVING that removes every group",
    query:
      "SELECT payee, COUNT(*) AS postings GROUP BY payee HAVING COUNT(*) > 10000",
    table: {
      types: [
        { name: "payee", dtype: "str" },
        { name: "postings", dtype: "int" },
      ],
      rows: [],
      t: "table",
    },
    text: "",
  },
  {
    // Five result rows standing for 656 postings: rows count groups here.
    name: "grouped top five",
    query:
      "SELECT account, COUNT(*) AS postings WHERE account ~ '^Expenses:' GROUP BY account ORDER BY postings DESC, account LIMIT 5",
    table: {
      types: [
        { name: "account", dtype: "str" },
        { name: "postings", dtype: "int" },
      ],
      rows: [
        ["Expenses:Food:Groceries", 370],
        ["Expenses:Food:Restaurant", 73],
        ["Expenses:Home:Electricity", 71],
        ["Expenses:Home:Internet", 71],
        ["Expenses:Home:Phone", 71],
      ],
      t: "table",
    },
    text: [
      "         account          postings",
      "------------------------- --------",
      "Expenses:Food:Groceries        370",
      "Expenses:Food:Restaurant        73",
      "Expenses:Home:Electricity       71",
      "Expenses:Home:Internet          71",
      "Expenses:Home:Phone             71",
      "",
    ].join("\n"),
  },
  {
    name: "one-dash separator",
    query: "SELECT 1 AS qa_count LIMIT 1",
    table: {
      types: [{ name: "qa_count", dtype: "int" }],
      rows: [[1]],
      t: "table",
    },
    text: "q\n-\n1\n",
  },
  {
    name: "count aggregation with two-dash separator",
    query: "SELECT COUNT(*) AS qa_count",
    table: {
      types: [{ name: "qa_count", dtype: "int" }],
      rows: [[34]],
      t: "table",
    },
    text: "qa\n--\n34\n",
  },
  {
    name: "blank cell",
    query: "SELECT '' AS qa_text LIMIT 1",
    table: {
      types: [{ name: "qa_text", dtype: "str" }],
      rows: [[""]],
      t: "table",
    },
    text: "q\n-\n \n",
  },
  {
    name: "ordinary table with dates, decimal strings, signs and Unicode",
    query: "SELECT date, number, narration LIMIT 2",
    table: {
      types: [
        { name: "date", dtype: "date" },
        { name: "number", dtype: "Decimal" },
        { name: "narration", dtype: "str" },
      ],
      rows: [
        ["2016-01-01", "12.50", "café"],
        ["2016-01-02", "-2.5", "memo"],
      ],
      t: "table",
    },
    text:
      "   date     numbe  narr\n" +
      "----------  -----  ----\n" +
      "2016-01-01  12.50  café\n" +
      "2016-01-02  -2.5   memo\n",
  },
  {
    name: "named ledger query",
    query: 'run "cash accounts"',
    table: {
      types: [{ name: "account", dtype: "str" }],
      rows: [["Assets:Cash"]],
      t: "table",
    },
    text: "  account  \n-----------\nAssets:Cash\n",
  },
  {
    name: "PRINT directives with multiline postings",
    query: "PRINT",
    table: {
      types: [{ name: "entry", dtype: "str" }],
      rows: [[printOpen], [printTransaction]],
      t: "table",
    },
    // The ledger writes PRINT's text as Beancount, the layout stock's shell
    // prints, not a padded table (w31-routine/418); every surface carries it as is.
    text: printOpen + "\n\n" + printTransaction + "\n",
  },
];

describe("canonical BQL text counts through the actual service and adapters", () => {
  it.each(textCases)(
    "$name preserves raw and typed values on all surfaces",
    async ({ query: bql, table, text }) => {
      const f = await fixture(table, { text, rowCount: table.rows.length });
      try {
        const mcp = await f.client.callTool({
          name: "runBqlQuery",
          arguments: { query: bql },
        });
        expect(mcp.isError).not.toBe(true);
        expect(mcp.structuredContent).toEqual({ ok: true, result: text });
        expect(Reflect.ownKeys(mcp.structuredContent!)).toEqual([
          "ok",
          "result",
        ]);
        const summary =
          table.rows.length === 0
            ? "0 rows"
            : `${table.rows.length} ${table.rows.length === 1 ? "row" : "rows"}\n${text.replace(/\n$/, "")}`;
        expect(mcp.content).toEqual([{ type: "text", text: summary }]);
        // The count belongs to this text response; obtaining it must never
        // execute a second, typed query that could read another ledger revision.
        expect(f.queryShellTextPost).toHaveBeenCalledTimes(1);
        expect(f.queryShellPost).not.toHaveBeenCalled();

        const restText = await f.restText(bql);
        expect(restText.status).toBe(200);
        expect(restText.headers.get("content-type")).toContain("text/plain");
        expect(await restText.text()).toBe(text);
        const gqlText = await f.gqlText(bql);
        expect(gqlText.errors).toBeUndefined();
        expect(gqlText.data?.queryShellText).toEqual({
          text,
          rowCount: table.rows.length,
        });

        const expected = { resultType: "table", table };
        const rest = await f.rest(bql);
        expect(rest.status).toBe(200);
        expect(await rest.json()).toEqual(expected);
        const gql = await f.gql("table { types { name dtype } rows t }", bql);
        expect(gql.errors).toBeUndefined();
        expect(gql.data?.queryShell).toEqual(expected);
        const typed = await f.client.callTool({
          name: "runBqlQueryStructured",
          arguments: { query: bql },
        });
        expect(typed.structuredContent).toEqual({
          ok: true,
          result: {
            ...expected,
            rowCount: table.rows.length,
            truncated: false,
          },
        });
        expect(f.queryShellTextPost).toHaveBeenCalledTimes(3);
        expect(f.queryShellPost).toHaveBeenCalledTimes(3);
        for (const call of [
          ...f.queryShellTextPost.mock.calls,
          ...f.queryShellPost.mock.calls,
        ])
          expect(call).toEqual(["alice", "main", { query: bql }]);
        expect(f.authorizeOrThrow).toHaveBeenCalledTimes(6);
      } finally {
        await f.close();
      }
    },
  );

  // w23-routine/m5/t003: the text twin travels the same POST hop with the full
  // query, past the GET parser cliff.
  it("runs a 60 KB text query identically on REST, GraphQL, and MCP", async () => {
    const longQuery = `SELECT '${"B".repeat(60_000)}'`;
    const text = "ok\n";
    const table = { types: [], rows: [] as unknown[][] };
    const f = await fixture(table, { text, rowCount: 0 });
    try {
      const mcp = await f.client.callTool({
        name: "runBqlQuery",
        arguments: { query: longQuery },
      });
      expect(mcp.isError).not.toBe(true);
      expect(mcp.structuredContent).toEqual({ ok: true, result: text });
      const restText = await f.restText(longQuery);
      expect(restText.status).toBe(200);
      expect(await restText.text()).toBe(text);
      const gqlText = await f.gqlText(longQuery);
      expect(gqlText.errors).toBeUndefined();
      expect(gqlText.data?.queryShellText).toEqual({ text, rowCount: 0 });
      expect(f.queryShellTextPost).toHaveBeenCalledTimes(3);
      for (const call of f.queryShellTextPost.mock.calls)
        expect(call).toEqual(["alice", "main", { query: longQuery }]);
    } finally {
      await f.close();
    }
  });

  // w23-routine/168: a zero-row result is a bare `""` on the shared renderer, so
  // GraphQL text carries the whole result's row count beside it — the
  // same count MCP leads its text block with.
  it("exposes rowCount beside empty GraphQL text", async () => {
    const table: CanonicalTable = {
      types: [{ name: "payee", dtype: "str" }],
      rows: [],
    };
    const f = await fixture(table, { text: "", rowCount: 0 });
    try {
      const gqlText = await f.gqlText("SELECT payee WHERE FALSE LIMIT 5");
      expect(gqlText.errors).toBeUndefined();
      expect(gqlText.data?.queryShellText).toEqual({ text: "", rowCount: 0 });
    } finally {
      await f.close();
    }
  });

  // w23-routine/010: MCP's text is cut at the same 1,000-row ceiling (plus header
  // lines) and says so; REST and GraphQL text keep every row.
  it("counts 1005 rows while both MCP results stop at the 1000-row ceiling", async () => {
    const bql = "SELECT date, 9007199254740993.12 AS number";
    const table: CanonicalTable = {
      types: [
        { name: "date", dtype: "date" },
        { name: "number", dtype: "Decimal" },
      ],
      rows: Array.from({ length: 1005 }, () => [
        "2016-01-01",
        "9007199254740993.12",
      ]),
      t: "table",
    };
    const text =
      "   date           number       \n----------  -------------------\n" +
      "2016-01-01  9007199254740993.12\n".repeat(1005);
    const f = await fixture(table, { text, rowCount: 1005 });
    try {
      const full = await f.client.callTool({
        name: "runBqlQuery",
        arguments: { query: bql },
      });
      const capped = full.structuredContent as { ok: true; result: string };
      const lines = capped.result.trimEnd().split("\n");
      // Header, separator, the first 1000 rows, then the truncation line.
      expect(lines).toHaveLength(1003);
      expect(lines.slice(0, 1002).join("\n")).toBe(
        text.split("\n").slice(0, 1002).join("\n"),
      );
      expect(lines.at(-1)).toMatch(
        /^\[truncated: showing the first 1002 of 1007 lines .*Add LIMIT/,
      );
      expect(full.content).toEqual([
        {
          type: "text",
          text: `1005 rows (output truncated; the last line says where — add LIMIT or a narrower WHERE)\n${capped.result.trimEnd()}`,
        },
      ]);
      expect(f.queryShellTextPost).toHaveBeenCalledTimes(1);
      expect(f.queryShellPost).not.toHaveBeenCalled();
      const restText = await f.restText(bql);
      expect(restText.status).toBe(200);
      expect(await restText.text()).toBe(text);
      expect((await f.gqlText(bql)).data?.queryShellText).toEqual({
        text,
        rowCount: 1005,
      });
      const restTyped = await f.rest(bql);
      expect(restTyped.status).toBe(200);
      expect(await restTyped.json()).toEqual({ resultType: "table", table });
      expect(
        (await f.gql("table { types { name dtype } rows t }", bql)).data
          ?.queryShell,
      ).toEqual({ resultType: "table", table });
      const kept = await f.client.callTool({
        name: "runBqlQueryStructured",
        arguments: { query: bql },
      });
      expect(kept.structuredContent).toEqual({
        ok: true,
        result: {
          resultType: "table",
          table: { ...table, rows: table.rows.slice(0, 1000) },
          rowCount: 1000,
          truncated: true,
        },
      });
      expect(f.queryShellTextPost).toHaveBeenCalledTimes(3);
      expect(f.queryShellPost).toHaveBeenCalledTimes(3);
    } finally {
      await f.close();
    }
  });

  // w31-routine/626: 1,000 `PRINT` rows of the demo ledger were a 165 KB text
  // block, past a host's tool-result limit, so the host cut it before the agent
  // read `truncated`. REST and GraphQL typed results keep every row.
  it("stops wide structured rows at 100 KB on MCP only", async () => {
    const bql = "PRINT";
    const table: CanonicalTable = {
      types: [{ name: "entry", dtype: "str" }],
      rows: Array.from({ length: 1000 }, (_, i) => [
        `2016-01-01 * "Pay ${i}"\n  Assets:Cash  -10 USD\n  Expenses:Food  10 USD${" ".repeat(200)}`,
      ]),
      t: "table",
    };
    const f = await fixture(table);
    try {
      const kept = await f.client.callTool({
        name: "runBqlQueryStructured",
        arguments: { query: bql },
      });
      const { result } = kept.structuredContent as {
        result: { rowCount: number; truncated: boolean; table: CanonicalTable };
      };
      expect(result.truncated).toBe(true);
      expect(result.rowCount).toBeLessThan(1000);
      expect(result.table.rows).toEqual(table.rows.slice(0, result.rowCount));
      const [block] = kept.content as { type: "text"; text: string }[];
      const [lead, last] = block.text.split("\n");
      expect(lead).toBe(`${result.rowCount} rows (truncated)`);
      expect(JSON.parse(last)).toEqual(kept.structuredContent);
      expect(Buffer.byteLength(last)).toBeLessThanOrEqual(100_000);
      const restTyped = await f.rest(bql);
      expect(await restTyped.json()).toEqual({ resultType: "table", table });
      expect(
        (await f.gql("table { types { name dtype } rows t }", bql)).data
          ?.queryShell,
      ).toEqual({ resultType: "table", table });
    } finally {
      await f.close();
    }
  });

  it.each([undefined, null])(
    "legacy rowCount %s uses a neutral heading without guessing from text",
    async (rowCount) => {
      const { query: bql, table, text } = textCases[0];
      const f = await fixture(table, {
        text,
        ...(rowCount !== undefined && { rowCount }),
      });
      try {
        const mcp = await f.client.callTool({
          name: "runBqlQuery",
          arguments: { query: bql },
        });
        expect(mcp.structuredContent).toEqual({ ok: true, result: text });
        expect(mcp.content).toEqual([
          {
            type: "text",
            text: `BQL result — row count unavailable\n${text.replace(/\s+$/, "")}`,
          },
        ]);
        expect(f.queryShellTextPost).toHaveBeenCalledTimes(1);
        expect(f.queryShellPost).not.toHaveBeenCalled();
        const raw = await f.restText(bql);
        expect(await raw.text()).toBe(text);
        expect((await f.gqlText(bql)).data?.queryShellText).toEqual({
          text,
          rowCount: null,
        });
        expect(f.queryShellTextPost).toHaveBeenCalledTimes(3);
      } finally {
        await f.close();
      }
    },
  );

  it("interleaved text calls keep each count attached to its own response", async () => {
    const first = textCases[0];
    const secondQuery = "SELECT value LIMIT 3";
    const secondText = "v\n-\nA\nB\nC\n";
    const f = await fixture(first.table);
    let releaseFirst!: (value: unknown) => void;
    const held = new Promise((resolve) => {
      releaseFirst = resolve;
    });
    const firstResponse = {
      data: { success: true, data: { text: first.text, rowCount: 1 } },
    };
    f.queryShellTextPost.mockImplementation(
      (_owner: string, _name: string, args: { query: string }) =>
        args.query === first.query
          ? held
          : Promise.resolve({
              data: { success: true, data: { text: secondText, rowCount: 3 } },
            }),
    );
    const pending = f.client.callTool({
      name: "runBqlQuery",
      arguments: { query: first.query },
    });
    try {
      const second = await f.client.callTool({
        name: "runBqlQuery",
        arguments: { query: secondQuery },
      });
      releaseFirst(firstResponse);
      const initial = await pending;
      expect(initial.structuredContent).toEqual({
        ok: true,
        result: first.text,
      });
      expect(initial.content).toEqual([
        { type: "text", text: "1 row\nqa_text\n-------\nqa\nline" },
      ]);
      expect(second.structuredContent).toEqual({
        ok: true,
        result: secondText,
      });
      expect(second.content).toEqual([
        { type: "text", text: "3 rows\nv\n-\nA\nB\nC" },
      ]);
      expect(f.queryShellTextPost).toHaveBeenCalledTimes(2);
      expect(f.queryShellPost).not.toHaveBeenCalled();
    } finally {
      releaseFirst(firstResponse);
      await pending.catch(() => undefined);
      await f.close();
    }
  });

  it("query failures remain coded failures rather than zero-row success summaries", async () => {
    const f = await fixture({ contents: "must not read" });
    const failure = new BadUserInputError("Invalid BQL query", "query");
    f.queryShellTextPost.mockRejectedValue(failure);
    try {
      const rest = await f.restText();
      expect(rest.status).toBe(400);
      expect(await rest.json()).toMatchObject({
        error: { code: "BAD_USER_INPUT" },
      });
      const gql = await f.gqlText();
      expect(gql.errors).toHaveLength(1);
      expect(gql.errors?.[0].originalError).toBe(failure);
      const mcp = await f.client.callTool({
        name: "runBqlQuery",
        arguments: { query },
      });
      expect(mcp.isError).toBe(true);
      expect(mcp.structuredContent).toMatchObject({
        ok: false,
        error: { code: "BAD_USER_INPUT" },
      });
      expect(f.queryShellTextPost).toHaveBeenCalledTimes(3);
      expect(f.queryShellPost).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
});
