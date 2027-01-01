import { readFileSync } from "node:fs";
import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { act, render } from "@testing-library/react";
import { buildSchema, print, validate } from "graphql";
import { afterEach, expect, it } from "vitest";
import { LedgerBanksElsewhere } from "../banks-elsewhere";

/**
 * w31-routine/775: deleting a ledger ends its banks, and the same bank may stop on
 * another ledger of the same user. What is asked for that must never delete.
 */
const printed = readFileSync("api-gateway.graphql", "utf8");
const TODAY = buildSchema(printed);
/** The API before it had the field, and one that had no preview at all. */
const OLDER = buildSchema(
  printed.replace(/\n\s+banksElsewhere: \[LedgerDeletePreviewBank!\]\n/, "\n"),
);
const OLDEST = buildSchema(
  printed.replace(
    /deleteLedger\([^)]*\): DeleteLedgerResponse!/,
    "deleteLedger(ledgerId: String!): DeleteLedgerResponse!",
  ),
);

let client: ApolloClient | undefined;
afterEach(() => client?.stop());

async function open(api: typeof TODAY, banksElsewhere: object[] | null) {
  const ran: string[] = [];
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      ({ query, variables }) =>
        new Observable((observer) => {
          expect(variables).toEqual({ ledgerId: "alice/books" });
          const [unknown] = validate(api, query);
          if (!unknown) ran.push(print(query));
          observer.next(
            unknown
              ? { errors: [{ message: unknown.message }] }
              : {
                  data: {
                    deleteLedger: {
                      __typename: "DeleteLedgerResponse",
                      preview: {
                        __typename: "LedgerDeletePreview",
                        banksElsewhere,
                      },
                    },
                  },
                },
          );
          observer.complete();
        }),
    ),
  });
  const { container } = render(
    <ApolloProvider client={client}>
      <LedgerBanksElsewhere ledgerId="alice/books" />
    </ApolloProvider>,
  );
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  return { text: container.textContent, ran };
}

it("names each bank with the ledgers where it may stop, and only previews", async () => {
  const { text, ran } = await open(TODAY, [
    { institutionName: "Citi", alsoConnectedTo: ["alice/side"] },
    { institutionName: "USAA", alsoConnectedTo: ["alice/a", "alice/b"] },
  ]);

  expect(text).toBe(
    "Citi is also connected to \u2068alice/side\u2069. It may stop there too and then need a new sign-in. Nothing is deleted there." +
      "USAA is also connected to \u2068alice/a\u2069 and \u2068alice/b\u2069. It may stop there too and then need a new sign-in. Nothing is deleted there.",
  );
  expect(ran).toEqual([expect.stringContaining("dryRun: true")]);
});

it.each([
  ["no bank is elsewhere", TODAY, [], 1],
  ["the API does not know", TODAY, null, 1],
  ["the API is an older one", OLDER, [], 0],
  // It would delete, were the flag not part of the request it refuses.
  ["the API has no preview", OLDEST, [], 0],
] as const)("says nothing when %s", async (_, api, banks, runs) => {
  const { text, ran } = await open(api, banks && [...banks]);

  expect(text).toBe("");
  expect(ran).toHaveLength(runs);
});
