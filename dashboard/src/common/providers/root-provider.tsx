import { useSyncExternalStore } from "react";
import { useApolloClient } from "@apollo/client/react";
import { isPageLeft, onPageLeft } from "@/common/apollo/signed-in-user";
import { ThemeProvider } from "@/common/providers/theme-provider";
import { ReactNativeBridgeProvider } from "@/common/providers/react-native-bridge-provider";
import { Toaster } from "@/common/components/ui/sonner";
import { AnalyticsProvider } from "@/common/analytics";
import { LanguageSync } from "@/common/providers/language-sync";
import { SignedInUserCheck } from "@/common/providers/signed-in-user-check";
import { VisualViewportHeight } from "@/common/providers/visual-viewport-height";

export const RootProvider = ({ children }: { children: React.ReactNode }) => {
  const client = useApolloClient();
  const left = useSyncExternalStore(
    onPageLeft,
    () => isPageLeft(client),
    () => false,
  );
  // Somebody else has signed in: nothing of this page stays on screen while
  // theirs loads.
  if (left) return null;
  return (
    <>
      <ThemeProvider>
        <ReactNativeBridgeProvider>
          {children}
          <AnalyticsProvider />
          <VisualViewportHeight />
          <LanguageSync />
          <SignedInUserCheck />
        </ReactNativeBridgeProvider>
      </ThemeProvider>
      <Toaster />
    </>
  );
};
