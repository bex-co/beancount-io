export interface TranslationEntry {
  message: string;
  description: string;
}

const ptEvents: Record<string, TranslationEntry> = {
  "page.events.description": {
    message: "Descrição",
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
    message: "(sem tipo)",
    description: "Label for an event whose type is empty, in the type filter",
  },
  "page.events.noEventsFound": {
    message: "Nenhum evento encontrado",
    description: "Empty state title when no events exist",
  },
  "page.events.noEventsFoundForLedger": {
    message: "Nenhum evento encontrado para este livro-razão.",
    description: "Empty state description for no events",
  },
  "page.events.noEventsMatchFilters": {
    message: "Nenhum evento corresponde aos seus filtros atuais.",
    description: "Message when filters produce no results",
  },
  "page.events.searchEvents": {
    message: "Pesquisar eventos...",
    description: "Placeholder for event search input",
  },
};

export default ptEvents;
