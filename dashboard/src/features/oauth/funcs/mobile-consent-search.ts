import * as z from "zod/mini";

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
  uid: z.string().check(z.minLength(1)),
  scope: z.string().check(z.minLength(1), z.maxLength(512)),
  screen_hint: z.catch(
    z.optional(z.enum(["signup", "select_account"])),
    undefined,
  ),
});

export type MobileConsentSearch = z.infer<typeof mobileConsentSearchSchema>;
