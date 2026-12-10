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
    />
  );
}
