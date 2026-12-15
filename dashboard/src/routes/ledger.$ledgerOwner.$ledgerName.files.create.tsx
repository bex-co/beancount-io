import { createFileRoute, redirect } from "@tanstack/react-router";
import * as z from "zod/mini";
import { searchString } from "@/common/lib/search-params/tolerant";
import { legacyFilesRedirectHref } from "@/common/lib/router/files-workspace-path";

/**
 * Backward compatibility route for old query-based create file URLs
 * Redirects to new GitHub-style path-based URLs
 *
 * Old format: /files/create?dirPath=accounts
 * New format: /files/new/main/accounts
 */

// Define search schema for backward compatibility
const searchSchema = z.object({
  dirPath: searchString(),
});

export const Route = createFileRoute(
  "/ledger/$ledgerOwner/$ledgerName/files/create",
)({
  validateSearch: searchSchema,
  beforeLoad: ({ params, search, location, buildLocation }) => {
    const { ledgerOwner, ledgerName } = params;
    const target = buildLocation({
      to: "/ledger/$ledgerOwner/$ledgerName/files/new/$branch/$",
      params: {
        ledgerOwner,
        ledgerName,
        branch: "main",
        _splat: search.dirPath ?? "",
      },
      search: {},
    });
    throw redirect({
      href: legacyFilesRedirectHref(target.publicHref, location.searchStr),
    });
  },
});
