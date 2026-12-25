import { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { completeOAuthAuthorization } from "@/common/oauth/authorization-completion";
import { OAuthAuthorizationError } from "@/common/oauth/authorization-result";
import { callbackUrlFromParams } from "@/common/oauth/callback-url";
import { currentOAuthRedirectUri } from "@/common/oauth/native-redirect";
import { useTranslations } from "@/common/hooks/use-translations";
import { useThemeStyle } from "@/common/hooks/use-theme-style";
import { useSignedInOnArrival } from "@/common/hooks/use-signed-in-on-arrival";
import type { ColorTheme } from "@/types/theme-props";
import { Button } from "@/components/button";
import { endGuestSignIn, guestVisitVar } from "@/common/guest/guest-state";
import { getServerUrl } from "@/common/vars/server-url";

const getStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    screen: {
      flex: 1,
      justifyContent: "center",
      backgroundColor: theme.white,
      padding: 24,
    },
    card: {
      gap: 16,
    },
    title: {
      color: theme.text01,
      fontSize: 22,
      fontWeight: "700",
      textAlign: "center",
    },
    message: {
      color: theme.black60,
      fontSize: 15,
      lineHeight: 22,
      textAlign: "center",
    },
  });

export function OAuthCallbackScreen(): JSX.Element {
  // Expo Router already consumed the deep link; `Linking.useURL()` is null
  // here on a cold launch, so the URL is rebuilt from the parsed params.
  const params = useLocalSearchParams<Record<string, string | string[]>>();
  const callbackUrl = callbackUrlFromParams(currentOAuthRedirectUri(), params);
  const startedFor = useRef<string | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const styles = useThemeStyle(getStyles);
  const { t } = useTranslations();
  const signedIn = useSignedInOnArrival();
  // Keys the texts, so a text-size change while this is open remeasures them.
  const { fontScale } = useWindowDimensions();

  useEffect(() => {
    if (!callbackUrl || startedFor.current === callbackUrl) return;
    startedFor.current = callbackUrl;
    setFailed(false);

    void completeOAuthAuthorization(callbackUrl).catch((error: unknown) => {
      if (guestVisitVar()?.serverUrl === getServerUrl()) {
        endGuestSignIn();
        router.replace("/examples");
        return;
      }
      if (error instanceof OAuthAuthorizationError && error.cancelled) {
        router.replace("/auth/welcome");
        return;
      }
      setFailed(true);
    });
  }, [callbackUrl]);

  // Opened without an authorization response (a bare URL) there is nothing to
  // complete. Never show a sign-in that is not happening: a signed-in arrival
  // goes back into the app, anyone else gets the failure card and its way out.
  if (!callbackUrl && signedIn) {
    return <Redirect href="/(app)/(tabs)" />;
  }
  const showFailure = failed || !callbackUrl;

  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.card}>
        <Text key={`title-${fontScale}`} style={styles.title}>
          {showFailure ? t("journalError") : t("signIn")}
        </Text>
        {!showFailure ? (
          <Text key={`message-${fontScale}`} style={styles.message}>
            {t("loading")}
          </Text>
        ) : null}
        {showFailure ? (
          <Button
            type="primary"
            onPress={() => router.replace("/auth/welcome")}
          >
            {t("backToSignIn")}
          </Button>
        ) : null}
      </View>
    </SafeAreaView>
  );
}
