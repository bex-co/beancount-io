import fs from "fs";
import path from "path";
import { buildSchema, parse, validate } from "graphql";
import { isUnsupportedDocumentError } from "../../../common/graphql-unsupported";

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
