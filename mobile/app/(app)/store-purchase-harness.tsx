import { Redirect } from "expo-router";
import { StorePurchaseHarnessScreen } from "@/screens/store-purchase-harness-screen/store-purchase-harness-screen";

/**
 * The StoreKit sandbox harness (w7/m8/t001) exists in development builds only:
 * a release build that opens this path lands on the tabs instead.
 */
export default function StorePurchaseHarness() {
  if (!__DEV__) return <Redirect href="/(app)/(tabs)" />;
  return <StorePurchaseHarnessScreen />;
}
