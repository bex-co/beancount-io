import type { BeancountError, FileMap } from "@rustledger/wasm";
import { config } from "@/config";
import type { ManagedPriceSource } from "@/foundation/managed-prices";
import { parseManagedPriceUrl } from "@/foundation/managed-prices/managed-price-policy";
import {
  extractIncludeDeclarations,
  isUrlIncludeTarget,
  resolveIncludeTarget,
} from "./file-map-loader";

const READ_FAILURE = "failed to read included file ";
const UNAVAILABLE =
  "managed price source is unavailable; no validated price feed could be fetched yet";

/** The parse's words: its worker cannot see the feed cache, so no cause. */
const unavailableMessage = (target: string) =>
  `include "${target}": ${UNAVAILABLE} (see the ledger's managed price status)`;

/**
 * An allowed managed price URL is missing only when no validated revision
 * exists yet: the loader overlays every source that has one (ADR 015 section
 * 10). Any other URL is not something the service will ever fetch.
 */
function urlIncludeMessage(target: string, origins: readonly string[]): string {
  const decision = parseManagedPriceUrl(target, origins);
  return decision.allowed
    ? unavailableMessage(target)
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
  // One file can hold hundreds of includes, each with an error.
  const urlIncludes = new Map<string, Array<{ target: string; key: string }>>();
  const urlIncludesOf = (file: string) => {
    let found = urlIncludes.get(file);
    if (!found) {
      found = extractIncludeDeclarations(files[file] ?? "")
        .filter(({ target }) => isUrlIncludeTarget(target))
        .map(({ target }) => ({
          target,
          key: resolveIncludeTarget(file, target),
        }));
      urlIncludes.set(file, found);
    }
    return found;
  };
  return errors.map((error) => {
    const { file, message } = error;
    if (!file || !message.startsWith(READ_FAILURE)) return error;
    const missing = message.slice(READ_FAILURE.length);
    const include = urlIncludesOf(file).find(({ key }) =>
      missing.startsWith(`${key}: `),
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

/**
 * A load's errors with the cause of each managed price include that has no
 * prices, from the source records the load resolved beside them: a refused
 * write has no status to look it up in. A name the price server does not know,
 * or a source past the limit, is not an outage, and does not read as one. A source nobody has asked for
 * yet (a visitor's load) has no cause, and keeps the parse's words.
 */
export function withManagedPriceCauses(
  errors: BeancountError[],
  sources: readonly ManagedPriceSource[],
): BeancountError[] {
  const at = (file: string | null | undefined, message: string) =>
    `${file}\0${message}`;
  const causes = new Map<string, string>();
  for (const { error, refused, includedFrom } of sources) {
    if (error === null) continue;
    for (const { file, target } of includedFrom) {
      causes.set(
        at(file, unavailableMessage(target)),
        `include "${target}": ${refused ? error : `${UNAVAILABLE}: ${error}`}`,
      );
    }
  }
  if (causes.size === 0) return errors;
  return errors.map((error) => {
    const message = causes.get(at(error.file, error.message));
    return message === undefined ? error : { ...error, message };
  });
}
