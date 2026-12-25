import { useEffect } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { ColorTheme } from "@/types/theme-props";
import { LEADING_TEXT_ALIGN } from "@/common/rtl";
import { fontSizes, fontWeights, useTheme } from "@/common/theme";
import { useDebouncedValue } from "@/common/hooks/use-debounced-value";
import { useThemeStyle } from "@/common/hooks/use-theme-style";
import { useTranslations } from "@/common/hooks/use-translations";
import { partSeparator } from "@/common/number-locale";
import { FeedSkeleton } from "./home-skeletons";
import { FadeInView } from "@/components/crossfade";
import { DashboardCard } from "@/components/dashboard-card";
import { useGetFeedQuery } from "@/generated-graphql/graphql";
import { FeedSource } from "@/generated-graphql/types";
import {
  feedQueryVariables,
  feedRowDate,
  feedRowTitle,
  pushSummary,
  feedRowAction,
  feedSourceLabelKey,
  feedCardIsEmpty,
  feedRowDetail,
  sortFeedItems,
  type FeedRowAction,
} from "./feed-logic";
import { useOpenFeedRow } from "../hooks/use-open-feed-row";
import { useCurrentUser } from "@/common/hooks/use-current-user";
import { getServerUrl } from "@/common/vars/server-url";
import { CardLoadFailure } from "@/components/card-load-failure";
import { selectCardLoadState } from "@/common/apollo/card-load-state";

const FEED_LIMIT = 5;

/**
 * How long a row's ledger is checked before the row shows a spinner. Checks
 * take 0.2 to 0.7 s, and a spinner for those would only flash.
 */
const SPINNER_AFTER_MS = 1000;

const getStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    row: {
      paddingVertical: 8,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.black20,
    },
    firstRow: {
      borderTopWidth: 0,
    },
    title: {
      fontSize: fontSizes.sm,
      fontWeight: fontWeights.regular,
      color: theme.text01,
      lineHeight: 18,
      textAlign: LEADING_TEXT_ALIGN,
    },
    meta: {
      marginTop: 2,
    },
    metaText: {
      fontSize: fontSizes.xs,
      color: theme.black80,
      textAlign: LEADING_TEXT_ALIGN,
    },
    hidden: {
      opacity: 0,
    },
    // The 20 pt spinner at the 15 pt height of the line it stands in for.
    spinner: {
      position: "absolute",
      top: 0,
      bottom: 0,
      start: -2.5,
      transform: [{ scale: 0.75 }],
    },
  });

type FeedRowProps = {
  title: string;
  link: string;
  publishedAt: unknown;
  source: FeedSource;
  subtitle: string | null;
  byline: string | null;
  isFirst: boolean;
  /** Its ledger is being checked. */
  opening: boolean;
  onOpen: (action: FeedRowAction) => void;
};

function FeedRow({
  title,
  link,
  publishedAt,
  source,
  subtitle,
  byline,
  isFirst,
  opening,
  onOpen,
}: FeedRowProps) {
  // Keyed on the text size: iOS keeps a Text's old measurement when it
  // changes with the app open (mobile/AGENTS.md; w21/015).
  const { fontScale } = useWindowDimensions();
  const styles = useThemeStyle(getStyles);
  const theme = useTheme().colorTheme;
  const { t, locale } = useTranslations();
  const showsSpinner = useDebouncedValue(opening, SPINNER_AFTER_MS) && opening;
  const action = feedRowAction(link, getServerUrl());

  // The count first, in the app's language: it was the cut-off last line
  // (w21/716).
  const push = subtitle ? pushSummary(subtitle) : null;
  const shownSubtitle = push
    ? `${t("feedPushCommits", { count: push.total })}\n${push.newest}`
    : subtitle;
  const sourceLabel = t(feedSourceLabelKey(source));
  const date = feedRowDate(publishedAt, source, locale);
  // Persian joins with "، ": a middle dot beside the date's digits read as its
  // zero `۰` (w23-routine/390).
  const metaText = [sourceLabel, date, byline]
    .filter(Boolean)
    .join(partSeparator(locale));

  return (
    <Pressable
      // No `disabled`: it adds the not-enabled trait, so a row with nothing to
      // open read "dimmed" (w21/851); no handler is enough.
      onPress={action ? () => onOpen(action) : undefined}
      accessibilityRole={action ? "button" : undefined}
      accessibilityState={{ busy: opening }}
      style={[styles.row, isFirst && styles.firstRow]}
    >
      <Text key={`title-${fontScale}`} style={styles.title} numberOfLines={2}>
        {feedRowTitle(title, source, t)}
      </Text>
      {subtitle ? (
        <Text
          key={`subtitle-${fontScale}`}
          style={styles.metaText}
          numberOfLines={2}
        >
          {shownSubtitle}
        </Text>
      ) : null}
      <View style={styles.meta}>
        {/* The spinner takes this line's place and keeps its room. */}
        <Text
          key={`meta-${fontScale}`}
          style={[styles.metaText, showsSpinner && styles.hidden]}
        >
          {metaText}
        </Text>
        {showsSpinner ? (
          <ActivityIndicator
            // `busy` above says it, not in the device's language.
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            size="small"
            color={theme.primary}
            style={styles.spinner}
          />
        ) : null}
      </View>
    </Pressable>
  );
}

type FeedCardProps = {
  refreshSignal?: number;
};

export function FeedCard({
  refreshSignal = 0,
}: FeedCardProps): JSX.Element | null {
  const { t, locale } = useTranslations();

  const { data, loading, error, refetch } = useGetFeedQuery({
    variables: feedQueryVariables(FEED_LIMIT, locale),
    fetchPolicy: "cache-and-network",
  });

  useEffect(() => {
    if (refreshSignal > 0) {
      refetch();
    }
  }, [refreshSignal, refetch]);

  const { openingRow, openRow } = useOpenFeedRow();
  const { user, displayName } = useCurrentUser();
  const items = sortFeedItems(data?.getFeed?.items ?? []);
  const loadState = selectCardLoadState({
    loading: loading,
    hasData: data !== undefined,
    error: error,
  });
  if (
    feedCardIsEmpty({
      failed: loadState === "failed",
      loading,
      itemCount: items.length,
    })
  ) {
    return null;
  }

  return (
    <DashboardCard title={t("latestUpdates")} bleed>
      {loadState === "failed" ? (
        <CardLoadFailure onRetry={() => refetch()} />
      ) : loading && items.length === 0 ? (
        <FeedSkeleton />
      ) : (
        <FadeInView style={{ paddingHorizontal: 16 }}>
          {items.map((item, index) => (
            <FeedRow
              key={item.id}
              title={item.title}
              link={item.link}
              publishedAt={item.publishedAt}
              source={item.source}
              {...feedRowDetail(item, {
                username: user?.username,
                names: [displayName, user?.email?.split("@")[0]],
              })}
              isFirst={index === 0}
              opening={openingRow === item.id}
              onOpen={(action) => void openRow(item.id, action)}
            />
          ))}
        </FadeInView>
      )}
    </DashboardCard>
  );
}
