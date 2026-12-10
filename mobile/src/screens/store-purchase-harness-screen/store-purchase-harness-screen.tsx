import { useCallback, useEffect, useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import * as Clipboard from "expo-clipboard";
import {
  endConnection,
  fetchProducts,
  getAvailablePurchases,
  initConnection,
  purchaseErrorListener,
  purchaseUpdatedListener,
  requestPurchase,
  type Product,
  type ProductSubscription,
  type Purchase,
} from "expo-iap";
import { contentColumn } from "@/common/content-column";
import { graphQLErrorCodes } from "@/common/graphql-error-codes";
import { useThemeStyle, useToast } from "@/common/hooks";
import { useTranslations } from "@/common/hooks/use-translations";
import { LEADING_TEXT_ALIGN } from "@/common/rtl";
import { contentPadding } from "@/common/screen-util";
import { space } from "@/common/theme";
import { Button } from "@/components";
import { LoadingTile } from "@/components/loading-tile";
import { useStoreBillingIdentityLazyQuery } from "@/generated-graphql/graphql";
import type { ColorTheme } from "@/types/theme-props";
import { APP_STORE_PRODUCT_IDS } from "@/screens/plan-screen/plan-sheet/store-catalog";
import {
  catalogRows,
  failureCode,
  purchaseFacts,
  upsertPurchase,
} from "./harness-catalog";

const getStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    container: { backgroundColor: theme.white, flex: 1 },
    body: { ...contentColumn, padding: contentPadding, gap: space.md },
    card: {
      backgroundColor: theme.controlFill,
      borderColor: theme.controlBorder,
      borderRadius: 8,
      borderWidth: 1,
      gap: space.xs,
      padding: space.md,
    },
    pressed: { backgroundColor: theme.controlSelected },
    unavailable: { opacity: 0.5 },
    name: {
      color: theme.text01,
      fontSize: 16,
      fontWeight: "600",
      lineHeight: 22,
      textAlign: LEADING_TEXT_ALIGN,
    },
    line: {
      color: theme.black80,
      fontSize: 14,
      lineHeight: 20,
      textAlign: LEADING_TEXT_ALIGN,
    },
    failure: {
      color: theme.errorText,
      fontSize: 14,
      lineHeight: 20,
      textAlign: LEADING_TEXT_ALIGN,
    },
  });

function HarnessSkeleton() {
  const styles = useThemeStyle(getStyles);
  return (
    <>
      {APP_STORE_PRODUCT_IDS.map((id, index) => (
        <View key={id} style={styles.card}>
          <LoadingTile height={22} mx={0} width={140 + (index % 3) * 30} />
          <LoadingTile height={20} mx={0} width={80} />
          <LoadingTile height={20} mx={0} width={220} />
        </View>
      ))}
    </>
  );
}

/**
 * Development builds only (w7/m8/t001): lists the App Store products with
 * their store prices and buys one in the sandbox, with the account's
 * `appAccountToken`, until the plan sheet (t003) exists. It never finishes a
 * transaction, since the backend has not accepted it (ADR 001 D7), and never
 * shows or logs the signed transaction: Copy puts it on the clipboard.
 */
export function StorePurchaseHarnessScreen() {
  const styles = useThemeStyle(getStyles);
  const { t } = useTranslations();
  const toast = useToast();
  // Keys re-measure the Texts after a live text-size change.
  const { fontScale } = useWindowDimensions();
  const [products, setProducts] = useState<
    (Product | ProductSubscription)[] | null
  >(null);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [buying, setBuying] = useState(false);
  const [readIdentity] = useStoreBillingIdentityLazyQuery({
    fetchPolicy: "network-only",
  });

  const record = useCallback(
    (reported: Purchase | Purchase[] | null | undefined) => {
      const list = [reported ?? []].flat();
      setPurchases((current) => list.reduce(upsertPurchase, current));
    },
    [],
  );

  useEffect(() => {
    let live = true;
    const listeners: { remove: () => void }[] = [];
    (async () => {
      try {
        // Inside the try: a development build made before expo-iap has no
        // native module, and the harness shows that instead of crashing.
        listeners.push(
          purchaseUpdatedListener((purchase) => {
            if (live) record(purchase);
          }),
          purchaseErrorListener((error) => {
            if (live) setFailure(failureCode(error));
          }),
        );
        await initConnection();
        const found = await fetchProducts({
          skus: APP_STORE_PRODUCT_IDS,
          type: "subs",
        });
        if (!live) return;
        setProducts(found ?? []);
        // The store's current entitlements, so an earlier purchase stays copyable.
        const current = await getAvailablePurchases();
        if (live) record(current);
      } catch (error) {
        if (!live) return;
        setProducts((shown) => shown ?? []);
        setFailure(failureCode(error));
      }
    })();
    return () => {
      live = false;
      listeners.forEach((listener) => listener.remove());
      endConnection().catch(() => undefined);
    };
  }, [record]);

  const buy = async (sku: string) => {
    setBuying(true);
    setFailure(null);
    try {
      const identity = await readIdentity();
      const appAccountToken =
        identity.data?.storeBillingIdentity.appleAppAccountToken;
      if (!appAccountToken) {
        setFailure(graphQLErrorCodes(identity.error)[0] ?? "identity");
        return;
      }
      record(
        await requestPurchase({
          type: "subs",
          request: { apple: { sku, appAccountToken } },
        }),
      );
    } catch (error) {
      setFailure(failureCode(error));
    } finally {
      setBuying(false);
    }
  };

  const copy = async (purchase: Purchase) => {
    if (!purchase.purchaseToken) return;
    await Clipboard.setStringAsync(purchase.purchaseToken);
    toast.showToast({ message: t("copied"), type: "text" });
  };

  return (
    <SafeAreaView edges={["bottom"]} style={styles.container}>
      <ScrollView contentContainerStyle={styles.body}>
        {products === null ? (
          <HarnessSkeleton />
        ) : (
          catalogRows(products).map((row) => (
            <Pressable
              key={row.id}
              accessibilityRole="button"
              accessibilityLabel={[row.name, row.price].join(", ")}
              accessibilityState={{ disabled: buying || !row.price }}
              disabled={buying || !row.price}
              onPress={() => buy(row.id)}
              style={({ pressed }) => [
                styles.card,
                pressed && styles.pressed,
                !row.price && styles.unavailable,
              ]}
              testID={`store-harness-product-${row.id}`}
            >
              <Text key={`name-${fontScale}`} style={styles.name}>
                {row.name}
              </Text>
              <Text key={`price-${fontScale}`} style={styles.line}>
                {row.price ?? "-"}
              </Text>
              <Text key={`id-${fontScale}`} style={styles.line}>
                {row.id}
              </Text>
            </Pressable>
          ))
        )}
        {failure && (
          <Text key={`failure-${fontScale}`} style={styles.failure}>
            {failure}
          </Text>
        )}
        {purchases.map((purchase) => (
          <View key={purchase.id} style={styles.card}>
            {purchaseFacts(purchase).map(([field, value]) => (
              <Text key={`${field}-${fontScale}`} style={styles.line}>
                {`${field}: ${value}`}
              </Text>
            ))}
            {purchase.purchaseToken && (
              <Button
                type="outline"
                onPress={() => copy(purchase)}
                testID={`store-harness-copy-${purchase.id}`}
              >
                {t("copy")}
              </Button>
            )}
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}
