import { z } from "@/shared/zod-openapi-setup";
import {
  accountQuery,
  filterQuerySchema,
  ledgerIdOf,
  ledgerPathSchema,
} from "./schemas";
import { EVENTS_ACCOUNT_DESCRIPTION } from "@/features/ledger/utils/account-filter-description";
import { v1Route } from "@/server/rest/v1-route";
import { intQuery } from "@/server/rest/v1-schemas";
import { countedRows } from "@/shared/page-info";
import {
  ERROR_LIMIT_DESCRIPTION,
  ERROR_OFFSET_DESCRIPTION,
  ERROR_PAGE_MAX,
  MCP_ERROR_PAGE,
} from "@/features/ledger/utils/error-page";
import type { Identity } from "@/server/api/identity";
import type { ILedgerDataService } from "@/features/ledger/service/ledger-data-service";

/**
 * The ledger's own vocabulary: what it already contains.
 *
 * Payees, currencies, tags, links, narrations, years, commodities, events,
 * errors, attributes — the facts a caller needs *before* it can write a correct
 * entry. Without them a client has to reconstruct the ledger's vocabulary from
 * BQL on every session, which is what "already reachable through `runBqlQuery`"
 * excused for as long as these were absent.
 *
 * All ten previously carried `R.dashboardShaped` — "assembled for one screen".
 * That is true of `accountHierarchy` and `homeCharts`, which the category was
 * written for, and false of a `string[]` of payees. The category outran its
 * argument, which is the failure ADR 0008 D7 is the mechanical half of, and it
 * is why this family was invisible.
 *
 * Ported to REST and MCP in one pass (`mcp-resources.ts` holds the templates),
 * over the same `ILedgerDataService` methods the GraphQL resolvers call — two
 * adapters over one service, so no third behaviour can appear between them.
 */

/** One vocabulary read: a name, what it returns, and the service call behind it. */
interface VocabularyRead {
  readonly segment: string;
  readonly summary: string;
  readonly description: string;
  readonly schema: z.ZodTypeAny;
  readonly query?:
    | typeof filterQuerySchema
    | typeof timeQuerySchema
    | typeof errorPageQuerySchema;
  /** The page-signal read a paged list reports under (`server/api/page-signals.ts`). */
  readonly pagedRead?: string;
  /** The `limit` the MCP resource applies when none is sent; REST sends every row. */
  readonly mcpDefaultLimit?: number;
  /**
   * Narrowed to the one service it needs, rather than taking `AppLayers`.
   * Both surfaces hold that service and neither holds the same wrapper around
   * it, so a wider parameter would have forced one of them to fake the shape.
   */
  readonly fetch: (
    data: ILedgerDataService,
    params: { ledgerId: string; identity: Identity | undefined } & z.infer<
      typeof filterQuerySchema
    > &
      z.infer<typeof errorPageQuerySchema>,
  ) => Promise<unknown>;
}

const stringList = z.array(z.string());

/** Only the Fava time window: the one filter that narrows a price history. */
const timeQuerySchema = filterQuerySchema.pick({ time: true });

const eventsQuerySchema = filterQuerySchema.extend({
  account: accountQuery(EVENTS_ACCOUNT_DESCRIPTION),
});

/** One page of the bean-check errors (w31-routine/470). */
const errorPageQuerySchema = z
  .object({
    limit: intQuery({ min: 1, max: ERROR_PAGE_MAX })
      .optional()
      .describe(ERROR_LIMIT_DESCRIPTION),
    offset: intQuery({ min: 0 }).optional().describe(ERROR_OFFSET_DESCRIPTION),
  })
  .strict();

const nullableString = z.string().nullable();

/** ADR 015 §8's status record, as the ledger service returns it. */
export const managedPriceSourceSchema = z.object({
  url: z.string(),
  alias: z.string(),
  includedFrom: z.array(
    z.object({ file: z.string(), line: z.number().int(), target: z.string() }),
  ),
  commodity: nullableString,
  quote: nullableString,
  source: nullableString,
  revision: nullableString,
  etag: nullableString,
  observedAt: nullableString,
  latestPriceDate: nullableString,
  fetchedAt: nullableString,
  nextRefreshAt: nullableString,
  freshness: z.enum(["recent", "stale", "unavailable"]),
  error: nullableString,
  shadowedCount: z.number().int(),
});

export const managedPriceStatusSchema = z.array(managedPriceSourceSchema);

/**
 * Kept as data rather than hand-written route blocks.
 *
 * They differ only in a path segment and which service method they call, so
 * writing them out longhand would be one chance per route to make all but one
 * of them agree. The MCP side reads the same list, which is what makes "the
 * two surfaces call one service" structural instead of a promise.
 */
export const VOCABULARY_READS: readonly VocabularyRead[] = [
  {
    segment: "payees",
    summary: "List payees used in the ledger",
    description:
      "Every payee that appears on a transaction. The list a client should reconcile against before inventing a new payee string.",
    schema: stringList,
    fetch: (data, p) => data.getPayees(p),
  },
  {
    segment: "narrations",
    summary: "List narrations used in the ledger",
    description: "Every narration string that appears on a transaction.",
    schema: stringList,
    fetch: (data, p) => data.getNarrations(p),
  },
  {
    segment: "currencies",
    summary: "List currencies used in the ledger",
    description:
      "Every currency the ledger's postings are denominated in. Writing an entry in a currency absent from this list is usually a typo.",
    schema: stringList,
    fetch: (data, p) => data.getCurrencies(p),
  },
  {
    segment: "tags",
    summary: "List tags used in the ledger",
    description: "Every `#tag` that appears on a directive.",
    schema: stringList,
    fetch: (data, p) => data.getTags(p),
  },
  {
    segment: "links",
    summary: "List links used in the ledger",
    description: "Every `^link` that appears on a directive.",
    schema: stringList,
    fetch: (data, p) => data.getLinks(p),
  },
  {
    segment: "years",
    summary: "List years the ledger covers",
    description:
      "Every year that has at least one directive — the ledger's span, without reading it.",
    schema: stringList,
    fetch: (data, p) => data.getYears(p),
  },
  {
    segment: "commodities",
    summary: "List commodities and their price pairs",
    description:
      "Commodity pairs held in the ledger, with the prices recorded for them. With `time`, each pair keeps only its prices inside that window, and a pair with none there is left out, as in Fava.",
    query: timeQuerySchema,
    schema: z.array(z.unknown()),
    fetch: (data, p) => data.getCommodities(p),
  },
  {
    segment: "managed-prices",
    summary: "List managed price sources and their freshness",
    description:
      'One record per managed price include (`include "https://beancount.io/prices/BTC-USD"`): the feed\'s commodity pair and source, the revision serving, the date of its newest price (`latestPriceDate`), when it was fetched and next refreshes, and `freshness` — `recent` while that newest price is at most seven days old (one rule for every feed, so a stock or FX feed stays recent over a weekend or holiday), `stale` beyond it, `unavailable` when no revision has validated (then `error` says why). Check it before trusting a valuation built on a managed feed. Empty when the ledger has no managed include.',
    schema: managedPriceStatusSchema,
    fetch: (data, p) => data.getManagedPrices(p),
  },
  {
    segment: "events",
    summary: "List event directives",
    description: `Event directives in date order, with optional time and Fava-expression filters. \`account\`: ${EVENTS_ACCOUNT_DESCRIPTION}`,
    query: eventsQuerySchema,
    schema: z.array(z.unknown()),
    fetch: (data, p) => data.getEvents(p),
  },
  {
    segment: "errors",
    summary: "List the ledger's parse and validation errors",
    description: `What \`bean-check\` reports for this ledger, in file and line order. An empty list means the ledger is currently valid. The engine's warnings (a one-posting entry, closing an account with a balance) are not listed: \`bean-check\` does not fail on them. \`limit\` and \`offset\` read it a page at a time, and the page signal (\`X-Total-Count\` on REST) counts every error; without \`limit\`, REST returns them all and the MCP resource the first ${MCP_ERROR_PAGE}.`,
    query: errorPageQuerySchema,
    schema: z.array(z.unknown()),
    pagedRead: "ledgerErrors",
    mcpDefaultLimit: MCP_ERROR_PAGE,
    fetch: async (data, p) => {
      const { errors, total } = await data.getErrorPage(p);
      return countedRows(errors, total);
    },
  },
  {
    segment: "attributes",
    summary: "Get the ledger's attributes",
    description:
      "Accounts, currencies, payees, and links as one document — the summary the other endpoints break out individually.",
    schema: z.unknown(),
    fetch: (data, p) => data.getAttributes(p),
  },
];

export const VOCABULARY_ROUTES = VOCABULARY_READS.map((read) =>
  v1Route<
    z.infer<typeof ledgerPathSchema>,
    Partial<
      z.infer<typeof filterQuerySchema> & z.infer<typeof errorPageQuerySchema>
    >,
    unknown
  >({
    method: "get",
    path: `/api-gateway/v1/ledgers/{owner}/{name}/${read.segment}`,
    summary: read.summary,
    description: read.description,
    params: ledgerPathSchema,
    query: read.query,
    ...(read.pagedRead && { pagedRead: read.pagedRead }),
    responses: {
      200: {
        description: read.summary,
        content: { "application/json": { schema: read.schema } },
      },
    },
    handler: async ({ layers }, { identity, params, query }) =>
      read.fetch(layers.services.ledgerData, {
        ...(read.query ? query : {}),
        ledgerId: ledgerIdOf(params),
        identity,
      }),
  }),
);
