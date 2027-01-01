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
import enJournal from "@/features/journal/locales/en";
import enSettings from "@/features/ledger-data/settings/locales/en";
import enAccounts from "@/features/ledger-data/accounts/locales/en";
import enCommodities from "@/features/ledger-data/commodities/locales/en";
import enDocuments from "@/features/ledger-data/documents/locales/en";
import enErrors from "@/features/ledger-data/errors/locales/en";
import enEvents from "@/features/ledger-data/events/locales/en";
import enHoldings from "@/features/ledger-data/holdings/locales/en";
import enStatistics from "@/features/ledger-data/statistics/locales/en";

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
  ...extractMessages(enJournal),
  ...extractMessages(enSettings),
  ...extractMessages(enAccounts),
  ...extractMessages(enCommodities),
  ...extractMessages(enDocuments),
  ...extractMessages(enErrors),
  ...extractMessages(enEvents),
  ...extractMessages(enHoldings),
  ...extractMessages(enStatistics),
};

export default en;
