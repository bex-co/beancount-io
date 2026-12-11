import { useRef, type ReactNode } from "react";
import {
  CheckCircle2,
  CircleStop,
  Loader2,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import type { ToolUIPart } from "ai";
import { Badge } from "@/common/components/ui/badge";
import { Button } from "@/common/components/ui/button";
import { useTranslations } from "@/common/hooks/use-translations";
import { cn } from "@/common/lib/utils/utils";
import type { AgentUITools } from "../../types/agent-tool-types";

type ApprovalPart = ToolUIPart<
  Pick<AgentUITools, "editLedgerFiles" | "insertReceiptTransaction">
>;

interface ToolApprovalCardProps {
  part: ApprovalPart;
  isStreaming: boolean;
  title: string;
  icon: LucideIcon;
  preparing: string;
  successMessage?: string;
  failureMessage: string;
  onApprove: (approvalId: string) => void;
  onDeny: (approvalId: string) => void;
  children: ReactNode;
}

export function ToolApprovalCard({
  part,
  isStreaming,
  title,
  icon: Icon,
  preparing,
  successMessage,
  failureMessage,
  onApprove,
  onDeny,
  children,
}: ToolApprovalCardProps) {
  const { t } = useTranslations();
  const cardRef = useRef<HTMLDivElement>(null);

  if (part.state === "input-streaming" || part.state === "input-available") {
    const StatusIcon = isStreaming ? Loader2 : CircleStop;
    return (
      <div
        role="status"
        className="my-1.5 flex items-center gap-1.5 text-xs text-muted-foreground"
      >
        <StatusIcon
          aria-hidden="true"
          className={cn("h-3 w-3", isStreaming && "animate-spin")}
        />
        <span>{isStreaming ? preparing : t("aiAgent.toolStopped")}</span>
      </div>
    );
  }

  const hasResult =
    part.state === "output-available" || part.state === "output-error";
  const error =
    part.state === "output-error"
      ? part.errorText
      : part.output?.ok === false
        ? part.output.error
        : undefined;
  const isApproved =
    part.state === "approval-responded" && part.approval.approved;
  const isDenied =
    part.state === "output-denied" ||
    (part.state === "approval-responded" && !part.approval.approved);
  const approvalId =
    part.state === "approval-requested" ? part.approval.id : undefined;
  const respond = (approvalId: string, callback: (id: string) => void) => {
    // The action buttons disappear as soon as the response is added. Keep
    // this focus target mounted through both the response and the result.
    cardRef.current?.focus({ preventScroll: true });
    callback(approvalId);
  };

  return (
    <div
      ref={cardRef}
      role="group"
      aria-label={title}
      tabIndex={-1}
      className={cn(
        "rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        hasResult
          ? "my-1.5 text-xs"
          : "my-3 space-y-3 border border-amber-200/80 bg-amber-50/50 p-4 shadow-xs dark:border-amber-800/80 dark:bg-amber-950/20",
      )}
    >
      <div role="status">
        {hasResult ? (
          successMessage ? (
            <div className="flex items-center gap-1.5 text-muted-foreground">
              <CheckCircle2
                aria-hidden="true"
                className="h-3 w-3 shrink-0 text-green-600"
              />
              <span>{successMessage}</span>
            </div>
          ) : (
            <div className="flex items-start gap-1.5 text-red-600 dark:text-red-400">
              <XCircle aria-hidden="true" className="mt-0.5 h-3 w-3 shrink-0" />
              <div className="min-w-0 wrap-break-word">
                <div>{failureMessage}</div>
                {error && error !== failureMessage && (
                  <div dir="auto">{error}</div>
                )}
              </div>
            </div>
          )
        ) : (
          <div className="flex items-center gap-2 text-sm font-medium">
            <Icon
              aria-hidden="true"
              className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
            />
            <span>{title}</span>
            {(isDenied || isApproved) && (
              <Badge
                variant={isApproved ? "default" : "outline"}
                className="ms-auto"
              >
                {isApproved
                  ? t("aiAgent.editApproval.approved")
                  : t("aiAgent.editApproval.denied")}
              </Badge>
            )}
            {isApproved && isStreaming && (
              <Loader2 aria-hidden="true" className="h-3 w-3 animate-spin" />
            )}
          </div>
        )}
      </div>

      {!hasResult && children}
      {approvalId && (
        <div className="flex gap-2 pt-1">
          <Button size="sm" onClick={() => respond(approvalId, onApprove)}>
            {t("aiAgent.editApproval.approve")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => respond(approvalId, onDeny)}
          >
            {t("aiAgent.editApproval.deny")}
          </Button>
        </div>
      )}
    </div>
  );
}
