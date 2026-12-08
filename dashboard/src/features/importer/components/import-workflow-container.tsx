import { useLayoutEffect, useRef, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useDiscardDraftGuard } from "@/common/components/discard-draft-guard";
import { PageDraftGuard } from "@/common/components/page-draft-guard";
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
  const stepContainer = useRef<HTMLDivElement>(null);
  const previousStep = useRef(currentStep);

  // Back, a link, a reload and Upload Different File ask before dropping
  // rows or choices; a session that ends elsewhere keeps them (w5/1311).
  const { requestLeave, confirmation } = useDiscardDraftGuard(hasDraft);

  // The previous step's controls unmount, so place focus at the new title.
  useLayoutEffect(() => {
    if (previousStep.current === currentStep) return;
    previousStep.current = currentStep;
    stepContainer.current
      ?.querySelector<HTMLElement>('h2[tabindex="-1"]')
      ?.focus();
  }, [currentStep]);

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
    step = <UploadStep onParseComplete={workflow.handleFileParsed} />;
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
        onBack={workflow.handleBack}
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
      <PageDraftGuard dirty={hasDraft} writing={isSubmitting} />
      {confirmation}
      {step}
    </div>
  );
}
