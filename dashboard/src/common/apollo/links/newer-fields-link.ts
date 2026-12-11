import { ApolloLink } from "@apollo/client";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import {
  Kind,
  visit,
  type DocumentNode,
  type FragmentDefinitionNode,
  type GraphQLFormattedError,
  type SelectionSetNode,
} from "graphql";
import { map, mergeMap, of } from "rxjs";

/**
 * Nullable fields the dashboard reads before every API it may meet serves
 * them, by the type that declares them. A gateway that predates one refuses
 * the operation during validation, so a dashboard deployed first would
 * lose the page. Remove an entry once production introspection lists it.
 */
const NEWER_FIELDS: Readonly<Record<string, readonly string[]>> = {
  // backend-v2 3dc4df92a and ledger e0d81ed33 (w3-routine/695).
  TrialBalanceData: ["otherHierarchyData"],
  BalanceSheetData: ["unrootedAccounts"],
  IncomeStatementData: ["unrootedAccounts"],
};

const UNKNOWN_FIELD = /^Cannot query field "(\w+)" on type "(\w+)"\./;

/**
 * Whether a gateway refused `type.field` as unknown: a whole read it does not
 * serve yet, which its caller answers some other way until production does.
 */
export function refusesUnknownField(
  error: unknown,
  type: string,
  field: string,
): boolean {
  return (
    CombinedGraphQLErrors.is(error) &&
    error.errors.some(({ message, extensions }) => {
      if (extensions?.code !== "GRAPHQL_VALIDATION_FAILED") return false;
      const match = UNKNOWN_FIELD.exec(message);
      return match?.[1] === field && match[2] === type;
    })
  );
}

/**
 * The newer fields a refusal names, or null when it refuses anything else.
 * A request is retried only when validation rejected the listed fields.
 */
function refusedNewerFields(
  errors: readonly GraphQLFormattedError[] | undefined,
  operationName: string | undefined,
): Set<string> | null {
  if (!errors?.length) return null;
  const fields = new Set<string>();
  for (const { message, extensions } of errors) {
    const match =
      extensions?.code === "GRAPHQL_VALIDATION_FAILED"
        ? UNKNOWN_FIELD.exec(message)
        : null;
    if (!match) return null;
    const [, field, type] = match;
    // Retry only the receipt mutation when an older schema rejected its
    // currency selection before the parser could spend quota.
    const isReceiptCurrency =
      operationName === "ParseReceipt" &&
      type === "ReceiptParseResult" &&
      field === "currency";
    if (!isReceiptCurrency && !NEWER_FIELDS[type]?.includes(field)) return null;
    fields.add(field);
  }
  return fields;
}

function withoutFields(query: DocumentNode, fields: Set<string>) {
  return visit(query, {
    Field: (node) => (fields.has(node.name.value) ? null : undefined),
  });
}

/** `value` with each dropped field answered null, as the reader would see it. */
function withNulls(
  value: unknown,
  selectionSet: SelectionSetNode,
  fields: Set<string>,
  fragments: ReadonlyMap<string, FragmentDefinitionNode>,
): unknown {
  if (Array.isArray(value)) {
    return value.map((item) =>
      withNulls(item, selectionSet, fields, fragments),
    );
  }
  if (!value || typeof value !== "object") return value;
  const answer: Record<string, unknown> = { ...value };
  const fill = (set: SelectionSetNode) => {
    for (const selection of set.selections) {
      if (selection.kind === Kind.FIELD) {
        const key = (selection.alias ?? selection.name).value;
        if (fields.has(selection.name.value)) {
          if (!(key in answer)) answer[key] = null;
        } else if (selection.selectionSet && key in answer) {
          answer[key] = withNulls(
            answer[key],
            selection.selectionSet,
            fields,
            fragments,
          );
        }
      } else if (selection.kind === Kind.INLINE_FRAGMENT) {
        fill(selection.selectionSet);
      } else {
        const fragment = fragments.get(selection.name.value);
        if (fragment) fill(fragment.selectionSet);
      }
    }
  };
  fill(selectionSet);
  return answer;
}

/**
 * Asks an operation the API refused for a newer field again without it, and
 * answers that field null, which its readers already take as "not reported".
 * The reader keeps the page and loses only what the newer field would add.
 */
export const newerFieldsLink = new ApolloLink((operation, forward) =>
  forward(operation).pipe(
    mergeMap((result) => {
      // A field the schema lacks fails validation, before anything runs.
      const fields = result.data
        ? null
        : refusedNewerFields(result.errors, operation.operationName);
      if (!fields) return of(result);
      const query = operation.query;
      operation.query = withoutFields(query, fields);
      const fragments = new Map(
        query.definitions
          .filter(
            (definition): definition is FragmentDefinitionNode =>
              definition.kind === Kind.FRAGMENT_DEFINITION,
          )
          .map((fragment) => [fragment.name.value, fragment]),
      );
      const selectionSet = query.definitions.find(
        (definition) => definition.kind === Kind.OPERATION_DEFINITION,
      )!.selectionSet;
      return forward(operation).pipe(
        map((answer) =>
          answer.data
            ? {
                ...answer,
                data: withNulls(
                  answer.data,
                  selectionSet,
                  fields,
                  fragments,
                ) as typeof answer.data,
              }
            : answer,
        ),
      );
    }),
  ),
);
