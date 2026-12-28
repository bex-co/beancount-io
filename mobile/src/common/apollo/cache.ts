import {
  InMemoryCache,
  type Reference,
  type StoreObject,
} from "@apollo/client";
import { getStoreKeyName } from "@apollo/client/utilities";
import { isThroughToday } from "../balance-util";

type Row = StoreObject | Reference;

export const cache = new InMemoryCache({
  typePolicies: {
    Query: {
      fields: {
        // `EntryContext` has no id, so each (entryHash, ledgerId) is one object
        // that a second write replaces. Two documents select this field with the
        // same variables: transaction detail's adds `generated_from`, and Edit
        // Transaction's omits it (a server older than 2026-10-21 rejects the
        // field, w21/508). Replacing left the detail's document incomplete,
        // logged Apollo's "Cache data may be lost" and sent the detail back to
        // the network for data it already had (w22/031). Merging lets the two
        // selections accumulate; a field the server sends (even as null) still
        // overwrites. `common/apollo/__tests__/root-field-selections.test.ts`
        // fails when another root field gets two selections without a policy.
        getLedgerEntryContext: { merge: true },
        // The Accounts tab and account detail read balances through today
        // (`throughToday`, w21/674), and a root field is stored once per set of
        // arguments, so each day's read was a new entry. A day began with
        // nothing cached, and an offline open of Accounts on a later day
        // showed "Failed to load" where m34 promised the last tree
        // (w23-routine/433). Every through-today read shares one entry: a new
        // day draws the last tree at once, and `cache-and-network` still asks
        // for today's, which replaces it. Any other `time`, or none (Add
        // Budget's units), keeps the key Apollo gives it by default.
        getLedgerTrialBalance: {
          keyArgs: (args, { fieldName }) =>
            args && isThroughToday(args.time)
              ? getStoreKeyName(fieldName, {
                  ...args,
                  time: undefined,
                  throughToday: true,
                })
              : getStoreKeyName(fieldName, args),
        },
        // `LedgerAccountItem` has no id either, and Add Budget mounts two reads
        // of this list for one ledger: the close dates, and the currencies each
        // `open` allows, a document of its own because an older server refuses
        // the field (w23-routine/319). Each write replaced the other's rows, so
        // the two would send each other back to the network. A row merges with
        // the cached row of the same account; the incoming list still decides
        // which accounts there are, in its order. An account opened again after
        // its close has a row for each open, always in one order, so its first
        // row merges with the first and so on (w23-routine/542).
        getLedgerAccountDirectives: {
          merge(
            existing: readonly Row[] | undefined,
            incoming: readonly Row[],
            { readField, mergeObjects },
          ) {
            if (!existing) return incoming;
            const before = new Map<string, Row[]>();
            for (const row of existing) {
              const account = readField<string>("account", row);
              if (typeof account !== "string") continue;
              before.set(account, [...(before.get(account) ?? []), row]);
            }
            return incoming.map((row) => {
              const account = readField<string>("account", row);
              const cached =
                typeof account === "string"
                  ? before.get(account)?.shift()
                  : undefined;
              return cached ? mergeObjects(cached, row) : row;
            });
          },
        },
      },
    },
  },
});
