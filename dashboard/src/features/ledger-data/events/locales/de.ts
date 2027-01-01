export interface TranslationEntry {
  message: string;
  description: string;
}

const deEvents: Record<string, TranslationEntry> = {
  "page.events.description": {
    message: "Beschreibung",
    description: "Table column header for description",
  },
  "page.events.eventsCount": {
    message: "Ereignisse: {filtered} / {total}",
    description: "Count of filtered events out of total",
  },
  "page.events.emptyType": {
    message: "(kein Typ)",
    description: "Label for an event whose type is empty, in the type filter",
  },
  "page.events.noEventsFound": {
    message: "Keine Ereignisse gefunden",
    description: "Empty state title when no events exist",
  },
  "page.events.noEventsFoundForLedger": {
    message: "Keine Ereignisse für dieses Hauptbuch gefunden.",
    description: "Empty state description for no events",
  },
  "page.events.noEventsMatchFilters": {
    message: "Keine Ereignisse entsprechen Ihren aktuellen Filtern.",
    description: "Message when filters produce no results",
  },
  "page.events.searchEvents": {
    message: "Ereignisse suchen...",
    description: "Placeholder for event search input",
  },
};

export default deEvents;
