import { useTranslations } from "@/common/hooks/use-translations";
import { LedgerAmount } from "@/common/components/ledger-amount";
import {
  isPositiveDecimalNumber,
  negateDecimalNumber,
  parseDecimalNumber,
  sumDecimalNumbers,
} from "@/common/lib/beancount/decimal-number";
import {
  type JournalDirectiveType,
  isJournalTransaction,
} from "@/common/types/journal";
import { cn } from "@/common/lib/utils/utils";
import {
  formatDerivedDecimal,
  hasExcessIsoFractionDigits,
  roundDecimalToScale,
} from "@/common/lib/format/format-derived-decimal";
import {
  currencyMinorDigits,
  fractionDigitsOf,
} from "@/common/lib/format/format-number";
import type { ConversionOption } from "@/common/types/chart";
import {
  accountMatchesJournalSelection,
  deriveAccountUnits,
} from "@/features/journal/lib/derive-account-units";

/** One journal row: the entry, and on an account's journal what it did there. */
export type JournalTableItem = {
  directive: JournalDirectiveType;
  /** The account's change from this entry, in the page's conversion. */
  change?: Record<string, string>;
  /** Where the account stood after this entry. */
  balance?: Record<string, string>;
};

/**
 * An account's journal. Each row also says what the entry did to the account
 * and where the account then stood, as a bank register prints them, in the
 * same lines and days the Journal draws.
 */
export type JournalRegister = {
  account: string;
  /** Postings to the account's sub-accounts count as its own. */
  withChildren: boolean;
  conversion?: ConversionOption;
  recordedScales?: ReadonlyMap<string, number>;
};

const amountsOf = (amounts?: Record<string, string>) =>
  Object.entries(amounts ?? {}).map(
    ([currency, number]) => [currency, String(number)] as const,
  );

/** Whether two amount maps hold the same figures, decimal for decimal. */
function sameAmounts(
  left: Record<string, string>,
  right: Record<string, string>,
): boolean {
  const currencies = Object.keys(left);
  if (currencies.length !== Object.keys(right).length) return false;
  return currencies.every((currency) => {
    const a = parseDecimalNumber(String(left[currency]));
    const b =
      currency in right ? parseDecimalNumber(String(right[currency])) : null;
    if (a === null || b === null) return false;
    return Number(sumDecimalNumbers([a, negateDecimalNumber(b)])) === 0;
  });
}

/**
 * Below `sm`, the currency a column heading already names stays unshown on
 * each figure (still read out), and any other unit sits under its figure,
 * smaller, as the Journal's own amounts set them on a phone.
 */
function phoneCurrencyClass(currency: string, quietCurrency?: string) {
  if (quietCurrency === undefined) return undefined;
  return currency === quietCurrency
    ? "max-sm:sr-only"
    : "max-sm:block max-sm:text-xs max-sm:font-normal max-sm:text-muted-foreground";
}

function Figures({
  amounts,
  signed = false,
  quietCurrency,
  register,
}: {
  amounts: ReadonlyArray<readonly [string, string]>;
  signed?: boolean;
  quietCurrency?: string;
  register?: JournalRegister;
}) {
  return amounts.map(([currency, number]) => {
    const shown = registerAmount(number, currency, register);
    return (
      <span
        key={currency}
        className={cn(
          // On a phone a long commodity code may take a line of its own.
          "block sm:whitespace-nowrap",
          signed && isPositiveDecimalNumber(shown) && "text-chart-2",
        )}
      >
        <LedgerAmount
          number={shown}
          currency={currency}
          showPositiveSign={signed}
          currencyClassName={phoneCurrencyClass(currency, quietCurrency)}
        />
      </span>
    );
  });
}

function registerAmount(
  value: string,
  currency: string,
  register: JournalRegister | undefined,
): string {
  if (hasExcessIsoFractionDigits(value, currency)) {
    return formatDerivedDecimal(value, currency);
  }
  if (!register || register.conversion === "units") return value;
  const digits = currencyMinorDigits(currency);
  const recorded = register.recordedScales;
  if (digits === undefined || !recorded?.size) {
    return formatDerivedDecimal(value, currency, recorded);
  }
  const scale = Math.max(digits, recorded.get(currency) ?? 0);
  return fractionDigitsOf(value) > scale
    ? roundDecimalToScale(value, scale)
    : value;
}

/**
 * What the entry did to the account, signed as the Journal filtered to one
 * account writes it: money in with "+" in the money-in colour, money out with
 * "−". Where the account holds the entry in other units than the change is
 * reported in (shares bought, shown at cost), those units follow, quieter.
 */
export function RegisterChange({
  item,
  register,
  className,
  quietCurrencyOnPhone,
}: {
  item: JournalTableItem;
  register: JournalRegister;
  className?: string;
  /** The currency the column heading names on a phone. */
  quietCurrencyOnPhone?: string;
}) {
  const { t } = useTranslations();
  const change = amountsOf(item.change);
  const units = deriveAccountUnits(
    item.directive,
    register.account,
    register.withChildren,
  );
  const otherUnits =
    units && !sameAmounts(units, item.change ?? {}) ? amountsOf(units) : [];
  if (change.length === 0 && otherUnits.length === 0) return null;
  return (
    <span
      className={cn("block space-y-0.5 font-medium tabular-nums", className)}
    >
      <Figures
        amounts={change}
        signed
        quietCurrency={quietCurrencyOnPhone}
        register={register}
      />
      {otherUnits.length > 0 && (
        <span className="block text-xs font-normal text-muted-foreground">
          <span className="sr-only">{t("journal.unitsHeader")} </span>
          <Figures amounts={otherUnits} />
        </span>
      )}
    </span>
  );
}

/**
 * The currencies the entry's own postings to the account count in, in the
 * page's conversion when its change is empty: a lot held at cost in its
 * cost's currency (At Cost, and At Market Value, which values an unpriced lot
 * at cost), anything else in its units.
 */
function postedCurrencies(
  directive: JournalDirectiveType,
  register: JournalRegister,
): string[] {
  if (!isJournalTransaction(directive)) return [];
  return (directive.postings ?? [])
    .filter((posting) =>
      accountMatchesJournalSelection(
        posting.account,
        register.account,
        register.withChildren,
      ),
    )
    .map((posting) => posting.cost?.currency || posting.units?.currency)
    .filter((currency): currency is string => Boolean(currency));
}

/**
 * Where the account stood after a transaction. The ledger leaves a zero out
 * of a balance, so every currency the entry moved that the balance no longer
 * holds reads 0 there: the card paid off in full (w5/1253).
 */
function balanceAfter(item: JournalTableItem, register: JournalRegister) {
  const balance = item.balance ?? {};
  const moved = Object.keys(item.change ?? {});
  const zeroed = new Set(
    (moved.length > 0
      ? moved
      : postedCurrencies(item.directive, register)
    ).filter((currency) => !(currency in balance)),
  );
  return [
    ...amountsOf(balance),
    ...Array.from(zeroed, (currency) => [currency, "0"] as const),
  ];
}

/**
 * Where the account stood after the entry. Only a transaction moves it, so
 * any other entry leaves the place empty. `labelClassName` shows or hides the
 * word "Balance" before the figures: a phone, with no column heading in
 * sight, names it.
 */
export function RegisterBalance({
  item,
  register,
  className,
  labelClassName = "sr-only",
  quietCurrencyOnPhone,
}: {
  item: JournalTableItem;
  register: JournalRegister;
  className?: string;
  labelClassName?: string;
  /** The currency the column heading names on a phone. */
  quietCurrencyOnPhone?: string;
}) {
  const { t } = useTranslations();
  if (!isJournalTransaction(item.directive)) return null;
  const balance = balanceAfter(item, register);
  if (balance.length === 0) return null;
  return (
    // The word beside the figure it names, and further units beneath.
    <span
      className={cn(
        "flex flex-wrap items-baseline justify-end gap-x-1 tabular-nums",
        className,
      )}
    >
      <span className={labelClassName}>{t("journal.balanceHeader")} </span>
      <span className="space-y-0.5">
        <Figures
          amounts={balance}
          quietCurrency={quietCurrencyOnPhone}
          register={register}
        />
      </span>
    </span>
  );
}
