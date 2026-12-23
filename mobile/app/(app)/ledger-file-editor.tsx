import { LedgerGuard } from "@/components/ledger-guard";
import {
  LedgerFileEditorOpening,
  LedgerFileEditorScreen,
} from "@/screens/ledger-file-editor-screen";

export default function LedgerFileEditorRoute() {
  return (
    <LedgerGuard opening={<LedgerFileEditorOpening />}>
      <LedgerFileEditorScreen />
    </LedgerGuard>
  );
}
