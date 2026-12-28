import { Redirect, Stack } from "expo-router";
import { useReactiveVar } from "@apollo/client";
import { i18n } from "@/translations";
import { isOfficialServerUrl } from "@/common/server-url-validation";
import { getServerUrl, serverUrlOverrideVar } from "@/common/vars/server-url";
import { PlanScreen } from "@/screens/plan-screen/plan-screen";

export default function Plan() {
  useReactiveVar(serverUrlOverrideVar);
  // Plans are sold by the hosted service only; a self-hosted server has none.
  if (!isOfficialServerUrl(getServerUrl())) {
    return <Redirect href="/(app)/(tabs)" />;
  }
  return (
    <>
      <Stack.Screen options={{ title: i18n.t("plan") }} />
      <PlanScreen />
    </>
  );
}
