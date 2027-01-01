import { registerEnglish } from "@/i18n/english";
import { extractMessages } from "@/i18n/utils";
import enCommodities from "./locales/en";

// Loads with this feature's page, not with every page (w31-routine/761).
registerEnglish(extractMessages(enCommodities));
