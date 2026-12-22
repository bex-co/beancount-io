import { tool } from "ai";
import { z } from "zod";
import { logger } from "@/shared/logger";
import type { ToolContext } from "./types";
import { toolOutputSchema } from "./types";
import { runToolSafely } from "../utils/run-tool";
import { BQL_ROW_COUNT, BQL_TRUNCATED } from "./bql-result-metadata";
import { BQL_SIZE_DESCRIPTION } from "@/features/ledger/utils/bql-size-description";
import { BQL_TODAY_DESCRIPTION } from "@/features/ledger/utils/relative-time-description";

const toolLogger = logger.child({ module: "tool:bql-query" });

export const description =
  "Execute a BQL (Beancount Query Language) query against the user's ledger and return results. " +
  "BQL: SELECT cols [WHERE expr] [GROUP BY] [ORDER BY] [LIMIT n] | JOURNAL | BALANCES. " +
  "Columns: date, year, month, flag, payee, narration, account, number, currency, cost(position), weight, " +
  "balance, position, tags, links, meta. " +
  "An unaggregated query returns one row per posting, not per transaction, so LIMIT 5 can span 3 transactions; GROUP BY and DISTINCT return one row per group or value, and GROUP BY id one row per transaction. LIMIT bounds the returned rows. " +
  "Unlike bean-query, getprice() and convert() chain one hop through a third currency when the pair has no price either way: with VTI and EUR priced in USD, getprice('VTI', 'EUR') answers a rate, not NULL, and convert() turns VTI into EUR. " +
  "Output past 1,000 lines or 100 KB is cut and ends with a truncation line; add LIMIT or a narrower WHERE to see the rest. " +
  BQL_SIZE_DESCRIPTION +
  " " +
  BQL_TODAY_DESCRIPTION +
  " " +
  "Reference: https://beancount.github.io/docs/beancount_query_language/";

export const bqlQueryInputSchema = z.object({
  query: z.string().describe("The BQL query to execute"),
});

export const bqlQueryOutputSchema = toolOutputSchema(z.string());
export type BqlQueryOutput = z.infer<typeof bqlQueryOutputSchema>;

export async function executeBqlQuery(
  ctx: Pick<ToolContext, "services" | "identity" | "ledgerId">,
  input: { query: string },
  options: {
    /**
     * The caller's tool for typed rows, which a cut result points to. Only
     * MCP has one: the in-product agent's marker named a tool it lacks
     * (w31-routine/484).
     */
    structuredTool?: string;
  } = {},
): Promise<BqlQueryOutput> {
  const { services, identity, ledgerId } = ctx;
  toolLogger.debug("Executing BQL query", { query: input.query });
  const output = await runToolSafely({
    logger: toolLogger,
    message: "BQL query failed",
    context: { query: input.query },
    execute: async () => {
      // Same verb the GraphQL `queryShellText` resolver calls — authorization
      // and the underlying Fava call are identical for both surfaces
      // (ADR 0006 D1); this tool only shapes the output for the LLM.
      return services.ledgerShell.queryShellText({
        ledgerId,
        identity,
        query: input.query,
      });
    },
  });
  if (!output.ok) return output;
  const { text, truncated } = capBqlText(
    output.result.text ?? "",
    options.structuredTool,
  );
  return Object.defineProperties(
    { ok: true as const, result: text },
    {
      [BQL_ROW_COUNT]: { value: output.result.rowCount },
      [BQL_TRUNCATED]: { value: truncated },
    },
  );
}

/**
 * Most rows one structured BQL call will hand back (w2/m28:t001).
 *
 * A `SELECT` with no `LIMIT` over a real ledger is tens of thousands of
 * postings, and the whole table arrives in the model's context whether it
 * needed the tail or not. The cap is a documented ceiling rather than a
 * silent slice: `truncated` says it happened and `rowCount` says how many
 * rows came back, so an agent can narrow the query instead of believing it
 * has seen everything.
 */
export const MAX_STRUCTURED_BQL_ROWS = 1000;

/**
 * The most rendered text one `runBqlQuery` call hands back (w23-routine/010).
 *
 * The structured tool caps rows; this one returned the shell's whole table,
 * and one `JOURNAL` over a modest ledger was 5 MB — over a million tokens,
 * which a host either refuses or cuts without telling the agent. Rendered
 * cells can span lines, so lines are not rows; the line ceiling matches the
 * structured row ceiling for ordinary tables, and the byte ceiling bounds wide
 * rows such as `JOURNAL`'s. The byte ceiling bounds `runBqlQueryStructured`'s
 * serialized result too (w31-routine/626). REST and GraphQL keep the full
 * result: this is a model-context limit, not a query limit.
 */
const MAX_BQL_TEXT_LINES = MAX_STRUCTURED_BQL_ROWS + 2;
export const MAX_BQL_TEXT_BYTES = 100_000;

/**
 * The text cut at a line boundary under both ceilings, marked when cut. The
 * marker points to `structuredTool` only when the caller has one.
 */
export function capBqlText(
  text: string,
  structuredTool?: string,
): { text: string; truncated: boolean } {
  const fullBytes = Buffer.byteLength(text);
  // A final newline ends the last line rather than starting another (w23-routine/005).
  const lines = (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n");
  if (lines.length <= MAX_BQL_TEXT_LINES && fullBytes <= MAX_BQL_TEXT_BYTES) {
    return { text, truncated: false };
  }
  const kept: string[] = [];
  let bytes = 0;
  for (const line of lines.slice(0, MAX_BQL_TEXT_LINES)) {
    const size = Buffer.byteLength(line) + 1;
    if (bytes + size > MAX_BQL_TEXT_BYTES) break;
    kept.push(line);
    bytes += size;
  }
  const structured = structuredTool
    ? `, or use ${structuredTool} for typed rows`
    : "";
  const marker =
    `[truncated: showing the first ${kept.length} of ${lines.length} lines ` +
    `(${bytes} of ${fullBytes} bytes). Add LIMIT or a narrower WHERE to see ` +
    `the rest${structured}.]`;
  return { text: `${kept.join("\n")}\n${marker}\n`, truncated: true };
}

/** Preserve the typed shell representation used by REST and GraphQL. */
export const structuredBqlOutputSchema = toolOutputSchema(
  z.object({
    resultType: z.enum(["table", "text"]),
    rowCount: z
      .number()
      .int()
      .describe(
        "Result rows returned, after LIMIT. An unaggregated query returns one row per posting (not per transaction); GROUP BY and DISTINCT return one row per group or value.",
      ),
    truncated: z
      .boolean()
      .describe(
        `True when the result hit the ${MAX_STRUCTURED_BQL_ROWS}-row or ${MAX_BQL_TEXT_BYTES / 1000} KB ceiling and rows were dropped, or a text result was cut. Add a LIMIT or a narrower WHERE to see a complete result.`,
      ),
    table: z
      .object({
        types: z.array(z.object({ name: z.string(), dtype: z.string() })),
        rows: z.array(
          z.array(
            z.union([
              z.string(),
              z.number(),
              z.boolean(),
              z.null(),
              z.record(z.string(), z.unknown()),
            ]),
          ),
        ),
        t: z.string().optional(),
      })
      .optional(),
    text: z
      .object({ contents: z.string(), t: z.string().optional() })
      .optional(),
  }),
);

export async function executeStructuredBqlQuery(
  ctx: Pick<ToolContext, "services" | "identity" | "ledgerId">,
  input: { query: string },
): Promise<z.infer<typeof structuredBqlOutputSchema>> {
  return runToolSafely({
    logger: toolLogger,
    message: "Structured BQL query failed",
    execute: async () => {
      const result = await ctx.services.ledgerShell.queryShell({
        identity: ctx.identity,
        ledgerId: ctx.ledgerId,
        query: input.query,
      });
      return capStructuredBqlResult(result);
    },
  });
}

type ShellQueryResult = Awaited<
  ReturnType<ToolContext["services"]["ledgerShell"]["queryShell"]>
>;

/**
 * The typed result under the same two ceilings as `runBqlQuery`'s text
 * (w31-routine/626).
 *
 * A row has no size bound of its own: 1,000 `PRINT` or `JOURNAL` rows of the
 * demo ledger serialized to 150–230 KB, and the MCP text block repeats the
 * whole envelope on its last line, so a host cut or refused the result before
 * the agent could read `truncated`. Rows are kept while the serialized
 * envelope (`{ ok, result }`, what `structuredContent` carries) stays within
 * `MAX_BQL_TEXT_BYTES`, and the first row always, so a cut table is never
 * empty. A text result is cut as `runBqlQuery`'s text is.
 */
function capStructuredBqlResult(result: ShellQueryResult) {
  if (!result.table) {
    if (!result.text) return { ...result, rowCount: 0, truncated: false };
    const { text: contents, truncated } = capBqlText(result.text.contents);
    return {
      ...result,
      rowCount: 0,
      truncated,
      text: { ...result.text, contents },
    };
  }
  const { rows } = result.table;
  // The envelope without rows, at its widest `rowCount` and `truncated`.
  let bytes = serializedBytes({
    ok: true,
    result: {
      ...result,
      rowCount: MAX_STRUCTURED_BQL_ROWS,
      truncated: false,
      table: { ...result.table, rows: [] },
    },
  });
  const kept: typeof rows = [];
  for (const row of rows.slice(0, MAX_STRUCTURED_BQL_ROWS)) {
    // Every row after the first adds its separating comma.
    const size = serializedBytes(row) + (kept.length > 0 ? 1 : 0);
    if (kept.length > 0 && bytes + size > MAX_BQL_TEXT_BYTES) break;
    kept.push(row);
    bytes += size;
  }
  return {
    ...result,
    rowCount: kept.length,
    truncated: rows.length > kept.length,
    table: { ...result.table, rows: kept },
  };
}

function serializedBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value));
}

export function createBqlQueryTool(ctx: ToolContext) {
  return tool({
    description,
    inputSchema: bqlQueryInputSchema,
    outputSchema: bqlQueryOutputSchema,
    execute: (input) =>
      executeBqlQuery(
        {
          services: ctx.services,
          identity: ctx.identity,
          ledgerId: ctx.ledgerId,
        },
        input,
      ),
  });
}
