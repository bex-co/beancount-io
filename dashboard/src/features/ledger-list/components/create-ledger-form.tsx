import type { ComponentProps } from "react";
import { toast } from "sonner";
import { useErrorMessage } from "@/common/lib/errors/error-message";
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
  /** Gets the id of the new ledger, if the server named it. */
  onCreated: (ledgerId: string | undefined) => void;
};

/**
 * The form for a new ledger together with its write, for a dialog that loads
 * both when it is opened.
 */
export function CreateLedgerForm({
  onCreated,
  ...formProps
}: CreateLedgerFormProps) {
  const formatError = useErrorMessage();
  const [createLedger, { loading }] = useCreateLedger([
    ListLedgersDocument,
    GetCurrentUserDocument,
  ]);

  const create = async (values: CreateLedgerFormValues) => {
    try {
      const result = await createLedger(values);
      onCreated(result.data?.createLedger?.id);
      return true;
    } catch (error) {
      toast.error(formatError(error));
      console.error("Failed to create ledger:", error);
    }
  };

  return <LedgerForm onSubmit={create} isLoading={loading} {...formProps} />;
}
