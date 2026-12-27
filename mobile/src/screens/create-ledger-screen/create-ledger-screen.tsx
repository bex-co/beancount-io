import { revalidateOnEdit } from "./revalidate-on-edit";
import { useEffect, useMemo, useRef, useState } from "react";
import * as Localization from "expo-localization";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import { Stack, router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useToast } from "@/common/hooks/use-toast";
import { useIsHere } from "@/common/hooks/use-is-here";
import { useUnsavedChangesGuard } from "@/common/hooks/use-unsaved-changes-guard";
import { SafeAreaView } from "react-native-safe-area-context";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  LedgerTemplate,
  useCreateLedgerInCurrencyMutation,
  useCreateLedgerMutation,
  useCreateLedgerOnceMutation,
} from "@/generated-graphql/graphql";
import { useSavedDefaultCurrency } from "@/common/hooks/use-current-user";
import { waitForReadBack } from "@/common/settle-within";
import { cleanFreeText } from "@/common/clean-free-text";
import { graphQLErrorCodes } from "@/common/graphql-error-codes";
import { isUnsupportedDocumentError } from "@/common/graphql-unsupported";
import { isLedgerWriteUnconfirmed } from "@/common/ledger-refusal";
import { useFocusedFieldInView } from "@/common/hooks/use-focused-field-in-view";
import { useThemeStyle } from "@/common/hooks/use-theme-style";
import { useTranslations } from "@/common/hooks/use-translations";
import {
  fontSizes,
  fontWeights,
  gutter,
  headerActionMaxFontSizeMultiplier,
  headerActionStyle,
  space,
  useTheme,
} from "@/common/theme";
import { switchTrackProps } from "@/common/theme/switch-colors";
import { contentColumn } from "@/common/content-column";
import { useLedgerDirectory } from "@/common/ledger-directory/ledger-directory-provider";
import { ledgerVar } from "@/common/vars";
import { groupThousands } from "@/common/number-utils";
import { LEADING_TEXT_ALIGN, leadingInputTextAlign } from "@/common/rtl";
import { Button } from "@/components/button";
import { InlineError } from "@/components/inline-error";
import { planKey } from "../plan-screen/plan-card";
import { usePlanOffer } from "../plan-screen/use-plan-offer";
import type { ColorTheme } from "@/types/theme-props";
import { useCreateLedgerWrite } from "./create-ledger-write";
import {
  LEDGER_DESCRIPTION_MAX,
  classifyCreateLedgerError,
  generateDefaultLedgerName,
  isCreateLedgerDraftDirty,
  isNewLedgerName,
  ledgerNameWithinLimit,
  ledgerSlugPreview,
  slugifyLedgerName,
  tierLimitDetail,
} from "./ledger-name";
import {
  SERVER_DEFAULT_CURRENCY,
  currencyToSend,
  defaultLedgerCurrency,
  isLedgerCurrency,
} from "./ledger-currency";

type FormValues = {
  name: string;
  description: string;
  private: boolean;
  template: "STARTER" | "SAMPLE";
  currency: string;
};

const DEFAULT_VALUES: FormValues = {
  name: "",
  description: "",
  private: true,
  template: "STARTER",
  currency: SERVER_DEFAULT_CURRENCY,
};

const getStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.white,
    },
    doneButton: headerActionStyle(theme),
    doneButtonDisabled: {
      color: theme.black60,
    },
    content: {
      // Capped centered column on iPad; a no-op on phones (w21/m2).
      ...contentColumn,
      paddingHorizontal: gutter,
      paddingTop: space.md,
      paddingBottom: space.xl,
      gap: space.md,
    },
    card: {
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.black20,
      borderRadius: 12,
      backgroundColor: theme.white,
      overflow: "hidden",
    },
    row: {
      minHeight: 58,
      paddingHorizontal: space.md,
      paddingVertical: space.sm,
      gap: space.xs,
    },
    rowDivider: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.black20,
    },
    label: {
      color: theme.black80,
      fontSize: fontSizes.sm,
      fontWeight: fontWeights.medium,
      textAlign: LEADING_TEXT_ALIGN,
    },
    input: {
      color: theme.text01,
      fontSize: fontSizes.md,
      paddingVertical: space.xs,
      textAlign: leadingInputTextAlign(),
    },
    hint: {
      color: theme.black80,
      fontSize: fontSizes.sm,
      textAlign: LEADING_TEXT_ALIGN,
    },
    error: {
      color: theme.error,
      fontSize: fontSizes.sm,
      textAlign: LEADING_TEXT_ALIGN,
      paddingHorizontal: space.md,
      paddingBottom: space.sm,
    },
    switchRow: {
      minHeight: 58,
      paddingHorizontal: space.md,
      paddingVertical: space.sm,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: space.md,
    },
    templateRow: {
      minHeight: 72,
      paddingHorizontal: space.md,
      paddingVertical: space.sm,
      flexDirection: "row",
      alignItems: "center",
      gap: space.md,
    },
    templateText: {
      flex: 1,
      gap: space.xs,
    },
    // The selected row is the brand-green tint (`controlSelected`, as the drawer
    // and the account picker use) plus a check mark: on `black10` the fill alone
    // was a 1.10:1 step, and even the tint is only about 1.17:1, so the mark is
    // what carries the state beyond colour (w22/050).
    templateSelected: {
      backgroundColor: theme.controlSelected,
    },
    // The hint's grey (`black80`) is 4.74:1 on the old fill but only 4.43:1 on the
    // tint, under the 4.5 bar for text, so the selected row's hint takes the
    // body colour (`text-style-contrast.test.ts`).
    templateHintSelected: {
      color: theme.text01,
    },
    // Reserved on both rows, so choosing one does not rewrap the other's text.
    templateCheck: {
      width: 24,
      height: 24,
      alignItems: "center",
      justifyContent: "center",
    },
    templateTitle: {
      color: theme.text01,
      fontSize: fontSizes.md,
      fontWeight: fontWeights.medium,
      textAlign: LEADING_TEXT_ALIGN,
    },
    formError: {
      color: theme.error,
      fontSize: fontSizes.md,
      textAlign: LEADING_TEXT_ALIGN,
      paddingHorizontal: gutter,
    },
    seePlans: {
      marginHorizontal: gutter,
    },
  });

export function CreateLedgerScreen(): JSX.Element {
  const { t } = useTranslations();
  // Keys re-measure the Texts, the header's Create included, after a live
  // text-size change (w23-routine/256).
  const { fontScale } = useWindowDimensions();
  const fieldInView = useFocusedFieldInView();
  const theme = useTheme().colorTheme;
  const styles = useThemeStyle(getStyles);
  const { ledgers, loading: directoryLoading, refresh } = useLedgerDirectory();
  const [createLedgerOnce, { loading }] = useCreateLedgerOnceMutation();
  const [createLedger] = useCreateLedgerMutation();
  const [createLedgerInCurrency] = useCreateLedgerInCurrencyMutation();
  // w3-routine/m62: null on a server that predates the saved preference, and the
  // currency then comes from the device alone.
  const savedCurrency = useSavedDefaultCurrency();
  const prefilledCurrency = useMemo(() => {
    const locale = Localization.getLocales()[0];
    return defaultLedgerCurrency({
      saved: savedCurrency,
      nativeCurrency: locale?.currencyCode,
      region: locale?.regionCode,
    });
  }, [savedCurrency]);
  const toast = useToast();
  const isHere = useIsHere();
  const writeLedger = useCreateLedgerWrite(isHere);
  // The ledger limit is the requester's own plan's, so a purchase in this app
  // can lift it, and the refusal then opens the plan sheet (ADR 001 D14).
  const { offers, openPlans } = usePlanOffer();
  const [plansOffered, setPlansOffered] = useState(false);

  const schema = useMemo(
    () =>
      z
        .object({
          name: z
            .string()
            .min(1, t("createLedgerNameRequired"))
            // Checked on the slug, as the server does (w21/992).
            .refine(ledgerNameWithinLimit, {
              message: t("createLedgerNameMaxLength"),
            })
            // A name with no letter or digit is refused here, as the server
            // would (w21/547).
            .refine(isNewLedgerName, {
              message: t("createLedgerNameInvalid"),
            }),
          description: z
            .string()
            .refine((value) => [...value].length <= LEDGER_DESCRIPTION_MAX, {
              message: t("createLedgerDescriptionMaxLength"),
            }),
          private: z.boolean(),
          template: z.enum(["STARTER", "SAMPLE"]),
          currency: z.string(),
        })
        // Only a Starter shows and sends the currency (w3-routine/m62).
        .refine(
          (values) =>
            values.template !== "STARTER" || isLedgerCurrency(values.currency),
          { message: t("createLedgerCurrencyInvalid"), path: ["currency"] },
        ),
    [t],
  );

  const existingNames = useMemo(
    () => ledgers.map((ledger) => ledger.name),
    [ledgers],
  );

  const {
    control,
    handleSubmit,
    setValue,
    setError,
    trigger,
    watch,
    getFieldState,
    formState: { errors, isSubmitting, submitCount },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: DEFAULT_VALUES,
  });

  // Once per refused Create, show what it refused: Name's and Description's
  // errors are at the form's top, the others at its end. iOS's scroll-to-top
  // used to answer the tap, whichever it was (w23-routine/503).
  useEffect(() => {
    const form = fieldInView.ref.current;
    if (errors.name || errors.description) form?.scrollTo({ y: 0 });
    else if (errors.currency || errors.root) form?.scrollToEnd();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [submitCount]);

  // What the form opened with, the seeded name and the prefilled currency
  // included: Back asks only about what the user changed (w23-routine/332).
  const start = useRef<FormValues>({ ...DEFAULT_VALUES });
  // Set as a create lands, before it navigates away: leaving then is not a
  // discard.
  const leavingSaved = useRef(false);
  const busy = loading || isSubmitting;
  // Back waits while the create is on its way (w23-routine/401), and every
  // field takes no edits (`busy` below): the form closes when it lands, with
  // the ledger it sent, so a change made meanwhile was dropped without a word
  // (w23-routine/402). A failed create frees them again.
  useUnsavedChangesGuard(
    isCreateLedgerDraftDirty(watch(), start.current),
    leavingSaved,
    busy,
  );

  // Prefill once the saved preference is known; a currency the user typed is
  // never replaced (w3-routine/m62).
  useEffect(() => {
    if (getFieldState("currency").isDirty) return;
    start.current.currency = prefilledCurrency;
    setValue("currency", prefilledCurrency);
  }, [prefilledCurrency, getFieldState, setValue]);

  // A field that shows an error re-checks itself as it is edited (w21/238).
  const edited = (name: keyof FormValues, onChange: (text: string) => void) =>
    revalidateOnEdit({
      name,
      hasError: (field) => Boolean(errors[field]),
      trigger,
      onChange,
    });

  useEffect(() => {
    // Once: a list read again while the user has cleared the name to type
    // another one put a name back into the field.
    if (watch("name") || start.current.name) return;
    if (directoryLoading) return;
    start.current.name = generateDefaultLedgerName(existingNames);
    setValue("name", start.current.name);
    // Only seed once list data arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [directoryLoading, existingNames.join("|")]);

  const nameValue = watch("name");
  const templateValue = watch("template");
  const slugPreview = ledgerSlugPreview(nameValue ?? "");

  const onSubmit = handleSubmit(async (values) => {
    setPlansOffered(false);
    const name = slugifyLedgerName(values.name);
    const currency = currencyToSend(values);
    const ledger = {
      name,
      private: values.private,
      description: cleanFreeText(values.description) || undefined,
      ...(values.template === "SAMPLE"
        ? { template: LedgerTemplate.Sample }
        : {}),
    };
    try {
      const result = await writeLedger(
        { ...ledger, currency },
        async (requestId) => {
          if (requestId !== undefined) {
            return createLedgerOnce({
              variables: { ...ledger, currency, requestId },
            });
          }
          // A server older than that document gets the ones it knows. Without
          // a currency, CreateLedger goes out exactly as before the field
          // existed (w3-routine/m62).
          return currency
            ? createLedgerInCurrency({ variables: { ...ledger, currency } })
            : createLedger({ variables: ledger });
        },
      );
      const id = result.data?.createLedger?.id;
      if (!id) {
        setError("root", { message: t("createLedgerGenericError") });
        return;
      }
      // The creation already succeeded. A list refresh that fails, or gets no
      // answer, must not invite another submission or hold the form; the
      // directory retains the confirmed new ledger.
      await waitForReadBack(refresh(result.data!.createLedger));
      // Left meanwhile (Back waits for the create, but a sign-out still takes
      // the screen away): the ledger exists, and that is all the toast says. Switching it or popping to the tabs now
      // would change the ledger under, and close, whatever screen the user is
      // on (w21/579).
      if (!isHere()) {
        toast.showToast({
          message: t("createLedgerCreated", { name: id }),
          type: "success",
        });
        return;
      }
      leavingSaved.current = true;
      ledgerVar(id);
      // Pop to the tab bar already below this screen instead of stacking
      // another copy of it (w21/242).
      router.dismissTo("/(app)/(tabs)");
    } catch (error) {
      // A server older than the field refused both documents before creating
      // anything: say so on the field rather than creating a USD ledger.
      if (currency && isUnsupportedDocumentError(error)) {
        setError("currency", { message: t("createLedgerCurrencyUnsupported") });
        return;
      }
      const kind = classifyCreateLedgerError(error);
      if (kind === "conflict") {
        setError("name", { message: t("createLedgerNameConflict") });
        return;
      }
      if (kind === "reserved") {
        setError("name", { message: t("createLedgerNameReserved") });
        return;
      }
      if (kind === "description") {
        setError("description", {
          message: t("createLedgerDescriptionMaxLength"),
        });
        return;
      }
      if (kind === "tier") {
        // Read before the refusal shows, so its action does not pop in.
        const offered = await offers("REQUESTER");
        // Whose plan set the limit, when the refusal says (w7/m7).
        const detail = tierLimitDetail(error);
        setError("root", {
          message: detail
            ? t("createLedgerPlanLimit", {
                plan: t(planKey(detail.tier)),
                limit: groupThousands(detail.limit, 0),
              })
            : t("createLedgerTierLimit"),
        });
        setPlansOffered(offered);
        return;
      }
      setError("root", {
        message: t(
          // The ledger may be there. The app's list is read again meanwhile
          // (`UnconfirmedWriteRefresh`).
          kind === "creating" || isLedgerWriteUnconfirmed(error)
            ? "createLedgerUnconfirmed"
            : graphQLErrorCodes(error).includes("RATE_LIMITED")
              ? "ledgerWriteRateLimited"
              : "createLedgerGenericError",
        ),
      });
    }
  });

  return (
    <SafeAreaView style={styles.container} edges={["bottom"]}>
      <Stack.Screen
        options={{
          title: t("createLedgerTitle"),
          headerRight: () => (
            <Pressable
              onPress={() => void onSubmit()}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel={t("createLedgerSubmit")}
              hitSlop={8}
            >
              {busy ? (
                <ActivityIndicator color={theme.primary} />
              ) : (
                <Text
                  key={`create-${fontScale}`}
                  style={[
                    styles.doneButton,
                    busy ? styles.doneButtonDisabled : null,
                  ]}
                  maxFontSizeMultiplier={headerActionMaxFontSizeMultiplier}
                >
                  {t("createLedgerSubmit")}
                </Text>
              )}
            </Pressable>
          ),
        }}
      />
      <ScrollView
        {...fieldInView}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
      >
        <View style={styles.card}>
          <View style={styles.row}>
            <Text key={`name-label-${fontScale}`} style={styles.label}>
              {t("createLedgerName")}
            </Text>
            <Controller
              control={control}
              name="name"
              render={({ field: { onChange, onBlur, value } }) => (
                <TextInput
                  value={value}
                  onChangeText={edited("name", onChange)}
                  onBlur={onBlur}
                  editable={!busy}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder={t("createLedgerNamePlaceholder")}
                  placeholderTextColor={theme.controlPlaceholder}
                  style={styles.input}
                  accessibilityLabel={t("createLedgerName")}
                />
              )}
            />
            {slugPreview ? (
              <Text key={`slug-preview-${fontScale}`} style={styles.hint}>
                {t("createLedgerSlugPreview", { slug: slugPreview })}
              </Text>
            ) : null}
          </View>
          {errors.name?.message ? (
            <InlineError style={styles.error} message={errors.name.message} />
          ) : null}

          <View style={[styles.row, styles.rowDivider]}>
            <Text key={`description-label-${fontScale}`} style={styles.label}>
              {t("createLedgerDescription")}
            </Text>
            <Controller
              control={control}
              name="description"
              // No maxLength: iOS and Android count it in UTF-16 units and cut
              // a paste of emoji at half the limit. The schema counts
              // characters, as the server does (w23-routine/333).
              render={({ field: { onChange, onBlur, value } }) => (
                <TextInput
                  value={value}
                  onChangeText={onChange}
                  onBlur={onBlur}
                  editable={!busy}
                  placeholder={t("createLedgerDescriptionPlaceholder")}
                  placeholderTextColor={theme.controlPlaceholder}
                  style={styles.input}
                  accessibilityLabel={t("createLedgerDescription")}
                />
              )}
            />
          </View>
          {errors.description?.message ? (
            <InlineError
              style={styles.error}
              message={errors.description.message}
            />
          ) : null}

          <View style={[styles.switchRow, styles.rowDivider]}>
            <Text key={`private-label-${fontScale}`} style={styles.label}>
              {t("createLedgerPrivate")}
            </Text>
            <Controller
              control={control}
              name="private"
              render={({ field: { onChange, value } }) => (
                <Switch
                  value={value}
                  onValueChange={onChange}
                  disabled={busy}
                  {...switchTrackProps(theme)}
                  accessibilityLabel={t("createLedgerPrivate")}
                />
              )}
            />
          </View>
        </View>

        <Text key={`template-label-${fontScale}`} style={styles.label}>
          {t("createLedgerTemplate")}
        </Text>
        <View style={styles.card}>
          <Controller
            control={control}
            name="template"
            render={({ field: { onChange, value } }) => (
              <>
                <Pressable
                  onPress={() => onChange("STARTER")}
                  disabled={busy}
                  style={[
                    styles.templateRow,
                    value === "STARTER" ? styles.templateSelected : null,
                  ]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: value === "STARTER" }}
                  accessibilityLabel={t("createLedgerTemplateStarter")}
                  // The description is what tells the choices apart
                  // (w21/142).
                  accessibilityHint={t("createLedgerTemplateStarterHint")}
                >
                  <View style={styles.templateText}>
                    <Text
                      key={`starter-title-${fontScale}`}
                      style={styles.templateTitle}
                    >
                      {t("createLedgerTemplateStarter")}
                    </Text>
                    <Text
                      key={`starter-hint-${fontScale}`}
                      style={[
                        styles.hint,
                        value === "STARTER"
                          ? styles.templateHintSelected
                          : null,
                      ]}
                    >
                      {t("createLedgerTemplateStarterHint")}
                    </Text>
                  </View>
                  <View style={styles.templateCheck}>
                    {value === "STARTER" ? (
                      <Ionicons
                        name="checkmark"
                        size={24}
                        color={theme.primary}
                        accessible={false}
                        importantForAccessibility="no"
                        accessibilityElementsHidden
                      />
                    ) : null}
                  </View>
                </Pressable>
                <Pressable
                  onPress={() => onChange("SAMPLE")}
                  disabled={busy}
                  style={[
                    styles.templateRow,
                    styles.rowDivider,
                    value === "SAMPLE" ? styles.templateSelected : null,
                  ]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: value === "SAMPLE" }}
                  accessibilityLabel={t("createLedgerTemplateSample")}
                  accessibilityHint={t("createLedgerTemplateSampleHint")}
                >
                  <View style={styles.templateText}>
                    <Text
                      key={`sample-title-${fontScale}`}
                      style={styles.templateTitle}
                    >
                      {t("createLedgerTemplateSample")}
                    </Text>
                    <Text
                      key={`sample-hint-${fontScale}`}
                      style={[
                        styles.hint,
                        value === "SAMPLE" ? styles.templateHintSelected : null,
                      ]}
                    >
                      {t("createLedgerTemplateSampleHint")}
                    </Text>
                  </View>
                  <View style={styles.templateCheck}>
                    {value === "SAMPLE" ? (
                      <Ionicons
                        name="checkmark"
                        size={24}
                        color={theme.primary}
                        accessible={false}
                        importantForAccessibility="no"
                        accessibilityElementsHidden
                      />
                    ) : null}
                  </View>
                </Pressable>
              </>
            )}
          />
        </View>

        {templateValue === "STARTER" ? (
          <View style={styles.card}>
            <View style={styles.row}>
              <Text key={`currency-label-${fontScale}`} style={styles.label}>
                {t("createLedgerCurrency")}
              </Text>
              <Controller
                control={control}
                name="currency"
                render={({ field: { onChange, onBlur, value } }) => (
                  <TextInput
                    value={value}
                    onChangeText={edited("currency", (text) =>
                      onChange(text.toUpperCase()),
                    )}
                    onBlur={onBlur}
                    editable={!busy}
                    autoCapitalize="characters"
                    autoCorrect={false}
                    maxLength={3}
                    style={styles.input}
                    accessibilityLabel={t("createLedgerCurrency")}
                    accessibilityHint={t("createLedgerCurrencyHint")}
                  />
                )}
              />
              <Text key={`currency-hint-${fontScale}`} style={styles.hint}>
                {t("createLedgerCurrencyHint")}
              </Text>
            </View>
            {errors.currency?.message ? (
              <InlineError
                style={styles.error}
                message={errors.currency.message}
              />
            ) : null}
          </View>
        ) : null}

        {errors.root?.message ? (
          <InlineError style={styles.formError} message={errors.root.message} />
        ) : null}
        {errors.root?.message && plansOffered ? (
          <Button
            type="outline"
            style={styles.seePlans}
            onPress={openPlans}
            testID="create-ledger-see-plans"
          >
            {t("planSeePlans")}
          </Button>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}
