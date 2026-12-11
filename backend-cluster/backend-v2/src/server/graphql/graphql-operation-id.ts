import type { GraphQLResolveInfo } from "graphql";
import { gqlOpId } from "@/server/api/op-class";
import { NESTED_FIELD_TWINS } from "@/server/api/nested-field-twins";

/** Stable operation id for a GraphQL root field; nested fields have none. */
export function graphqlOperationId(
  info: Pick<GraphQLResolveInfo, "parentType" | "fieldName">,
): string | undefined {
  const parent = info.parentType.name;
  return parent === "Query" || parent === "Mutation"
    ? gqlOpId(`${parent}.${info.fieldName}`)
    : undefined;
}

/**
 * The op one resolution of a field is charged to: a root field's own op, a
 * nested field resolver's root twin ({@link NESTED_FIELD_TWINS}), and nothing
 * for a plain object field, whose cost is only the shape of the answer.
 */
export function graphqlChargedOpId(
  info: Pick<GraphQLResolveInfo, "parentType" | "fieldName" | "path">,
): string | undefined {
  if (info.path.prev === undefined) return graphqlOperationId(info);
  const twin = NESTED_FIELD_TWINS[`${info.parentType.name}.${info.fieldName}`];
  return twin === undefined ? undefined : gqlOpId(twin);
}
