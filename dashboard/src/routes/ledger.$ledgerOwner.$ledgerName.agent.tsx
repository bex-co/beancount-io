import { createFileRoute } from "@tanstack/react-router";
import * as z from "zod/mini";
import AgentPage from "@/features/ai-agent/pages/agent";
import { createLedgerHead } from "@/common/lib/seo/ledger-head";
import { searchString } from "@/common/lib/search-params/tolerant";

const searchSchema = z.object({
  // `?q=2016` arrives as a number; read it back as text (w5/1293).
  q: searchString(),
});

export const Route = createFileRoute("/ledger/$ledgerOwner/$ledgerName/agent")({
  component: AgentPage,
  validateSearch: searchSchema,
  head: (args) =>
    createLedgerHead(args, "ledgerAsk", {
      noIndex: Boolean(args.match.search.q),
    }),
});
