import { useAskedQuery } from "@/common/hooks/use-asked-query";
import { useStaysOnPage } from "@/common/lib/router/leave-question";
import { SuggestTransactionCategoriesDocument } from "@/graphql/definitions";
import type { ParsedRow } from "../types";
import {
  categorizeInBatches,
  type AISuggestion,
} from "../utils/categorize-in-batches";

export function useAICategorization(ledgerId: string) {
  const [suggestCategories, loading] = useAskedQuery(
    SuggestTransactionCategoriesDocument,
  );
  const staysOnPage = useStaysOnPage();

  const categorizeTransactions = (
    rows: ParsedRow[],
  ): Promise<Map<number, AISuggestion>> => {
    // rowIndex is the row's position in the whole import, so suggestions
    // from every batch land on the right row.
    const input = rows.map((row, index) => ({
      rowIndex: index,
      date: row.date,
      payee: row.payee,
      description: row.description,
      amount: row.amount,
    }));

    const stays = staysOnPage();
    return categorizeInBatches(input, async (transactions) => {
      // Each later batch spends AI tokens again, and the user may have left.
      if (transactions[0].rowIndex > 0 && !(await stays())) {
        throw Object.assign(new Error("The page was left"), {
          name: "AbortError",
        });
      }
      const result = await suggestCategories({ ledgerId, transactions });
      return (result.data?.suggestTransactionCategories ?? []).flatMap((s) =>
        s
          ? [
              {
                rowIndex: s.rowIndex,
                targetAccount: s.targetAccount,
                confidence: s.confidence,
                reasoning: s.reasoning || "",
              },
            ]
          : [],
      );
    });
  };

  return {
    categorizeTransactions,
    loading,
  };
}
