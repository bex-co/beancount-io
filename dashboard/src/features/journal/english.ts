import { registerEnglish } from "@/i18n/english";
import { extractMessages } from "@/i18n/utils";
import enJournal from "./locales/en";

// Loads with this feature's pages, and with what other pages show of it,
// not with every page (w31-routine/761).
registerEnglish(extractMessages(enJournal));
