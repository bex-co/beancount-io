export interface TranslationEntry {
  message: string;
  description: string;
}

const nlEvents: Record<string, TranslationEntry> = {
  "page.events.description": {
    message: "Beschrijving",
    description: "Table column header for description",
  },
  "page.events.events": {
    message: "Gebeurtenissen",
    description: "Events in the ledger",
  },
  "page.events.eventsCount": {
    message: "Gebeurtenissen: {filtered} / {total}",
    description: "Count of filtered events out of total",
  },
  "page.events.emptyType": {
    message: "(geen type)",
    description: "Label for an event whose type is empty, in the type filter",
  },
  "page.events.noEventsFound": {
    message: "Geen gebeurtenissen gevonden",
    description: "Empty state title when no events exist",
  },
  "page.events.noEventsFoundForLedger": {
    message: "Geen gebeurtenissen gevonden voor dit grootboek.",
    description: "Empty state description for no events",
  },
  "page.events.noEventsMatchFilters": {
    message: "Geen gebeurtenissen komen overeen met je huidige filters.",
    description: "Message when filters produce no results",
  },
  "page.events.searchEvents": {
    message: "Gebeurtenissen zoeken...",
    description: "Placeholder for event search input",
  },
};

export default nlEvents;
