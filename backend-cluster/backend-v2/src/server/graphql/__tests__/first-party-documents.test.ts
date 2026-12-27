import "reflect-metadata";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  Kind,
  getIntrospectionQuery,
  parse,
  print,
  specifiedRules,
  validate,
  visit,
  type ASTNode,
  type DefinitionNode,
  type DocumentNode,
  type FragmentDefinitionNode,
  type GraphQLSchema,
  type OperationDefinitionNode,
} from "graphql";
import {
  GRAPHQL_MAX_TOKENS,
  GRAPHQL_VALIDATION_RULES,
  buildGraphqlSchema,
} from "@/server/graphql/api-gateway";
import { EVERY_INTROSPECTION_OPTION } from "@/server/graphql/introspection-limits";
import {
  CLIENT_SOURCE_DIRS,
  REPO_ROOT,
  clientDefinitions,
} from "./helpers/client-documents";

/**
 * Every document a first-party client sends passes the gateway's parse and
 * validation, its document limits included (at most 10,000 tokens and 10
 * aliases an operation). A client document that would trip one fails here, in
 * CI, rather than for users once it ships. Each operation is checked as its
 * client sends it: with the fragments it spreads, and with the `__typename`
 * Apollo Client adds to every selection set below the root.
 */

let schema: GraphQLSchema;
beforeAll(async () => {
  schema = await buildGraphqlSchema();
});

/** Why the gateway would refuse `source`, or nothing. */
function refusals(source: string): string[] {
  let document: DocumentNode;
  try {
    document = parse(source, { maxTokens: GRAPHQL_MAX_TOKENS });
  } catch (error) {
    return [String(error)];
  }
  return validate(schema, document, [
    ...specifiedRules,
    ...GRAPHQL_VALIDATION_RULES,
  ]).map((error) => error.message);
}

/** `definition` with `__typename` in each selection set below an operation's root, as Apollo Client sends it. */
function withTypenames(definition: DefinitionNode): DefinitionNode {
  return visit(definition, {
    SelectionSet(node, _key, parent) {
      if ((parent as ASTNode).kind === Kind.OPERATION_DEFINITION) return;
      if (
        node.selections.some(
          (selection) =>
            selection.kind === Kind.FIELD &&
            selection.name.value === "__typename",
        )
      )
        return;
      return {
        ...node,
        selections: [
          ...node.selections,
          { kind: Kind.FIELD, name: { kind: Kind.NAME, value: "__typename" } },
        ],
      };
    },
  });
}

/** Each operation one client defines, printed with the fragments it spreads. */
function clientOperations(
  client: string,
): { name: string; file: string; source: string }[] {
  const fragments = new Map<string, FragmentDefinitionNode>();
  const operations: { file: string; operation: OperationDefinitionNode }[] = [];
  for (const { file, definition } of clientDefinitions(client)) {
    if (definition.kind === Kind.FRAGMENT_DEFINITION)
      fragments.set(definition.name.value, definition);
    if (definition.kind === Kind.OPERATION_DEFINITION)
      operations.push({ file, operation: definition });
  }

  return operations.map(({ file, operation }) => {
    const spread = new Map<string, FragmentDefinitionNode>();
    const collect = (definition: DefinitionNode) =>
      visit(definition, {
        FragmentSpread(node) {
          const name = node.name.value;
          const fragment = fragments.get(name);
          if (!fragment) throw new Error(`${file}: no fragment ${name}`);
          if (spread.has(name)) return;
          spread.set(name, fragment);
          collect(fragment);
        },
      });
    collect(operation);
    return {
      name: operation.name?.value ?? "(anonymous)",
      file,
      source: print({
        kind: Kind.DOCUMENT,
        definitions: [operation, ...spread.values()].map(withTypenames),
      }),
    };
  });
}

it.each(CLIENT_SOURCE_DIRS)("every operation %s sends", (client) => {
  const operations = clientOperations(client);
  // A moved client directory must fail here, not pass with nothing to check.
  expect(operations.length).toBeGreaterThan(20);

  expect(
    operations.flatMap(({ name, file, source }) =>
      refusals(source).map((reason) => `${name} (${file}): ${reason}`),
    ),
  ).toEqual([]);
});

it("the mobile app's older-server probe", () => {
  const source = readFileSync(
    path.join(REPO_ROOT, "mobile/src/common/server-url.ts"),
    "utf8",
  );
  const probe = /SCHEMA_PROBE_QUERY =\s*'([^']+)'/.exec(source)?.[1];
  expect(probe).toContain("ServerSchemaProbe");

  expect(refusals(probe!)).toEqual([]);
});

it.each([
  ["the default", {}],
  ["every option on", EVERY_INTROSPECTION_OPTION],
  ["deeper type references", { typeDepth: 20 }],
])(
  "the introspection query both codegens and GraphiQL send, %s",
  (_label, options) => {
    expect(refusals(getIntrospectionQuery(options))).toEqual([]);
  },
);
