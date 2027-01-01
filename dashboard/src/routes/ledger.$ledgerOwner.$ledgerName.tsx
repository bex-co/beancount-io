import {
  createFileRoute,
  notFound,
  redirect,
  retainSearchParams,
} from "@tanstack/react-router";
import { LedgerLayout } from "@/common/components/ledger-layout";
import { LedgerRouteError } from "@/common/components/ledger-layout/ledger-route-error";
import NotFoundPage from "@/common/root-route/not-found-page";
import { rethrowEntityRouteError } from "@/common/lib/errors/entity-route-error";
import { ledgerFilterSearchSchema } from "@/common/lib/ledger-search-params";
import type { RouterContext } from "@/common/types/router-context";
import { GetLedgerDocument } from "@/graphql/definitions";
import {
  LEDGER_OWNER_PATTERN,
  canonicalLedgerSlug,
} from "@/common/lib/beancount/ledger-name";

/** The same URL (still encoded) with the owner and name segments replaced. */
function ledgerHref(href: string, owner: string, name: string): string {
  const suffixAt = href.search(/[?#]/);
  const path = suffixAt === -1 ? href : href.slice(0, suffixAt);
  const suffix = suffixAt === -1 ? "" : href.slice(suffixAt);
  const [, root, , , ...rest] = path.split("/");
  return (
    [
      "",
      root,
      encodeURIComponent(owner),
      encodeURIComponent(name),
      ...rest,
    ].join("/") + suffix
  );
}

export const Route = createFileRoute("/ledger/$ledgerOwner/$ledgerName")({
  component: LedgerLayout,
  errorComponent: LedgerRouteError,
  // Keep a missing ledger on this match through child route loads and
  // hydration, which can clear the root's global not-found flag.
  notFoundComponent: NotFoundPage,
  // Here and not on the page: the server's title would outlive the page when
  // it goes on by itself.
  head: ({ match }: { match: { status: string; context: RouterContext } }) =>
    match.status === "error"
      ? {
          meta: [
            { title: match.context.localization.i18n.t("seo.error.title") },
          ],
        }
      : {},
  validateSearch: (search) => ledgerFilterSearchSchema.parse(search),
  search: {
    // Keep account/filter/time across same-ledger report navigation (Related
    // Pages, sidebar). Explicit clears set the keys to undefined so retention
    // does not restore them. Ledger switches clear these in the switcher.
    middlewares: [retainSearchParams(["account", "filter", "time"])],
  },
  loader: async ({ params, context, location }) => {
    // Retyped and pasted links (`Example`, `example.git`) mean a real ledger:
    // send them to its URL. A name no ledger can have is simply not found,
    // never the "unexpected error" a refused read would otherwise become.
    const slug = canonicalLedgerSlug(params.ledgerName);
    if (!slug || !LEDGER_OWNER_PATTERN.test(params.ledgerOwner)) {
      throw notFound();
    }
    if (slug !== params.ledgerName) {
      throw redirect({
        href: ledgerHref(location.href, params.ledgerOwner, slug),
        statusCode: 301,
      });
    }
    const ledgerId = `${params.ledgerOwner}/${params.ledgerName}`;
    // Only the ledger itself gates the route: its failure (not found,
    // private) surfaces as the route error. Sidebar counts belong to the
    // panels that show them — DirectiveUsageIndicator owns its directive
    // count and renders nothing until the real number exists — so they never
    // delay primary content and never flash a false zero.
    //
    // Known access denials become a router redirect or notFound *before* the
    // SSR boundary: Seroval's ShallowErrorPlugin keeps only Error.message,
    // stripping Apollo's CombinedGraphQLErrors brand so the errorComponent
    // cannot classify UNAUTHENTICATED vs FORBIDDEN after hydration.
    let fullName: string | undefined;
    try {
      const { data } = await context.client.query({
        query: GetLedgerDocument,
        variables: { ledgerId },
      });
      fullName = data?.getLedger?.fullName;
    } catch (error) {
      rethrowEntityRouteError(error, location);
      // A page with a draft stays. Its layout reads the ledger again, and says
      // when that fails too: its last message may have closed.
      void context.client
        .refetchQueries({ include: [GetLedgerDocument] })
        .catch(() => undefined);
    }
    // Owners match case-insensitively; one spelling is the ledger's address.
    const owner = fullName?.split("/")[0];
    if (
      owner &&
      owner !== params.ledgerOwner &&
      owner.toLowerCase() === params.ledgerOwner.toLowerCase()
    ) {
      throw redirect({
        href: ledgerHref(location.href, owner, params.ledgerName),
        statusCode: 301,
      });
    }
  },
});
