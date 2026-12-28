import {
  GraphQLError,
  Kind,
  type ASTVisitor,
  type SelectionSetNode,
  type ValidationRule,
} from "graphql";

/**
 * Bounds how many times one operation can ask for the same work under
 * different names.
 *
 * graphql-js resolves every alias on its own, once per element of each list
 * above it, and a fragment's aliases again wherever it is spread, so aliases
 * at a few levels multiply what one document asks for. Root aliases count
 * too, since each is a whole root query. Fields without an alias share one
 * response key and merge, so they cannot repeat work this way. First-party
 * clients alias at most five root fields
 * (`docs/authentication-rate-limits.md`).
 */
export const MAX_ALIASES = 10;

export const TOO_MANY_ALIASES = "TOO_MANY_ALIASES";

/** The validation rule: register it in Apollo's `validationRules`. */
export const aliasLimitRule: ValidationRule = (context): ASTVisitor => {
  // Each fragment is counted once, however often it is spread, so a fan-out
  // of spreads costs no more than the document.
  const fragmentAliases = new Map<string, number>();

  const aliasesIn = (selectionSet: SelectionSetNode): number => {
    let aliases = 0;
    for (const selection of selectionSet.selections) {
      if (selection.kind === Kind.FRAGMENT_SPREAD) {
        aliases += aliasesInFragment(selection.name.value);
      } else {
        if (selection.kind === Kind.FIELD && selection.alias) aliases += 1;
        if (selection.selectionSet)
          aliases += aliasesIn(selection.selectionSet);
      }
    }
    return aliases;
  };

  const aliasesInFragment = (name: string): number => {
    const known = fragmentAliases.get(name);
    if (known !== undefined) return known;
    const definition = context.getFragment(name);
    if (!definition) return 0;
    // A spread cycle adds nothing here: NoFragmentCyclesRule refuses it.
    fragmentAliases.set(name, 0);
    const aliases = aliasesIn(definition.selectionSet);
    fragmentAliases.set(name, aliases);
    return aliases;
  };

  return {
    OperationDefinition(operation) {
      if (aliasesIn(operation.selectionSet) > MAX_ALIASES) {
        context.reportError(
          new GraphQLError(
            `An operation may use at most ${MAX_ALIASES} aliases, counting a fragment's aliases each time it is spread; send the rest in another request.`,
            {
              nodes: [operation],
              extensions: { validationErrorCode: TOO_MANY_ALIASES },
            },
          ),
        );
      }
    },
  };
};
