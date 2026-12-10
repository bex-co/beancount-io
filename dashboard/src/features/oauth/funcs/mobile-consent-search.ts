import { z } from "zod";

/**
 * Search params the authorization server puts on `/oauth/mobile-consent`.
 *
 * `screen_hint` is set when the app's Sign Up button started the flow, or
 * (`select_account`) on the app's first Sign In after it signed out. The
 * server forwards no other value, so an unexpected one here can only be
 * hand-typed; treat it as absent rather than failing the page.
 */
export const mobileConsentSearchSchema = z.object({
  // ConsentRequest checks the UID format and renders the recovery page.
  uid: z.string().min(1),
  scope: z.string().min(1).max(512),
  screen_hint: z.enum(["signup", "select_account"]).optional().catch(undefined),
});

export type MobileConsentSearch = z.infer<typeof mobileConsentSearchSchema>;
