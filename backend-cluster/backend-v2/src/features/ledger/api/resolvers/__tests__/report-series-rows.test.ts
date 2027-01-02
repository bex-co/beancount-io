import "reflect-metadata";
import {
  getNamedType,
  isListType,
  isNonNullType,
  isObjectType,
  type GraphQLOutputType,
  type GraphQLResolveInfo,
  type GraphQLSchema,
} from "graphql";
import type { MiddlewareFn } from "type-graphql";
import { buildGraphqlSchema } from "@/server/graphql/api-gateway";
import type { IContext } from "@/server/graphql/context";
import { graphqlNulMiddleware } from "@/server/graphql/nul-middleware";
import { graphqlRateLimitMiddleware } from "@/server/graphql/rate-limit-middleware";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";

/**
 * w31-routine/392. A report holds up to 3,660 intervals in each of its series, and
 * TypeGraphQL ran every field of every row through the global middlewares'
 * async chain, though each acts on root fields only: a 20-year daily overview
 * (51,000 rows) took 0.85 s to resolve in process, 85% of it that chain, and
 * no other request was served meanwhile. A row's fields now resolve as plain
 * properties, which those middlewares make no different.
 */
const ROWS = [
  "DateAndBalance",
  "DateAndBalanceWithAccountBalance",
  "IntervalTotalItem",
];

let schema: GraphQLSchema;
beforeAll(async () => {
  schema = await buildGraphqlSchema();
});

const isList = (type: GraphQLOutputType): boolean =>
  isNonNullType(type) ? isList(type.ofType) : isListType(type);

describe("report series rows (w31-routine/392)", () => {
  it.each(ROWS)("%s resolves its fields as plain properties", (name) => {
    const type = schema.getType(name);
    if (!isObjectType(type)) throw new Error(`${name} is not an object type`);
    for (const field of Object.values(type.getFields())) {
      expect([field.name, field.resolve]).toEqual([field.name, undefined]);
    }
  });

  it.each([
    "getLedgerOverview",
    "getLedgerIncomeStatement",
    "getLedgerBalanceSheet",
    "getLedgerAccountReport",
    "getLedgerIntervalTotals",
  ])("each series %s answers is a list of those rows", (query) => {
    const field = schema.getQueryType()?.getFields()[query];
    if (!field) throw new Error(`${query} is not a query`);
    const series = isList(field.type)
      ? [field.type]
      : Object.values(
          (() => {
            const type = getNamedType(field.type);
            if (!isObjectType(type)) throw new Error(`${query} is no object`);
            return type.getFields();
          })(),
        )
          // Omitted account names and warnings are about the report, no series.
          .filter(
            ({ name }) => name !== "unrootedAccounts" && name !== "warnings",
          )
          .map((child) => child.type)
          .filter(isList);
    expect(series.length).toBeGreaterThan(0);
    for (const type of series) {
      expect(ROWS).toContain(getNamedType(type).name);
    }
  });

  it.each<[string, MiddlewareFn<IContext>]>([
    ["rate limit", graphqlRateLimitMiddleware()],
    ["NUL", graphqlNulMiddleware()],
    ["scope", graphqlScopeMiddleware("enforce")],
  ])(
    "the %s middleware passes a nested field straight through",
    async (_, middleware) => {
      // A root field's checks would refuse each of these: an unknown op, no
      // identity, a NUL in an argument.
      const next = jest.fn(async () => "row value");
      const info = {
        path: { prev: { key: "netWorthData" }, key: "date" },
        parentType: { name: "DateAndBalance" },
        fieldName: "date",
        operation: { operation: "query" },
      } as unknown as GraphQLResolveInfo;
      const result = await middleware(
        {
          root: { date: "2026-01-01" },
          args: { value: "a\u0000b" },
          context: {} as IContext,
          info,
        },
        next,
      );
      expect(next).toHaveBeenCalledTimes(1);
      expect(result).toBe("row value");
    },
  );
});
