import { exampleCardAccessibilityLabel } from "./example-card-label";
import { EXAMPLE_TITLE_KEYS } from "./example-titles";
import {
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { EXAMPLE_IDS, type ExampleId } from "@/common/guest/guest-state";
import { useTranslations } from "@/common/hooks/use-translations";
import { LEADING_TEXT_ALIGN } from "@/common/rtl";
import { useTheme } from "@/common/theme";
import { Button } from "@/components/button";
import { LoadingTile } from "@/components/loading-tile";
import { PressableScale } from "@/components/pressable-scale";

import type { ExampleAvailability } from "./use-example-catalog";
const titles = EXAMPLE_TITLE_KEYS;
const descriptions = [
  "guestExampleDescription0",
  "guestExampleDescription1",
  "guestExampleDescription2",
];

const styles = StyleSheet.create({
  content: { padding: 20, gap: 16, flexGrow: 1 },
  description: { fontSize: 16, lineHeight: 24, textAlign: LEADING_TEXT_ALIGN },
  card: {
    padding: 16,
    gap: 8,
    borderWidth: 1,
    borderRadius: 16,
    minHeight: 102,
  },
  name: {
    fontSize: 18,
    fontWeight: "600",
    lineHeight: 26,
    textAlign: LEADING_TEXT_ALIGN,
  },
  caption: { fontSize: 14, lineHeight: 20, textAlign: LEADING_TEXT_ALIGN },
});

export function ExampleSelector({
  onSelect,
  availability,
  onRetry,
  serverUrl,
}: {
  onSelect: (id: ExampleId) => void;
  availability: ExampleAvailability[] | null;
  onRetry: () => void;
  serverUrl: string;
}) {
  const { t } = useTranslations();
  const theme = useTheme().colorTheme;
  // Keys every text, so a text-size change while this is open remeasures them.
  const { fontScale } = useWindowDimensions();
  const hasConnectionError = availability?.includes("connection");
  // The caption under a card: its description, or why it cannot be opened.
  const exampleCaption = (index: number): string | null =>
    !availability
      ? null
      : availability[index] === "available"
        ? t(descriptions[index])
        : t(
            availability[index] === "connection"
              ? "guestConnectionError"
              : "guestUnavailable",
          );
  const noneAvailable = availability && !availability.includes("available");
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Text
        key={`introduction-${fontScale}`}
        style={[styles.description, { color: theme.black80 }]}
      >
        {t("guestIntroduction")}
      </Text>
      <Text
        key={`read-only-${fontScale}`}
        style={[styles.caption, { color: theme.black80 }]}
      >
        {t("guestReadOnly")} · {serverUrl}
      </Text>
      {EXAMPLE_IDS.map((id, index) => (
        <PressableScale
          key={id}
          testID={`guest-example-${index}`}
          accessibilityRole="button"
          accessibilityLabel={exampleCardAccessibilityLabel(
            t("discoveryOpen", { name: t(titles[index]) }),
            exampleCaption(index),
          )}
          accessibilityState={{
            disabled: availability?.[index] !== "available",
          }}
          disabled={availability?.[index] !== "available"}
          onPress={() => onSelect(id)}
          style={[
            styles.card,
            { backgroundColor: theme.white, borderColor: theme.black20 },
          ]}
        >
          <Text
            key={`name-${fontScale}`}
            style={[styles.name, { color: theme.text01 }]}
          >
            {t(titles[index])}
          </Text>
          {!availability ? (
            <View
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            >
              <Text
                key={`placeholder-${fontScale}`}
                style={[styles.caption, { opacity: 0 }]}
              >
                {t(descriptions[index])}
              </Text>
              <LoadingTile
                style={{
                  position: "absolute",
                  top: 0,
                  bottom: 0,
                  left: 0,
                  width: `${[92, 84, 88][index]}%`,
                }}
              />
            </View>
          ) : (
            <Text
              key={`caption-${fontScale}`}
              style={[styles.caption, { color: theme.black80 }]}
            >
              {exampleCaption(index)}
            </Text>
          )}
        </PressableScale>
      ))}
      {noneAvailable && (
        <Text
          key={`none-available-${fontScale}`}
          style={[styles.description, { color: theme.black80 }]}
        >
          {t(hasConnectionError ? "guestConnectionError" : "guestNoExamples")}
        </Text>
      )}
      {availability?.some((value) => value !== "available") && (
        <Button type="outline" onPress={onRetry}>
          {t("discoveryRetry")}
        </Button>
      )}
    </ScrollView>
  );
}
