import fs from "fs";
import path from "path";
import { buildSchema, parse, validate } from "graphql";
import { isUnsupportedDocumentError } from "../../../common/graphql-unsupported";

/**
 * w3-routine/697: `ParseReceiptWithCurrency` asks for the currency printed on
 * the receipt. A server from before `ReceiptParseResult.currency` refuses it
 * before parsing, and the scan asks again with `ParseReceipt`, which must
 * still pass there (mobile/AGENTS.md).
 */
const src = path.join(__dirname, "..", "..", "..");
const schemaAt = (...parts: string[]) =>
  buildSchema(fs.readFileSync(path.join(src, ...parts), "utf8"));
const current = schemaAt("generated-graphql", "schema.graphql");
const older = schemaAt(
  "common",
  "__tests__",
  "fixtures",
  "older-server.schema.graphql",
);
const document = (name: string) =>
  parse(
    fs.readFileSync(
      path.join(src, "common", "graphql", "queries", `${name}.graphql`),
      "utf8",
    ),
  );

describe("the receipt parse documents", () => {
  it("ask today's server for the receipt's currency", () => {
    expect(validate(current, document("parseReceiptWithCurrency"))).toEqual([]);
    expect(validate(current, document("parseReceipt"))).toEqual([]);
  });

  it("are refused by an older server only where the currency is asked", () => {
    const errors = validate(older, document("parseReceiptWithCurrency"));
    expect(errors.map(({ message }) => message)).toEqual([
      'Cannot query field "currency" on type "ReceiptParseResult".',
    ]);
    expect(validate(older, document("parseReceipt"))).toEqual([]);
  });

  it("are refused in the shape production answers, which the app reads as unsupported", () => {
    const [refusal] = validate(older, document("parseReceiptWithCurrency"));
    // Production answers HTTP 400, which Apollo throws as a network error with
    // the body on it and no `graphQLErrors`.
    expect(
      isUnsupportedDocumentError({
        message: "Response not successful: Received status code 400",
        graphQLErrors: [],
        networkError: {
          statusCode: 400,
          result: {
            errors: [
              {
                message: refusal!.message,
                extensions: { code: "GRAPHQL_VALIDATION_FAILED" },
              },
            ],
          },
        },
      }),
    ).toBe(true);
  });
});
