import type { GraphQLResolveInfo } from "graphql";

const memos = new WeakMap<object, Map<string, Promise<unknown>>>();

/**
 * Resolve one field for one key once per GraphQL operation, and give every
 * later resolution the same promise (w31-routine/476).
 *
 * graphql-js runs a field resolver once per alias and once per listed parent.
 * A field the rate limiter leaves free (`UNCHARGED_FIELD_RESOLVERS`) would
 * otherwise repeat its work by alias as often as the body limit allows, with
 * no budget spent. Through this, the repeats share the first answer.
 *
 * The memo hangs off the request's context object, so it ends with the request
 * and never crosses callers. A query's root fields read one unchanging state
 * side by side, so the whole operation shares one answer per key. A
 * mutation's root fields run in order and can change that state (a
 * `starLedger` between two `updateLedger`s), so each root field gets its own.
 */
export function oncePerOperation<T>(
  context: object,
  info: Pick<
    GraphQLResolveInfo,
    "operation" | "path" | "parentType" | "fieldName"
  >,
  key: string,
  resolve: () => Promise<T>,
): Promise<T> {
  let memo = memos.get(context);
  if (memo === undefined) {
    memo = new Map();
    memos.set(context, memo);
  }
  const slot = JSON.stringify([
    `${info.parentType.name}.${info.fieldName}`,
    info.operation.operation === "mutation" ? rootKey(info.path) : null,
    key,
  ]);
  let pending = memo.get(slot) as Promise<T> | undefined;
  if (pending === undefined) {
    pending = resolve();
    memo.set(slot, pending);
  }
  return pending;
}

/** The response key of the root field a resolution sits under. */
function rootKey(path: GraphQLResolveInfo["path"]): string | number {
  let root = path;
  while (root.prev !== undefined) root = root.prev;
  return root.key;
}
