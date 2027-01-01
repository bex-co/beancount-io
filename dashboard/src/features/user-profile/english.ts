import { registerEnglish } from "@/i18n/english";
import { extractMessages } from "@/i18n/utils";
import enUserProfile from "./locales/en";

// Loads with this feature's pages, not with every page (w31-routine/760).
registerEnglish(extractMessages(enUserProfile));
