import { createFileRoute } from "@tanstack/react-router";
import { createNoIndexHead } from "@/common/lib/seo/seo-helpers";
import { ConsentRequestFailed } from "@/features/oauth/components/consent-request-failed";

export const Route = createFileRoute("/oauth/request-failed")({
  component: ConsentRequestFailed,
  head: createNoIndexHead,
  headers: () => ({ "cache-control": "no-store" }),
});
