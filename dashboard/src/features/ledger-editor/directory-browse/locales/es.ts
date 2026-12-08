const esDirectoryBrowse: Record<
  string,
  { message: string; description: string }
> = {
  "ledgerEditor.cloneRepository": {
    message: "Clonar repositorio",
    description: "Header for clone repository dialog",
  },
  "ledgerEditor.signInToClone": {
    message: "Inicia sesión para clonar con Git",
    description: "Sign-in action in the Git Clone menu for a guest",
  },
  "ledgerEditor.downloadZip": {
    message: "Descargar ZIP",
    description: "Menu item to download as ZIP",
  },
  "ledgerEditor.downloadZipBlocked": {
    message:
      "Tu navegador bloqueó la descarga. Usa el enlace de abajo para iniciarla.",
    description:
      "Shown when the browser blocks the automatic ZIP download popup",
  },
  "ledgerEditor.downloadZipFailed": {
    message: "No se pudo preparar la descarga. Inténtalo de nuevo.",
    description: "Error shown when preparing the ZIP download fails",
  },
  "ledgerEditor.manageSshKeys": {
    message: "Administrar claves SSH",
    description: "Menu item for SSH key management",
  },
  "ledgerEditor.folderNotFound": {
    message: "No se encontró la carpeta: {path}",
    description:
      "Shown when a ledger folder path does not exist (contains {path})",
  },
  "ledgerEditor.thisDirectoryIsEmpty": {
    message: "Este directorio está vacío",
    description: "Message shown when directory has no contents",
  },
  "ledgerEditor.copyHttpCloneUrl": {
    message: "Copiar URL de clonación HTTP",
    description: "Accessible name for copying the HTTP clone URL",
  },
  "ledgerEditor.httpsBeaHint": {
    message:
      "Con la línea de comandos bea, ejecuta {command} una vez y Git iniciará sesión por ti. Sin ella:",
    description:
      "Above the username and password hint under the HTTPS clone URL, on a self-hosted server only: the bea CLI command that makes Git sign in by itself. {command} is the literal command `bea cloud git setup`",
  },
  "ledgerEditor.httpsCredentialHint": {
    message:
      "Usuario: cualquiera. Contraseña: un token de acceso personal, no la contraseña de tu cuenta.",
    description:
      "Under the HTTPS clone URL: what to type when git asks for a username and password",
  },
  "ledgerEditor.createAccessToken": {
    message: "Crear un token de acceso personal",
    description:
      "Link from the HTTPS clone option to the personal access token settings page",
  },
  "ledgerEditor.copySshCloneUrl": {
    message: "Copiar URL de clonación SSH",
    description: "Accessible name for copying the SSH clone URL",
  },
};

export default esDirectoryBrowse;
