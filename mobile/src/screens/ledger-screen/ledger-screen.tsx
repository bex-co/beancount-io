import { LedgerGuard } from "@/components/ledger-guard";
import {
  LedgerFileBrowserOpening,
  LedgerFileBrowserScreen,
} from "@/screens/ledger-file-browser-screen";

export const LedgerScreen = () => {
  return (
    <LedgerGuard opening={<LedgerFileBrowserOpening />}>
      <LedgerFileBrowserScreen />
    </LedgerGuard>
  );
};
