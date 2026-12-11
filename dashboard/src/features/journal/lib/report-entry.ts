import type {
  JournalDirectiveType,
  JournalTransaction,
} from "@/common/types/journal";

export const GENERATED_FLAGS = {
  P: "journal.generatedEntryExplanation",
  S: "journal.generatedOpeningExplanation",
  C: "journal.generatedConversionExplanation",
} as const;

export type GeneratedJournalTransaction = JournalTransaction & {
  flag: keyof typeof GENERATED_FLAGS;
};

/**
 * Reports use these flags for pads, opening balances, and conversions.
 * A source transaction may use one of these flags too (w5/1254).
 */
export function mayBeGenerated(
  entry: JournalDirectiveType | null,
): entry is GeneratedJournalTransaction {
  return (
    entry !== null &&
    "flag" in entry &&
    typeof entry.flag === "string" &&
    entry.flag in GENERATED_FLAGS
  );
}
