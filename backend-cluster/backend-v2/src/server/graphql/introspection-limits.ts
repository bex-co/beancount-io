import {
  GraphQLError,
  Kind,
  SchemaMetaFieldDef,
  TypeMetaFieldDef,
  getIntrospectionQuery,
  getNamedType,
  getOperationAST,
  isAbstractType,
  isEnumType,
  isInputObjectType,
  isInterfaceType,
  isIntrospectionType,
  isObjectType,
  isWrappingType,
  parse,
  type ASTVisitor,
  type DocumentNode,
  type FieldNode,
  type FragmentDefinitionNode,
  type GraphQLObjectType,
  type IntrospectionOptions,
  type OperationDefinitionNode,
  type GraphQLSchema,
  type GraphQLType,
  type SelectionSetNode,
  type ValidationRule,
} from "graphql";

/**
 * Bounds what one introspection document can cost.
 *
 * Introspection answers synchronously from the in-memory schema, before any
 * resolver, and so before the per-field rate limit runs. Two shapes made one
 * small anonymous document stall the process:
 *
 * - Re-expansion: `types { fields { type { fields { type { fields … } } } } }`
 *   multiplies by the schema's field count at every level. A type reached as a
 *   reference (a field's or argument's `type`, `ofType`, `interfaces`,
 *   `possibleTypes`) may name itself and its wrappers, but not list its
 *   members again: ask for that type by name instead.
 * - Breadth: a field under a list resolves once per element, so each alias
 *   repeats it. 2,000 aliases of `name` under `types { fields }` resolve
 *   2.5 million fields from a 23 KB document.
 *
 * With re-expansion refused, a field resolves at most once per member of the
 * innermost list above it, so its cost can be bounded from the schema's own
 * counts. A document may cost up to twice what the full standard
 * introspection query (`getIntrospectionQuery()`, every option on) costs
 * against the same schema. That leaves room for both codegens, GraphiQL and
 * the mobile app's server probe, and keeps the worst case within a few
 * standard introspections.
 */

/** `__Type` fields that list part of the schema again. */
const TYPE_MEMBERS = new Set([
  "fields",
  "inputFields",
  "interfaces",
  "possibleTypes",
  "enumValues",
]);

/** Edges that lead to a reference to a type, not to the type itself. */
const REFERENCE_EDGES = new Set([
  "__Field.type",
  "__InputValue.type",
  "__Type.ofType",
  "__Type.interfaces",
  "__Type.possibleTypes",
]);

/** How far past the standard introspection query a document may go. */
const COST_HEADROOM = 2;
const SELECTION_HEADROOM = 4;

export const INTROSPECTION_REEXPANDED = "INTROSPECTION_REEXPANDED";
export const INTROSPECTION_TOO_EXPENSIVE = "INTROSPECTION_TOO_EXPENSIVE";

/** What the schema can answer: how many members each introspection list has. */
interface SchemaCounts {
  /** Members across the whole schema, by `<introspection type>.<list field>`. */
  readonly lists: ReadonlyMap<string, number>;
  /** The most wrappers (`[X!]!` is three) around any field or argument type. */
  readonly wrapDepth: number;
}

interface Limits {
  readonly counts: SchemaCounts;
  readonly maxCost: number;
  readonly maxSelections: number;
}

function wrappers(type: GraphQLType): number {
  return isWrappingType(type) ? 1 + wrappers(type.ofType) : 0;
}

function countSchema(schema: GraphQLSchema): SchemaCounts {
  let fields = 0;
  let args = 0;
  let inputFields = 0;
  let enumValues = 0;
  let interfaces = 0;
  let possibleTypes = 0;
  let wrapDepth = 0;
  const types = Object.values(schema.getTypeMap());
  for (const type of types) {
    if (isObjectType(type) || isInterfaceType(type)) {
      interfaces += type.getInterfaces().length;
      for (const field of Object.values(type.getFields())) {
        fields += 1;
        args += field.args.length;
        wrapDepth = Math.max(wrapDepth, wrappers(field.type));
        for (const arg of field.args)
          wrapDepth = Math.max(wrapDepth, wrappers(arg.type));
      }
    }
    if (isAbstractType(type))
      possibleTypes += schema.getPossibleTypes(type).length;
    if (isInputObjectType(type)) {
      for (const field of Object.values(type.getFields())) {
        inputFields += 1;
        wrapDepth = Math.max(wrapDepth, wrappers(field.type));
      }
    }
    if (isEnumType(type)) enumValues += type.getValues().length;
  }
  const directives = schema.getDirectives();
  let directiveArgs = 0;
  for (const directive of directives) {
    directiveArgs += directive.args.length;
    for (const arg of directive.args)
      wrapDepth = Math.max(wrapDepth, wrappers(arg.type));
  }
  return {
    lists: new Map([
      ["__Schema.types", types.length],
      ["__Schema.directives", directives.length],
      ["__Type.fields", fields],
      ["__Type.inputFields", inputFields],
      ["__Type.enumValues", enumValues],
      ["__Type.interfaces", interfaces],
      ["__Type.possibleTypes", possibleTypes],
      ["__Field.args", args],
      ["__Directive.args", directiveArgs],
    ]),
    wrapDepth,
  };
}

/** The introspection type each root meta-field opens. */
const ROOT_META_FIELDS = new Map([
  [SchemaMetaFieldDef.name, getNamedType(SchemaMetaFieldDef.type)],
  [TypeMetaFieldDef.name, getNamedType(TypeMetaFieldDef.type)],
]);

type FragmentLookup = (name: string) => FragmentDefinitionNode | undefined;

function fragmentsOf(document: DocumentNode): FragmentLookup {
  const fragments = new Map<string, FragmentDefinitionNode>();
  for (const definition of document.definitions) {
    if (definition.kind === Kind.FRAGMENT_DEFINITION)
      fragments.set(definition.name.value, definition);
  }
  return (name) => fragments.get(name);
}

/**
 * An operation's root fields, root fragments expanded. Each fragment once, as
 * graphql-js collects them, so a spread cycle or a fan-out of spreads cannot
 * make this walk longer than the document.
 */
function rootFields(
  operation: OperationDefinitionNode,
  fragment: FragmentLookup,
): FieldNode[] {
  const fields: FieldNode[] = [];
  const spread = new Set<string>();
  const sets = [operation.selectionSet];
  while (sets.length > 0) {
    for (const selection of sets.pop()!.selections) {
      if (selection.kind === Kind.FIELD) {
        fields.push(selection);
      } else if (selection.kind === Kind.INLINE_FRAGMENT) {
        sets.push(selection.selectionSet);
      } else if (!spread.has(selection.name.value)) {
        spread.add(selection.name.value);
        const definition = fragment(selection.name.value);
        if (definition) sets.push(definition.selectionSet);
      }
    }
  }
  return fields;
}

/**
 * Whether an operation is charged as introspection: it selects `__schema` or
 * `__type` at its root, or nothing there but `__typename`. graphql-js answers
 * those three itself, with no resolver for the rate-limit middleware to wrap,
 * so a document of them alone would otherwise never be charged.
 */
export function chargesIntrospection(
  operation: OperationDefinitionNode,
  document: DocumentNode,
): boolean {
  const names = rootFields(operation, fragmentsOf(document)).map(
    (field) => field.name.value,
  );
  return (
    names.some((name) => ROOT_META_FIELDS.has(name)) ||
    names.every((name) => name === "__typename")
  );
}

interface Visit {
  readonly type: GraphQLObjectType;
  readonly selectionSet: SelectionSetNode;
  /** How many objects this selection set resolves against. */
  readonly multiplicity: number;
  /** `ofType` steps since a type reference began; undefined off a reference. */
  readonly refDepth?: number;
}

/**
 * Walk one operation's introspection selections, from `__schema` and `__type`
 * down, fragments expanded wherever they are spread; the rest of the document
 * is not this rule's business. Stops as soon as a limit is passed, so an
 * exponential fan-out of spreads costs the walk no more than the limit.
 */
function measure(
  limits: Limits,
  operation: OperationDefinitionNode,
  fragment: FragmentLookup,
  reexpanded: (field: FieldNode) => void,
): { cost: number; selections: number; exceeded: boolean } {
  const total = { cost: 0, selections: 0, exceeded: false };
  const visits: Visit[] = [];
  for (const field of rootFields(operation, fragment)) {
    const type = ROOT_META_FIELDS.get(field.name.value);
    if (!isObjectType(type) || !field.selectionSet) continue;
    total.cost += 1;
    total.selections += 1;
    visits.push({ type, selectionSet: field.selectionSet, multiplicity: 1 });
  }
  while (visits.length > 0) {
    const visit = visits.pop()!;
    for (const selection of visit.selectionSet.selections) {
      total.selections += 1;
      if (selection.kind === Kind.FRAGMENT_SPREAD) {
        const definition = fragment(selection.name.value);
        if (definition)
          visits.push({ ...visit, selectionSet: definition.selectionSet });
      } else if (selection.kind === Kind.INLINE_FRAGMENT) {
        visits.push({ ...visit, selectionSet: selection.selectionSet });
      } else {
        total.cost += visit.multiplicity;
        const next = descend(limits.counts, visit, selection, reexpanded);
        if (next) visits.push(next);
      }
      if (
        total.cost > limits.maxCost ||
        total.selections > limits.maxSelections
      ) {
        return { ...total, exceeded: true };
      }
    }
  }
  return total;
}

/** The introspection selection set `field` opens, if it opens one. */
function descend(
  counts: SchemaCounts,
  visit: Visit,
  field: FieldNode,
  reexpanded: (field: FieldNode) => void,
): Visit | undefined {
  const name = field.name.value;
  if (
    visit.refDepth !== undefined &&
    visit.type.name === "__Type" &&
    TYPE_MEMBERS.has(name)
  ) {
    reexpanded(field);
    return undefined;
  }
  if (!field.selectionSet) return undefined;
  const definition = visit.type.getFields()[name];
  const type = definition && getNamedType(definition.type);
  if (!isObjectType(type) || !isIntrospectionType(type)) return undefined;
  const edge = `${visit.type.name}.${name}`;
  const refDepth =
    edge === "__Type.ofType"
      ? (visit.refDepth ?? 0) + 1
      : REFERENCE_EDGES.has(edge)
        ? 0
        : undefined;
  return {
    type,
    selectionSet: field.selectionSet,
    // Past the deepest wrapper in the schema, `ofType` is null.
    multiplicity:
      refDepth !== undefined && refDepth > counts.wrapDepth
        ? 0
        : (counts.lists.get(edge) ?? visit.multiplicity),
    refDepth,
  };
}

/** The standard introspection query at its largest: every option on. */
export const EVERY_INTROSPECTION_OPTION: IntrospectionOptions = {
  descriptions: true,
  specifiedByUrl: true,
  directiveIsRepeatable: true,
  schemaDescription: true,
  inputValueDeprecation: true,
  oneOf: true,
};

const LIMITS = new WeakMap<GraphQLSchema, Limits>();

function limitsFor(schema: GraphQLSchema): Limits {
  const cached = LIMITS.get(schema);
  if (cached) return cached;
  const counts = countSchema(schema);
  const standard = parse(getIntrospectionQuery(EVERY_INTROSPECTION_OPTION));
  const reference = measure(
    { counts, maxCost: Infinity, maxSelections: Infinity },
    getOperationAST(standard)!,
    fragmentsOf(standard),
    () => {},
  );
  const limits: Limits = {
    counts,
    maxCost: reference.cost * COST_HEADROOM,
    maxSelections: reference.selections * SELECTION_HEADROOM,
  };
  LIMITS.set(schema, limits);
  return limits;
}

/** The validation rule: register it in Apollo's `validationRules`. */
export const introspectionLimitsRule: ValidationRule = (
  context,
): ASTVisitor => {
  const limits = limitsFor(context.getSchema());
  const fragment = (name: string) => context.getFragment(name) ?? undefined;
  return {
    OperationDefinition(operation) {
      const reported = new Set<FieldNode>();
      const { exceeded } = measure(limits, operation, fragment, (field) => {
        if (reported.has(field)) return;
        reported.add(field);
        context.reportError(
          new GraphQLError(
            "Introspection cannot list a type's members beneath a type reference; query that type by name instead.",
            {
              nodes: [field],
              extensions: { validationErrorCode: INTROSPECTION_REEXPANDED },
            },
          ),
        );
      });
      if (exceeded) {
        context.reportError(
          new GraphQLError(
            "Introspection asks for more than this server answers in one request; split it or select fewer fields.",
            {
              nodes: [operation],
              extensions: { validationErrorCode: INTROSPECTION_TOO_EXPENSIVE },
            },
          ),
        );
      }
    },
  };
};
