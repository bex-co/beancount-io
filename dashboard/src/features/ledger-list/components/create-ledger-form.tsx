import type { ComponentProps } from "react";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { useTranslations } from "@/common/hooks/use-translations";
import { useErrorMessage } from "@/common/lib/errors/error-message";
import { decodeLedgerId } from "@/common/lib/utils/encode";
import {
  GetCurrentUserDocument,
  ListLedgersDocument,
} from "@/graphql/definitions";
import {
  useCreateLedger,
  type CreateLedgerFormValues,
} from "../hooks/use-create-ledger";
import { LedgerForm } from "./ledger-form";

type CreateLedgerFormProps = Pick<
  ComponentProps<typeof LedgerForm>,
  "onCancel" | "onDirtyChange" | "onPendingChange"
> & {
  /**
   * Closes the dialog. The new ledger's page opens next, unless the server did
   * not name the ledger.
   */
  onCreated: (opensLedger: boolean) => void;
};

/**
 * The form for a new ledger together with its write, which opens the ledger.
 * The ledger switcher loads both only when it is opened.
 */
export function CreateLedgerForm({
  onCreated,
  ...formProps
}: CreateLedgerFormProps) {
  const { t } = useTranslations();
  const navigate = useNavigate();
  const formatError = useErrorMessage();
  const [createLedger, { loading }] = useCreateLedger([
    ListLedgersDocument,
    GetCurrentUserDocument,
  ]);

  const create = async (values: CreateLedgerFormValues) => {
    try {
      const result = await createLedger(values);
      const ledgerId = result.data?.createLedger?.id;
      onCreated(Boolean(ledgerId));
      toast.success(t("page.dashboard.ledgerCreatedSuccess"));
      if (ledgerId) {
        const { ledgerOwner, ledgerName } = decodeLedgerId(ledgerId);
        void navigate({ to: `/ledger/${ledgerOwner}/${ledgerName}` });
      }
      return true;
    } catch (error) {
      toast.error(formatError(error));
      console.error("Failed to create ledger:", error);
    }
  };

  return <LedgerForm onSubmit={create} isLoading={loading} {...formProps} />;
}
