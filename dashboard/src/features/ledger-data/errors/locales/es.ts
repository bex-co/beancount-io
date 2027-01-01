export interface TranslationEntry {
  message: string;
  description: string;
}

const esErrors: Record<string, TranslationEntry> = {
  "page.errors.allEntriesParsedSuccessfully": {
    message: "Todas las entradas se han analizado correctamente.",
    description: "Empty state description for no errors",
  },
  "page.errors.errorMessage": {
    message: "Mensaje de error",
    description: "Table column header for error message",
  },
  "page.errors.failedToLoadErrors": {
    message: "Error al cargar errores",
    description: "Error title when errors fail to load",
  },
  "page.errors.noErrorsFound": {
    message: "No se encontraron errores",
    description: "Empty state title when no errors exist",
  },
  "page.errors.unknownFile": {
    message: "Archivo desconocido",
    description: "Text shown when filename is unknown",
  },
};

export default esErrors;
