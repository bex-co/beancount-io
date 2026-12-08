const frDirectoryBrowse: Record<
  string,
  { message: string; description: string }
> = {
  "ledgerEditor.cloneRepository": {
    message: "Cloner le dépôt",
    description: "Header for clone repository dialog",
  },
  "ledgerEditor.signInToClone": {
    message: "Connectez-vous pour cloner avec Git",
    description: "Sign-in action in the Git Clone menu for a guest",
  },
  "ledgerEditor.downloadZip": {
    message: "Télécharger en ZIP",
    description: "Menu item to download as ZIP",
  },
  "ledgerEditor.downloadZipBlocked": {
    message:
      "Votre navigateur a bloqué le téléchargement. Utilisez le lien ci-dessous pour le lancer.",
    description:
      "Shown when the browser blocks the automatic ZIP download popup",
  },
  "ledgerEditor.downloadZipFailed": {
    message: "Impossible de préparer le téléchargement. Veuillez réessayer.",
    description: "Error shown when preparing the ZIP download fails",
  },
  "ledgerEditor.manageSshKeys": {
    message: "Gérer les clés SSH",
    description: "Menu item for SSH key management",
  },
  "ledgerEditor.folderNotFound": {
    message: "Dossier introuvable : {path}",
    description:
      "Shown when a ledger folder path does not exist (contains {path})",
  },
  "ledgerEditor.thisDirectoryIsEmpty": {
    message: "Ce répertoire est vide",
    description: "Message shown when directory has no contents",
  },
  "ledgerEditor.copyHttpCloneUrl": {
    message: "Copier l’URL de clonage HTTP",
    description: "Accessible name for copying the HTTP clone URL",
  },
  "ledgerEditor.httpsBeaHint": {
    message:
      "Avec la ligne de commande bea, exécutez {command} une fois et Git se connecte pour vous. Sans elle :",
    description:
      "Above the username and password hint under the HTTPS clone URL, on a self-hosted server only: the bea CLI command that makes Git sign in by itself. {command} is the literal command `bea cloud git setup`",
  },
  "ledgerEditor.httpsCredentialHint": {
    message:
      "Nom d'utilisateur : n'importe lequel. Mot de passe : un jeton d'accès personnel, pas le mot de passe de votre compte.",
    description:
      "Under the HTTPS clone URL: what to type when git asks for a username and password",
  },
  "ledgerEditor.createAccessToken": {
    message: "Créer un jeton d'accès personnel",
    description:
      "Link from the HTTPS clone option to the personal access token settings page",
  },
  "ledgerEditor.copySshCloneUrl": {
    message: "Copier l’URL de clonage SSH",
    description: "Accessible name for copying the SSH clone URL",
  },
};

export default frDirectoryBrowse;
