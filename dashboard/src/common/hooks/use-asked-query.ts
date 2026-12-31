import { useState } from "react";
import type { OperationVariables, TypedDocumentNode } from "@apollo/client";
import { useLazyQuery } from "@apollo/client/react";

/**
 * A query that goes out once each time the user asks, and never by itself: its
 * answer goes to that request, and an AI answer counts against the month's
 * allowance. A plain `useLazyQuery` is an active query from its first request
 * on, which every ledger write and Refresh sends again, and which answers the
 * next press from the cache (w31-routine/717).
 *
 * `no-cache` alone is not enough: a Refresh repeats each active query, whatever
 * its policy. On `standby` Apollo leaves it alone, but no longer says that it
 * is under way, so the second value does.
 */
export function useAskedQuery<TData, TVariables extends OperationVariables>(
  query: TypedDocumentNode<TData, TVariables>,
) {
  const [execute] = useLazyQuery<TData, OperationVariables>(query, {
    fetchPolicy: "no-cache",
    nextFetchPolicy: "standby",
  });
  const [asking, setAsking] = useState(false);

  const ask = async (
    variables: TVariables,
    /** Leaving the page does not end a request that is to be kept. */
    { keep = false } = {},
  ) => {
    setAsking(true);
    try {
      const request = execute({ variables });
      // A test's stand-in for `execute` returns a plain promise.
      if (keep) void request.retain?.();
      return await request;
    } finally {
      setAsking(false);
    }
  };

  return [ask, asking] as const;
}
