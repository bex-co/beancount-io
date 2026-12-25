import { entryLocationLabel, entrySourceText } from "./source-text";
import { CardLoadFailure } from "@/components/card-load-failure";
import React, { useState } from "react";
import { disclosureAccessibility } from "@/common/accessibility";
import {
  Text,
  View,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
  useWindowDimensions,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { fonts, fontSizes, fontWeights } from "@/common/theme";
import { useTheme, useThemeStyle } from "@/common/hooks";
import { useTranslations } from "@/common/hooks/use-translations";
import { LEADING_TEXT_ALIGN, LTR_SOURCE } from "@/common/rtl";
import { GetLedgerEntryContextQuery } from "@/generated-graphql/graphql";
import { ColorTheme } from "@/types/theme-props";
import { formatEntryBalances } from "./format-entry-balances";
import { BalanceSection } from "./balance-section";
import { LoadingTile } from "@/components/loading-tile";

const getStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    loadingContainer: {
      marginTop: 20,
      borderWidth: 1,
      borderColor: theme.controlBorder,
      borderRadius: 12,
      overflow: "hidden",
      backgroundColor: theme.white,
    },
    loadingHeader: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingHorizontal: 16,
      paddingVertical: 16,
      backgroundColor: theme.controlFill,
    },
    loadingIcon: {
      width: 22,
      height: 22,
      borderRadius: 11,
    },
    loadingCopy: {
      flex: 1,
      gap: 7,
    },
    loadingTitle: {
      height: 16,
      width: 120,
    },
    loadingMeta: {
      height: 12,
      width: 90,
    },
    loadingChevron: {
      width: 18,
      height: 18,
      borderRadius: 9,
    },
    // With the tile's own 12 pt above its text, the failure starts 20 pt
    // under the section before it, where the card's edge would be.
    failure: {
      marginTop: 8,
    },
    contextCard: {
      marginTop: 20,
      borderWidth: 1,
      borderColor: theme.controlBorder,
      borderRadius: 12,
      overflow: "hidden",
      backgroundColor: theme.white,
    },
    contextHeader: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingHorizontal: 16,
      paddingVertical: 15,
      backgroundColor: theme.controlFill,
    },
    contextHeaderCopy: {
      flex: 1,
      minWidth: 0,
    },
    contextHeaderText: {
      fontSize: fontSizes.md,
      fontWeight: fontWeights.medium,
      color: theme.black80,
      textAlign: LEADING_TEXT_ALIGN,
    },
    contextLocation: {
      marginTop: 4,
      fontSize: fontSizes.xs,
      fontFamily: fonts.mono,
      color: theme.black80,
    },
    // A sentence, unlike the file and line it shares its type with, which stay
    // at the left as code does (w22/041).
    staleNote: {
      textAlign: LEADING_TEXT_ALIGN,
    },
    contextContent: {
      padding: 12,
      backgroundColor: theme.white,
    },
    section: {
      marginBottom: 16,
    },
    sectionTitle: {
      fontSize: fontSizes.md,
      fontWeight: fontWeights.medium,
      color: theme.black80,
      marginBottom: 8,
      textAlign: LEADING_TEXT_ALIGN,
    },
    balancesContainer: {
      backgroundColor: theme.white,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: theme.controlBorder,
      overflow: "hidden",
    },
    sourceContainer: {
      borderWidth: 1,
      borderColor: theme.controlBorder,
      borderRadius: 8,
      overflow: "hidden",
      backgroundColor: theme.controlFill,
    },
    sourceScrollContent: {
      flexGrow: 1,
    },
    sourceText: {
      minHeight: 100,
      padding: 12,
      fontSize: fontSizes.sm,
      lineHeight: 20,
      fontFamily: fonts.mono,
      color: theme.text01,
      writingDirection: "ltr",
    },
    emptyState: {
      marginTop: 20,
      padding: 16,
      borderWidth: 1,
      borderColor: theme.controlBorder,
      borderRadius: 12,
      backgroundColor: theme.controlFill,
    },
    emptyStateText: {
      fontSize: fontSizes.md,
      color: theme.black80,
      textAlign: "center",
    },
  });

interface EntryContextEntry {
  meta?: {
    filename?: string;
    lineno?: number;
  };
}

interface EntryContextProps {
  /** The caller's read of this entry's context. */
  contextData?: GetLedgerEntryContextQuery["getLedgerEntryContext"] | null;
  contextLoading?: boolean;
  /** That read's failure. */
  contextError?: Error;
  /** Re-reads it; a returned promise keeps Try again busy until it settles. */
  onRetryContext: () => unknown;
}

/**
 * Read-only context for a directive: where it lives in the ledger file, the
 * balances around it, and its source. Rendered inline by transaction detail,
 * from the read that screen makes for the checksum Edit and Delete carry.
 *
 * It never reads on its own. A fallback read of its own, made when the
 * screen's had failed, showed numbers it had just loaded under the other
 * read's "may be out of date" note, and could not bring Edit and Delete back:
 * only a retry of the screen's read can (w23-routine/355).
 */
export const EntryContext: React.FC<EntryContextProps> = ({
  contextData,
  contextLoading = false,
  contextError,
  onRetryContext,
}) => {
  const styles = useThemeStyle(getStyles);
  const theme = useTheme().colorTheme;
  const { t } = useTranslations();
  // Keys re-measure the Texts after a live text-size change (w22/022).
  const { fontScale } = useWindowDimensions();
  const [isContextOpen, setIsContextOpen] = useState(false);

  const entryMeta = (contextData?.entry as unknown as EntryContextEntry)?.meta;
  const entryFilename = entryMeta?.filename ?? "";
  const entryLineNumber = entryMeta?.lineno ?? "";

  const balancesBefore = formatEntryBalances(contextData?.balances_before);
  const balancesAfter = formatEntryBalances(contextData?.balances_after);
  const hasBalances = balancesBefore.length > 0 || balancesAfter.length > 0;

  if (contextLoading) {
    return (
      <View style={styles.loadingContainer}>
        <View style={styles.loadingHeader}>
          <LoadingTile style={styles.loadingIcon} />
          <View style={styles.loadingCopy}>
            <LoadingTile style={styles.loadingTitle} />
            <LoadingTile style={styles.loadingMeta} />
          </View>
          <LoadingTile style={styles.loadingChevron} />
        </View>
      </View>
    );
  }

  // Only a failure with nothing cached replaces the context: translated, with
  // Try again, never transport text. Cached context stays under a note
  // (w21/118). `flush`: the screen's column already insets it, in line with
  // the section titles above (w23-routine/352).
  if (contextError && !contextData) {
    return (
      <View style={styles.failure}>
        <CardLoadFailure flush onRetry={onRetryContext} />
      </View>
    );
  }
  const staleNote = contextError ? (
    <Text
      key={`stale-${fontScale}`}
      style={[styles.contextLocation, styles.staleNote]}
    >
      {t("staleDataNotice")}
    </Text>
  ) : null;

  if (!contextData) {
    return (
      <View style={styles.emptyState}>
        <Text key={`empty-${fontScale}`} style={styles.emptyStateText}>
          {t("journalNoData")}
        </Text>
      </View>
    );
  }

  return (
    <View style={styles.contextCard}>
      <TouchableOpacity
        style={styles.contextHeader}
        onPress={() => setIsContextOpen((open) => !open)}
        activeOpacity={0.7}
        accessibilityRole="button"
        // Its text alone: the code and chevron glyphs read as "U+F…"
        // (w21/141).
        accessibilityLabel={t("journalEntryContext")}
        accessibilityValue={{
          text: [
            entryFilename && entryLineNumber
              ? `${entryFilename}:${entryLineNumber}`
              : null,
            contextError ? t("staleDataNotice") : null,
          ]
            .filter(Boolean)
            .join(", "),
        }}
        {...disclosureAccessibility(isContextOpen, t)}
      >
        <Ionicons name="code-slash-outline" size={20} color={theme.black80} />
        <View style={styles.contextHeaderCopy}>
          <Text key={`header-${fontScale}`} style={styles.contextHeaderText}>
            {t("journalEntryContext")}
          </Text>
          {entryFilename && entryLineNumber ? (
            // Cut at the head, not the tail: the line number is what tells
            // two entries in one file apart (w21/433).
            <Text
              key={`location-${fontScale}`}
              style={styles.contextLocation}
              numberOfLines={1}
              ellipsizeMode="head"
            >
              {entryLocationLabel(entryFilename, entryLineNumber)}
            </Text>
          ) : null}
          {staleNote}
        </View>
        <Ionicons
          name={isContextOpen ? "chevron-up" : "chevron-down"}
          size={20}
          color={theme.black80}
        />
      </TouchableOpacity>

      {isContextOpen && (
        <View style={styles.contextContent}>
          {hasBalances && (
            <View style={styles.section}>
              <View style={styles.balancesContainer}>
                <BalanceSection
                  title={t("journalBalancesBefore")}
                  balances={balancesBefore}
                />
                <BalanceSection
                  title={t("journalBalancesAfter")}
                  balances={balancesAfter}
                />
              </View>
            </View>
          )}

          <View style={styles.section}>
            <Text
              key={`source-title-${fontScale}`}
              style={styles.sectionTitle}
              accessibilityRole="header"
            >
              {t("journalSource")}
            </Text>
            <View style={styles.sourceContainer}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={LTR_SOURCE}
                contentContainerStyle={[LTR_SOURCE, styles.sourceScrollContent]}
              >
                <Text
                  key={`source-${fontScale}`}
                  style={styles.sourceText}
                  selectable
                >
                  {entrySourceText(contextData.slice || "")}
                </Text>
              </ScrollView>
            </View>
          </View>
        </View>
      )}
    </View>
  );
};
