import { createFileRoute } from "@tanstack/react-router";
import { handleConsentRequesterGet } from "@/features/oauth/funcs/consent-requester";

export const Route = createFileRoute("/oauth/identity-consent_/requester")({
  server: {
    handlers: {
      GET: handleConsentRequesterGet,
    },
  },
});
