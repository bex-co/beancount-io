import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { render as renderComponent, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { createLocalization, type Localization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import { QueryResultCard } from "../query-result-card";

/**
 * The Query page replaced five of the engine's precise explanations with
 * "information provided is invalid" and a Try Again that re-ran the same
 * failing query (w2/111). The real catalogs render here.
 */
vi.unmock("react-i18next");
vi.unmock("@/common/hooks/use-translations");
vi.mock("../query-result-chart", () => ({ QueryResultChart: () => null }));
vi.mock("../query-result-export", () => ({ QueryResultExport: () => null }));

function render(element: ReactElement, localization: Localization) {
  return renderComponent(element, {
    wrapper: ({ children }) => (
      <LocalizationProvider localization={localization}>
        {children}
      </LocalizationProvider>
    ),
  });
}

const refused = (message: string) =>
  new CombinedGraphQLErrors({
    errors: [
      {
        message: `Invalid BQL query: ${message}`,
        extensions: { code: "BAD_USER_INPUT" },
      },
    ],
  });

function renderCard(
  error: unknown,
  query = "SELECT length(account, 2)",
  localization = createLocalization(),
) {
  render(
    <QueryResultCard
      query={query}
      result={null}
      error={error as Error}
      isInitiallyOpen
      onExecute={vi.fn()}
      onDelete={vi.fn()}
    />,
    localization,
  );
}

describe("QueryResultCard engine diagnostics", () => {
  it("renders the signed-cost replacement in the result card", () => {
    renderCard(
      refused("The `cost` column is not supported by this query engine."),
      "SELECT cost",
    );
    expect(screen.getByText(/cost\(position\)/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try Again" })).toBeNull();
  });

  it("shows the corrected quote and its position in German", async () => {
    const localization = createLocalization();
    await localization.changeLanguage("de");
    renderCard(
      refused(
        "BQL uses a typographic quote (U+201C) at byte 7. Use straight quotes.",
      ),
      "SELECT “Lunch”",
      localization,
    );
    expect(screen.getByText(/Position 8/)).toHaveTextContent("“");
    expect(
      screen.queryByRole("button", { name: "Erneut versuchen" }),
    ).toBeNull();
  });

  it("shows the line and character of a multiline syntax error", () => {
    renderCard(
      refused("syntax error at position 48: unexpected token 'number'"),
      "SELECT account\nWHERE payee = '日本'\n  AND AND number > 0",
    );
    expect(
      screen.getByText(/Syntax error near “number” on line 3, character 11\./),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Try Again" })).toBeNull();
  });

  it.each([
    [
      'Bare column "position" is not grouped and not aggregated: this query engine would silently report each group\'s first-row value.',
      "“position” must be listed in GROUP BY or wrapped in an aggregate such as sum() or first().",
    ],
    [
      'Query execution error: no function matches "NOSUCHFN"',
      "There is no BQL function named “nosuchfn”. Check its spelling.",
    ],
    [
      "Query execution error: evaluation error: table '#nosuchtable' does not exist. Available system tables: #accounts, #balances",
      "There is no table named “#nosuchtable”. System tables start with #, such as #accounts or #prices.",
    ],
    [
      "Query execution error: invalid arguments for function LENGTH: expected 1 argument(s), got 2",
      "length() takes 1 argument, not 2.",
    ],
    [
      "Query execution error: invalid arguments for function ROUND: expected 2 argument(s), got 3",
      "round() takes 2 arguments, not 3.",
    ],
    [
      "Date arithmetic with + and - is not supported by this query engine: it adds numbers only, while stock beanquery shifts dates by day counts. Spell it with date_add(date, days) and date_diff(first, second) instead.",
      "This query engine can't add or subtract days with + or -. Use date_add(date, days) to shift a date and date_diff(first, second) to count the days between two.",
    ],
    [
      "The `id` column is not supported by this query engine except as a GROUP BY key or inside count(): it projects positional ordinals where stock beanquery projects stable content hashes.",
      "The “id” column works here only as a GROUP BY key or inside count(). Use GROUP BY id for one row per transaction.",
    ],
    [
      // A malformed pattern is not a wrong-typed value (w2/126).
      "Query execution error: type error: invalid regex: (",
      "The pattern after ~ isn't a valid regular expression. Check its brackets and escapes.",
    ],
    [
      "Query execution error: type error: EMPTY expects an inventory",
      "A value has the wrong type for this comparison or function. Check what the column or function returns.",
    ],
    [
      "Query execution error: type error: STARTSWITH expects two strings. This engine rejects a NULL argument here.",
      "This function fails on NULL values. Filter them out first, for example with WHERE payee IS NOT NULL, or apply the function after aggregating.",
    ],
    [
      "Query execution error: evaluation error: No matching lot for VHT in Assets:US:ETrade:VHT. BALANCES with a FROM window fails on this engine when the window sells a lot bought before it.",
      "A sale in this window uses a lot bought before it. To total the window's postings, replace BALANCES FROM with SELECT account, sum(position) FROM … GROUP BY account and keep the same filter.",
    ],
    // The ledger's other refusals, as production words them (w5/1239).
    [
      "This engine cannot apply PRINT FROM predicates to non-transaction directives. Use SELECT … FROM entries WHERE … for filtered rows, or plain PRINT for the complete ledger in Beancount syntax.",
      "This query engine can't filter with PRINT FROM. Use SELECT … FROM entries WHERE … for filtered rows, or plain PRINT for the whole ledger in Beancount syntax.",
    ],
    [
      "BALANCES … AT value is not supported by this query engine: it would return units, not market values. Use SELECT account, sum(value(position)) GROUP BY account instead.",
      "This query engine can't apply AT value: BALANCES would return units, not market values. Use SELECT account, sum(value(position)) GROUP BY account instead.",
    ],
    [
      "Quoted identifiers are not supported by this query engine outside FROM: \"date\" reads as the string literal 'date' here, while stock beanquery resolves the date column. Use the bare column name (date) instead of the quoted spelling.",
      'Double quotes make "date" text here, not the date column. Write the column name without quotes: date.',
    ],
    [
      "Query refused: its subst() at position 7 can build a string of up to 16,818,200 bytes on each row, more than the limit of 16,777,216.",
      "subst() could build too long a string on each row. Shorten the text it works on, nest fewer text functions, or build the string outside the query.",
    ],
  ])("explains %s without offering the same query again", (message, text) => {
    renderCard(refused(message));
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(
      screen.queryByText(/information provided is invalid/i),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Try Again" }),
    ).not.toBeInTheDocument();
  });

  it("still offers Try Again when the query could not reach the service", () => {
    renderCard(new TypeError("Failed to fetch"));
    expect(screen.getByRole("button", { name: "Try Again" })).toBeEnabled();
  });
});
