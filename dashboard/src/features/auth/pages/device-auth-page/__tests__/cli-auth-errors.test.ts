import { describe, expect, it } from "vitest";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { isUnknownCliCodeError } from "../cli-auth-errors";
import * as locales from "@/i18n/locales";
import { SUPPORTED_LANGUAGES } from "@/i18n/config";

const CATALOGS = locales as unknown as Record<string, Record<string, string>>;

const graphQLError = (message: string, code: string) =>
  new CombinedGraphQLErrors({ errors: [{ message, extensions: { code } }] });

describe("unknown CLI code errors (w0/019)", () => {
  it("recognizes the server's unknown-or-expired session answer", () => {
    expect(
      isUnknownCliCodeError(
        graphQLError("CLI auth session not found or expired", "BAD_USER_INPUT"),
      ),
    ).toBe(true);
  });

  it("leaves other bad input, service failures and non-GraphQL errors generic", () => {
    expect(
      isUnknownCliCodeError(
        graphQLError("Invalid code shape", "BAD_USER_INPUT"),
      ),
    ).toBe(false);
    expect(
      isUnknownCliCodeError(
        graphQLError(
          "CLI auth session not found or expired",
          "INTERNAL_SERVER_ERROR",
        ),
      ),
    ).toBe(false);
    expect(isUnknownCliCodeError(new Error("not found or expired"))).toBe(
      false,
    );
  });

  // It named `bea login`, which no released `bea` has (w0/063).
  it.each(SUPPORTED_LANGUAGES)(
    "tells the user to rerun bea cloud login (%s)",
    (language) => {
      expect(CATALOGS[language]["auth.cliAuthCodeUnknown"]).toContain(
        "`bea cloud login`",
      );
    },
  );
});
