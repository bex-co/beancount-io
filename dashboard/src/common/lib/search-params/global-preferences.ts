import { z } from "zod";
import { SUPPORTED_LANGUAGES } from "@/i18n/config";

export const globalPreferencesSearchSchema = z.object({
  lang: z.enum(SUPPORTED_LANGUAGES).optional().catch(undefined),
  theme: z.enum(["light", "dark", "system"]).optional().catch(undefined),
});

export type GlobalPreferencesSearch = z.infer<
  typeof globalPreferencesSearchSchema
>;
