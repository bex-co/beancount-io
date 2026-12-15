import { createFileRoute, redirect } from "@tanstack/react-router";
import * as z from "zod/mini";
import { searchString } from "@/common/lib/search-params/tolerant";
import { globalPreferencesSearchSchema } from "@/common/lib/search-params/global-preferences";

const searchSchema = z.object({
  q: searchString(),
  ...globalPreferencesSearchSchema.shape,
});

/**
 * `/ask` is an old address for Ask AI, still used by the quick-ask box and
 * by `?q=` deep links. It lands on `/agent` with the question and preferences.
 */
export const Route = createFileRoute("/ledger/$ledgerOwner/$ledgerName/ask")({
  beforeLoad: ({ params, search }) => {
    throw redirect({
      to: "/ledger/$ledgerOwner/$ledgerName/agent",
      params,
      search: {
        ...(search.q && { q: search.q }),
        ...(search.lang && { lang: search.lang }),
        ...(search.theme && { theme: search.theme }),
      },
      replace: true,
    });
  },
  validateSearch: searchSchema,
});
