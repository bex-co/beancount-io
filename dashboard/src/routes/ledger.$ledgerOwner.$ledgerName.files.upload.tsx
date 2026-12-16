import { createFileRoute, redirect } from "@tanstack/react-router";
import * as z from "zod/mini";
import { searchString } from "@/common/lib/search-params/tolerant";
import { legacyFilesRedirectHref } from "@/common/lib/router/files-workspace-path";

/**
 * Backward compatibility route for old query-based upload files URLs
 * Redirects to new GitHub-style path-based URLs
 *
 * Old format: /files/upload?dirPath=accounts
 * New format: /files/upload/main/accounts
 */

// Define search schema for backward compatibility
const searchSchema = z.object({
  dirPath: searchString(),
});

export const Route = createFileRoute(
  "/ledger/$ledgerOwner/$ledgerName/files/upload",
)({
  validateSearch: searchSchema,
  beforeLoad: ({ params, search, location, buildLocation }) => {
    // Don't redirect if already on the new format (child route with branch)
    // New format: /ledger/owner/name/files/upload/main/path
    // Pattern check: path contains /upload/ followed by more segments (branch)
    // Case-insensitive, as the router's own matching is (#345): an
    // uppercase canonical URL keeps its branch instead of redirecting.
    const uploadAt = location.pathname.toLowerCase().indexOf("/files/upload/");
    const pathAfterUpload =
      uploadAt === -1
        ? undefined
        : location.pathname.slice(uploadAt + "/files/upload/".length);
    if (pathAfterUpload && pathAfterUpload.length > 0) {
      return; // Already on new format, let child route handle it
    }

    const { ledgerOwner, ledgerName } = params;
    const target = buildLocation({
      to: "/ledger/$ledgerOwner/$ledgerName/files/upload/$branch/$",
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
