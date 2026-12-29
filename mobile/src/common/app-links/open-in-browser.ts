import { Linking, Platform } from "react-native";
import * as WebBrowser from "expo-web-browser";
import { withAppMarker } from "@/common/site-url";

/**
 * Links just handed to the browser. On Android an `https` link the app claims
 * (`app.json` verifies `/ledger/…`) can open the app again, which handled it
 * the same way and handed it over again, so the link looped without reaching a
 * browser (w21/980). A link handed over recently is not handed over again.
 */
const HANDED_TO_BROWSER_MS = 15_000;
const handedToBrowser = new Map<string, number>();

export const recentlyHandedToBrowser = (url: string): boolean => {
  const at = handedToBrowser.get(url);
  return at !== undefined && Date.now() - at < HANDED_TO_BROWSER_MS;
};

/** Open a link in the browser, once. Rejects when nothing opens it. */
export async function openLinkInBrowser(url: string): Promise<void> {
  if (recentlyHandedToBrowser(url)) return;
  if (handedToBrowser.size > 50) handedToBrowser.clear();
  // The marked URL is the one Android hands back, so both are remembered.
  const browserUrl = withAppMarker(url);
  handedToBrowser.set(url, Date.now());
  handedToBrowser.set(browserUrl, Date.now());
  try {
    // Named, the browser gets the link even though the app claims it.
    const browserPackage =
      Platform.OS === "android" ? await browserPackageName() : undefined;
    if (browserPackage) {
      await WebBrowser.openBrowserAsync(browserUrl, { browserPackage });
      return;
    }
  } catch {
    // Left to the system below.
  }
  await Linking.openURL(browserUrl);
}

/** The user's own browser when it can show a page over the app, else another. */
async function browserPackageName(): Promise<string | undefined> {
  const { preferredBrowserPackage, defaultBrowserPackage, browserPackages } =
    await WebBrowser.getCustomTabsSupportingBrowsersAsync();
  return preferredBrowserPackage ?? defaultBrowserPackage ?? browserPackages[0];
}
