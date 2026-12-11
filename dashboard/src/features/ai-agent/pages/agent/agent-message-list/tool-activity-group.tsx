import { useId, useState } from "react";
import type { ToolUIPart } from "ai";
import { cn } from "@/common/lib/utils/utils";
import {
  Bot,
  ChevronDown,
  CircleStop,
  Database,
  FileText,
  FolderOpen,
  Loader2,
  Receipt,
  XCircle,
} from "lucide-react";
import type { AgentUITools } from "../../../types/agent-tool-types";
import { useTranslations } from "@/common/hooks/use-translations";

export type ReadToolPart = ToolUIPart<
  Pick<
    AgentUITools,
    "listLedgerFiles" | "parseReceipt" | "readLedgerFiles" | "runBqlQuery"
  >
>;

type StepState = "running" | "stopped" | "failed" | "denied" | "complete";

function readStepState(part: ReadToolPart, isStreaming: boolean): StepState {
  if (part.state === "input-streaming" || part.state === "input-available") {
    return isStreaming ? "running" : "stopped";
  }
  if (part.state === "output-error" || part.output?.ok === false)
    return "failed";
  if (part.state === "output-denied") return "denied";
  return "complete";
}

function ToolStep({ part, state }: { part: ReadToolPart; state: StepState }) {
  const { t } = useTranslations();
  const inputReady = part.state !== "input-streaming";
  let label: string;
  let ToolIcon;
  let detail = "";
  switch (part.type) {
    case "tool-listLedgerFiles":
      label = t("aiAgent.toolList");
      ToolIcon = FolderOpen;
      detail = inputReady ? String(part.input?.dir_path ?? "/") : "/";
      break;
    case "tool-readLedgerFiles":
      label = t("aiAgent.toolRead");
      ToolIcon = FileText;
      detail = inputReady ? String(part.input?.files?.[0]?.path ?? "") : "";
      break;
    case "tool-runBqlQuery":
      label = "BQL";
      ToolIcon = Database;
      detail = inputReady ? String(part.input?.query ?? "") : "";
      break;
    case "tool-parseReceipt":
      label = t("aiAgent.toolReadReceipt");
      ToolIcon = Receipt;
      break;
  }
  const Icon = {
    running: Loader2,
    stopped: CircleStop,
    failed: XCircle,
    denied: ToolIcon,
    complete: ToolIcon,
  }[state];
  const error =
    part.state === "output-error"
      ? part.errorText
      : part.output?.ok === false
        ? part.output.error
        : undefined;

  return (
    <div className="my-1 rounded-lg border border-border/60 bg-background px-3 py-2 font-mono text-xs text-muted-foreground">
      <div className="flex items-center gap-1.5">
        <Icon
          aria-hidden="true"
          className={cn(
            "h-3 w-3 shrink-0",
            state === "running" && "animate-spin",
            state === "complete" && "text-primary/60",
            state === "failed" && "text-red-600 dark:text-red-400",
          )}
        />
        <span className="font-semibold">{label}</span>
        {detail && (
          <code dir="auto" className="truncate">
            {detail}
          </code>
        )}
        {state === "stopped" && <span>{t("aiAgent.toolStopped")}</span>}
        {state === "denied" && <span>{t("aiAgent.editApproval.denied")}</span>}
      </div>
      {state === "failed" && (
        <p
          dir="auto"
          className="mt-1 wrap-break-word text-red-600 dark:text-red-400"
        >
          {error || t("common.error")}
        </p>
      )}
    </div>
  );
}

export function ToolActivityGroup({
  parts,
  isStreaming,
}: {
  parts: ReadToolPart[];
  isStreaming: boolean;
}) {
  const { t } = useTranslations();
  const [isOpen, setIsOpen] = useState(false);
  const detailsId = useId();
  const steps = parts.map((part) => ({
    part,
    state: readStepState(part, isStreaming),
  }));
  const hasRunning = steps.some(({ state }) => state === "running");
  const settled = steps.filter(
    ({ state }) => state !== "running" && state !== "stopped",
  );
  const allStopped =
    settled.length === 0 && steps.some(({ state }) => state === "stopped");
  const allComplete = steps.every(({ state }) => state === "complete");
  const fileCount = settled.filter(
    ({ part }) =>
      part.type === "tool-listLedgerFiles" ||
      part.type === "tool-readLedgerFiles",
  ).length;
  const queryCount = settled.filter(
    ({ part }) => part.type === "tool-runBqlQuery",
  ).length;

  let summaryLabel = t("aiAgent.usedTools", { count: settled.length });
  if (hasRunning) summaryLabel = t("aiAgent.checkingLedgerContext");
  else if (allStopped) summaryLabel = t("aiAgent.toolStopped");
  else if (allComplete && fileCount > 0)
    summaryLabel = t("aiAgent.checkedFiles", { count: fileCount });
  else if (allComplete && queryCount > 0)
    summaryLabel = t("aiAgent.ranQueries", { count: queryCount });
  const SummaryIcon = hasRunning ? Loader2 : allStopped ? CircleStop : Bot;

  return (
    <div className="my-3 overflow-hidden rounded-xl border border-border/70 bg-muted/20">
      <button
        type="button"
        aria-expanded={isOpen}
        aria-controls={detailsId}
        onClick={() => setIsOpen((open) => !open)}
        className="flex w-full cursor-pointer items-center gap-2 px-3 py-2.5 text-start transition-colors hover:bg-muted/40"
      >
        <SummaryIcon
          aria-hidden="true"
          className={cn(
            "h-3.5 w-3.5 shrink-0 text-muted-foreground",
            hasRunning && "animate-spin",
          )}
        />
        <span className="min-w-0 flex-1 text-xs font-medium text-foreground/90">
          {summaryLabel}
        </span>
        <ChevronDown
          aria-hidden="true"
          className={cn(
            "h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform",
            isOpen && "rotate-180",
          )}
        />
      </button>

      <div
        id={detailsId}
        hidden={!isOpen}
        className="border-t border-border/50 px-3 py-2"
      >
        {isOpen &&
          steps.map(({ part, state }) => (
            <ToolStep key={part.toolCallId} part={part} state={state} />
          ))}
      </div>
    </div>
  );
}
