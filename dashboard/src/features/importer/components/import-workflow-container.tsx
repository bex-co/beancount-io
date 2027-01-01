import { useState, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { AiReadingGuard } from "@/common/components/ai-reading-guard";
import { useDiscardDraftGuard } from "@/common/components/discard-draft-guard";
import { PageDraftGuard } from "@/common/components/page-draft-guard";
import { useStepHeadingFocus } from "@/common/hooks/use-step-heading-focus";
import {
  UploadStep,
  PreviewStep,
  ConfigureStep,
  ImportingStep,
  FinishStep,
} from "./steps";
import { useImportWorkflow } from "../hooks/use-import-workflow";
import { useImportSubmit } from "../hooks/use-import-submit";
import type { ImportTransaction } from "../types";
import type { AddEntryInput } from "@/graphql/definitions";

type ImportWorkflowContainerProps = {
  ledgerId: string;
  ledgerOwner: string;
  ledgerName: string;
};

/**
 * Container component that manages all import workflow logic, state, and rendering
 * Orchestrates hooks and renders all 5 steps based on current state
 */
export function ImportWorkflowContainer({
  ledgerId,
  ledgerOwner,
  ledgerName,
}: ImportWorkflowContainerProps) {
  const navigate = useNavigate();

  const workflow = useImportWorkflow();
  const { submitImport, importResult, isSubmitting } =
    useImportSubmit(ledgerId);
  const { currentStep, hasDraft } = workflow;
  const stepContainer = useStepHeadingFocus(currentStep);
  const [aiReading, setAiReading] = useState(false);
  /** Back to Preview would end AI Fill, and waits for the answer. */
  const [goingBack, setGoingBack] = useState(false);

  // Back, a link, a reload and Upload Different File ask before dropping
  // rows or choices; a session that ends elsewhere keeps them (w5/1311).
  const { requestLeave, confirmation } = useDiscardDraftGuard(hasDraft, {
    pageAsks: true,
    // AiReadingGuard shows its own, and its question counts for both.
    ownNotice: aiReading,
  });

  // Handlers
  const handleSubmit = async (
    transactions: ImportTransaction[],
    openEntries?: readonly AddEntryInput[],
  ) => {
    const result = await submitImport(transactions, openEntries);
    if (result.success) workflow.moveToFinish();
    return result;
  };

  const handleFinish = () => {
    void navigate({ to: `/ledger/${ledgerOwner}/${ledgerName}/journal` });
  };

  let step: ReactNode = null;
  if (currentStep === "upload") {
    step = (
      <UploadStep
        onParseComplete={workflow.handleFileParsed}
        onAiReading={setAiReading}
      />
    );
  } else if (currentStep === "preview" && workflow.parseResult) {
    step = (
      <PreviewStep
        parseResult={workflow.parseResult}
        onContinue={workflow.handleContinueToConfig}
        onBack={() => requestLeave(workflow.handleBack)}
        onResultChange={workflow.handleResultChange}
      />
    );
  } else if (currentStep === "configure" && workflow.parseResult) {
    step = (
      <ConfigureStep
        parseResult={workflow.parseResult}
        ledgerId={ledgerId}
        configDraft={workflow.configDraft}
        onConfigDraftChange={workflow.setConfigDraft}
        onSubmit={handleSubmit}
        onBack={() => (aiReading ? setGoingBack(true) : workflow.handleBack())}
        onAiReading={setAiReading}
      />
    );
  } else if (currentStep === "importing") {
    step = <ImportingStep />;
  } else if (currentStep === "finish" && importResult) {
    step = (
      <FinishStep
        importedCount={importResult.successCount}
        onFinish={handleFinish}
        onImportMore={workflow.resetToUpload}
      />
    );
  }

  return (
    <div ref={stepContainer} className="space-y-6">
      <PageDraftGuard dirty={hasDraft && !aiReading} writing={isSubmitting} />
      <AiReadingGuard
        reading={aiReading}
        onStepAnswer={
          goingBack
            ? (taken) => {
                setGoingBack(false);
                if (taken) workflow.handleBack();
              }
            : undefined
        }
      />
      {confirmation}
      {step}
    </div>
  );
}
