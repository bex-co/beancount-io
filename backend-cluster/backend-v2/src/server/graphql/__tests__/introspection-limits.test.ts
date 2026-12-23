import "reflect-metadata";
import {
  getIntrospectionQuery,
  parse,
  specifiedRules,
  validate,
  type GraphQLSchema,
} from "graphql";
import { buildGraphqlSchema } from "@/server/graphql/api-gateway";
import {
  INTROSPECTION_REEXPANDED,
  INTROSPECTION_TOO_EXPENSIVE,
  introspectionLimitsRule,
} from "@/server/graphql/introspection-limits";

/**
 * The introspection limits, validated against the schema the gateway serves.
 * Introspection answers synchronously before any resolver or rate limit, so a
 * document that re-expands types, or repeats fields through aliases, used to
 * stall the process for seconds from a few kilobytes.
 */

let schema: GraphQLSchema;
beforeAll(async () => {
  schema = await buildGraphqlSchema();
});

/** The `validationErrorCode` of each error, or its message when it has none. */
function refusals(query: string): unknown[] {
  return validate(schema, parse(query), [
    ...specifiedRules,
    introspectionLimitsRule,
  ]).map((error) => error.extensions.validationErrorCode ?? error.message);
}

describe("accepts what real clients send", () => {
  // Both codegens load the schema through @graphql-tools/url-loader, which
  // sends `getIntrospectionQuery(options)`; GraphiQL sends the same query.
  it.each([
    ["the default", {}],
    [
      "every option on",
      {
        descriptions: true,
        specifiedByUrl: true,
        directiveIsRepeatable: true,
        schemaDescription: true,
        inputValueDeprecation: true,
        oneOf: true,
      },
    ],
    ["no descriptions", { descriptions: false }],
    ["deeper type references", { typeDepth: 20 }],
  ])("the standard introspection query, %s", (_label, options) => {
    expect(refusals(getIntrospectionQuery(options))).toEqual([]);
  });

  it("the mobile app's older-server probe", () => {
    // mobile/src/common/server-url.ts SCHEMA_PROBE_QUERY
    expect(
      refusals(
        'query ServerSchemaProbe { errorType: __type(name: "BeancountError") { fields { name } } setupType: __type(name: "LedgerSetupInput") { name } }',
      ),
    ).toEqual([]);
  });

  it("an ordinary operation, however it nests", () => {
    expect(
      refusals(
        "query DeploymentInfo { deploymentInfo { selfHost signUpOpen oidcProviderName __typename } __typename }",
      ),
    ).toEqual([]);
  });
});

describe("refuses re-expansion beneath a type reference", () => {
  it.each([
    [
      "a field's type",
      "{ __schema { types { fields { type { fields { name } } } } } }",
    ],
    [
      "an argument's type",
      "{ __schema { types { fields { args { type { inputFields { name } } } } } } }",
    ],
    [
      "a wrapper's ofType",
      '{ __type(name: "Query") { fields { type { ofType { ofType { enumValues { name } } } } } } }',
    ],
    [
      "an interface",
      "{ __schema { types { interfaces { possibleTypes { name } } } } }",
    ],
    [
      "a possible type",
      "{ __schema { types { possibleTypes { fields { name } } } } }",
    ],
    [
      "a fragment spread under the reference",
      "{ __schema { types { fields { type { ...Members } } } } } fragment Members on __Type { name fields { name } }",
    ],
  ])("under %s", (_label, query) => {
    expect(refusals(query)).toEqual([INTROSPECTION_REEXPANDED]);
  });

  it("but lets a type named at the root list its members", () => {
    expect(
      refusals(
        '{ __schema { queryType { fields { name } } } __type(name: "Ledger") { fields { name } interfaces { name } } }',
      ),
    ).toEqual([]);
  });
});

describe("refuses breadth past twice the standard query", () => {
  const aliases = (count: number, field: string) =>
    Array.from({ length: count }, (_, i) => `a${i}: ${field}`).join(" ");

  it("aliases of a leaf repeated under every field of every type", () => {
    // 2,000 of these resolved 2.5 million fields from 23 KB.
    expect(
      refusals(`{ __schema { types { fields { ${aliases(200, "name")} } } } }`),
    ).toEqual([INTROSPECTION_TOO_EXPENSIVE]);
  });

  it("aliases of the whole type list", () => {
    expect(
      refusals(
        `{ __schema { ${aliases(60, "types { fields { name args { name } } }")} } }`,
      ),
    ).toEqual([INTROSPECTION_TOO_EXPENSIVE]);
  });

  it("aliases of the root meta-field", () => {
    expect(
      refusals(
        `{ ${aliases(200, '__type(name: "Query") { fields { name } }')} }`,
      ),
    ).toEqual([INTROSPECTION_TOO_EXPENSIVE]);
  });

  it("a fragment that doubles at each of thirty levels, without walking 2^30 of it", () => {
    let query = '{ __type(name: "Query") { ...F0 } }';
    for (let level = 0; level < 30; level += 1) {
      query += ` fragment F${level} on __Type { a: ofType { ...F${level + 1} } b: ofType { ...F${level + 1} } }`;
    }
    query += " fragment F30 on __Type { name }";

    expect(refusals(query)).toEqual([INTROSPECTION_TOO_EXPENSIVE]);
  });

  it("a fragment cycle, alongside graphql's own refusal", () => {
    expect(
      refusals(
        '{ __type(name: "Query") { ...A } } fragment A on __Type { ofType { ...A } }',
      ),
    ).toEqual(expect.arrayContaining([INTROSPECTION_TOO_EXPENSIVE]));
  });

  it("but admits a smaller repeat that stays within it", () => {
    expect(
      refusals(`{ __schema { types { fields { ${aliases(20, "name")} } } } }`),
    ).toEqual([]);
  });
});
