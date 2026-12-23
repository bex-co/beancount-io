import fs from "fs";
import path from "path";
import {
  buildSchema,
  type DocumentNode,
  Kind,
  parse,
  type SelectionSetNode,
  validate,
} from "graphql";
import { isUnsupportedDocumentError } from "../../../common/graphql-unsupported";
import { paysTwice } from "../pays-twice";

/**
 * w23-routine/324: `PlanScreen` adds the plan a scheduled Stripe change moves
 * to. A server from before those fields rejects it, and the screen falls back
 * to `PlanSheet`, which must still load there (mobile/AGENTS.md).
 */
const src = path.join(__dirname, "..", "..", "..");
const read = (...parts: string[]) =>
  fs.readFileSync(path.join(src, ...parts), "utf8");
const document = (name: string) =>
  read("common", "graphql", "queries", `${name}.graphql`);

/** The committed schema without the two fields: the server before w23-routine/324. */
const snapshot = read("generated-graphql", "schema.graphql");
const before = snapshot.replace(
  /(type ScheduledPlanChange \{)([^}]*)\}/,
  (_match, head: string, body: string) =>
    `${head}${body.replace(/\s*"""[^"]*"""\s*(tier|interval): String\n/g, "\n")}}`,
);

/** A document's text without comments, blank lines or its operation name. */
const body = (text: string) =>
  text
    .split("\n")
    .filter((line) => line.trim() && !line.trim().startsWith("#"))
    .join("\n")
    .replace(/^query \w+/, "query");

describe("the plan screen's documents", () => {
  it("reads the plan a Stripe change moves to from today's server", () => {
    expect(
      validate(buildSchema(snapshot), parse(document("planScreen"))),
    ).toEqual([]);
  });

  it("models a server without those fields", () => {
    expect(before).not.toBe(snapshot);
    expect(
      /type ScheduledPlanChange \{\s*effectiveAt[^}]*priceId: String!\s*\}/.test(
        before,
      ),
    ).toBe(true);
  });

  it("falls back to a document the older server accepts", () => {
    const schema = buildSchema(before);
    const rejected = validate(schema, parse(document("planScreen")));

    expect(rejected.map((error) => error.message)).toEqual([
      'Cannot query field "tier" on type "ScheduledPlanChange".',
      'Cannot query field "interval" on type "ScheduledPlanChange".',
    ]);
    expect(
      isUnsupportedDocumentError({
        graphQLErrors: rejected.map((error) => ({
          message: error.message,
          extensions: { code: "GRAPHQL_VALIDATION_FAILED" },
        })),
      }),
    ).toBe(true);
    expect(validate(schema, parse(document("planSheet")))).toEqual([]);
  });

  it("is PlanSheet with only those two fields added", () => {
    const added = body(document("planScreen")).replace(
      /(scheduledChange \{\n\s*effectiveAt)\n\s*tier\n\s*interval/,
      "$1",
    );

    expect(added).toBe(body(document("planSheet")));
  });
});

/** The fields `subscriptionStatus` selects in a document. */
function statusFields(document: DocumentNode): string[] {
  const [operation] = document.definitions;
  if (operation.kind !== Kind.OPERATION_DEFINITION) throw new Error("query");
  const status = operation.selectionSet.selections.find(
    (field) =>
      field.kind === Kind.FIELD && field.name.value === "subscriptionStatus",
  );
  if (status?.kind !== Kind.FIELD || !status.selectionSet) {
    throw new Error("subscriptionStatus");
  }
  return status.selectionSet.selections.map((field) =>
    field.kind === Kind.FIELD ? field.name.value : field.kind,
  );
}

/** Every field a document selects, as its path from the root. */
function fieldPaths(document: DocumentNode): string[] {
  const paths: string[] = [];
  const walk = (set: SelectionSetNode | undefined, prefix: string) => {
    for (const field of set?.selections ?? []) {
      if (field.kind !== Kind.FIELD) throw new Error("fields only");
      const at = `${prefix}${field.name.value}`;
      paths.push(at);
      walk(field.selectionSet, `${at}.`);
    }
  };
  for (const definition of document.definitions) {
    if (definition.kind === Kind.OPERATION_DEFINITION) {
      walk(definition.selectionSet, "");
    }
  }
  return paths;
}

const older = () =>
  buildSchema(
    read("common", "__tests__", "fixtures", "older-server.schema.graphql"),
  );

/** How Apollo reports a server that rejects a document as invalid. */
const rejection = (failures: readonly { message: string }[]) => ({
  message: "Response not successful: Received status code 400",
  graphQLErrors: [],
  networkError: {
    statusCode: 400,
    result: {
      errors: failures.map((failure) => ({
        message: failure.message,
        extensions: { code: "GRAPHQL_VALIDATION_FAILED" },
      })),
    },
  },
});

/**
 * w7/011: a limit refusal reads `PlanOffer`, not `PlanSheet`, so the server
 * builds the billing view instead of the full Stripe one.
 */
describe("the PlanOffer document", () => {
  const offer = parse(document("planOffer"));

  it("is valid against today's server", () => {
    expect(validate(buildSchema(snapshot), offer)).toEqual([]);
  });

  it("selects only billing, so the server skips the Stripe history", () => {
    expect(statusFields(offer)).toEqual(["billing"]);
  });

  it("selects nothing PlanSheet does not, so it needs no newer server", () => {
    const sheet = new Set(fieldPaths(parse(document("planSheet"))));
    expect(fieldPaths(offer).filter((field) => !sheet.has(field))).toEqual([]);
  });

  it("is rejected by an older server, which offers nothing", () => {
    const rejected = validate(older(), offer);
    expect(rejected.length > 0).toBe(true);
    expect(isUnsupportedDocumentError(rejection(rejected))).toBe(true);
  });
});

/**
 * w7/011: the store's payment problem (w7/m8/t008) and whether the account
 * pays twice (w7/009) are one billing read. A server without
 * `duplicateBilling` rejects it, and the screen reads `PlanStoreStatus` alone,
 * with no banner.
 */
describe("the PlanStoreBilling document", () => {
  const combined = parse(document("planStoreBilling"));
  const storeStatus = parse(document("planStoreStatus"));
  /** Today's server without the duplicate-billing flag. */
  const withoutDuplicate = snapshot.replace(
    /\n\s*"""[^"]*"""\n\s*duplicateBilling: Boolean!/,
    "",
  );

  it("is valid against today's server", () => {
    expect(validate(buildSchema(snapshot), combined)).toEqual([]);
  });

  it("selects only billing, so the server skips the Stripe history", () => {
    expect(statusFields(combined)).toEqual(["billing"]);
  });

  it("reads everything PlanStoreStatus reads, so the fallback loses only the banner", () => {
    const paths = new Set(fieldPaths(combined));
    expect(
      fieldPaths(storeStatus).filter((field) => !paths.has(field)),
    ).toEqual([]);
  });

  it("falls back to PlanStoreStatus on a server without duplicateBilling, with no banner", () => {
    expect(withoutDuplicate).not.toBe(snapshot);
    const schema = buildSchema(withoutDuplicate);
    const rejected = validate(schema, combined);

    expect(rejected.map((failure) => failure.message)).toEqual([
      'Cannot query field "duplicateBilling" on type "PlanBilling".',
    ]);
    expect(isUnsupportedDocumentError(rejection(rejected))).toBe(true);
    expect(validate(schema, storeStatus)).toEqual([]);
    // A rejected query has no data, and the screen reads none as no banner.
    expect(paysTwice("ios", null)).toBe(null);
  });

  it("is rejected by an older server too", () => {
    expect(validate(older(), combined).length > 0).toBe(true);
  });
});

/**
 * w7/m9/t014: the cycle a scheduled store change moves to rides on the one
 * billing read. A server that rejects it answers the screen through
 * `PlanStoreBilling`, and the card names the tier alone.
 */
describe("the PlanStoreBillingChange document", () => {
  const withChange = parse(document("planStoreBillingChange"));
  /** Today's server without a store change's cycle. */
  const withoutCycle = snapshot.replace(
    /(type StorePlan \{)\s*interval: String!/,
    "$1",
  );

  it("is valid against today's server", () => {
    expect(validate(buildSchema(snapshot), withChange)).toEqual([]);
  });

  it("is PlanStoreBilling with only the scheduled store change added", () => {
    const billing = new Set(fieldPaths(parse(document("planStoreBilling"))));
    expect(
      fieldPaths(withChange).filter((field) => !billing.has(field)),
    ).toEqual([
      "subscriptionStatus.billing.store.scheduledChange",
      "subscriptionStatus.billing.store.scheduledChange.tier",
      "subscriptionStatus.billing.store.scheduledChange.interval",
    ]);
    expect(statusFields(withChange)).toEqual(["billing"]);
  });

  it("falls back to PlanStoreBilling on a server without the cycle", () => {
    expect(withoutCycle).not.toBe(snapshot);
    const schema = buildSchema(withoutCycle);
    const rejected = validate(schema, withChange);

    expect(rejected.map((failure) => failure.message)).toEqual([
      'Cannot query field "interval" on type "StorePlan".',
    ]);
    expect(isUnsupportedDocumentError(rejection(rejected))).toBe(true);
    expect(validate(schema, parse(document("planStoreBilling")))).toEqual([]);
    expect(validate(schema, parse(document("planScreen")))).toEqual([]);
  });

  it("is rejected by an older server, as a document it does not know", () => {
    const rejected = validate(older(), withChange);
    expect(rejected.length > 0).toBe(true);
    expect(isUnsupportedDocumentError(rejection(rejected))).toBe(true);
  });

  it("leaves the plan documents' own store change as it was", () => {
    for (const name of ["planScreen", "planSheet", "subscriptionStatus"]) {
      expect(
        fieldPaths(parse(document(name))).filter((field) =>
          field.startsWith("subscriptionStatus.billing.store.scheduledChange"),
        ),
      ).toEqual([
        "subscriptionStatus.billing.store.scheduledChange",
        "subscriptionStatus.billing.store.scheduledChange.tier",
      ]);
    }
  });
});

/**
 * w7/m10: the plan sheet's ledger size row reads `maxRepoSizeKb` through its
 * own document. A server from before the size limit rejects it, and the sheet
 * shows its other rows from `PlanScreen` or `PlanSheet`, which must not gain
 * the field (mobile/AGENTS.md).
 */
describe("the PlanSizeLimits document", () => {
  const sizes = parse(document("planSizeLimits"));
  /** Today's server without the size limit: the server before w7/m10. */
  const withoutSize = snapshot.replace(
    /(type TierQuotaItem \{[^}]*?)\s*"""[^"]*"""\s*maxRepoSizeKb: Float!/,
    "$1",
  );

  it("is valid against a server with the size limit", () => {
    expect(validate(buildSchema(snapshot), sizes)).toEqual([]);
  });

  it("is rejected by servers without it, as a document they do not know", () => {
    expect(withoutSize).not.toBe(snapshot);
    for (const schema of [buildSchema(withoutSize), older()]) {
      const rejected = validate(schema, sizes);
      expect(rejected.map((failure) => failure.message)).toEqual([
        'Cannot query field "maxRepoSizeKb" on type "TierQuotaItem".',
      ]);
      expect(isUnsupportedDocumentError(rejection(rejected))).toBe(true);
    }
  });

  it("leaves the sheet's own documents loading where it is rejected", () => {
    const schema = buildSchema(withoutSize);
    for (const name of ["planScreen", "planSheet"]) {
      expect(validate(schema, parse(document(name)))).toEqual([]);
    }
  });

  it("is the only document that reads the size limit", () => {
    for (const name of ["planScreen", "planSheet"]) {
      expect(
        fieldPaths(parse(document(name))).filter((field) =>
          field.endsWith("maxRepoSizeKb"),
        ),
      ).toEqual([]);
    }
    expect(fieldPaths(sizes)).toEqual([
      "allTierQuotas",
      "allTierQuotas.tier",
      "allTierQuotas.maxRepoSizeKb",
    ]);
  });
});
