import { useTranslations } from "@/common/hooks/use-translations";
import { FileEdit } from "lucide-react";
import type { ToolUIPart } from "ai";
import type {
  AgentUITools,
  AgentToolInputs,
} from "../../types/agent-tool-types";
import { ToolApprovalCard } from "./tool-approval-card";

type EditFilesToolPart = Extract<
  ToolUIPart<AgentUITools>,
  { type: "tool-editLedgerFiles" }
>;

type FileOp = AgentToolInputs["editLedgerFiles"]["files"][number];

const present = (text: string | undefined) => (text?.trim() ? text : undefined);

/**
 * The commit message the tool writes: `description` unless it is blank, else
 * its `message` alias, as the backend's `resolveCommitMessage` picks. Showing
 * only `description` hid the message of a call that spelled it `message`
 * (w31-routine/486).
 */
function commitMessageOf(input: AgentToolInputs["editLedgerFiles"]) {
  return present(input.description) ?? present(input.message);
}

function EditDiffBlock({ op }: { op: FileOp }) {
  const { t } = useTranslations();
  const path = (
    <bdi dir="ltr" translate="no">
      {op.path}
    </bdi>
  );

  let headerLabel: React.ReactNode;
  if (op.operation === "create") {
    headerLabel = (
      <span className="text-green-700 dark:text-green-400">
        {t("aiAgent.editApproval.newFile")}: {path}
      </span>
    );
  } else if (op.operation === "replace") {
    headerLabel = (
      <span className="text-amber-700 dark:text-amber-400">
        {t("aiAgent.editApproval.replaceFile")}: {path}
      </span>
    );
  } else if (op.operation === "delete") {
    headerLabel = (
      <span className="text-red-700 dark:text-red-400">
        {t("aiAgent.editApproval.deleteFile")}: {path}
      </span>
    );
  } else {
    headerLabel = path;
  }

  let rows: React.ReactNode = null;
  if (op.operation === "update") {
    const oldLines = op.old_string.split("\n");
    const newLines = op.new_string.split("\n");
    rows = (
      <>
        {oldLines.map((line, i) => (
          <div
            key={`old-${i}`}
            translate="no"
            className="px-3 bg-red-50 dark:bg-red-950/30 text-red-800 dark:text-red-300 whitespace-pre"
          >
            {"− " + line}
          </div>
        ))}
        {newLines.map((line, i) => (
          <div
            key={`new-${i}`}
            translate="no"
            className="px-3 bg-green-50 dark:bg-green-950/30 text-green-800 dark:text-green-300 whitespace-pre"
          >
            {"+ " + line}
          </div>
        ))}
      </>
    );
  } else if (op.operation === "create" || op.operation === "replace") {
    rows = op.content.split("\n").map((line, i) => (
      <div
        key={i}
        translate="no"
        className="px-3 bg-green-50 dark:bg-green-950/30 text-green-800 dark:text-green-300 whitespace-pre"
      >
        {"+ " + line}
      </div>
    ));
  }

  return (
    <div
      dir="ltr"
      className="max-h-56 overflow-auto rounded-lg border border-border font-mono text-xs"
    >
      <div className="truncate border-b bg-muted/60 px-3 py-1.5 text-muted-foreground">
        {headerLabel}
      </div>
      {rows}
    </div>
  );
}

interface FileEditApprovalProps {
  part: EditFilesToolPart;
  isStreaming?: boolean;
  onApprove: (approvalId: string) => void;
  onDeny: (approvalId: string) => void;
}

export function FileEditApproval({
  part,
  isStreaming = false,
  onApprove,
  onDeny,
}: FileEditApprovalProps) {
  const { t } = useTranslations();
  const input = part.state === "input-streaming" ? undefined : part.input;
  const count =
    part.output?.ok === true ? part.output.result?.count : undefined;

  return (
    <ToolApprovalCard
      part={part}
      isStreaming={isStreaming}
      title={t("aiAgent.editApproval.title")}
      icon={FileEdit}
      preparing={t("aiAgent.editApproval.preparingChanges")}
      successMessage={
        typeof count === "number"
          ? t("aiAgent.editApproval.appliedOperations", { count })
          : undefined
      }
      failureMessage={t("aiAgent.editApproval.failed")}
      onApprove={onApprove}
      onDeny={onDeny}
    >
      {input?.files && (
        <>
          <p
            dir="auto"
            className="text-sm leading-5 whitespace-pre-wrap text-muted-foreground"
          >
            {commitMessageOf(input)}
          </p>
          <div className="space-y-2">
            {input.files.map((op, i) => (
              <EditDiffBlock key={i} op={op} />
            ))}
          </div>
        </>
      )}
    </ToolApprovalCard>
  );
}
