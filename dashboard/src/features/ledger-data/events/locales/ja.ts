export interface TranslationEntry {
  message: string;
  description: string;
}

const jaEvents: Record<string, TranslationEntry> = {
  "page.events.description": {
    message: "説明",
    description: "Table column header for description",
  },
  "page.events.eventsCount": {
    message: "イベント: {filtered} / {total}",
    description: "Count of filtered events out of total",
  },
  "page.events.emptyType": {
    message: "（種類なし）",
    description: "Label for an event whose type is empty, in the type filter",
  },
  "page.events.noEventsFound": {
    message: "イベントが見つかりません",
    description: "Empty state title when no events exist",
  },
  "page.events.noEventsFoundForLedger": {
    message: "この元帳のイベントが見つかりません。",
    description: "Empty state description for no events",
  },
  "page.events.noEventsMatchFilters": {
    message: "現在のフィルターに一致するイベントがありません。",
    description: "Message when filters produce no results",
  },
  "page.events.searchEvents": {
    message: "イベントを検索...",
    description: "Placeholder for event search input",
  },
};

export default jaEvents;
