import { useApolloClient, useMutation } from "@apollo/client/react";
import type { DocumentNode } from "graphql";
import {
  CreateLedgerDocument,
  CreateLedgerInCurrencyDocument,
  GetCurrentUserDocument,
  ListLedgersDocument,
  type CreateLedgerMutationVariables,
} from "@/graphql/definitions";
import { createUnderId } from "../lib/unsettled-creations";

type CreateLedgerFields = Omit<CreateLedgerMutationVariables, "requestId">;

/**
 * What the create form submits: CreateLedger's variables, or a Starter's
 * currency in place of a template (`currencyToSend` decides which).
 */
export type CreateLedgerFormValues =
  | (CreateLedgerFields & { currency?: undefined })
  | (Omit<CreateLedgerFields, "template"> & {
      currency: string;
      template?: never;
    });

/**
 * Create a ledger with the document its values need (w3-routine/m62). Without a
 * currency this sends CreateLedger, so a server older than the `currency`
 * argument keeps creating USD and Sample ledgers; only a Starter in another
 * currency sends CreateLedgerInCurrency.
 *
 * Creating the same ledger again after an answer that was lost opens the one
 * that the first attempt made (`createUnderId`).
 */
export function useCreateLedger(refetchQueries: DocumentNode[]) {
  const client = useApolloClient();
  const [createBasic, basic] = useMutation(CreateLedgerDocument, {
    refetchQueries,
  });
  const [createInCurrency, inCurrency] = useMutation(
    CreateLedgerInCurrencyDocument,
    { refetchQueries },
  );

  // The account first, and quietly: offline, a list read again would report
  // its own failure beside the one the reader has just been told of.
  const readLists = () =>
    void client
      .query({ query: GetCurrentUserDocument, fetchPolicy: "network-only" })
      .then(() => client.refetchQueries({ include: [ListLedgersDocument] }))
      .catch(() => {});

  const createLedger = (values: CreateLedgerFormValues) =>
    createUnderId(
      values,
      (requestId) => {
        const { currency, ...variables } = values;
        return currency
          ? createInCurrency({
              variables: {
                name: variables.name,
                private: variables.private,
                description: variables.description,
                currency,
                requestId,
              },
            })
          : createBasic({ variables: { ...variables, requestId } });
      },
      readLists,
    );

  return [
    createLedger,
    { loading: basic.loading || inCurrency.loading },
  ] as const;
}
