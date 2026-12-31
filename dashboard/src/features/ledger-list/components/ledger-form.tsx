import { useReactiveVar } from "@apollo/client/react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { Button } from "@/common/components/ui/button";
import { Input } from "@/common/components/ui/input";
import { Switch } from "@/common/components/ui/switch";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  FormDescription,
} from "@/common/components/ui/form";
import { AlertTriangle, BookOpen, Files } from "lucide-react";
import {
  LedgerTemplate,
  type CreateLedgerMutationVariables,
  type UpdateLedgerMutationVariables,
} from "@/graphql/definitions";
import { useTranslations } from "@/common/hooks/use-translations";
import { usePendingSubmit } from "@/common/hooks/use-pending-submit";
import { useReportDirty } from "@/common/hooks/use-report-dirty";
import { useMemo, useEffect, useRef, useState } from "react";
import { LimitIndicator } from "@/common/components/limit-indicator";
import { useUserLimits } from "@/common/hooks/use-user-limits";
import { useAllLedgers } from "@/common/hooks/use-all-ledgers";
import {
  LEDGER_DESCRIPTION_MAX,
  isLedgerDescriptionChanged,
  isLedgerNameChanged,
  ledgerDescriptionLength,
  ledgerNameIssue,
  slugifyLedgerName,
} from "@/common/lib/beancount/ledger-name";
import { MakePublicDialog } from "@/common/components/make-public-dialog";
import { LengthCounter } from "@/common/components/length-counter";
import { cn } from "@/common/lib/utils/utils";
import { Combobox } from "@/common/components/ui/combobox";
import type { CreateLedgerFormValues } from "../hooks/use-create-ledger";
import {
  LEDGER_CURRENCIES,
  SERVER_DEFAULT_CURRENCY,
  browserLocales,
  currencyToSend,
  defaultLedgerCurrency,
  isLedgerCurrency,
} from "../lib/ledger-currency";
import { creationKey, unsettledCreations } from "../lib/unsettled-creations";

/**
 * Generate a default ledger name that doesn't conflict with existing ledgers.
 * Starts with "my-book" and increments to "my-book-1", "my-book-2", etc. if needed.
 */
function generateDefaultLedgerName(existingNames: string[]): string {
  const baseName = "my-book";

  // Check if base name is available
  if (!existingNames.includes(baseName)) {
    return baseName;
  }

  // Find the next available number
  let counter = 1;
  while (existingNames.includes(`${baseName}-${counter}`)) {
    counter++;
  }

  return `${baseName}-${counter}`;
}

const createLedgerFormSchema = (t: (key: string) => string) =>
  z
    .object({
      name: z
        .string()
        .min(1, t("page.dashboard.nameRequired"))
        // Spaces and punctuation are allowed as typed; the slug the server
        // gets is what it judges (w2/130).
        .refine(
          (val) => ledgerNameIssue(val) !== "tooLong",
          t("page.dashboard.nameMaxLength"),
        )
        .refine((val) => {
          const issue = ledgerNameIssue(val);
          return issue !== "empty" && issue !== "noLetterOrDigit";
        }, t("page.dashboard.nameInvalid")),
      description: z
        .string()
        .refine(
          (val) => ledgerDescriptionLength(val) <= LEDGER_DESCRIPTION_MAX,
          t("page.dashboard.descriptionMaxLength"),
        )
        .optional(),
      private: z.boolean().optional(),
      template: z.enum([LedgerTemplate.Starter, LedgerTemplate.Sample]),
      currency: z.string(),
    })
    // Only a Starter shows and sends the currency (w3-routine/m62).
    .refine(
      (values) =>
        values.template !== LedgerTemplate.Starter ||
        isLedgerCurrency(values.currency),
      {
        message: t("page.dashboard.ledgerCurrencyInvalid"),
        path: ["currency"],
      },
    );

/** The fields that editing a ledger changes. The server keeps the others. */
export type LedgerChanges = Omit<UpdateLedgerMutationVariables, "ledgerId">;

/**
 * What Save changes in a ledger. The list that the form was opened from may
 * be old, so a field the user left alone is not sent: it could make a ledger
 * public again that someone else has made private (w31-routine/702).
 */
function changedFields(
  typed: { name: string; description?: string; private?: boolean },
  saved: { name: string; description: string; private: boolean },
): LedgerChanges {
  const description = typed.description ?? "";
  return {
    ...(isLedgerNameChanged(typed.name, saved.name) && {
      name: slugifyLedgerName(typed.name),
    }),
    ...(isLedgerDescriptionChanged(description, saved.description) && {
      description: description.trim(),
    }),
    ...(typed.private !== saved.private && { private: typed.private }),
  };
}

/** Resolves `true` once the ledger is saved; anything else is a failure. */
type Submit<T> = (data: T) => boolean | void | Promise<boolean | void>;

type LedgerFormProps = (
  | { initialData?: undefined; onSubmit: Submit<CreateLedgerFormValues> }
  | {
      /** The ledger to edit, as it was last read. */
      initialData: Partial<CreateLedgerMutationVariables>;
      onSubmit: Submit<LedgerChanges>;
    }
) & {
  isLoading?: boolean;
  onCancel?: () => void;
  hideLimitIndicator?: boolean;
  /** Whether the form holds input the reader typed (w2/134). */
  onDirtyChange?: (dirty: boolean) => void;
  /** Whether a save is in flight, for the dialog to hold its dismissal. */
  onPendingChange?: (pending: boolean) => void;
};

/**
 * Ledger form component for creating and editing ledgers
 * Uses react-hook-form with zod validation
 */
export function LedgerForm({
  initialData,
  onSubmit,
  isLoading = false,
  onCancel,
  hideLimitIndicator = false,
  onDirtyChange,
  onPendingChange,
}: LedgerFormProps) {
  const { t, i18n } = useTranslations();
  const { limits, tier, isAtLedgerLimit, defaultCurrency } = useUserLimits();

  const ledgerFormSchema = useMemo(() => createLedgerFormSchema(t), [t]);
  type LedgerFormData = z.infer<typeof ledgerFormSchema>;

  const isCreate = !initialData;

  // Fetch existing ledgers to generate default name (only for create mode)
  const {
    data: ledgersData,
    loading: ledgersLoading,
    error: ledgersError,
  } = useAllLedgers({
    skip: !isCreate, // Only fetch when creating a new ledger
  });

  const savedName = initialData?.name || "";
  const savedDescription = initialData?.description || "";
  const savedPrivate = initialData?.private ?? true;
  const saved = useMemo(
    () => ({
      name: savedName,
      description: savedDescription,
      private: savedPrivate,
    }),
    [savedName, savedDescription, savedPrivate],
  );
  const form = useForm<LedgerFormData>({
    resolver: zodResolver(ledgerFormSchema),
    defaultValues: {
      ...saved,
      template: initialData?.template ?? LedgerTemplate.Starter,
      currency: SERVER_DEFAULT_CURRENCY,
    },
  });

  // The ledger was read again while it is edited: a field the user has not
  // changed takes the new value, as in Ledger Settings (w31-routine/698).
  const shown = useRef(saved);
  useEffect(() => {
    if (shown.current === saved) return;
    const typed = form.getValues();
    const changes = changedFields(typed, shown.current);
    shown.current = saved;
    for (const field of ["name", "description", "private"] as const) {
      form.resetField(field, { defaultValue: saved[field], keepError: true });
      if (field in changes)
        form.setValue(field, typed[field], { shouldDirty: true });
    }
  }, [saved, form]);

  // Prefill the currency once the profile is known (w3-routine/m62): the saved
  // preference, else the browser region's currency, else USD. Browser locales
  // are read after mount, so server and client render the same first frame;
  // a currency the customer picked is never replaced.
  // A prefill is the form's default, not input: it alone never asks before
  // the dialog closes (w2/134).
  useEffect(() => {
    if (!isCreate || form.getFieldState("currency").isDirty) return;
    form.resetField("currency", {
      defaultValue: defaultLedgerCurrency({
        saved: defaultCurrency,
        locales: browserLocales(),
      }),
    });
  }, [isCreate, defaultCurrency, form]);

  const currencyOptions = useMemo(() => {
    let names: Intl.DisplayNames | undefined;
    try {
      names = new Intl.DisplayNames([i18n.language], { type: "currency" });
    } catch {
      // A language Intl cannot name currencies in: show the codes alone.
    }
    return LEDGER_CURRENCIES.map((code) => {
      const name = names?.of(code);
      return {
        value: code,
        label: name && name !== code ? `${code} — ${name}` : code,
      };
    });
  }, [i18n.language]);

  // Populate default ledger name when creating a new ledger
  useEffect(() => {
    if (
      isCreate &&
      !ledgersLoading &&
      !ledgersError &&
      ledgersData?.listLedgers
    ) {
      // Only set default if the user hasn't entered anything yet, nor cleared
      // the default to type another: the list can be read again meanwhile.
      if (!form.getValues("name") && !form.getFieldState("name").isDirty) {
        const existingNames = ledgersData.listLedgers.map(
          (ledger: { name: string }) => ledger.name,
        );
        const defaultName = generateDefaultLedgerName(existingNames);
        form.resetField("name", { defaultValue: defaultName });
      }
    }
  }, [isCreate, ledgersData, ledgersLoading, ledgersError, form]);

  // Watch fields for dynamic UI updates
  const isPrivate = form.watch("private");
  const template = form.watch("template");
  const ledgerName = form.watch("name");
  const descriptionLength = ledgerDescriptionLength(
    form.watch("description") ?? "",
  );

  // Calculate slugified name for preview
  const slugifiedName = useMemo(() => {
    if (!ledgerName || ledgerName.trim() === "") {
      return "";
    }
    return slugifyLedgerName(ledgerName);
  }, [ledgerName]);

  // Show preview if the slugified name differs from input
  const showSlugPreview = useMemo(() => {
    return ledgerName && slugifiedName && ledgerName !== slugifiedName;
  }, [ledgerName, slugifiedName]);

  const toSubmitData = (data: LedgerFormData): CreateLedgerFormValues => {
    const base = {
      // Slugify the name before sending to API to match backend validation
      name: slugifyLedgerName(data.name),
      description: data.description || undefined,
      private: data.private,
    };
    const currency = currencyToSend(data);
    return currency
      ? { ...base, currency }
      : {
          ...base,
          ...(data.template !== LedgerTemplate.Starter
            ? { template: data.template }
            : {}),
        };
  };
  const unchanged =
    !isCreate && Object.keys(changedFields(form.watch(), saved)).length === 0;

  // Creating the same ledger again opens the one an unconfirmed attempt made
  // (w23-routine/568), so a limit which that one reached does not stop it.
  const isRepeat = useReactiveVar(unsettledCreations).has(
    creationKey(toSubmitData(form.watch())),
  );
  const limitReached = isCreate && isAtLedgerLimit && !isRepeat;

  // Set while the user is asked whether to make the ledger public.
  const [answer, setAnswer] = useState<(makePublic: boolean) => void>();
  const askToMakePublic = () =>
    new Promise<boolean>((resolve) => setAnswer(() => resolve));
  const saveButton = useRef<HTMLButtonElement>(null);

  // One save at a time: a second Enter or click sends nothing, and the
  // fields lock until it settles (w2/134).
  const { submit, pending } = usePendingSubmit(
    form,
    async (data) => {
      if (!initialData) return onSubmit(toSubmitData(data));
      const changes = changedFields(data, saved);
      if (Object.keys(changes).length === 0) return false;
      if (changes.private === false && !(await askToMakePublic())) return false;
      return onSubmit(changes);
    },
    onPendingChange,
  );
  const locked = isLoading || pending;
  // Read during render: react-hook-form tracks only what a render reads.
  useReportDirty(form.formState.isDirty, onDirtyChange);

  return (
    <>
      <Form {...form}>
        <form onSubmit={submit} className="space-y-6">
          {limits &&
          isCreate &&
          !hideLimitIndicator &&
          (limitReached || !isAtLedgerLimit) ? (
            <LimitIndicator
              used={limits.ledgersUsed}
              max={limits.ledgersMax}
              limitType="ledgers"
              tier={tier}
              variant="alert"
            />
          ) : null}
          <FormField
            control={form.control}
            name="name"
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-foreground">
                  {t("page.dashboard.ledgerName")}
                </FormLabel>
                <FormControl>
                  <Input
                    placeholder={t("page.dashboard.enterLedgerName")}
                    {...field}
                    disabled={locked}
                    className="transition-colors duration-200"
                    data-testid="ledger-name-input"
                  />
                </FormControl>
                {showSlugPreview && (
                  <FormDescription className="text-muted-foreground text-sm">
                    {t("page.dashboard.repositoryName")}:{" "}
                    <code className="text-xs bg-muted px-1.5 py-0.5 rounded">
                      {slugifiedName}
                    </code>
                  </FormDescription>
                )}
                <FormMessage className="text-destructive" />
              </FormItem>
            )}
          />

          {isCreate ? (
            <FormField
              control={form.control}
              name="template"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="text-foreground">
                    {t("page.dashboard.ledgerTemplate")}
                  </FormLabel>
                  <FormControl>
                    <div
                      className="grid gap-3 sm:grid-cols-2"
                      role="radiogroup"
                      aria-label={t("page.dashboard.ledgerTemplate")}
                    >
                      {[
                        {
                          value: LedgerTemplate.Starter,
                          title: t("page.dashboard.starterTemplate"),
                          description: t(
                            "page.dashboard.starterTemplateDescription",
                          ),
                          Icon: BookOpen,
                        },
                        {
                          value: LedgerTemplate.Sample,
                          title: t("page.dashboard.sampleTemplate"),
                          description: t(
                            "page.dashboard.sampleTemplateDescription",
                          ),
                          Icon: Files,
                        },
                      ].map(({ value, title, description, Icon }) => (
                        <label
                          key={value}
                          // The radio is visually hidden, so its keyboard
                          // focus is drawn on the card.
                          // Forced colors drops the ring and maps every
                          // border alike, so the checked card claims the
                          // system highlight there, and focus gets its own
                          // outline (w4/m43).
                          className={cn(
                            "flex cursor-pointer gap-3 rounded-lg border p-3 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-background has-[:checked]:forced-selected",
                            "forced-colors:has-[:focus-visible]:outline-2 forced-colors:has-[:focus-visible]:outline-offset-2 forced-colors:has-[:focus-visible]:outline-[CanvasText]",
                            field.value === value
                              ? "border-primary bg-primary/5 ring-1 ring-primary"
                              : "border-input hover:bg-muted/50",
                            locked && "cursor-not-allowed opacity-60",
                          )}
                        >
                          <input
                            type="radio"
                            name={field.name}
                            value={value}
                            checked={field.value === value}
                            onBlur={field.onBlur}
                            onChange={() => field.onChange(value)}
                            disabled={locked}
                            className="sr-only"
                          />
                          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                            <Icon className="size-4" aria-hidden="true" />
                          </span>
                          <span className="space-y-1">
                            <span className="block text-sm font-medium text-foreground">
                              {title}
                            </span>
                            <span className="block text-xs leading-relaxed text-muted-foreground">
                              {description}
                            </span>
                          </span>
                        </label>
                      ))}
                    </div>
                  </FormControl>
                  <FormMessage className="text-destructive" />
                </FormItem>
              )}
            />
          ) : null}

          {isCreate && template === LedgerTemplate.Starter ? (
            <FormField
              control={form.control}
              name="currency"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="text-foreground">
                    {t("page.dashboard.ledgerCurrency")}
                  </FormLabel>
                  <FormControl>
                    <Combobox
                      options={currencyOptions}
                      value={field.value}
                      onValueChange={(value) =>
                        form.setValue("currency", value, {
                          shouldDirty: true,
                          shouldValidate: true,
                        })
                      }
                      allowCustom={false}
                      disabled={locked}
                    />
                  </FormControl>
                  <FormDescription className="text-muted-foreground text-sm">
                    {t("page.dashboard.ledgerCurrencyDescription")}
                  </FormDescription>
                  <FormMessage className="text-destructive" />
                </FormItem>
              )}
            />
          ) : null}

          <FormField
            control={form.control}
            name="description"
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-foreground">
                  {t("page.dashboard.descriptionOptional")}
                </FormLabel>
                <FormControl>
                  <Input
                    placeholder={t("page.dashboard.enterDescription")}
                    {...field}
                    onChange={(event) =>
                      form.setValue("description", event.target.value, {
                        shouldDirty: true,
                        shouldValidate: true,
                      })
                    }
                    disabled={locked}
                    className="transition-colors duration-200"
                  />
                </FormControl>
                <LengthCounter
                  length={descriptionLength}
                  max={LEDGER_DESCRIPTION_MAX}
                />
                <FormMessage className="text-destructive" />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="private"
            render={({ field }) => (
              <FormItem>
                <div
                  className={`flex flex-row items-center justify-between rounded-lg border p-3 transition-colors ${
                    !isPrivate
                      ? "border-destructive bg-destructive/5"
                      : "border-input"
                  }`}
                >
                  <div className="space-y-0.5 flex-1">
                    <FormLabel
                      className={`text-base ${!isPrivate ? "text-destructive" : ""}`}
                    >
                      {isPrivate
                        ? t("page.dashboard.private")
                        : t("page.dashboard.public")}
                    </FormLabel>
                    <div
                      className={`text-sm flex items-center gap-1.5 ${
                        !isPrivate
                          ? "text-destructive"
                          : "text-muted-foreground"
                      }`}
                    >
                      {!isPrivate && (
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      )}
                      <span>
                        {isPrivate
                          ? t("page.dashboard.privateAccess")
                          : t("page.dashboard.publicWarning")}
                      </span>
                    </div>
                  </div>
                  <FormControl>
                    <Switch
                      checked={field.value}
                      onCheckedChange={field.onChange}
                      disabled={locked}
                    />
                  </FormControl>
                </div>
              </FormItem>
            )}
          />

          <div className="flex justify-end gap-3 pt-4 border-t border-border">
            {onCancel && (
              <Button
                type="button"
                variant="outline"
                onClick={onCancel}
                disabled={locked}
                className="transition-colors duration-200"
              >
                {t("common.cancel")}
              </Button>
            )}
            <Button
              ref={saveButton}
              type="submit"
              disabled={
                locked ||
                unchanged ||
                descriptionLength > LEDGER_DESCRIPTION_MAX ||
                limitReached
              }
              className="transition-colors duration-200"
              title={
                limitReached
                  ? t("page.dashboard.ledgerLimitReached")
                  : undefined
              }
              data-testid="ledger-form-submit"
            >
              {locked && !answer
                ? t("common.saving")
                : isCreate
                  ? t("page.dashboard.createLedger")
                  : t("common.save")}
            </Button>
          </div>
        </form>
      </Form>
      <MakePublicDialog
        open={answer !== undefined}
        onAnswer={(makePublic) => {
          answer?.(makePublic);
          setAnswer(undefined);
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          // Save is locked while it runs; its dialog holds the focus then.
          const save = saveButton.current;
          (save?.disabled
            ? save.closest<HTMLElement>("[tabindex]")
            : save
          )?.focus({ preventScroll: true });
        }}
      />
    </>
  );
}
