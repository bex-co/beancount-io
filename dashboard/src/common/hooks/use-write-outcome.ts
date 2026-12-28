import { useCallback } from "react";
import { useQuery } from "@apollo/client/react";
import { useRouter } from "@tanstack/react-router";
import { toast } from "sonner";
import {
  GetLedgerErrorsDocument,
  type BeancountError,
} from "@/graphql/definitions";
import { useTranslations } from "@/common/hooks/use-translations";

/** An error as the ledger reports it, with its fix when it sent one. */
type LedgerError = Pick<BeancountError, "message" | "hint">;

/** A snapshot of the ledger's errors, or null when they could not be read. */
export type ErrorSnapshot = readonly LedgerError[] | null;

// The toaster outlives individual editors and dialogs. A fixing write can
// therefore clear a warning posted by a different hook instance.
const warnedErrors = new Map<string, LedgerError>();
const pendingChecks = new Map<string, symbol>();

/**
 * The part of an error's message that says which error it is. Some messages
 * quote a figure that any write above them changes: a failing balance
 * assertion's "got 75.00 USD", the units a short reduction found. While an
 * assertion was off, every entry that moved the figure without fixing it was
 * blamed for the error the ledger already had (w5/1291).
 *
 * These are backend-v2's `withoutEntryTag` rules
 * (`backend-cluster/backend-v2/src/features/ledger/utils/bean-check-errors.ts`),
 * the same as the ledger service's `newLedgerErrors` and the mobile app's
 * `matchingMessage` (`mobile/src/common/new-ledger-error.ts`), restated
 * because packages share no code. A rule added in one belongs in all four.
 */
function matchingMessage(message: string): string {
  return message
    .replace(/ \(\d{4}-\d{2}-\d{2}, ".*"\)$/s, "")
    .replace(
      /^(Balance (?:failed|exceeds explicit tolerance) for [^:]+:.*?expected [^,]*), got .*$/s,
      "$1",
    )
    .replace(
      /^(Balance failed for '[^']*': expected \S+ \S+) != accumulated .*$/s,
      "$1",
    )
    .replace(
      /^((?:Not enough units in|Insufficient units of) .*?: requested [^,]*), available [^;]*/s,
      "$1",
    )
    .replace(/^(Attempt to pad an entry with cost for balance: ).*$/s, "$1")
    .replace(/^(No position matches ".*") against balance \(.*\)$/s, "$1")
    .replace(
      /^((?:Not enough lots to reduce|Ambiguous matches for) ".*"): .*$/s,
      "$1",
    )
    .replace(/^(Ambiguous lot match for [^:]+: )\d+ (lots match in )/, "$1$2")
    .replace(/^(Ambiguous match: )\d+ (lots match for )/, "$1$2")
    .replace(
      /^(Cost basis on reducing posting is too far from the average cost \(\S+) vs\. .*$/s,
      "$1",
    )
    .replace(
      /^(\S+: (?:AVERAGE pool|\{\*\} merge) of .*? costs? )[^,]*(, not the )/s,
      "$1$2",
    )
    .replace(/^(Invalid price vs\. proceeds\/gains: \([^)]*\)) vs\. .*$/s, "$1")
    .replace(
      /^(interpolation failed: (?:inferred cost for \S+ posting is negative|the price of the \S+ posting would have to be)) .*$/s,
      "$1",
    )
    .replace(
      /^(\S+ expired \S+ but )\S+ (contract\(s\) remain open in )/,
      "$1$2",
    )
    .replace(/^(\S+ assignment: .*?[,;] (?:expected|not its cost)) .*$/s, "$1")
    .replace(/^(Missing Commodity directive for '[^']*') in '.*'$/s, "$1")
    .replace(
      /^(include "[^"]*": )(?:managed price source is unavailable|no such price pair); .*$/s,
      "$1",
    )
    .replace(
      /^(More than one (?:cost )?currency in account '[^']*': )(.*)$/s,
      (_, head: string, currencies: string) =>
        `${head}${currencies.split(",").sort().join(",")}`,
    );
}

/** What ends the error of a transaction that could not be booked. */
const ENTRY_TAG = / \(\d{4}-\d{2}-\d{2}, ".*"\)$/s;

/** The kind of such an error: its words, without what the entry states. */
const kindOf = (message: string) =>
  message
    .replace(ENTRY_TAG, "")
    .split(/\s+/)
    .filter((word) => /^[a-z]+$/.test(word))
    .join(" ");

/**
 * Both lists without the errors of each transaction that could not be booked
 * before the write and cannot be after it, for a reason of another kind: a
 * sale entered before its purchases reads "interpolation failed: …", then
 * "Not enough units in …", then "Ambiguous lot match for …" as they are added
 * (w23-routine/547). The rule of the two services' `withoutKnownRefusals`,
 * without the file, which is not compared here.
 */
function withoutKnownRefusals<T extends { readonly message: string }>(
  before: readonly T[],
  after: readonly T[],
): { before: T[]; after: T[] } {
  const paired = new Set<T>();
  let known = new Set<T>();
  for (const partOf of [matchingMessage, kindOf, () => ""]) {
    const keyOf = (error: T) => {
      const tag = ENTRY_TAG.exec(error.message)?.[0];
      if (tag === undefined || paired.has(error)) return undefined;
      return `${tag}\u0000${partOf(error.message)}`;
    };
    known = new Set();
    const waiting = new Map<string, T[]>();
    for (const error of before) {
      const key = keyOf(error);
      if (key === undefined) continue;
      const alike = waiting.get(key);
      if (alike) alike.push(error);
      else waiting.set(key, [error]);
    }
    for (const error of after) {
      const match = waiting.get(keyOf(error) ?? "")?.pop();
      if (match) known.add(match).add(error);
    }
    for (const error of known) paired.add(error);
  }
  const isLeft = (error: T) => !known.has(error);
  return { before: before.filter(isLeft), after: after.filter(isLeft) };
}

/**
 * Errors present after a write that were not there before, compared by
 * matching message: an append shifts every later line number, so positions
 * would report old errors as new. Each error before the write excuses one
 * after it, so a second copy of a known error is still new.
 */
function newErrors(
  before: readonly LedgerError[],
  after: readonly LedgerError[],
): LedgerError[] {
  const wrapped = (error: LedgerError) => ({ error, message: error.message });
  const compared = withoutKnownRefusals(
    before.map(wrapped),
    after.map(wrapped),
  );
  const remaining = new Map<string, number>();
  for (const { message } of compared.before) {
    const key = matchingMessage(message);
    remaining.set(key, (remaining.get(key) ?? 0) + 1);
  }
  const added = compared.after.filter(({ message }) => {
    const key = matchingMessage(message);
    const left = remaining.get(key) ?? 0;
    if (left === 0) return true;
    remaining.set(key, left - 1);
    return false;
  });
  return added.map(({ error }) => error);
}

/**
 * The outcome of a dashboard write, as MCP's write result already tells an
 * agent: a write can succeed and still leave the ledger failing validation
 * (a duplicate `open`, an unbalanced edit). Take a snapshot before writing;
 * after a successful write, `report` warns with the first new error and a
 * link to Errors, and returns true so the caller skips its success message.
 */
export function useWriteOutcome(ledgerId: string) {
  // The layout keeps this list current, so a snapshot costs no request:
  // read it from the cache, and fetch only when nothing has (w1/185). Every
  // ledger write drops it, so the next snapshot is fresh; `report` refetches
  // explicitly.
  const { data, refetch } = useQuery(GetLedgerErrorsDocument, {
    variables: { ledgerId },
    skip: !ledgerId,
    fetchPolicy: "cache-first",
  });
  const router = useRouter({ warn: false });
  const { t } = useTranslations();
  const current = data?.getLedgerErrors;

  /** The errors before a write; read it before sending, not after. */
  const snapshot = useCallback((): ErrorSnapshot => current ?? null, [current]);

  const report = useCallback(
    async (before: ErrorSnapshot): Promise<boolean> => {
      const toastId = `write-left-errors:${ledgerId}`;
      if (
        !refetch ||
        !ledgerId ||
        (!before && !warnedErrors.has(toastId) && !pendingChecks.has(toastId))
      ) {
        return false;
      }

      // The second write can finish while the first recheck is still in
      // flight. A late response must never recreate a stale warning.
      const check = Symbol();
      pendingChecks.set(toastId, check);
      let after: readonly LedgerError[] | undefined;
      try {
        after = (await refetch()).data?.getLedgerErrors;
        if (pendingChecks.get(toastId) !== check) return false;
      } catch {
        return false;
      } finally {
        if (pendingChecks.get(toastId) === check) pendingChecks.delete(toastId);
      }
      if (!after) return false;

      const first = before ? newErrors(before, after)[0] : undefined;
      if (!first) {
        // A write that only moves the warned error's figure, or changes the
        // reason a transaction is refused for, has not fixed it.
        const warned = warnedErrors.get(toastId);
        if (warned && newErrors(after, [warned]).length > 0) {
          warnedErrors.delete(toastId);
          toast.dismiss(toastId);
        }
        return false;
      }

      const warning = { ...first };
      warnedErrors.set(toastId, warning);
      const forgetWarning = () => {
        if (warnedErrors.get(toastId) === warning) warnedErrors.delete(toastId);
      };
      const [ledgerOwner, ledgerName] = ledgerId.split("/");
      toast.warning(t("common.writeLeftErrors", { error: first.message }), {
        id: toastId,
        // The ledger's fix, as the Errors page shows it (w5/1380).
        description: first.hint,
        duration: Infinity,
        onDismiss: forgetWarning,
        action: {
          label: t("common.viewErrors"),
          onClick: () => {
            forgetWarning();
            void router?.navigate({
              to: "/ledger/$ledgerOwner/$ledgerName/errors",
              params: { ledgerOwner, ledgerName },
            });
          },
        },
      });
      return true;
    },
    [ledgerId, refetch, router, t],
  );

  return { snapshot, report };
}
