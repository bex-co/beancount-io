export interface TranslationEntry {
  message: string;
  description: string;
}

const bgEvents: Record<string, TranslationEntry> = {
  "page.events.description": {
    message: "Описание",
    description: "Table column header for description",
  },
  "page.events.eventsCount": {
    message: "Събития: {filtered} / {total}",
    description: "Count of filtered events out of total",
  },
  "page.events.emptyType": {
    message: "(без тип)",
    description: "Label for an event whose type is empty, in the type filter",
  },
  "page.events.noEventsFound": {
    message: "Няма намерени събития",
    description: "Empty state title when no events exist",
  },
  "page.events.noEventsFoundForLedger": {
    message: "Няма намерени събития за тази книга.",
    description: "Empty state description for no events",
  },
  "page.events.noEventsMatchFilters": {
    message: "Няма събития, които съответстват на текущите филтри.",
    description: "Message when filters produce no results",
  },
  "page.events.searchEvents": {
    message: "Търсене на събития...",
    description: "Placeholder for event search input",
  },
};

export default bgEvents;
