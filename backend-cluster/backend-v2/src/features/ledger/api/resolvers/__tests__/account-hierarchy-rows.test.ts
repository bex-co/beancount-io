import "reflect-metadata";
import {
  getNamedType,
  isObjectType,
  type GraphQLNamedType,
  type GraphQLSchema,
} from "graphql";
import { buildGraphqlSchema } from "@/server/graphql/api-gateway";

/**
 * The account hierarchy's types resolve their fields as plain properties
 * (`simpleResolvers`, see `AccountBalance`), which the global middlewares
 * make no different (`report-series-rows.test.ts`). If this fails because one
 * gained a field resolver, do that work at `accountHierarchy` instead: under
 * `children`, it would run once per account.
 */
const HIERARCHY = [
  "AccountBalance",
  "AccountHierarchyResponse",
  "LabeledHierarchyItem",
];

let schema: GraphQLSchema;
beforeAll(async () => {
  schema = await buildGraphqlSchema();
});

it("every object type accountHierarchy reaches resolves its fields as plain properties", () => {
  const reached = new Set<string>();
  const resolved: string[] = [];
  const reach = (type: GraphQLNamedType) => {
    if (!isObjectType(type) || reached.has(type.name)) return;
    reached.add(type.name);
    for (const field of Object.values(type.getFields())) {
      if (field.resolve) resolved.push(`${type.name}.${field.name}`);
      reach(getNamedType(field.type));
    }
  };
  const root = schema.getQueryType()?.getFields().accountHierarchy;
  if (!root) throw new Error("accountHierarchy is not a query");
  reach(getNamedType(root.type));

  expect([...reached].sort()).toEqual(HIERARCHY);
  expect(resolved).toEqual([]);
});
