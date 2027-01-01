export interface TranslationEntry {
  message: string;
  description: string;
}

const enEvents: Record<string, TranslationEntry> = {
  "page.events.description": {
    message: "Description",
    description: "Table column header for description",
  },
  "page.events.eventsCount": {
    message: "Events: {filtered} / {total}",
    description: "Count of filtered events out of total",
  },
  "page.events.emptyType": {
    message: "(no type)",
    description: "Label for an event whose type is empty, in the type filter",
  },
  "page.events.noEventsFound": {
    message: "No Events Found",
    description: "Empty state title when no events exist",
  },
  "page.events.noEventsFoundForLedger": {
    message: "No events found for this ledger.",
    description: "Empty state description for no events",
  },
  "page.events.noEventsMatchFilters": {
    message: "No events match your current filters.",
    description: "Message when filters produce no results",
  },
  "page.events.searchEvents": {
    message: "Search events...",
    description: "Placeholder for event search input",
  },
};

export default enEvents;
