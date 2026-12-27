import { routeText } from "@/common/route-text";
import { memo, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Alert, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as ImagePicker from "expo-image-picker";
import * as LegacyFS from "expo-file-system/legacy";
import { useTranslations } from "@/common/hooks/use-translations";
import { haptics } from "@/common/haptics";
import { useLedgerReadContext } from "@/common/hooks/use-ledger-read-context";
import { LedgerGuard, useLedgerGuard } from "@/components/ledger-guard";
import { FormLedgerName } from "@/components/form-ledger-name";
import { useReceiptWorkflow } from "./use-receipt-workflow";
import {
  receiptAmountText,
  receiptCanRetry,
  receiptErrorKey,
  receiptRevealFields,
  receiptTooLarge,
  shotFromLibraryResult,
} from "./receipt-utils";
import { CameraView, type CapturedShot } from "./camera-view";
import { deleteReceiptShot } from "@/common/receipt-files";
import { PreviewView } from "./preview-view";
import { CHROME, CONTROL_SIZE } from "./chrome";
import { useRouteParams } from "@/common/hooks/use-route-params";
import { useRequesterLimitOffer } from "@/screens/plan-screen/use-plan-offer";

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: CHROME.background },
  ledger: {
    position: "absolute",
    left: 16,
    right: 16,
    alignItems: "center",
    // The least gap to a state that starts below the name.
    paddingBottom: 12,
  },
  ledgerName: {
    color: CHROME.pillText,
    backgroundColor: CHROME.pillFill,
    textAlign: "center",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 12,
    overflow: "hidden",
  },
});

/**
 * How long the extracted fields stay up before the form takes over.
 *
 * Long enough to read three fields, short enough that a user scanning a stack
 * of receipts never wants to dismiss it — which is why it self-dismisses and
 * has no tap target at all. Above the motion budget on purpose: this is a dwell,
 * not a transition; the animations inside it are what the budget governs.
 */
const REVEAL_DWELL_MS = 1200;
// A screen reader needs the time to say what was read before the form opens
// (w21/284).
const REVEAL_DWELL_SCREEN_READER_MS = 4500;

// Minimal 1×1 white JPEG used in __DEV__ test mode to bypass the camera.
// XCUITest (used by expo-mcp) dismisses native camera UI on attach.
const TEST_JPEG_B64 =
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oACAEBAAA/APvSiigD/9k=";

const ReceiptCaptureScreenImpl = () => {
  const { t, locale } = useTranslations();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  // The ledger's name stands under the camera's row of controls, in the same
  // place over every state; a state that is all text starts below it.
  const nameTop = insets.top + 12 + CONTROL_SIZE + 12;
  const [nameHeight, setNameHeight] = useState(0);
  const contentTop = nameTop + nameHeight;
  const ledgerId = useLedgerGuard();
  const { primaryCurrency } = useLedgerReadContext(ledgerId);
  const workflow = useReceiptWorkflow();
  const { testMode } = useRouteParams<{ testMode?: string }>();
  // The AI allowance is the requester's own plan's, so a purchase in this app
  // can lift it (ADR 001 D14).
  const quotaOffer = useRequesterLimitOffer(
    workflow.phase.kind === "error" &&
      workflow.phase.message === "quota_exhausted",
  );

  const [shot, setShot] = useState<CapturedShot | null>(null);
  // Every photo taken or picked on this visit, so none outlives it (w21/585):
  // a retake drops the one it replaces, leaving drops what is left.
  const photos = useRef<string[]>([]);
  const keepPhoto = (taken: CapturedShot) => {
    photos.current.push(taken.uri);
    setShot(taken);
  };
  const dropPhotos = () => {
    for (const uri of photos.current.splice(0)) void deleteReceiptShot(uri);
  };
  useEffect(() => dropPhotos, []);
  const launched = useRef(false);
  const handedOff = useRef(false);
  const failed = useRef(false);
  const revealTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const screenReader = useRef(false);
  useEffect(() => {
    void AccessibilityInfo.isScreenReaderEnabled().then((on) => {
      screenReader.current = on;
    });
    const subscription = AccessibilityInfo.addEventListener(
      "screenReaderChanged",
      (on) => {
        screenReader.current = on;
      },
    );
    return () => subscription.remove();
  }, []);

  // No permission request in front of this. For this call shape — images only,
  // no `allowsEditing`, not the camera — expo-image-picker presents the iOS
  // PHPicker and Android's system photo picker, both of which hand back the one
  // chosen image out of process and need no library grant. The gate was
  // self-imposed: it made the app ask for access to the user's whole library
  // just to attach a single receipt, and denying it blocked a pick that would
  // otherwise have worked.
  const pickFromLibrary = async () => {
    try {
      const picked = shotFromLibraryResult(
        await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ["images"],
          quality: 0.85,
          // iOS hands back the original otherwise: an iPhone photo is HEIC,
          // which the parsing models cannot read (w21/108). Compatible
          // transcodes it to JPEG.
          preferredAssetRepresentationMode:
            ImagePicker.UIImagePickerPreferredAssetRepresentationMode
              .Compatible,
        }),
      );
      if (picked) {
        if (receiptTooLarge(picked)) {
          // Never started: an upload that can only fail as unreadable.
          void deleteReceiptShot(picked.uri);
          Alert.alert(t("receiptTooLarge"));
          return;
        }
        keepPhoto(picked);
      }
    } catch {
      // Only a genuine picker rejection reaches here — a device that restricts
      // photo access outright, or a picker that could not be presented.
      Alert.alert(t("receiptLibraryPermission"));
    }
  };

  const handleCapture = (captured: CapturedShot) => {
    if (receiptTooLarge(captured)) {
      void deleteReceiptShot(captured.uri);
      Alert.alert(t("receiptTooLarge"));
      return;
    }
    keepPhoto(captured);
  };

  const handleRetake = () => {
    workflow.reset();
    dropPhotos();
    setShot(null);
    failed.current = false;
  };

  const handleUpload = () => {
    if (!shot) return;
    workflow.startCapture(shot.uri, shot.mimeType, shot.filename, ledgerId);
  };

  // The same photo again, without going back through the camera or library:
  // after a dropped connection the paper receipt may be gone (w21/204). Re-arm
  // the failure haptic so a second failure is felt too.
  const handleRetry = () => {
    failed.current = false;
    handleUpload();
  };

  useEffect(() => {
    if (!launched.current && __DEV__ && testMode === "1") {
      launched.current = true;
      (async () => {
        try {
          const uri = `${LegacyFS.cacheDirectory}test-receipt.jpg`;
          await LegacyFS.writeAsStringAsync(uri, TEST_JPEG_B64, {
            encoding: LegacyFS.EncodingType.Base64,
          });
          keepPhoto({
            uri,
            mimeType: "image/jpeg",
            filename: "test-receipt.jpg",
          });
          await workflow.startCapture(
            uri,
            "image/jpeg",
            "test-receipt.jpg",
            ledgerId,
          );
        } catch (e) {
          console.error("testMode capture failed:", e);
        }
      })();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Parse succeeded — show what was read, then hand the fields to the real
  // transaction editor.
  //
  // `replace`, not `push`: it drops the camera from the stack so the form's
  // own router.back() after saving returns to where the scan started.
  //
  // The reveal is why this is a timer and not a straight `replace`: the parse
  // is the app's one piece of real magic and it used to land in silence. The
  // handoff is deliberately guarded to fire once — a re-render must not
  // re-track the event or queue a second navigation.
  useEffect(() => {
    const phase = workflow.phase;
    if (phase.kind !== "parsed" || handedOff.current) return;
    handedOff.current = true;

    haptics.success();

    revealTimer.current = setTimeout(
      () => {
        router.replace({
          pathname: "/(app)/add-transaction",
          params: {
            ledger: ledgerId,
            prefillDate: phase.date,
            prefillPayee: routeText(phase.payee),
            prefillNarration: routeText(phase.description),
            prefillSourceAccount: phase.sourceAccount,
            prefillTargetAccount: phase.targetAccount,
            prefillAmount: receiptAmountText(phase.amount),
            // Absent when the receipt's currency was not read: the form keeps
            // the ledger's and says so (w3-routine/697).
            ...(phase.currency ? { prefillCurrency: phase.currency } : {}),
          },
        });
      },
      screenReader.current ? REVEAL_DWELL_SCREEN_READER_MS : REVEAL_DWELL_MS,
    );
  }, [workflow.phase, router, ledgerId]);

  // A failed parse should feel different from a successful one, not just read
  // differently. `PreviewView` already renders the reason.
  useEffect(() => {
    if (workflow.phase.kind !== "error" || failed.current) return;
    failed.current = true;
    haptics.error();
  }, [workflow.phase]);

  useEffect(
    () => () => {
      if (revealTimer.current) clearTimeout(revealTimer.current);
    },
    [],
  );

  const renderBody = () => {
    if (!shot) {
      return (
        <CameraView
          onCapture={handleCapture}
          onPickFromLibrary={pickFromLibrary}
          onClose={() => router.back()}
          contentTop={contentTop}
        />
      );
    }

    const { phase } = workflow;
    // "parsed" holds the reveal until the handoff fires; falling through to
    // "preview" would flash the Retake/Upload buttons back up on the way out.
    const status =
      phase.kind === "uploading"
        ? "uploading"
        : phase.kind === "parsing"
          ? "parsing"
          : phase.kind === "parsed"
            ? "revealed"
            : phase.kind === "error"
              ? "error"
              : "preview";

    return (
      <PreviewView
        shot={shot}
        status={status}
        contentTop={contentTop}
        errorMessage={
          phase.kind === "error" ? t(receiptErrorKey(phase.message)) : undefined
        }
        reveal={
          phase.kind === "parsed"
            ? receiptRevealFields(
                phase,
                phase.currency ?? primaryCurrency,
                locale,
              )
            : undefined
        }
        onRetake={handleRetake}
        onUpload={handleUpload}
        onRetry={
          phase.kind === "error" && receiptCanRetry(phase.message)
            ? handleRetry
            : undefined
        }
        onCancel={() => router.back()}
        // In place of the camera, as the parsed receipt's form does: with the
        // allowance spent there is nothing left to scan here, and Back from
        // the plan returns to where the scan started.
        onSeePlans={
          quotaOffer.offered ? () => router.replace("/(app)/plan") : undefined
        }
        onCancelBusy={workflow.cancel}
        uploadPercent={phase.kind === "uploading" ? phase.percent : undefined}
      />
    );
  };

  return (
    <View style={styles.container}>
      <StatusBar style="light" />
      {renderBody()}
      {/* Taps go through to the camera's controls. */}
      <View
        style={[styles.ledger, { top: nameTop }]}
        pointerEvents="none"
        onLayout={({ nativeEvent }) => setNameHeight(nativeEvent.layout.height)}
      >
        <FormLedgerName style={styles.ledgerName} />
      </View>
    </View>
  );
};

export const ReceiptCaptureScreen = memo(function ReceiptCaptureScreen() {
  return (
    <LedgerGuard>
      <ReceiptCaptureScreenImpl />
    </LedgerGuard>
  );
});
