import { ClientOnly } from "@tanstack/react-router";
import { ConversionSelect } from "@/common/components/conversion-select";
import { isUnsupportedConversionError } from "@/common/lib/errors/error-message";
import type { ConversionOption } from "@/common/types/chart";

/**
 * The way back from a report the server refused for its conversion
 * (w3-routine/688), where the page's own conversion selector is out of
 * reach: the account page's error view replaces it, and a statement page's
 * toolbar hides with its charts (w5/1233). Sending the same read again is
 * refused again, and the choice is saved for every report page of the
 * ledger, so without this the reader could leave only by clearing a cookie. The error view offers the
 * selector in place of Try Again, still showing the refused choice, so At
 * Cost or any other conversion is one pick away. Renders nothing for any
 * other failure.
 */
export function RefusedConversionAction({
  failure,
  value,
  onValueChange,
  currencies,
}: {
  failure: unknown;
  value: ConversionOption;
  onValueChange: (value: ConversionOption) => void;
  /** The currencies the page's own selector offers. */
  currencies: readonly string[];
}) {
  if (!isUnsupportedConversionError(failure)) return null;
  return (
    <ClientOnly fallback={<div className="h-8" aria-hidden="true" />}>
      <div className="flex justify-center">
        <ConversionSelect
          value={value}
          onValueChange={onValueChange}
          currencies={currencies}
        />
      </div>
    </ClientOnly>
  );
}
