import * as z from "zod/mini";
import { retainSearchParams } from "@tanstack/react-router";
import { getCookie } from "@/common/hooks/use-cookie-storage-state/cookie";
import { offeredConversionCurrencies } from "@/common/providers/ledger-provider/conversion-currencies";
import type { ConversionOption } from "@/common/types/chart";
import type { RouterContext } from "@/common/types/router-context";
import { GetLedgerDocument, type GetLedgerQuery } from "@/graphql/definitions";

const DEFAULT_REPORT_CONVERSION = "at_cost";
/** The conversions that value amounts rather than name a unit. */
export const PRESENTATION_CONVERSIONS = new Set([
  "at_cost",
  "at_value",
  "units",
]);

function parseConversion(value: unknown): string | undefined {
  return typeof value === "string" && /^[A-Za-z0-9_'.-]{1,24}$/.test(value)
    ? value
    : undefined;
}

// The route schema checks shape. The report can check the currencies on its ledger.
export const reportConversionSearchSchema = z.pipe(
  z.object({ conversion: z.optional(z.unknown()) }),
  z.transform(({ conversion }): { conversion?: string } => {
    const parsed = parseConversion(conversion);
    return parsed === undefined ? {} : { conversion: parsed };
  }),
);

// Only report routes use this middleware, so links to other pages drop it.
export function retainReportConversion<
  Search extends { conversion?: string },
>(context: { search: Search; next: (search: Search) => Search }) {
  return retainSearchParams<Search>(["conversion"])(context);
}

export function reportConversionCookieKey(ledgerId: string): string {
  return `beancount.reportConversion.${encodeURIComponent(ledgerId)}`;
}

export function storedReportConversion(ledgerId: string): ConversionOption {
  try {
    return (
      parseConversion(getCookie(reportConversionCookieKey(ledgerId))) ??
      DEFAULT_REPORT_CONVERSION
    );
  } catch {
    return DEFAULT_REPORT_CONVERSION;
  }
}

/** Use the linked conversion when the ledger offers it, then the stored choice. */
export function resolveReportConversion(
  stored: string | undefined,
  conversionCurrencies: readonly string[],
  requested?: unknown,
): ConversionOption {
  for (const value of [requested, stored]) {
    if (
      typeof value === "string" &&
      (PRESENTATION_CONVERSIONS.has(value) ||
        conversionCurrencies.includes(value))
    ) {
      return value;
    }
  }
  return DEFAULT_REPORT_CONVERSION;
}

/** Currency choices use the layout's GetLedger read to match the selector. */
export async function loaderReportConversion(
  client: RouterContext["client"],
  ledgerId: string,
  requested: string | undefined,
  ledger?: GetLedgerQuery["getLedger"] | null,
): Promise<ConversionOption> {
  const stored = storedReportConversion(ledgerId);
  const choice = requested ?? stored;
  if (PRESENTATION_CONVERSIONS.has(choice)) return choice;

  if (ledger === undefined) {
    const result = await client
      .query({ query: GetLedgerDocument, variables: { ledgerId } })
      .catch(() => null);
    ledger = result?.data?.getLedger;
  }
  return resolveReportConversion(
    stored,
    ledger ? offeredConversionCurrencies(ledger) : [],
    requested,
  );
}
