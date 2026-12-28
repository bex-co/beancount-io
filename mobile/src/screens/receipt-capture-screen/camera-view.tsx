import { useEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  AppState,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import {
  CameraView as ExpoCameraView,
  useCameraPermissions,
} from "expo-camera";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { fontSizes, fontWeights, relaxLineHeights } from "@/common/theme";
import { useTranslations } from "@/common/hooks/use-translations";
import { haptics } from "@/common/haptics";
import { CenteredState, CenteredText } from "./centered-state";
import { CHROME, CONTROL_SIZE, SHUTTER_SIZE } from "./chrome";
import { cameraPromptPending } from "./receipt-utils";

const baseStyles = StyleSheet.create({
  container: { flex: 1, backgroundColor: CHROME.background },
  camera: { flex: 1 },
  topBar: {
    position: "absolute",
    left: 16,
    right: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  topBarRight: { flexDirection: "row", gap: 12 },
  control: {
    width: CONTROL_SIZE,
    height: CONTROL_SIZE,
    borderRadius: CONTROL_SIZE / 2,
    backgroundColor: CHROME.buttonFill,
    alignItems: "center",
    justifyContent: "center",
  },
  controlPressed: { opacity: 0.6 },
  shutterWrap: {
    position: "absolute",
    left: 0,
    right: 0,
    alignItems: "center",
  },
  shutter: {
    width: SHUTTER_SIZE,
    height: SHUTTER_SIZE,
    borderRadius: SHUTTER_SIZE / 2,
    backgroundColor: CHROME.shutterFill,
    borderWidth: 4,
    borderColor: CHROME.shutterRing,
  },
  shutterPressed: { opacity: 0.7 },
  notice: {
    position: "absolute",
    left: 24,
    right: 24,
    alignItems: "center",
  },
  noticeText: {
    color: CHROME.icon,
    backgroundColor: CHROME.buttonFill,
    fontSize: fontSizes.md,
    textAlign: "center",
    lineHeight: 22,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 12,
    overflow: "hidden",
  },
  deniedText: {
    color: CHROME.icon,
    fontSize: fontSizes.md,
    textAlign: "center",
    lineHeight: 22,
  },
  deniedActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    gap: 12,
  },
  deniedPrimary: { marginBottom: 12 },
  pill: {
    paddingHorizontal: 24,
    paddingVertical: 14,
    borderRadius: 28,
    backgroundColor: CHROME.pillFill,
    alignItems: "center",
    maxWidth: "100%",
  },
  pillPressed: { backgroundColor: CHROME.pillFillPressed },
  pillText: {
    color: CHROME.pillText,
    fontSize: fontSizes.md,
    fontWeight: fontWeights.medium,
    textAlign: "center",
  },
});

export type CapturedShot = {
  uri: string;
  mimeType: string;
  filename: string;
  width?: number;
  height?: number;
};

export const CameraView = ({
  onCapture,
  onPickFromLibrary,
  onClose,
  contentTop,
}: {
  onCapture: (shot: CapturedShot) => void;
  onPickFromLibrary: () => void;
  onClose: () => void;
  /** Where the ledger's name ends. */
  contentTop: number;
}) => {
  const insets = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const styles = useMemo(
    () => relaxLineHeights(baseStyles, fontScale),
    [fontScale],
  );
  const { t } = useTranslations();
  const [permission, requestPermission, getPermission] = useCameraPermissions();
  const cameraRef = useRef<ExpoCameraView>(null);
  const [flash, setFlash] = useState<"off" | "on">("off");
  const [capturing, setCapturing] = useState(false);
  // Said in words as well as a haptic, which an iPad has no engine for and
  // System Haptics can turn off; a camera that never starts shows it too
  // (w21/957).
  const [notice, setNotice] = useState<string | null>(null);
  const showNotReady = () => {
    const message = t("receiptCameraNotReady");
    setNotice(message);
    AccessibilityInfo.announceForAccessibility(message);
  };
  const asked = useRef(false);
  // The one automatic request has come back, so a refusal is on record.
  const [prompted, setPrompted] = useState(false);

  useEffect(() => {
    if (!asked.current && permission && !permission.granted) {
      asked.current = true;
      if (permission.canAskAgain) {
        void requestPermission()
          .catch(() => undefined)
          .finally(() => setPrompted(true));
      } else {
        setPrompted(true);
      }
    }
  }, [permission, requestPermission]);

  // The hook reads the permission once, on mount, and Android does not restart
  // the app when access is granted in Settings: read it again on return, so
  // the camera appears instead of the stale "Camera access is needed" (w21/283).
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void getPermission().catch(() => undefined);
    });
    return () => subscription.remove();
  }, [getPermission]);

  const handleShutter = async () => {
    // takePictureAsync resolves well after the tap; without this guard a double
    // tap fires two captures and the second overwrites the preview.
    if (capturing) return;
    setCapturing(true);
    try {
      const photo = await cameraRef.current?.takePictureAsync({
        quality: 0.85,
      });
      if (photo?.uri) {
        setNotice(null);
        onCapture({
          uri: photo.uri,
          mimeType: "image/jpeg",
          filename: "receipt.jpg",
          width: photo.width,
          height: photo.height,
        });
      }
    } catch {
      // A tap before the preview is ready throws CameraNotReadyException on a
      // device: say so with a haptic, and leave no unhandled rejection
      // (w21/873). The shutter stays usable, to try again.
      haptics.error();
      showNotReady();
    } finally {
      setCapturing(false);
    }
  };

  // Still resolving the permission on first mount, or the system prompt is up
  // over it — show the letterbox rather than the denied copy (w21/637).
  if (!permission || cameraPromptPending(permission, prompted)) {
    return <View style={styles.container} />;
  }

  if (!permission.granted) {
    return (
      <View style={styles.container}>
        <CenteredState top={contentTop} gap={20}>
          <CenteredText gap={20}>
            {/* Decorative: VoiceOver goes straight to the explanation (w21/639). */}
            <Ionicons
              name="camera-outline"
              accessibilityElementsHidden
              importantForAccessibility="no"
              size={48}
              color={CHROME.icon}
            />
            <Text key={`denied-text-${fontScale}`} style={styles.deniedText}>
              {t("receiptCameraPermission")}
            </Text>
          </CenteredText>
          {/* A receipt already in the library — a screenshot, an emailed
              image — needs no camera (w21/017). */}
          <Pressable
            testID="receipt-denied-pick-library"
            accessibilityRole="button"
            style={({ pressed }) => [
              styles.pill,
              styles.deniedPrimary,
              pressed && styles.pillPressed,
            ]}
            onPress={onPickFromLibrary}
          >
            <Text key={`denied-library-${fontScale}`} style={styles.pillText}>
              {t("receiptChooseLibrary")}
            </Text>
          </Pressable>
          <View style={styles.deniedActions}>
            <Pressable
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.pill,
                pressed && styles.pillPressed,
              ]}
              onPress={onClose}
            >
              <Text key={`denied-cancel-${fontScale}`} style={styles.pillText}>
                {t("receiptCancel")}
              </Text>
            </Pressable>
            <Pressable
              style={({ pressed }) => [
                styles.pill,
                pressed && styles.pillPressed,
              ]}
              accessibilityRole="button"
              onPress={() =>
                permission.canAskAgain
                  ? requestPermission()
                  : Linking.openSettings()
              }
            >
              <Text
                key={`denied-permission-${fontScale}`}
                style={styles.pillText}
              >
                {permission.canAskAgain
                  ? t("receiptAllowCamera")
                  : t("receiptOpenSettings")}
              </Text>
            </Pressable>
          </View>
        </CenteredState>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <ExpoCameraView
        ref={cameraRef}
        style={styles.camera}
        facing="back"
        flash={flash}
        onMountError={showNotReady}
      />

      {notice ? (
        <View
          style={[
            styles.notice,
            { bottom: insets.bottom + 36 + SHUTTER_SIZE + 16 },
          ]}
          pointerEvents="none"
        >
          <Text
            key={`notice-${fontScale}`}
            testID="receipt-camera-notice"
            style={styles.noticeText}
            accessibilityLiveRegion="polite"
          >
            {notice}
          </Text>
        </View>
      ) : null}

      <View style={[styles.topBar, { top: insets.top + 12 }]}>
        <Pressable
          testID="receipt-close"
          accessibilityRole="button"
          accessibilityLabel={t("receiptCancel")}
          style={({ pressed }) => [
            styles.control,
            pressed && styles.controlPressed,
          ]}
          onPress={onClose}
          hitSlop={8}
        >
          <Ionicons name="close" size={26} color={CHROME.icon} />
        </Pressable>

        <View style={styles.topBarRight}>
          <Pressable
            testID="receipt-pick-library"
            accessibilityRole="button"
            accessibilityLabel={t("receiptChooseLibrary")}
            style={({ pressed }) => [
              styles.control,
              pressed && styles.controlPressed,
            ]}
            onPress={onPickFromLibrary}
            hitSlop={8}
          >
            <Ionicons name="image-outline" size={24} color={CHROME.icon} />
          </Pressable>
          <Pressable
            testID="receipt-toggle-flash"
            // A switch, not a button: the icon is the only thing that says
            // whether flash is armed, so the state has to be announced. The
            // value text carries the same off/on wording a native switch reads.
            accessibilityRole="switch"
            accessibilityLabel={t("receiptFlash")}
            accessibilityState={{ checked: flash === "on" }}
            accessibilityValue={{
              text: flash === "on" ? t("receiptFlashOn") : t("receiptFlashOff"),
            }}
            style={({ pressed }) => [
              styles.control,
              pressed && styles.controlPressed,
            ]}
            onPress={() => setFlash((f) => (f === "off" ? "on" : "off"))}
            hitSlop={8}
          >
            <Ionicons
              name={flash === "on" ? "flash" : "flash-off"}
              size={24}
              color={CHROME.icon}
            />
          </Pressable>
        </View>
      </View>

      <View style={[styles.shutterWrap, { bottom: insets.bottom + 36 }]}>
        <Pressable
          testID="receipt-shutter"
          accessibilityRole="button"
          accessibilityLabel={t("receiptTakePhoto")}
          style={({ pressed }) => [
            styles.shutter,
            pressed && styles.shutterPressed,
          ]}
          onPress={handleShutter}
        />
      </View>
    </View>
  );
};
