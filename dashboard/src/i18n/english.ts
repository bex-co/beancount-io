import type { i18n as I18n } from "i18next";

/**
 * English for features with their own pages. The entry chunk every page
 * downloads carries the rest of the English catalog; each of these loads with
 * the chunk of its page, or of a part of it that another page shows, whose
 * module registers it before it renders (w1/m51). The server registers all of them when it starts
 * (`@/i18n/english-everywhere`), so every server render has all of English.
 */
const registered = new Set<Record<string, string>>();
const browserInstances = new Set<I18n>();

export function registerEnglish(messages: Record<string, string>): void {
  if (registered.has(messages)) return;
  registered.add(messages);
  for (const i18n of browserInstances)
    i18n.addResources("en", "translation", messages);
}

/** Gives an instance the English registered so far and, in the browser, later. */
export function addRegisteredEnglish(i18n: I18n): void {
  for (const messages of registered)
    i18n.addResources("en", "translation", messages);
  // A server render is one request: its instance must not outlive it here.
  if (!import.meta.env.SSR) browserInstances.add(i18n);
}
