import { extractMessages } from "../utils";
import enCommon from "./common/en";
import enSeo from "./seo/en";
import enAuth from "@/features/auth/locales/en";
import enLedgerList from "@/features/ledger-list/locales/en";
import enCollaboration from "@/features/collaboration/locales/en";
import enLedgerEditor from "@/features/ledger-editor/locales/en";
import enReports from "@/features/reports/locales/en";
import enPullRequests from "@/features/git/pull-requests/locales/en";
import enCommits from "@/features/git/commits/locales/en";

/**
 * The English the entry chunk carries: every catalog but those that load with
 * their own pages (`@/i18n/english`, w1/m51). `./en` is all of English.
 */
const enCore: Record<string, string> = {
  ...extractMessages(enCommon),
  ...extractMessages(enSeo),
  ...extractMessages(enAuth),
  ...extractMessages(enLedgerList),
  ...extractMessages(enCollaboration),
  ...extractMessages(enLedgerEditor),
  ...extractMessages(enReports),
  ...extractMessages(enPullRequests),
  ...extractMessages(enCommits),
};

export default enCore;
