import { TransactionConfigForm } from "./transaction-config-form";
import type {
  CSVParseResult,
  ImportResult,
  ImportTransaction,
} from "../../../types";
import type { ImportConfigDraft } from "../../../lib/import-config-draft";
import type { AddEntryInput } from "@/graphql/definitions";

type ConfigureStepProps = {
  parseResult: CSVParseResult;
  ledgerId: string;
  configDraft: ImportConfigDraft | null;
  onConfigDraftChange: (draft: ImportConfigDraft) => void;
  onSubmit: (
    transactions: ImportTransaction[],
    openEntries?: readonly AddEntryInput[],
  ) => Promise<ImportResult>;
  onBack: () => void;
  /** Told when AI Fill begins, and when it has ended or this step is gone. */
  onAiReading?: (reading: boolean) => void;
};

/**
 * Step for configuring account mappings and transaction details
 */
export function ConfigureStep({
  parseResult,
  ledgerId,
  configDraft,
  onConfigDraftChange,
  onSubmit,
  onBack,
  onAiReading,
}: ConfigureStepProps) {
  return (
    <TransactionConfigForm
      rows={parseResult.rows}
      amountCurrency={parseResult.amountCurrency}
      ledgerId={ledgerId}
      configDraft={configDraft}
      onConfigDraftChange={onConfigDraftChange}
      onSubmit={onSubmit}
      onBack={onBack}
      onAiReading={onAiReading}
    />
  );
}
