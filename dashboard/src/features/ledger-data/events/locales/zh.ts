export interface TranslationEntry {
  message: string;
  description: string;
}

const zhEvents: Record<string, TranslationEntry> = {
  "page.events.description": {
    message: "描述",
    description: "Table column header for description",
  },
  "page.events.eventsCount": {
    message: "事件：{filtered} / {total}",
    description: "Count of filtered events out of total",
  },
  "page.events.emptyType": {
    message: "（无类型）",
    description: "Label for an event whose type is empty, in the type filter",
  },
  "page.events.noEventsFound": {
    message: "未找到事件",
    description: "Empty state title when no events exist",
  },
  "page.events.noEventsFoundForLedger": {
    message: "此账本未找到事件。",
    description: "Empty state description for no events",
  },
  "page.events.noEventsMatchFilters": {
    message: "没有事件符合你当前的筛选条件。",
    description: "Message when filters produce no results",
  },
  "page.events.searchEvents": {
    message: "搜索事件...",
    description: "Placeholder for event search input",
  },
};

export default zhEvents;
