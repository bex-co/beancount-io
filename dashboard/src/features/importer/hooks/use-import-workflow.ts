import { useState, useCallback } from "react";
import type { ImportStep, CSVParseResult } from "../types";
import type { ImportConfigDraft } from "../lib/import-config-draft";

export type UseImportWorkflowReturn = {
  currentStep: ImportStep;
  parseResult: CSVParseResult | null;
  configDraft: ImportConfigDraft | null;
  /** Leaving now would lose work a new upload does not give back. */
  hasDraft: boolean;
  handleFileParsed: (result: CSVParseResult) => void;
  handleContinueToConfig: () => void;
  handleBack: () => void;
  handleResultChange: (result: CSVParseResult) => void;
  setConfigDraft: (draft: ImportConfigDraft) => void;
  moveToFinish: () => void;
  resetToUpload: () => void;
};

/**
 * Hook to manage the import workflow state and transitions.
 * Configuration draft survives Configure ↔ Preview; it clears on a new file
 * or a finished/reset workflow.
 *
 * `hasDraft` holds while Preview or Configure has something to lose (w5/1311):
 * a row the reader edited or deleted, rows the AI read (reading the file
 * again spends AI tokens), or any Configure choice. An untouched CSV, the
 * upload step and a finished import have none.
 */
export function useImportWorkflow(): UseImportWorkflowReturn {
  const [currentStep, setCurrentStep] = useState<ImportStep>("upload");
  const [parseResult, setParseResult] = useState<CSVParseResult | null>(null);
  const [configDraft, setConfigDraftState] = useState<ImportConfigDraft | null>(
    null,
  );
  const [rowsChanged, setRowsChanged] = useState(false);

  const handleFileParsed = useCallback((result: CSVParseResult) => {
    setParseResult(result);
    setRowsChanged(Boolean(result.readByAi) && result.rows.length > 0);
    setConfigDraftState(null);
    setCurrentStep("preview");
  }, []);

  const handleContinueToConfig = useCallback(() => {
    setCurrentStep("configure");
  }, []);

  const handleBack = useCallback(() => {
    setCurrentStep((current) => {
      if (current === "preview") {
        setParseResult(null);
        setConfigDraftState(null);
        return "upload";
      } else if (current === "configure") {
        return "preview";
      }
      return current;
    });
  }, []);

  const handleResultChange = useCallback((updatedResult: CSVParseResult) => {
    setParseResult(updatedResult);
    setRowsChanged(true);
  }, []);

  const setConfigDraft = useCallback((draft: ImportConfigDraft) => {
    setConfigDraftState(draft);
  }, []);

  const moveToFinish = useCallback(() => {
    setCurrentStep("finish");
  }, []);

  const resetToUpload = useCallback(() => {
    setCurrentStep("upload");
    setParseResult(null);
    setConfigDraftState(null);
  }, []);

  const hasDraft =
    (currentStep === "preview" || currentStep === "configure") &&
    (rowsChanged || configDraft !== null);

  return {
    currentStep,
    parseResult,
    configDraft,
    hasDraft,
    handleFileParsed,
    handleContinueToConfig,
    handleBack,
    handleResultChange,
    setConfigDraft,
    moveToFinish,
    resetToUpload,
  };
}
