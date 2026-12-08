import { lazyRouteComponent as tanstackLazyRouteComponent } from "@tanstack/react-router";
import {
  isChunkLoadError,
  isLocallyHandledChunkError,
  reloadOnceForStaleChunk,
} from "@/common/lib/errors/chunk-load-error";
import { RouteChunkError } from "@/common/root-route/route-chunk-error";

/** Keep TanStack's preloading, with one shared reload policy for build assets. */
export const lazyRouteComponent: typeof tanstackLazyRouteComponent = (
  importer,
  exportName,
) =>
  tanstackLazyRouteComponent(async () => {
    try {
      return await importer();
    } catch (error) {
      if (!isChunkLoadError(error)) throw error;
      // An initial route chunk can fail before the root Vite listener mounts.
      // Use the same guard as that listener for online deploy recovery.
      if (!isLocallyHandledChunkError(error)) reloadOnceForStaleChunk();
      // Return a component for the requested export to keep the route layout.
      return { [exportName ?? "default"]: RouteChunkError } as Awaited<
        ReturnType<typeof importer>
      >;
    }
  }, exportName);
