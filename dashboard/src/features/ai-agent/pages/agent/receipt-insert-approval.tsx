import { todayIsoDate } from "@/common/components/ui/date-picker-utils";
import { AccountPath } from "@/common/components/account-name";
import { LedgerAmount } from "@/common/components/ledger-amount";
import { Receipt } from "lucide-react";
import type { ToolUIPart } from "ai";
import type { AgentUITools } from "../../types/agent-tool-types";
import { useTranslations } from "@/common/hooks/use-translations";
import { ToolApprovalCard } from "./tool-approval-card";

type ReceiptInsertToolPart = Extract<
  ToolUIPart<AgentUITools>,
  { type: "tool-insertReceiptTransaction" }
>;

interface ReceiptInsertApprovalProps {
  part: ReceiptInsertToolPart;
  isStreaming?: boolean;
  onApprove: (approvalId: string) => void;
  onDeny: (approvalId: string) => void;
}

export function ReceiptInsertApproval({
  part,
  isStreaming = false,
  onApprove,
  onDeny,
}: ReceiptInsertApprovalProps) {
  const { t } = useTranslations();
  const input = part.state === "input-streaming" ? undefined : part.input;
  const recorded =
    part.output?.ok === true && part.output.result?.success === true;

  return (
    <ToolApprovalCard
      part={part}
      isStreaming={isStreaming}
      title={t("aiAgent.receiptApproval.title")}
      icon={Receipt}
      preparing={t("aiAgent.receiptApproval.preparing")}
      successMessage={
        recorded ? t("aiAgent.receiptApproval.recorded") : undefined
      }
      failureMessage={t("aiAgent.receiptApproval.failed")}
      onApprove={onApprove}
      onDeny={onDeny}
    >
      {input && (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm leading-5">
          <dt className="text-muted-foreground">
            {t("aiAgent.receiptApproval.date")}
          </dt>
          <dd translate="no">{input.date || todayIsoDate()}</dd>
          <dt className="text-muted-foreground">
            {t("aiAgent.receiptApproval.payee")}
          </dt>
          <dd className="wrap-anywhere">
            <bdi dir="auto" translate="no">
              {input.payee}
            </bdi>
          </dd>
          <dt className="text-muted-foreground">
            {t("aiAgent.receiptApproval.amount")}
          </dt>
          <dd className="wrap-anywhere">
            <LedgerAmount
              number={input.amount}
              currency={input.currency}
              wrapNumber
            />
          </dd>
          <dt className="text-muted-foreground">
            {t("aiAgent.receiptApproval.expense")}
          </dt>
          <dd className="wrap-anywhere font-mono">
            <AccountPath account={input.expenseAccount} />
          </dd>
          <dt className="text-muted-foreground">
            {t("aiAgent.receiptApproval.payment")}
          </dt>
          <dd className="wrap-anywhere font-mono">
            <AccountPath account={input.paymentAccount} />
          </dd>
        </dl>
      )}
    </ToolApprovalCard>
  );
}
