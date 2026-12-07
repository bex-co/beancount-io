export interface TranslationEntry {
  message: string;
  description: string;
}

const esEvents: Record<string, TranslationEntry> = {
  "page.events.description": {
    message: "Descripción",
    description: "Table column header for description",
  },
  "page.events.events": {
    message: "Eventos",
    description: "Events in the ledger",
  },
  "page.events.eventsCount": {
    message: "Eventos: {filtered} / {total}",
    description: "Count of filtered events out of total",
  },
  "page.events.emptyType": {
    message: "(sin tipo)",
    description: "Label for an event whose type is empty, in the type filter",
  },
  "page.events.noEventsFound": {
    message: "No se encontraron eventos",
    description: "Empty state title when no events exist",
  },
  "page.events.noEventsFoundForLedger": {
    message: "No se encontraron eventos para este libro mayor.",
    description: "Empty state description for no events",
  },
  "page.events.noEventsMatchFilters": {
    message: "Ningún evento coincide con tus filtros actuales.",
    description: "Message when filters produce no results",
  },
  "page.events.searchEvents": {
    message: "Buscar eventos...",
    description: "Placeholder for event search input",
  },
};

export default esEvents;
