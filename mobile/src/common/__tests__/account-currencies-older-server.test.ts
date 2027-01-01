import fs from "fs";
import path from "path";
import { buildSchema, parse, validate } from "graphql";
import { isUnsupportedDocumentError } from "../graphql-unsupported";
import { openCurrenciesOf, refusesCurrency } from "../account-currencies";
import { accountOnlyCurrency } from "../../components/account-list/held-currencies";
import {
  budgetStartCurrency,
  defaultBudgetCurrency,
} from "../../screens/add-budget-screen/currency-options";

/**
 * w23-routine/319: Add Budget reads each account's `open` currencies through a
 * document of its own. `LedgerAccountItem.currencies` reached production on
 * 2026-12-09, so a store build that meets an older server must not select it
 * in the close dates read every picker depends on (mobile/AGENTS.md).
 */
const schemaAt = (file: string) => buildSchema(fs.readFileSync(file, "utf8"));
const older = schemaAt(
  path.join(__dirname, "fixtures", "older-server.schema.graphql"),
);
const current = schemaAt(
  path.join(__dirname, "..", "..", "generated-graphql", "schema.graphql"),
);
const document = (name: string) =>
  parse(
    fs.readFileSync(
      path.join(__dirname, "..", "graphql", "queries", `${name}.graphql`),
      "utf8",
    ),
  );

describe("the open currencies read against an older server", () => {
  it("is a document the current server accepts", () => {
    expect(validate(current, document("ledgerAccountCurrencies"))).toEqual([]);
  });

  it("is refused by the older server in words the app reads as unsupported", () => {
    const errors = validate(older, document("ledgerAccountCurrencies"));
    expect(errors.length).toBe(1);
    expect(
      isUnsupportedDocumentError({
        graphQLErrors: errors.map(({ message }) => ({
          message,
          extensions: { code: "GRAPHQL_VALIDATION_FAILED" },
        })),
      }),
    ).toBe(true);
  });

  it("leaves the close dates read as the older server accepts it", () => {
    expect(validate(older, document("ledgerAccountCloseDates"))).toEqual([]);
  });

  it("falls back to the defaults from before the field", () => {
    // A refused document writes nothing: the form reads no account currencies.
    const allowed = openCurrenciesOf(undefined);
    const held = new Map([["Expenses:Travel:Japan", ["JPY"]]]);
    const start = (account: string) =>
      budgetStartCurrency(
        allowed.get(account) ?? [],
        accountOnlyCurrency(account, held),
        defaultBudgetCurrency(["USD"], ["USD", "JPY"]),
      );
    expect(start("Expenses:Travel:Japan")).toBe("JPY");
    expect(start("Expenses:Vacation")).toBe("USD");
  });
});

// The read lists each `open` newest first, and the ledger enforces the first
// open's currencies (the dashboard's `useAccountAvailability` keeps it the
// same way): an account opened again keeps its first open's list, and a
// first open naming none takes any currency whatever a reopening names.
describe("an account opened again", () => {
  const reopened = (
    first: readonly string[] | null,
    second: readonly string[] | null,
  ) =>
    openCurrenciesOf([
      { account: "Expenses:Travel", currencies: second },
      { account: "Expenses:Travel", currencies: first },
    ]).get("Expenses:Travel") ?? [];

  it("takes any currency when its first open names none", () => {
    const allowed = reopened(null, ["EUR"]);
    expect(allowed).toEqual([]);
    expect(refusesCurrency(allowed, "USD")).toBe(false);
  });

  it("keeps its first open's currencies over a reopening's", () => {
    expect(reopened(["USD"], ["EUR"])).toEqual(["USD"]);
    expect(reopened(["EUR"], null)).toEqual(["EUR"]);
  });
});
