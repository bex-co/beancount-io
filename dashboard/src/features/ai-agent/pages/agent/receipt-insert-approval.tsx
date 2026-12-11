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
          {/* The narration, as the model read it from an untrusted receipt:
              shown verbatim, line breaks included, so the user approves the
              text the ledger gets (w31-routine/486). */}
          <dt className="text-muted-foreground">
            {t("aiAgent.receiptApproval.description")}
          </dt>
          <dd className="wrap-anywhere whitespace-pre-wrap">
            <bdi dir="auto" translate="no">
              {input.description}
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
          {/* The account the receipt's document directive names: the model
              chooses it, so it can differ from the expense account. */}
          <dt className="text-muted-foreground">
            {t("aiAgent.receiptApproval.document")}
          </dt>
          <dd className="wrap-anywhere font-mono">
            <AccountPath account={input.documentAccount} />
          </dd>
        </dl>
      )}
    </ToolApprovalCard>
  );
}
