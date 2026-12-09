import { createFileRoute, redirect } from "@tanstack/react-router";
import { z } from "zod";
import { searchString } from "@/common/lib/search-params/tolerant";
import { SUPPORTED_LANGUAGES } from "@/i18n/config";

const searchSchema = z.object({
  q: searchString(),
  lang: z.enum(SUPPORTED_LANGUAGES).optional().catch(undefined),
});

/**
 * `/ask` is an old address for Ask AI, still used by the quick-ask box and
 * by `?q=` deep links. It lands on `/agent` with the question and language.
 */
export const Route = createFileRoute("/ledger/$ledgerOwner/$ledgerName/ask")({
  beforeLoad: ({ params, search }) => {
    throw redirect({
      to: "/ledger/$ledgerOwner/$ledgerName/agent",
      params,
      search: {
        ...(search.q && { q: search.q }),
        ...(search.lang && { lang: search.lang }),
      },
      replace: true,
    });
  },
  validateSearch: searchSchema,
});
