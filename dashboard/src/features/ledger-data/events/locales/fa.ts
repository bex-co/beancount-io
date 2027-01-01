export interface TranslationEntry {
  message: string;
  description: string;
}

const faEvents: Record<string, TranslationEntry> = {
  "page.events.description": {
    message: "توضیحات",
    description: "Table column header for description",
  },
  "page.events.eventsCount": {
    message: "رویدادها: {filtered} / {total}",
    description: "Count of filtered events out of total",
  },
  "page.events.emptyType": {
    message: "(بدون نوع)",
    description: "Label for an event whose type is empty, in the type filter",
  },
  "page.events.noEventsFound": {
    message: "رویدادی یافت نشد",
    description: "Empty state title when no events exist",
  },
  "page.events.noEventsFoundForLedger": {
    message: "هیچ رویدادی برای این دفتر یافت نشد.",
    description: "Empty state description for no events",
  },
  "page.events.noEventsMatchFilters": {
    message: "هیچ رویدادی با فیلترهای انتخابی شما مطابقت ندارد.",
    description: "Message when filters produce no results",
  },
  "page.events.searchEvents": {
    message: "جستجوی رویدادها...",
    description: "Placeholder for event search input",
  },
};

export default faEvents;
