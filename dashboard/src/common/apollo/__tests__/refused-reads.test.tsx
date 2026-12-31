import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
  type DocumentNode,
} from "@apollo/client";
import { ApolloProvider, useLazyQuery, useQuery } from "@apollo/client/react";
import { act, render, screen } from "@testing-library/react";
import { getOperationAST, GraphQLError } from "graphql";
import { expect, it } from "vitest";
import * as definitions from "@/graphql/definitions";
import { repeatRefusedReads } from "../refused-reads";

const { GetLedgerErrorsDocument, GetLedgerEventsDocument } = definitions;
/** Each counts against the month's AI allowance. */
const suggestions = Object.entries(definitions).flatMap(([name, document]) =>
  /^Suggest\w+Document$/.test(name) &&
  getOperationAST(document as DocumentNode)?.operation === "query"
    ? [[name, document as DocumentNode] as const]
    : [],
);

it.each(suggestions)(
  "repeats a refused read, and neither one that failed otherwise nor %s",
  async (_, suggestion) => {
    const codes: Record<string, string | undefined> = {
      GetLedgerErrors: "UNAUTHENTICATED",
      GetLedgerEvents: "INTERNAL_SERVER_ERROR",
    };
    let sent: string[] = [];
    const client = new ApolloClient({
      cache: new InMemoryCache(),
      link: new ApolloLink(
        ({ operationName = "" }) =>
          new Observable((observer) => {
            sent.push(operationName);
            const code =
              operationName in codes ? codes[operationName] : "UNAUTHENTICATED";
            observer.next(
              code
                ? { errors: [new GraphQLError(code, { extensions: { code } })] }
                : { data: { getLedgerErrors: [] } },
            );
            observer.complete();
          }),
      ),
    });
    const variables = { ledgerId: "alice/books" };
    function Page() {
      const errors = useQuery(GetLedgerErrorsDocument, { variables });
      const events = useQuery(GetLedgerEventsDocument, { variables });
      const [suggest, { error }] = useLazyQuery(suggestion);
      return (
        <>
          <button
            onClick={() => void suggest({ variables }).catch(() => undefined)}
          >
            {error ? "Refused" : "Suggest"}
          </button>
          <p>{errors.data ? "Read" : "Unread"}</p>
          <p>{events.error?.message}</p>
        </>
      );
    }
    render(
      <ApolloProvider client={client}>
        <Page />
      </ApolloProvider>,
    );
    await screen.findByText("INTERNAL_SERVER_ERROR");
    act(() => screen.getByRole("button").click());
    await screen.findByRole("button", { name: "Refused" });

    codes.GetLedgerErrors = undefined;
    sent = [];
    act(() => repeatRefusedReads(client));
    expect(await screen.findByText("Read")).toBeVisible();
    expect(sent).toEqual(["GetLedgerErrors"]);
    client.stop();
  },
);
