import { type ReactNode } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { Stack, useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLedgerAccess } from "@/common/hooks/use-ledger-access";
import { useRetryBusy } from "@/common/hooks/use-retry-busy";
import { useTranslations } from "@/common/hooks/use-translations";
import { useTheme } from "@/common/theme";
import { LoadingTile } from "@/components/loading-tile";

export function LedgerWriteGuard({ children }: { children: ReactNode }) {
  const { canWrite, loading, error, refetch } = useLedgerAccess();
  const { t } = useTranslations();
  const router = useRouter();
  const theme = useTheme().colorTheme;
  // Busy until the permission read settles: one that failed again the same
  // way rendered nothing, so the tap looked dead (w23-routine/366).
  const { busy, retry } = useRetryBusy(
    refetch,
    !canWrite && !loading && error ? t("discoveryLoadError") : null,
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
      <Stack.Screen options={{ title: t("ledger") }} />
      {loading ? (
        <View>
          <LoadingTile height={24} width={220} />
          <LoadingTile height={16} width={160} style={{ marginTop: 12 }} />
        </View>
      ) : (
        <>
          <Text style={{ color: theme.text01 }}>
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
                <Text style={{ color: theme.primary }}>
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
      <Pressable
        style={{ paddingVertical: 16 }}
        accessibilityRole="button"
        onPress={() => router.replace("/(app)/ledger-selection")}
      >
        <Text style={{ color: theme.primary }}>{t("discoveryTitle")}</Text>
      </Pressable>
      {/* A full-screen modal such as Scan Receipt has no header, Cancel or swipe
          of its own, so a blocked one needs a way back (w21/872). */}
      {router.canGoBack() ? (
        <Pressable
          testID="ledger-write-guard-back"
          style={{ paddingVertical: 16 }}
          accessibilityRole="button"
          onPress={() => router.back()}
        >
          <Text style={{ color: theme.primary }}>{t("back")}</Text>
        </Pressable>
      ) : null}
    </SafeAreaView>
  );
}
