import type { Control } from "react-hook-form";
import { useTranslations } from "@/common/hooks/use-translations";
import { Input } from "@/common/components/ui/input";
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/common/components/ui/form";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/common/components/ui/select";
import {
  OPEN_BOOKING_METHODS,
  type OpenAccountFormData,
} from "@/common/lib/beancount/open-account-schema";

/** The select's stand-in for "no method": Radix refuses an empty value. */
const LEDGER_DEFAULT = "ledger-default";

/**
 * The optional half of an `open`, shared by the Accounts dialog and the New
 * Entry "Account" tab: the commodities the account may hold and its booking
 * method (w3-routine/669). Both start empty, so an account is unrestricted and books
 * by the ledger's default unless the reader says otherwise; the operating
 * currency is deliberately not pre-filled (w21/687).
 */
export function OpenAccountOptionFields({
  control,
  disabled,
}: {
  control: Control<OpenAccountFormData>;
  disabled?: boolean;
}) {
  const { t } = useTranslations();

  return (
    <>
      <FormField
        control={control}
        name="currencies"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("common.openAccount.currencies")}</FormLabel>
            <FormControl>
              <Input
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                {...field}
              />
            </FormControl>
            <FormDescription>
              {t("common.openAccount.currenciesHint")}
            </FormDescription>
            <FormMessage />
          </FormItem>
        )}
      />

      <FormField
        control={control}
        name="booking"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("common.openAccount.booking")}</FormLabel>
            <Select
              value={field.value || LEDGER_DEFAULT}
              onValueChange={(value) =>
                field.onChange(value === LEDGER_DEFAULT ? "" : value)
              }
              disabled={disabled}
            >
              <FormControl>
                <SelectTrigger
                  ref={field.ref}
                  onBlur={field.onBlur}
                  className="w-full pointer-coarse:h-11"
                >
                  <SelectValue />
                </SelectTrigger>
              </FormControl>
              <SelectContent>
                <SelectItem value={LEDGER_DEFAULT}>
                  {t("common.openAccount.bookingDefault")}
                </SelectItem>
                {/* Beancount's own names, written into the file as shown. */}
                {OPEN_BOOKING_METHODS.map((method) => (
                  <SelectItem key={method} value={method}>
                    {method}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FormDescription>
              {t("common.openAccount.bookingHint")}
            </FormDescription>
            <FormMessage />
          </FormItem>
        )}
      />
    </>
  );
}
