import fs from "fs";
import path from "path";
import { buildSchema, parse, validate } from "graphql";
import { isUnsupportedDocumentError } from "../../graphql-unsupported";
import { refusalOf } from "../purchase-rules";

/**
 * The purchase flow's two documents (ADR 001 D13). mobile/AGENTS.md: a store
 * build meets older servers. A server without the store verbs rejects both,
 * and then nothing is lost: it reports no purchase switch, so the plan sheet
 * sells nothing, and a purchase it cannot confirm stays unfinished for a
 * later launch.
 */
const src = path.join(__dirname, "..", "..", "..");
const read = (...parts: string[]) =>
  fs.readFileSync(path.join(src, ...parts), "utf8");
const document = (name: string) =>
  parse(read("common", "graphql", "queries", `${name}.graphql`));

const today = buildSchema(read("generated-graphql", "schema.graphql"));
const older = buildSchema(
  read("common", "__tests__", "fixtures", "older-server.schema.graphql"),
);

const DOCUMENTS = ["confirmStorePurchase", "storePurchaseIdentity"];

describe("the store purchase documents", () => {
  it("are valid against today's server", () => {
    for (const name of DOCUMENTS) {
      expect(validate(today, document(name))).toEqual([]);
    }
  });

  it("are rejected by an older server as a document it does not know", () => {
    for (const name of DOCUMENTS) {
      const rejected = validate(older, document(name));
      expect(rejected.length > 0).toBe(true);
      // The server answers a validation failure with HTTP 400.
      const error = {
        message: "Response not successful: Received status code 400",
        graphQLErrors: [],
        networkError: {
          statusCode: 400,
          result: {
            errors: rejected.map((failure) => ({
              message: failure.message,
              extensions: { code: "GRAPHQL_VALIDATION_FAILED" },
            })),
          },
        },
      };
      expect(isUnsupportedDocumentError(error)).toBe(true);
      // Settles nothing: the purchase is confirmed again on a later launch.
      expect(refusalOf(error)).toBe(null);
    }
  });
});
