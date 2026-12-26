import type { BeancountError, FileMap } from "@rustledger/wasm";
import { config } from "@/config";
import { parseManagedPriceUrl } from "@/foundation/managed-prices/managed-price-policy";
import {
  extractIncludeDeclarations,
  isUrlIncludeTarget,
  resolveIncludeTarget,
} from "./file-map-loader";

const READ_FAILURE = "failed to read included file ";

/**
 * An allowed managed price URL is missing only when no validated revision
 * exists yet: the loader overlays every source that has one (ADR 015 section
 * 10). Any other URL is not something the service will ever fetch.
 */
function urlIncludeMessage(target: string, origins: readonly string[]): string {
  const decision = parseManagedPriceUrl(target, origins);
  return decision.allowed
    ? `include "${target}": managed price source is unavailable; no validated price feed could be fetched yet (see the ledger's managed price status)`
    : `include "${target}": not an allowed managed price source (${decision.detail}); include targets must be paths inside the ledger repository or an allowed managed price URL`;
}

/**
 * The engine looks a URL include up as a repository path, so a price feed
 * that is down reads as a missing file `https:/host/…`, a path the user never
 * wrote. Such an error quotes the URL as written and says why it is missing.
 */
export function reportUrlIncludes(
  errors: BeancountError[],
  files: FileMap,
  origins: readonly string[] = config.managedPrices.origins,
): BeancountError[] {
  return errors.map((error) => {
    const { file, message } = error;
    if (!file || !message.startsWith(READ_FAILURE)) return error;
    const missing = message.slice(READ_FAILURE.length);
    const include = extractIncludeDeclarations(files[file] ?? "").find(
      ({ target }) =>
        isUrlIncludeTarget(target) &&
        missing.startsWith(`${resolveIncludeTarget(file, target)}: `),
    );
    return include === undefined
      ? error
      : {
          ...error,
          message: urlIncludeMessage(include.target, origins),
          hint: null,
        };
  });
}
