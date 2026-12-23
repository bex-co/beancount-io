import { useCallback, useEffect, useState } from "react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { setCookie } from "@/common/hooks/use-cookie-storage-state/cookie";
import { keepStatementBranchKey } from "@/common/lib/statement-branch-key";
import type { ConversionOption } from "@/common/types/chart";
import {
  reportConversionCookieKey,
  resolveReportConversion,
  storedReportConversion,
} from "../lib/report-conversion";

const COOKIE_OPTIONS = { expires: 365, path: "/", sameSite: "lax" } as const;

type ReportRoute =
  | "/ledger/$ledgerOwner/$ledgerName/account/$accountName"
  | "/ledger/$ledgerOwner/$ledgerName/balance-sheet"
  | "/ledger/$ledgerOwner/$ledgerName/cash-flow"
  | "/ledger/$ledgerOwner/$ledgerName/income-statement"
  | "/ledger/$ledgerOwner/$ledgerName/trial-balance";

/** Share the current report's conversion and remember selections per ledger. */
export function useReportConversion(
  from: ReportRoute,
  ledgerId: string,
  conversionCurrencies: readonly string[],
): [ConversionOption, (value: ConversionOption) => void] {
  const { conversion: requested } = useSearch({ from });
  const navigate = useNavigate({ from });
  const [pending, setPending] = useState<{
    ledgerId: string;
    value: ConversionOption;
  }>();
  const choice = pending?.ledgerId === ledgerId ? pending : undefined;
  const settled = resolveReportConversion(
    storedReportConversion(ledgerId),
    conversionCurrencies,
    requested,
  );
  const conversion = choice?.value ?? settled;

  const replaceConversion = useCallback(
    (value: ConversionOption) =>
      navigate({
        to: ".",
        search: (previous) => ({ ...previous, conversion: value }),
        replace: true,
        // A statement's branch choices stay with the entry it replaces.
        state: keepStatementBranchKey,
        resetScroll: false,
      }),
    [navigate],
  );

  // Spell out the effective conversion so the link also works for a reader
  // whose saved choice differs. An invalid link resolves like a bare one.
  useEffect(() => {
    if (!choice && requested !== settled) void replaceConversion(settled);
  }, [choice, requested, settled, replaceConversion]);

  const setConversion = useCallback(
    (value: ConversionOption) => {
      if (value === conversion) return;
      const selection = { ledgerId, value };
      setPending(selection);
      try {
        setCookie(reportConversionCookieKey(ledgerId), value, COOKIE_OPTIONS);
      } catch (error) {
        console.warn("Failed to persist the report conversion:", error);
      }
      const finish = () => {
        setPending((current) => (current === selection ? undefined : current));
      };
      void Promise.resolve(replaceConversion(value)).then(finish, finish);
    },
    [conversion, ledgerId, replaceConversion],
  );

  return [conversion, setConversion];
}
