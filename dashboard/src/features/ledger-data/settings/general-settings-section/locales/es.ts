export interface TranslationEntry {
  message: string;
  description: string;
}

const esGeneralSettingsSection: Record<string, TranslationEntry> = {
  "page.settings.description": {
    message: "Descripción",
    description: "Label for ledger description field in settings",
  },
  "page.settings.settingsUpdated": {
    message: "Configuración actualizada correctamente",
    description: "Success message when settings are saved",
  },
  "page.settings.ledgerNameDescription": {
    message: "Este nombre se mostrará en toda la aplicación",
    description: "Help text for ledger name field",
  },
  "page.settings.ledgerNameTaken": {
    message: "Ya existe un libro llamado {name}.",
    description:
      "Rename refusal when another ledger of the same owner already has the name; {name} is the slug",
  },
  "page.settings.generalSettings": {
    message: "Configuración general",
    description: "Section title for general settings",
  },
  "page.settings.generalSettingsDescription": {
    message: "Actualiza el nombre de tu libro mayor e información básica",
    description: "Description for general settings section",
  },
  "page.settings.ledgerDescriptionDescription": {
    message:
      "Esta descripción se utilizará para etiquetas meta SEO y ayuda a otros a comprender el propósito de tu libro mayor.",
    description: "Help text explaining the description field",
  },
  "page.settings.ledgerDescriptionPlaceholder": {
    message: "Ingresa una descripción para tu libro mayor (opcional)",
    description: "Placeholder text for description field",
  },
  "page.settings.generalSettingsDescriptionReadOnly": {
    message:
      "El nombre y la descripción de este libro contable. Solo los administradores del libro pueden cambiarlos.",
    description:
      "General settings description shown to viewers who cannot edit the ledger",
  },
};

export default esGeneralSettingsSection;
