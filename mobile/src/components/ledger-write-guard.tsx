import { type ReactNode } from "react";
import {
  ActivityIndicator,
  type ColorValue,
  Pressable,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { Stack, useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { useReactiveVar } from "@apollo/client";
import { isLedgerGone } from "@/common/graphql-error-codes";
import { useLedgerAccess } from "@/common/hooks/use-ledger-access";
import { useRetryBusy } from "@/common/hooks/use-retry-busy";
import { useRouteParams } from "@/common/hooks/use-route-params";
import { useTranslations } from "@/common/hooks/use-translations";
import { useAwaitsLedger } from "@/common/opening-ledger";
import { bindRouteLedger } from "@/common/route-ledger";
import { LEADING_TEXT_ALIGN } from "@/common/rtl";
import { useTheme } from "@/common/theme";
import { ledgerVar } from "@/common/vars";
import { LoadingTile } from "@/components/loading-tile";
import { StackBackButton } from "@/components/stack-back-button";

export function LedgerWriteGuard({ children }: { children: ReactNode }) {
  const access = useLedgerAccess();
  const { loading, error, refetch } = access;
  // A form opened by a link names the ledger it adds to. When that one could
  // not be opened, or another has been selected since, the form would write to
  // the selected ledger instead (w23-routine/524). The selected ledger's
  // permissions say nothing about the one the link named, so this comes first.
  const { ledger } = useRouteParams<{ ledger?: string }>();
  const selected = useReactiveVar(ledgerVar) ?? "";
  const awaiting = useAwaitsLedger();
  const elsewhere =
    !awaiting && bindRouteLedger(ledger, selected).status === "mismatch";
  const canWrite = access.canWrite && !elsewhere;
  const { t } = useTranslations();
  const router = useRouter();
  const theme = useTheme().colorTheme;
  // Keys the page's texts, so a text-size change while it is open remeasures
  // them (w23-routine/529). `children` takes no key: a form that is let through
  // keeps its text, its focus and the keyboard.
  const { fontScale } = useWindowDimensions();
  // Deleted, renamed or unshared: said as the tabs say it, with no Try again,
  // which could never succeed (w23-routine/393).
  const gone = isLedgerGone(error);
  // Busy until the permission read settles: one that failed again the same
  // way rendered nothing, so the tap looked dead (w23-routine/366).
  const { busy, retry } = useRetryBusy(
    refetch,
    !canWrite && !loading && error
      ? t(gone ? "ledgerGoneTitle" : "discoveryLoadError")
      : null,
  );
  if (canWrite) return children;
  return (
    <SafeAreaView
      style={{
        flex: 1,
        backgroundColor: theme.white,
        padding: 24,
        justifyContent: "center",
      }}
    >
      {/* Options merge into what the form set, and stay when it unmounts: its
          title, Cancel and a live Done or Save that sent the hidden draft
          (w23-routine/393). A form that comes back sets its own again. */}
      <Stack.Screen
        options={{
          title: t("ledger"),
          headerTitle: undefined,
          headerLeft: ({ tintColor }: { tintColor?: ColorValue }) => (
            <StackBackButton tintColor={tintColor} label={t("back")} />
          ),
          headerRight: () => null,
        }}
      />
      {elsewhere ? (
        <Text
          key={`elsewhere-${fontScale}`}
          style={{ color: theme.text01, textAlign: LEADING_TEXT_ALIGN }}
        >
          {t("formLedgerNotSelected")}
        </Text>
      ) : loading ? (
        <View>
          <LoadingTile height={24} width={220} />
          <LoadingTile height={16} width={160} style={{ marginTop: 12 }} />
        </View>
      ) : gone ? (
        <>
          <Text
            key={`gone-title-${fontScale}`}
            accessibilityRole="header"
            style={{
              color: theme.text01,
              fontSize: 20,
              fontWeight: "600",
              marginBottom: 8,
              textAlign: LEADING_TEXT_ALIGN,
            }}
          >
            {t("ledgerGoneTitle")}
          </Text>
          <Text
            key={`gone-message-${fontScale}`}
            style={{ color: theme.text01, textAlign: LEADING_TEXT_ALIGN }}
          >
            {t("ledgerGoneMessage")}
          </Text>
        </>
      ) : (
        <>
          <Text
            key={`message-${fontScale}`}
            style={{ color: theme.text01, textAlign: LEADING_TEXT_ALIGN }}
          >
            {t(error ? "discoveryLoadError" : "ledgerReadOnly")}
          </Text>
          {error ? (
            <Pressable
              testID="ledger-write-guard-retry"
              style={{ paddingVertical: 16 }}
              accessibilityRole="button"
              accessibilityState={{ busy, disabled: busy }}
              disabled={busy}
              onPress={() => void retry()}
            >
              <View
                style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
              >
                <Text
                  key={`retry-${fontScale}`}
                  style={{ color: theme.primary }}
                >
                  {t("discoveryRetry")}
                </Text>
                {busy ? (
                  <ActivityIndicator size="small" color={theme.primary} />
                ) : null}
              </View>
            </Pressable>
          ) : null}
        </>
      )}
      {/* The way out of a refusal. While the ledger is only being read, or a
          link's is being checked, there is nothing to leave it for: Back is
          enough, as on the other pages a link opens (w23-routine/532). */}
      {loading && !elsewhere ? null : (
        <Pressable
          style={{ paddingVertical: 16 }}
          accessibilityRole="button"
          onPress={() => router.replace("/(app)/ledger-selection")}
        >
          <Text
            key={`browse-${fontScale}`}
            style={{ color: theme.primary, textAlign: LEADING_TEXT_ALIGN }}
          >
            {t("discoveryTitle")}
          </Text>
        </Pressable>
      )}
      {/* A full-screen modal such as Scan Receipt has no header, Cancel or swipe
          of its own, so a blocked one needs a way back (w21/872). Always drawn:
          a page a link opens cannot go back yet as it first renders, and while
          its ledger was read it had no way out (w23-routine/532). */}
      <Pressable
        testID="ledger-write-guard-back"
        style={{ paddingVertical: 16 }}
        accessibilityRole="button"
        onPress={() =>
          router.canGoBack() ? router.back() : router.replace("/(app)/(tabs)")
        }
      >
        <Text
          key={`back-${fontScale}`}
          style={{ color: theme.primary, textAlign: LEADING_TEXT_ALIGN }}
        >
          {t("back")}
        </Text>
      </Pressable>
    </SafeAreaView>
  );
}
