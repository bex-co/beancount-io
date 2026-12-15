import * as z from "zod/mini";
import { SUPPORTED_LANGUAGES } from "@/i18n/config";

export const globalPreferencesSearchSchema = z.object({
  lang: z.catch(z.optional(z.enum(SUPPORTED_LANGUAGES)), undefined),
  theme: z.catch(z.optional(z.enum(["light", "dark", "system"])), undefined),
});

export type GlobalPreferencesSearch = z.infer<
  typeof globalPreferencesSearchSchema
>;
