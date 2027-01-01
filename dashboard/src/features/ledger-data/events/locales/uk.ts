export interface TranslationEntry {
  message: string;
  description: string;
}

const ukEvents: Record<string, TranslationEntry> = {
  "page.events.description": {
    message: "Опис",
    description: "Table column header for description",
  },
  "page.events.eventsCount": {
    message: "Події: {filtered} / {total}",
    description: "Count of filtered events out of total",
  },
  "page.events.emptyType": {
    message: "(без типу)",
    description: "Label for an event whose type is empty, in the type filter",
  },
  "page.events.noEventsFound": {
    message: "Подій не знайдено",
    description: "Empty state title when no events exist",
  },
  "page.events.noEventsFoundForLedger": {
    message: "Для цієї книги не знайдено подій.",
    description: "Empty state description for no events",
  },
  "page.events.noEventsMatchFilters": {
    message: "Жодна подія не відповідає поточним фільтрам.",
    description: "Message when filters produce no results",
  },
  "page.events.searchEvents": {
    message: "Пошук подій...",
    description: "Placeholder for event search input",
  },
};

export default ukEvents;
