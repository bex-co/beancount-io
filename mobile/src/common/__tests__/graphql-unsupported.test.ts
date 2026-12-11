import { isUnsupportedDocumentError } from "../graphql-unsupported";

/**
 * A server older than the app rejects a document it does not know with HTTP
 * 400, which Apollo reports as a network error whose response body carries the
 * GraphQL errors. The Plan screen's fallback to an older document never ran
 * on that answer, and the screen showed "Failed to load" instead of the plan.
 */
const rejectedWith400 = (errors: unknown[]) => ({
  message: "Response not successful: Received status code 400",
  graphQLErrors: [],
  networkError: {
    name: "ServerError",
    statusCode: 400,
    result: { errors },
  },
});

describe("isUnsupportedDocumentError", () => {
  it("recognises a validation failure the server answers with HTTP 400", () => {
    expect(
      isUnsupportedDocumentError(
        rejectedWith400([
          {
            message: 'Cannot query field "tier" on type "ScheduledPlanChange".',
            extensions: { code: "GRAPHQL_VALIDATION_FAILED" },
          },
        ]),
      ),
    ).toBe(true);
    expect(
      isUnsupportedDocumentError(
        rejectedWith400([
          { message: 'Unknown argument "setup" on field "createLedger".' },
        ]),
      ),
    ).toBe(true);
  });

  it("still recognises one reported among the GraphQL errors", () => {
    expect(
      isUnsupportedDocumentError({
        graphQLErrors: [
          {
            message: "Validation failed",
            extensions: { code: "GRAPHQL_VALIDATION_FAILED" },
          },
        ],
      }),
    ).toBe(true);
  });

  it("does not read any other failure as an older server", () => {
    expect(isUnsupportedDocumentError(rejectedWith400([]))).toBe(false);
    expect(
      isUnsupportedDocumentError(
        rejectedWith400([
          { message: "Bad input", extensions: { code: "BAD_USER_INPUT" } },
        ]),
      ),
    ).toBe(false);
    expect(
      isUnsupportedDocumentError({
        message: "Response not successful: Received status code 502",
        graphQLErrors: [],
        networkError: { statusCode: 502, result: "Bad Gateway" },
      }),
    ).toBe(false);
    expect(
      isUnsupportedDocumentError(new Error("Network request failed")),
    ).toBe(false);
    expect(isUnsupportedDocumentError(null)).toBe(false);
  });
});
