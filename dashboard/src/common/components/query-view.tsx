import type { ReactNode } from "react";
import { useReadFailure } from "@/common/hooks/use-read-failure";
import {
  ReportErrorState,
  ReportLoadingState,
  SkeletonLoadingState,
} from "./state-components";

interface QueryViewProps<T> {
  /** Also true while `data` is on screen and read again. */
  loading: boolean;
  error?: Error | null;
  /**
   * What the query read, or nothing until it has. Content stays on screen
   * while it is read again and when that fails (`useReadFailure`), so pass
   * `data?.field` rather than a default for it.
   */
  data: T | null | undefined;
  /**
   * Custom skeleton that matches the page layout. Falls back to generic
   * spinner. Rendered inside a busy status with the skeleton hidden from
   * assistive technology.
   */
  loadingSlot?: ReactNode;
  /**
   * A function can override the message for the error shown during retry.
   * Without an override, the error maps to a localized, user-safe message.
   */
  errorMessage?: string | ((error: Error) => string | undefined);
  /** Draw the error without its own card, inside the page's. */
  errorFramed?: boolean;
  /**
   * Offered on the error state as Try Again, usually the query's `refetch`.
   * While the promise it returns is pending, the error state stays, busy
   * (w4/m50).
   */
  onRetry?: () => Promise<unknown> | void;
  /** Returns true when data is present but logically empty (e.g. empty array). */
  isEmpty?: (data: NonNullable<T>) => boolean;
  /** Rendered when isEmpty returns true. */
  emptySlot?: ReactNode;
  /** Rendered when data is non-null/undefined and not empty. */
  children: (data: NonNullable<T>) => ReactNode;
}

export function QueryView<T>({
  loading,
  error,
  data,
  loadingSlot,
  errorMessage,
  errorFramed,
  onRetry,
  isEmpty,
  emptySlot,
  children,
}: QueryViewProps<T>) {
  const empty = data == null || Boolean(isEmpty?.(data));
  const { failure, retrying, retry } = useReadFailure(
    [
      {
        data,
        loading,
        error: error ?? undefined,
        refetch: () => onRetry?.(),
      },
    ],
    { empty },
  );

  // A retry keeps its error state in place; its loading is the busy button.
  if (loading && empty && !retrying) {
    return loadingSlot ? (
      <SkeletonLoadingState>{loadingSlot}</SkeletonLoadingState>
    ) : (
      <ReportLoadingState />
    );
  }

  if (failure) {
    return (
      <ReportErrorState
        message={
          typeof errorMessage === "function"
            ? errorMessage(failure)
            : errorMessage
        }
        error={failure}
        onRetry={onRetry && retry}
        retrying={retrying}
        framed={errorFramed}
      />
    );
  }

  if (data == null || empty) {
    return emptySlot ?? null;
  }

  return <>{children(data)}</>;
}
