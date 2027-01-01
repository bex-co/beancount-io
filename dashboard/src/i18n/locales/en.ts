import { extractMessages } from "../utils";
import enCore from "./en-core";
import enImporter from "@/features/importer/locales/en";
import enPlaid from "@/features/plaid/locales/en";
import enReceipt from "@/features/receipt/locales/en";
import enBql from "@/features/bql/locales/en";
import enBudget from "@/features/ledger-data/budget/locales/en";
import enUserSettings from "@/features/user-settings/locales/en";
import enAiAgent from "@/features/ai-agent/locales/en";
import enUserProfile from "@/features/user-profile/locales/en";

/** All of English: the core catalog and those that load with their pages. */
const en: Record<string, string> = {
  ...enCore,
  ...extractMessages(enImporter),
  ...extractMessages(enPlaid),
  ...extractMessages(enReceipt),
  ...extractMessages(enBql),
  ...extractMessages(enBudget),
  ...extractMessages(enUserSettings),
  ...extractMessages(enAiAgent),
  ...extractMessages(enUserProfile),
};

export default en;
