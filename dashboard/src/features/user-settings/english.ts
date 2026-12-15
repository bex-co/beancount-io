import { registerEnglish } from "@/i18n/english";
import { extractMessages } from "@/i18n/utils";
import enUserSettings from "./locales/en";

// Loads with this feature's pages, not with every page (w1/m51).
registerEnglish(extractMessages(enUserSettings));
