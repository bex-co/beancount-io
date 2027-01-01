export interface TranslationEntry {
  message: string;
  description: string;
}

const frCommon: Record<string, TranslationEntry> = {
  "common.filteredTransactions_one": {
    message: "{shown} sur {count} transaction",
    description:
      "Polite filter feedback in Smart Import and Bank Sync. The noun agrees with the total {count}. The number of matches is {shown}.",
  },
  "common.filteredTransactions_many": {
    message: "{shown} sur {count} transactions",
    description:
      "Polite filter feedback in Smart Import and Bank Sync. The noun agrees with the total {count}. The number of matches is {shown}.",
  },
  "common.filteredTransactions_other": {
    message: "{shown} sur {count} transactions",
    description:
      "Polite filter feedback in Smart Import and Bank Sync. The noun agrees with the total {count}. The number of matches is {shown}.",
  },
  "common.moreItemsLoaded_one": {
    message: "{count} élément supplémentaire chargé",
    description: "Polite feedback with the number of newly loaded list items",
  },
  "common.moreItemsLoaded_many": {
    message: "{count} éléments supplémentaires chargés",
    description: "Polite feedback with the number of newly loaded list items",
  },
  "common.moreItemsLoaded_other": {
    message: "{count} éléments supplémentaires chargés",
    description: "Polite feedback with the number of newly loaded list items",
  },
  "common.noMoreResults": {
    message: "Aucun autre résultat",
    description: "Visible end-of-list feedback after all results have loaded",
  },
  "common.showingResultsRange": {
    message: "Affichage de {first}–{last} sur {total}",
    description: "Current pagination range and total result count",
  },

  "common.writeAccess.signIn": {
    message: "Se connecter",
    description: "Link to sign in from a write-only page",
  },
  "common.accountColumn": {
    message: "Compte",
    description: "Table column header for account names",
  },
  "common.actions": {
    message: "Actions",
    description: "Table header for actions column",
  },
  "common.back": {
    message: "Retour",
    description: "Button label to go back to previous page",
  },
  "common.bankAlsoConnected": {
    message:
      "La banque {institution} est aussi connectée à {ledgers}. La connexion peut s'y arrêter aussi et demander alors une nouvelle identification. Rien n'y est supprimé.",
    description:
      "Follows the question before a bank is disconnected or a ledger is deleted, which ends the user's connection to that bank. The same user has connected the same bank to other ledgers, and some banks then end those connections too; it is not known whether this one does - interpolation: {institution} is the bank's name, {ledgers} a list of one or more ledger names",
  },
  "common.beancountLogo": {
    message: "Logo Beancount",
    description: "Alt text for Beancount logo",
  },
  "common.cancel": {
    message: "Annuler",
    description: "Button label to cancel action",
  },
  "common.clearInput": {
    message: "Effacer",
    description: "Aria label for clear input button",
  },
  "common.closeDialog": {
    message: "Fermer",
    description: "Screen reader label for close dialog button",
  },
  "common.closeMessage": {
    message: "Fermer le message",
    description:
      "Screen reader label for the button that closes a toast message",
  },
  "common.collaboratorsLimit": {
    message: "Limite de collaborateurs",
    description: "Title for collaborator limit information",
  },
  "common.collaboratorsLimitReached": {
    message: "Limite de collaborateurs atteinte",
    description: "Title when collaborator limit is reached",
  },
  "common.collaboratorsUsage_many": {
    message: "{used} sur {max} collaborateurs",
    description: "Collaborator quota usage, pluralized by the limit",
  },
  "common.collaboratorsUsage_one": {
    message: "{used} sur {max} collaborateur",
    description: "Collaborator quota usage, pluralized by the limit",
  },
  "common.collaboratorsUsage_other": {
    message: "{used} sur {max} collaborateurs",
    description: "Collaborator quota usage, pluralized by the limit",
  },
  "common.copied": {
    message: "Copié",
    description: "Status message indicating content was copied",
  },
  "common.copy": {
    message: "Copier",
    description: "Button label to copy content",
  },
  "common.delete": {
    message: "Supprimer",
    description: "Button label to delete item",
  },
  "common.directives": {
    message: "directives",
    description:
      "Unit label for beancount directive count (e.g. '842 / 1000 directives')",
  },
  "common.directivesLimitApproaching": {
    message: "Vous approchez de la limite de votre forfait gratuit",
    description:
      "Secondary text shown when a ledger's directive usage is between 90% and 100% of the free-tier limit",
  },
  "common.directivesLimitReached": {
    message: "Limite du forfait gratuit atteinte",
    description:
      "Secondary text shown when a ledger's directive usage is at or over the free-tier limit",
  },
  "common.edit": {
    message: "Modifier",
    description: "Button label to edit item",
  },
  "common.editorFailedToLoad": {
    message:
      "L'éditeur n'a pas pu se charger. Rechargez la page pour réessayer.",
    description:
      "Message shown when editor initialization fails, with page reload as recovery",
  },
  "common.errorDescription": {
    message:
      "Nous avons rencontré une erreur inattendue. Veuillez réessayer ou retourner à la page précédente.",
    description: "Error page description",
  },
  "common.errorDetails": {
    message: "Détails de l'erreur",
    description: "Label for expandable error details section",
  },
  "common.errorOccurred": {
    message: "Une erreur est survenue",
    description: "Generic error message for error pages",
  },
  "common.errorTitle": {
    message: "Quelque chose s'est mal passé",
    description: "Error page title",
  },
  "common.failedToLoadData": {
    message: "Échec du chargement des données",
    description: "Error title when data fails to load",
  },
  "common.failedToLoadLedger": {
    message: "Échec du chargement du grand livre",
    description: "Error title when ledger fails to load",
  },
  "common.goBack": {
    message: "Retour",
    description: "Button text to go back to previous page",
  },
  "common.goHome": {
    message: "Accueil",
    description: "Button text to return to home page",
  },
  "common.goToNextPage": {
    message: "Aller à la page suivante",
    description: "Aria label for next page button",
  },
  "common.goToPreviousPage": {
    message: "Aller à la page précédente",
    description: "Aria label for previous page button",
  },
  "common.import": {
    message: "Importer",
    description: "Label for import dropdown button",
  },
  "common.manualImport": {
    message: "Ajouter une entrée",
    description: "Label for add entry menu item (opens new entry dialog)",
  },
  "common.manualImportDesc": {
    message: "Transaction, solde ou note",
    description: "Description for add entry menu item",
  },
  "common.smartImport": {
    message: "Import intelligent",
    description: "Label for smart import menu item (navigates to import page)",
  },
  "common.smartImportDesc": {
    message: "Relevés bancaires, CSV, PDF ou scans",
    description: "Description for smart import menu item",
  },
  "common.linkImport": {
    message: "Connecter une banque",
    description:
      "Label for link account menu item (navigates to Plaid bank linking page)",
  },
  "common.linkImportDesc": {
    message: "Synchroniser automatiquement les transactions",
    description:
      "Description for link account menu item, emphasizing automatic sync via Plaid vs. manual/file import",
  },
  "common.uploadReceipt": {
    message: "Télécharger un reçu",
    description:
      "Label for upload receipt menu item (navigates to receipt page)",
  },
  "common.uploadReceiptDesc": {
    message: "Scanner un reçu avec l'IA",
    description: "Description for upload receipt menu item",
  },
  "common.invalidParameters": {
    message: "Paramètres d'URL invalides",
    description: "Title for validation error page",
  },
  "common.invalidParametersDescription": {
    message:
      "Les paramètres d'URL fournis ne sont pas valides. Veuillez vérifier le lien et réessayer.",
    description: "Description for validation error page",
  },
  "common.ledgerNavigation": {
    message: "Grand livre",
    description: "Accessible name for the ledger sidebar navigation landmark",
  },
  "common.ledgerSettings": {
    message: "Paramètres du livre",
    description:
      "Navigation label for ledger-specific settings page in sidebar",
  },
  "common.ledgersLimit": {
    message: "Limite de registres",
    description: "Title for ledger limit information",
  },
  "common.ledgersLimitReached": {
    message: "Limite de registres atteinte",
    description: "Title when ledger limit is reached",
  },
  "common.ledgersUsage_many": {
    message: "{used} sur {max} registres",
    description: "Ledger quota usage, pluralized by the limit",
  },
  "common.ledgersUsage_one": {
    message: "{used} sur {max} registre",
    description: "Ledger quota usage, pluralized by the limit",
  },
  "common.ledgersUsage_other": {
    message: "{used} sur {max} registres",
    description: "Ledger quota usage, pluralized by the limit",
  },
  "common.loading": {
    message: "chargement...",
    description: "Loading state message",
  },
  "common.loadingData": {
    message: "Chargement des données...",
    description: "Generic loading state message",
  },
  "common.morePages": {
    message: "Plus de pages",
    description: "Screen reader label for pagination ellipsis",
  },
  "common.nearLimit": {
    message: "proche de la limite",
    description: "Indicator that user is close to their limit",
  },
  "common.networkConnectionFailed": {
    message: "Échec de la connexion réseau",
    description: "Error title when network connection fails",
  },
  "common.networkErrorDescription": {
    message:
      "Impossible de se connecter au serveur. Veuillez vérifier votre connexion Internet et réessayer.",
    description: "Detailed description of network error",
  },
  "common.next": {
    message: "Suivant",
    description: "Button label to proceed to next step",
  },
  "common.nextPage": {
    message: "Suivant",
    description: "Text label for next page button",
  },
  "common.noDataFound": {
    message: "Aucune donnée trouvée.",
    description: "Message when no data is available",
  },
  "common.notifications": {
    message: "Notifications",
    description:
      "Accessible name of the region every toast notification appears in; its keyboard shortcut (alt+T) is appended after it",
  },
  "common.noResultsFound": {
    message: "Aucun résultat trouvé.",
    description: "Message when search returns no results",
  },
  "common.otherColumn": {
    message: "Autre",
    description: "Table column header for other currencies/amounts",
  },
  "common.authorizationLinkInvalid": {
    message: "Lien de connexion incomplet",
    description:
      "Title of the 404 page for a malformed or expired OAuth authorization link",
  },
  "common.authorizationLinkInvalidDescription": {
    message:
      "Il manque des informations à ce lien d'autorisation ou il a expiré. Recommencez depuis l'application ou le service qui vous a envoyé ici.",
    description:
      "Explanation on the 404 page for a malformed or expired OAuth authorization link",
  },
  "common.attachmentUnavailable": {
    message: "Pièce jointe indisponible",
    description:
      "Title of the 404 page for a ledger attachment link that is missing or not accessible",
  },
  "common.attachmentUnavailableDescription": {
    message:
      "Ce fichier n'est pas dans le registre ou vous n'y avez pas accès. Ouvrez le registre pour trouver ses pièces jointes actuelles.",
    description:
      "Explanation on the 404 page for a ledger attachment link that is missing or not accessible",
  },
  "common.pageNotFound": {
    message: "Page non trouvée",
    description: "Title for 404 page",
  },
  "common.pageNotFoundDescription": {
    message: "La page que vous cherchez n'existe pas ou a été déplacée.",
    description: "Description for 404 page",
  },
  "common.paginationNav": {
    message: "pagination",
    description: "Aria label for pagination navigation",
  },
  "common.previous": {
    message: "Précédent",
    description: "Text label for previous page button",
  },
  "common.relatedPages": {
    message: "Pages connexes",
    description: "Aria label for related pages navigation",
  },
  "common.save": {
    message: "Enregistrer",
    description: "Button label to save changes",
  },
  "common.saving": {
    message: "Enregistrement...",
    description: "Saving state message",
  },
  "common.seeAlso": {
    message: "Pages connexes",
    description: "Heading for related pages navigation section",
  },
  "common.selectAView": {
    message: "Sélectionner une vue",
    description: "Placeholder for responsive tab trigger",
  },
  "common.dashboardNavigation": {
    message: "Tableau de bord",
    description:
      "Accessible name for the dashboard sidebar navigation landmark",
  },
  "common.dateInputFormat": {
    message: "Saisissez une date au format {pattern} ou {iso}",
    description:
      "Tooltip on date inputs naming the accepted formats. {pattern} is the active language's date order and {iso} is the ISO fallback.",
  },
  "common.selectDate": {
    message: "Sélectionner une date",
    description: "Screen reader label for date picker button",
  },
  "common.userMenu": {
    message: "Menu utilisateur",
    description: "Accessible name for the user account menu trigger",
  },
  "common.settings": {
    message: "Paramètres",
    description: "Navigation label for settings page",
  },
  "common.sidebar": {
    message: "Barre latérale",
    description: "Title for sidebar",
  },
  "common.sidebarDescription": {
    message: "Affiche la barre latérale mobile.",
    description: "Description of mobile sidebar for screen readers",
  },
  "common.skipToContent": {
    message: "Aller au contenu principal",
    description:
      "Skip link that moves keyboard focus past the primary sidebar into the main content region",
  },
  "common.stars": {
    message: "Étoiles",
    description: "Navigation label for starred ledgers page",
  },
  "common.status": {
    message: "Statut",
    description: "Table column header for status",
  },
  "common.toggleAccountChildren": {
    message: "Afficher ou masquer les enfants de {account}",
    description:
      "Accessible name for statement hierarchy expand/collapse buttons",
  },
  "common.toggleSidebar": {
    message: "Basculer la barre latérale",
    description: "Tooltip for toggle sidebar button",
  },
  "common.tryAgain": {
    message: "Réessayer",
    description: "Button to retry failed action",
  },
  "common.unexpectedError": {
    message:
      "Une erreur inattendue s'est produite lors du chargement du grand livre.",
    description: "Generic unexpected error message",
  },
  "common.unknown": {
    message: "Inconnu",
    description: "Placeholder for unknown or missing values",
  },
  "common.updating": {
    message: "mise à jour...",
    description: "Updating state message",
  },
  "common.upgradeToPro": {
    message: "Passer à Pro",
    description:
      "Short CTA button shown in the sidebar directive-usage indicator once a ledger is approaching or over its free-tier directive limit",
  },
  "common.billedTwiceAppStore": {
    message:
      "Vous payez en double : via Stripe et l’App Store. Résiliez l’un des deux dans Facturation, ou sur votre iPhone ou iPad.",
    description:
      "Banner: an account billed by Stripe and the App Store at once",
  },
  "common.billedTwiceGooglePlay": {
    message:
      "Vous payez en double : via Stripe et Google Play. Résiliez l’un des deux dans Facturation, ou sur Google Play.",
    description: "Banner: an account billed by Stripe and Google Play at once",
  },
  "common.billedTwiceByStores": {
    message:
      "Vous payez en double : deux abonnements de boutique se renouvellent. Résiliez-en un là où vous l’avez acheté.",
    description: "Banner: an account with two store subscriptions renewing",
  },
  "common.googlePlayPaymentProblem": {
    message:
      "Google Play n’a pas pu vous facturer ce forfait. Mettez à jour votre moyen de paiement pour le conserver.",
    description: "Banner: Google Play could not collect a renewal",
  },
  "common.upgradeInIosApp": {
    message: "Mettez à niveau dans l’app iOS",
    description: "Where an App Store subscriber upgrades",
  },
  "common.upgradeInAndroidApp": {
    message: "Mettez à niveau dans l’app Android",
    description: "Where a Google Play subscriber upgrades",
  },
  "common.ownerCanRaiseLimit": {
    message:
      "Seul le propriétaire de ce grand livre peut augmenter cette limite.",
    description: "A collaborator at a limit only the ledger owner can raise",
  },
  "common.ledgerSize": {
    message: "Taille du grand livre",
    description:
      "Label in the sidebar usage card: the space the open ledger's files take, attached documents included",
  },
  "common.ledgerSizeUsage": {
    message: "{used} sur {limit}",
    description:
      "The open ledger's size against the limit its owner's plan sets, in the sidebar usage card, e.g. '12.3 MB of 100 MB'. {used} and {limit} are sizes already written with their units",
  },
  "common.ledgerSizeLimitApproaching": {
    message: "Vous approchez de la limite de taille de ce grand livre",
    description:
      "The ledger owner, in the sidebar usage card, when the ledger's size is between 90% and 100% of the plan's size limit",
  },
  "common.ledgerSizeLimitReached": {
    message:
      "Ce grand livre a atteint sa limite de taille. Supprimer des fichiers ou des écritures libère de l’espace.",
    description:
      "The ledger owner, in the sidebar usage card, when the ledger's size has reached the plan's size limit",
  },
  "common.upgradeForSpace": {
    message: "Obtenir plus d’espace",
    description:
      "Short button in the sidebar usage card that opens Billing on the next plan, whose ledgers may be larger",
  },
  "common.ownerLedgerSizeLimit": {
    message:
      "Ce grand livre approche de la limite de taille de son propriétaire ({limit}). Supprimer des fichiers ou des écritures libère de l’espace ; seul le propriétaire peut augmenter la limite.",
    description:
      "A collaborator, in the sidebar usage card, when the ledger is at 90% or more of the size limit its owner's plan sets. {limit} is a size such as '100 MB'",
  },
  "common.upgradeToUnlock": {
    message: "Mettre à niveau pour débloquer",
    description: "Button text to upgrade subscription",
  },
  "common.userEmailFallback": {
    message: "utilisateur@exemple.fr",
    description: "Fallback email when user email is not available",
  },
  "common.userFallback": {
    message: "Utilisateur",
    description: "Fallback username when user data is not available",
  },
  "common.download": {
    message: "Télécharger",
    description: "Auto-generated from code usage",
  },
  "common.downloadFailed": {
    message: "Le fichier n'a pas pu être téléchargé. Veuillez réessayer.",
    description:
      "Error shown when the browser could not generate a file download",
  },
  "common.moreActions": {
    message: "Plus d’actions",
    description: "Label for dropdown menu with additional actions",
  },
  "common.learnMore": {
    message: "En savoir plus",
    description: "Link text to learn more about a topic",
  },
  "common.pageDescription.account": {
    message:
      "Vue des détails du compte pour {ledgerName}. Analysez les transactions, les soldes et l'historique du compte.",
    description: "Description for account page",
  },
  "common.pageDescription.ask": {
    message:
      "Consultez vos soldes, vérifiez vos opérations ou joignez des reçus et relevés (PDF, CSV, images) pour mettre à jour {ledgerName}.",
    description: "Description for AI ask page",
  },
  "common.pageDescription.balanceSheet": {
    message:
      "Vue du bilan pour {ledgerName}. Analysez les actifs, les passifs et les capitaux propres à tout moment.",
    description: "Description for balance sheet page",
  },
  "common.pageDescription.cashFlow": {
    message:
      "Consultez l'état des flux de trésorerie de {ledgerName}. Suivez les flux de trésorerie opérationnels, d'investissement et de financement au fil du temps.",
    description: "Description for cash flow page",
  },
  "common.pageDescription.commodities": {
    message:
      "Consultez les paires de cours enregistrées dans {ledgerName} et l'historique de taux de change de chacune.",
    description: "Description for commodities page",
  },
  "common.pageDescription.documents": {
    message:
      "Affichez les documents joints aux transactions dans {ledgerName}. Consultez les reçus, factures et documentation justificative.",
    description: "Description for documents page",
  },
  "common.pageDescription.errors": {
    message:
      "Vue des erreurs d'analyse et de validation dans {ledgerName}. Corrigez les problèmes pour garantir des rapports financiers précis.",
    description: "Description for errors page",
  },
  "common.pageDescription.events": {
    message:
      "Consultez les directives d'événement enregistrées dans {ledgerName}. Chaque entrée comporte une date, un type et une description : un changement de lieu ou d'employeur, par exemple.",
    description: "Description for events page",
  },
  "common.pageDescription.holdings": {
    message:
      "Analysez vos participations actuelles et votre portefeuille dans {ledgerName}. Affichez la répartition des actifs, les valeurs marchandes et les gains non réalisés.",
    description: "Description for holdings page",
  },
  "common.pageDescription.import": {
    message:
      "Ajoutez des transactions à {ledgerName} à partir de relevés bancaires ou reçus. Compatible avec CSV, PDF, OFX et images jusqu'à 10 Mo.",
    description: "Description for import page",
  },
  "common.pageDescription.incomeStatement": {
    message:
      "Vue des revenus et dépenses pour {ledgerName}. Suivez les revenus, les dépenses et la rentabilité au fil du temps.",
    description: "Description for income statement page",
  },
  "common.pageDescription.overview": {
    message:
      "Tableau de bord financier pour {ledgerName}. Consultez les soldes des comptes, les tendances de la valeur nette et les récapitulatifs des revenus/dépenses.",
    description: "Description for overview page",
  },
  "common.pageDescription.query": {
    message:
      "Exécutez des requêtes BQL (Beancount Query Language) sur {ledgerName}. Filtrez et analysez vos données financières avec une syntaxe similaire à SQL.",
    description: "Description for query page",
  },
  "common.pageDescription.settings": {
    message:
      "Configurez les paramètres pour {ledgerName}. Gérez le nom, la description, la visibilité et les collaborateurs du grand livre.",
    description: "Description for settings page",
  },
  "common.pageDescription.statistics": {
    message:
      "Vue des statistiques du grand livre pour {ledgerName}. Analysez les décomptes de transactions, l'utilisation des comptes et les métriques de qualité des données.",
    description: "Description for statistics page",
  },
  "common.pageDescription.trialBalance": {
    message:
      "Vue de la balance de vérification pour {ledgerName}. Vérifiez les débits et crédits dans tous les comptes.",
    description: "Description for trial balance page",
  },
  "common.postings": {
    message: "Écritures",
    description: "Auto-generated from code usage",
  },
  "common.relatedLinks.balanceSheet": {
    message: "Bilan",
    description: "Link label for balance sheet page",
  },
  "common.relatedLinks.cashFlow": {
    message: "Flux de trésorerie",
    description: "Link label for cash flow page",
  },
  "common.relatedLinks.commodities": {
    message: "Produits",
    description: "Link label for commodities page",
  },
  "common.relatedLinks.documents": {
    message: "Documents",
    description: "Link label for documents page",
  },
  "common.relatedLinks.errors": {
    message: "Erreurs",
    description: "Link label for errors page",
  },
  "common.relatedLinks.events": {
    message: "Événements",
    description: "Link label for events page",
  },
  "common.relatedLinks.files": {
    message: "Fichiers",
    description: "Link label for files page",
  },
  "common.relatedLinks.holdings": {
    message: "Avoirs",
    description: "Link label for holdings page",
  },
  "common.relatedLinks.import": {
    message: "Importer",
    description: "Link label for import page",
  },
  "common.relatedLinks.incomeStatement": {
    message: "Compte de résultat",
    description: "Link label for income statement page",
  },
  "common.relatedLinks.journal": {
    message: "Journal",
    description: "Link label for journal page",
  },
  "common.relatedLinks.overview": {
    message: "Vue d'ensemble",
    description: "Link label for overview page",
  },
  "common.relatedLinks.query": {
    message: "Requête",
    description: "Link label for query page",
  },
  "common.relatedLinks.statistics": {
    message: "Statistiques",
    description: "Link label for statistics page",
  },
  "common.relatedLinks.trialBalance": {
    message: "Balance de vérification",
    description: "Link label for trial balance page",
  },
  "common.relatedLinks.versionHistory": {
    message: "Historique des versions",
    description: "Link label for version history page",
  },
  "common.results": {
    message: "Résultats",
    description: "Auto-generated from code usage",
  },
  "common.success": {
    message: "Succès",
    description: "Auto-generated from code usage",
  },
  "common.assets": {
    message: "Actifs",
    description: "Assets category in accounting",
  },
  "component.conversionSelect.atCost": {
    message: "Au coût",
    description: "Conversion option for cost-based display",
  },
  "component.conversionSelect.atMarketValue": {
    message: "À la valeur de marché",
    description: "Conversion option for market value display",
  },
  "common.reports": {
    message: "Rapports",
    description: "Navigation group label for financial reports",
  },
  "common.advanced": {
    message: "Avancé",
    description: "Navigation group label for advanced ledger tools",
  },
  "common.helpAndSupport": {
    message: "Aide et assistance",
    description: "Accessible label for the help and support menu",
  },
  "common.helpCenter": {
    message: "Centre d’aide",
    description: "Menu item linking to product documentation",
  },
  "common.helpCenterDescription": {
    message: "Consultez les guides et la documentation",
    description: "Description for the help center menu item",
  },
  "common.communitySupport": {
    message: "Assistance communautaire",
    description: "Menu item linking to the community support channel",
  },
  "common.communitySupportDescription": {
    message: "Posez vos questions à la communauté sur Telegram",
    description: "Description for the community support menu item",
  },
  "common.requestFeature": {
    message: "Proposer une fonctionnalité",
    description: "Menu item linking to the feature request page on GitHub",
  },
  "common.requestFeatureDescription": {
    message: "Partagez vos idées ou signalez des bugs sur GitHub",
    description: "Description for the request a feature menu item",
  },
  "common.balanceSheet": {
    message: "Bilan",
    description: "Navigation label for balance sheet financial report",
  },
  "component.searchControls.filters": {
    message: "Filtres",
    description: "Button that opens reporting filters on narrow layouts",
  },
  "component.searchControls.done": {
    message: "Terminé",
    description:
      "Button at the foot of the phone filter sheet: filters apply as they are chosen, so this returns to the results",
  },
  "component.searchControls.filtersTitle": {
    message: "Filtres",
    description: "Title of the narrow reporting filters sheet",
  },
  "component.searchControls.filtersDescription": {
    message: "Modifier la période, le compte ou le payee/tag de cette page.",
    description: "Description under the narrow filters sheet title",
  },
  "component.searchControls.clearAll": {
    message: "Tout effacer",
    description: "Button text to clear all filters",
  },
  "component.conversionSelect.convertedTo": {
    message: "Converti en",
    description: "Prefix for currency conversion option",
  },
  "component.intervalSelect.daily": {
    message: "Quotidien",
    description: "Daily interval option",
  },
  "common.equity": {
    message: "Capitaux propres",
    description: "Equity category in accounting",
  },
  "component.errorState.title": {
    message: "Erreur lors du chargement des données",
    description: "Error message when data fails to load",
  },
  "common.expenses": {
    message: "Dépenses",
    description: "Expenses category in accounting",
  },
  "component.searchControls.failedToLoad": {
    message: "Échec du chargement des options de filtrage",
    description: "Error message when filter options fail to load",
  },
  "component.searchControls.filterByTagPayee": {
    message: "Filtrer par étiquette, bénéficiaire, ...",
    description: "Placeholder for filter input with tags and payees",
  },
  "component.markFilterLink.filterJournal": {
    message: "Filtrer le journal par {mark}",
    description:
      "Accessible name and tooltip of a #tag or ^link badge that opens the Journal filtered by it; {mark} is the tag or link, prefix included",
  },
  "component.markFilterLink.addToFilter": {
    message: "Filtrer par {mark}",
    description:
      "Accessible name and tooltip of a #tag or ^link on a Journal row that adds it to the filter of the list it is in; {mark} is the tag or link, prefix included",
  },
  "common.income": {
    message: "Revenus",
    description: "Income category in accounting",
  },
  "common.cashFlow": {
    message: "Flux de trésorerie",
    description: "Navigation label for cash flow financial report",
  },
  "common.incomeStatement": {
    message: "Compte de résultat",
    description: "Navigation label for income statement financial report",
  },
  "common.liabilities": {
    message: "Passifs",
    description: "Liabilities category in accounting",
  },
  "common.netProfit": {
    message: "Bénéfice net",
    description: "Label for net profit section",
  },
  "common.netWorth": {
    message: "Patrimoine net",
    description: "Label for net worth section",
  },
  "component.accountCombobox.noAccountsFound": {
    message: "Aucun compte trouvé",
    description: "Message when no accounts match search",
  },
  "component.suggestions.unavailable": {
    message:
      "Impossible de charger les suggestions. Vous pouvez tout de même saisir une valeur.",
    description:
      "Notice under a form field when its suggestions failed to load; the field still accepts typed text",
  },
  "component.sourceFileCombobox.placeholder": {
    message: "Rechercher des fichiers...",
    description: "Placeholder for ledger file search",
  },
  "component.sourceFileCombobox.noFilesFound": {
    message: "Aucun fichier trouvé",
    description: "Message when no ledger files match search",
  },
  "component.emptyState.title": {
    message: "Aucune donnée disponible",
    description: "Title when no data is available",
  },
  "component.emptyState.noDataForFilters": {
    message: "Aucune donnée pour les filtres sélectionnés",
    description: "Auto-generated from code usage",
  },
  "component.combobox.noMatchesFound": {
    message: "Aucune correspondance trouvée",
    description: "Message when search returns no results in combobox",
  },
  "component.ledgerActivity.committed": {
    message: "Commit dans {ledger}",
    description:
      "Activity line for a commit to a ledger, on the dashboard home's Activity feed and a profile's Recent Activity; {ledger} is the ledger's name",
  },
  "component.ledgerActivity.created": {
    message: "Livre {ledger} créé",
    description:
      "Activity line for a newly created ledger, on the dashboard home's Activity feed and a profile's Recent Activity; {ledger} is the ledger's name",
  },
  "common.overview": {
    message: "Vue d'ensemble",
    description: "Navigation label for overview/dashboard page",
  },
  "component.errorState.retry": {
    message: "Veuillez réessayer plus tard",
    description: "Generic retry message",
  },
  "component.intervalSelect.quarterly": {
    message: "Trimestriel",
    description: "Quarterly interval option",
  },
  "component.accountCombobox.placeholder": {
    message: "Rechercher des comptes...",
    description: "Placeholder for account search",
  },
  "component.accountCombobox.accountList": {
    message: "Comptes",
    description:
      "Accessible name of the list of accounts under the account search field",
  },
  "component.conversionSelect.placeholder": {
    message: "Sélectionner la conversion",
    description: "Placeholder for conversion select dropdown",
  },
  "component.intervalSelect.placeholder": {
    message: "Sélectionner la période",
    description: "Placeholder for interval select dropdown",
  },
  "component.searchControls.time": {
    message: "Période",
    description: "Placeholder for time filter",
  },
  "common.trialBalance": {
    message: "Balance de vérification",
    description: "Navigation label for trial balance report",
  },
  "component.combobox.placeholder": {
    message: "Tapez pour rechercher...",
    description: "Placeholder for search input in filter combobox",
  },
  "component.conversionSelect.units": {
    message: "Unités",
    description: "Conversion option for unit display",
  },
  "component.intervalSelect.yearly": {
    message: "Annuel",
    description: "Yearly interval option",
  },
  "component.intervalSelect.fiscalYear": {
    message: "Par exercice fiscal",
    description:
      "Fiscal year interval option, shown when the ledger's fiscal year is not the calendar year",
  },
  "component.intervalSelect.fiscalQuarter": {
    message: "Par trimestre fiscal",
    description:
      "Fiscal quarter interval option, shown when the ledger's fiscal year starts on the first of a month",
  },
  "component.searchControls.account": {
    message: "Compte",
    description: "Placeholder for account filter",
  },
  "common.error": {
    message: "Erreur",
    description: "Generic error label",
  },
  "common.draftSessionSignedOut": {
    message:
      "Vous avez été déconnecté. Reconnectez-vous dans un nouvel onglet, puis revenez ici pour enregistrer votre saisie.",
    description:
      "Notice next to an unsaved draft kept open when the user is signed out",
  },
  "common.signInRequired": {
    message: "Connexion requise",
    description:
      "Badge of a ledger's error page when the user must sign in to see it",
  },
  "common.errors.unauthenticated": {
    message: "Veuillez vous connecter pour continuer.",
    description: "Error shown when the user must sign in (UNAUTHENTICATED)",
  },
  "common.errors.forbidden": {
    message: "Vous n'avez pas la permission d'effectuer cette action.",
    description: "Error shown when the user lacks permission (FORBIDDEN)",
  },
  "common.errors.notFound": {
    message: "La ressource demandée est introuvable.",
    description: "Error shown when a resource does not exist (NOT_FOUND)",
  },
  "common.errors.badUserInput": {
    message:
      "Certaines informations fournies ne sont pas valides. Veuillez les vérifier et réessayer.",
    description: "Error shown for invalid client input (BAD_USER_INPUT)",
  },
  "common.errors.fileContentTooLarge": {
    message:
      "Le fichier doit faire au maximum 1 Mio. Divisez-le en fichiers plus petits et réessayez.",
    description:
      "Shown after a whole-file write is refused for its size. MiB is mebibyte.",
  },
  "common.discardDraftTitle": {
    message: "Abandonner votre saisie ?",
    description:
      "Title of the confirmation before a dialog with unsaved input closes",
  },
  "common.discardDraftDescription": {
    message: "Votre saisie n’a pas été enregistrée.",
    description:
      "Body of the confirmation before a dialog with unsaved input closes",
  },
  "common.keepEditing": {
    message: "Continuer la modification",
    description: "Button that keeps the dialog and its unsaved input open",
  },
  "common.discardDraft": {
    message: "Abandonner",
    description: "Button that closes the dialog and discards its unsaved input",
  },
  "common.leaveReadingTitle": {
    message: "Quitter pendant que l'IA travaille ?",
    description:
      "Title of the question before leaving a page while AI reads an uploaded receipt or statement, or suggests accounts (AI Fill)",
  },
  "common.leaveReadingDescription": {
    message:
      "Si vous quittez la page maintenant, le résultat sera perdu, et une autre tentative utilisera de nouveau des jetons d'IA.",
    description:
      "Body of the question before leaving a page while AI reads an uploaded receipt or statement, or suggests accounts (AI Fill)",
  },
  "common.leaveReadingStay": {
    message: "Rester",
    description: "Button that stays on the page until AI is done",
  },
  "common.leaveReadingLeave": {
    message: "Quitter la page",
    description: "Button that leaves the page and gives up AI's result",
  },
  "common.amountRecordedAs": {
    message: "Enregistré comme {value}",
    description:
      "Shown under an amount field when the booked ledger decimal differs from what was typed, such as 4,50 recorded as 4.50; {value} is that decimal",
  },
  "common.amountAmbiguous": {
    message: "Quel montant entendez-vous par « {text} » ?",
    description:
      "Question under an amount field when a lone separator before three digits could be a thousands group or a decimal, as in 4.500 in German; buttons with both readings follow it. {text} is what was typed",
  },
  "common.currencyFormat": {
    message: "Écrivez la devise en majuscules, par exemple USD.",
    description:
      "Form validation for a currency that is not in Beancount's commodity syntax, such as a lowercase usd",
  },
  "common.amountTooLong": {
    message: "Les montants peuvent compter au plus 28 chiffres.",
    description: "Form validation for an amount past the ledger's 28 digits",
  },
  "common.errors.invalidCurrency": {
    message:
      "« {value} » n’est pas une devise valide. Écrivez les devises en majuscules, par exemple USD.",
    description:
      "The ledger refused a write because a currency is not valid; {value} is the currency as typed",
  },
  "common.errors.invalidAmount": {
    message:
      "« {value} » n’est pas un montant lisible. Saisissez un nombre de 28 chiffres au plus.",
    description:
      "The ledger refused a write because an amount is not a number it can read; {value} is the amount as sent",
  },
  "common.errors.amountTooLong": {
    message:
      "« {value} » compte plus de 28 chiffres. Les montants peuvent compter au plus 28 chiffres.",
    description:
      "The ledger refused a write because an amount has more than 28 digits; {value} is the amount as sent",
  },
  "common.errors.invalidAccount": {
    message: "« {value} » n’est pas un nom de compte valide.",
    description:
      "The ledger refused a write because an account name is not valid; {value} is the name as typed",
  },
  "common.errors.invalidTag": {
    message: "« {value} » n’est pas une étiquette valide.",
    description:
      "The ledger refused a write because a tag is not valid; {value} is the tag as typed",
  },
  "common.errors.invalidLink": {
    message: "« {value} » n’est pas un lien valide.",
    description:
      "The ledger refused a write because a link is not valid; {value} is the link as typed",
  },
  "common.errors.invalidFlag": {
    message: "« {value} » n’est pas un indicateur valide.",
    description:
      "The ledger refused a write because a flag is not valid; {value} is the flag as typed",
  },
  "common.errors.invalidTimeFilter": {
    message:
      "Le filtre de période n'est pas une date ou une période que ce registre comprend. Essayez 2026, 2026-08, 2026-Q3, month ou une plage comme 2026-01 - 2026-06.",
    description:
      "Error when the header Time filter cannot be parsed; examples are literal filter syntax",
  },
  "common.errors.reversedTimeFilter": {
    message:
      "La période se termine avant de commencer. Saisissez d’abord la date la plus ancienne, par exemple 2026-01 - 2026-06.",
    description:
      "Error when the header Time range ends before it begins. The example is literal filter syntax",
  },
  "common.errors.invalidFilterExpression": {
    message:
      'L\'expression du filtre est illisible. Vérifiez les guillemets et la syntaxe, par exemple payee:"Coffee" ou #trip.',
    description:
      "Error when the header payee/tag filter expression cannot be parsed; examples are literal filter syntax",
  },
  "common.errors.filterPatternTooLong": {
    message:
      "Un motif dans le champ « Filtre » est trop long. Utilisez 256 caractères au maximum.",
    description:
      "Error when a regular expression in the header Filter field exceeds 256 characters",
  },
  "common.errors.filterPatternTooComplex": {
    message:
      "Un motif dans le champ « Filtre » est trop complexe. Une partie répétée peut correspondre au même texte de plusieurs façons. Supprimez une répétition superflue comme « .* ».",
    description:
      "Error when a regular expression in the header Filter field contains ambiguous repeats. Keep .* as written.",
  },
  "common.errors.filterTooDeep": {
    message:
      "L’expression du champ « Filtre » dépasse 100 niveaux d’imbrication. Supprimez les parenthèses inutiles ou les signes moins répétés.",
    description:
      "Error when the expression in the header Filter field exceeds 100 nested levels",
  },
  "common.errors.tooManyIntervals": {
    message:
      "Ce rapport serait découpé en plus d'intervalles qu'un rapport ne peut en afficher (au plus dix ans de jours). Choisissez un intervalle plus long ou restreignez le filtre de période.",
    description:
      "Error when the ledger refuses a report because its interval splits the period into more intervals than one report holds (3,660, ten years of days); the reader can pick a longer interval or narrow the header Time filter",
  },
  "common.errors.unsupportedConversion": {
    message:
      "Ce rapport ne peut pas être converti dans la devise choisie. Choisissez une autre conversion.",
    description:
      "Error when the server refuses a report's conversion (the Converted to <currency> choice in the report's conversion selector); the selector is shown below the message so the reader can pick another conversion, such as At Cost",
  },
  "common.errors.invalidAccountFilter": {
    message:
      "Le filtre de compte n'est ni un nom de compte ni un motif que ce registre sait lire. Essayez Expenses:Food, ou un motif comme Assets:Bank:(Checking|Savings) ou .*Food.*.",
    description:
      "Error when the header Account filter is neither an account name nor a pattern the ledger can compile; examples are literal account syntax",
  },
  "common.errors.accountFilterTooLong": {
    message:
      "Le filtre de compte est trop long. Utilisez 256 caractères au maximum.",
    description: "Error when the header Account filter exceeds 256 characters",
  },
  "common.errors.accountFilterTooComplex": {
    message:
      "Le motif du filtre de compte est trop complexe. Une partie répétée peut correspondre au même texte de plusieurs façons. Supprimez une répétition superflue comme « .* ».",
    description:
      "Error when the header Account filter contains ambiguous repeats. Keep .* as written.",
  },
  "common.errors.validationFailed": {
    message:
      "La validation a échoué. Veuillez vérifier vos informations et réessayer.",
    description: "Error shown when input validation fails (VALIDATION_FAILED)",
  },
  "common.errors.billedByAppStore": {
    message:
      "Ce forfait est facturé via l’App Store. Gérez-le sur votre iPhone ou iPad : Réglages → votre nom → Abonnements.",
    description:
      "A Stripe action refused because the App Store bills this plan (BILLED_BY_STORE)",
  },
  "common.errors.billedByGooglePlay": {
    message:
      "Ce forfait est facturé via Google Play. Gérez-le sur la page des abonnements de Google Play.",
    description:
      "A Stripe action refused because Google Play bills this plan (BILLED_BY_STORE)",
  },
  "common.errors.ownerLimitReached": {
    message:
      "Ce grand livre a atteint la limite du forfait de son propriétaire. Le propriétaire peut l’augmenter.",
    description:
      "A limit set by the ledger owner's plan (RESOURCE_LIMIT_REACHED, LEDGER_OWNER)",
  },
  "common.errors.limitReached": {
    message:
      "Vous avez atteint une limite qu’une mise à niveau ne modifie pas.",
    description: "A limit no plan sets (RESOURCE_LIMIT_REACHED with no owner)",
  },
  "common.errors.ledgerSizeLimitReached": {
    message:
      "Cette modification ferait dépasser au grand livre sa limite de taille. Supprimer des fichiers ou des écritures libère de l’espace, et seul le forfait du propriétaire du grand livre peut augmenter la limite.",
    description:
      "A write refused because the ledger would grow past the size limit its owner's plan sets (RESOURCE_LIMIT_REACHED, resource ledgerSizeKb), where the sizes are not known",
  },
  "common.errors.ledgerSizeOwnerUpgrade": {
    message:
      "Cette modification porterait le grand livre à {size}, au-delà de sa limite de taille de {limit}. Supprimez des fichiers ou des écritures pour libérer de l’espace, ou passez à un forfait supérieur pour augmenter la limite.",
    description:
      "The ledger's owner, where billing is shown: a write refused because the ledger would grow past its plan's size limit. {size} is the size the change would leave and {limit} the limit, both written with units, such as '100.4 MB' and '100 MB'",
  },
  "common.errors.ledgerSizeOwner": {
    message:
      "Cette modification porterait le grand livre à {size}, au-delà de sa limite de taille de {limit}. Supprimez des fichiers ou des écritures pour libérer de l’espace.",
    description:
      "The ledger's owner, where billing is hidden (inside the mobile app): a write refused because the ledger would grow past its plan's size limit. {size} is the size the change would leave and {limit} the limit, both written with units",
  },
  "common.errors.ledgerSizeOwnerPlan": {
    message:
      "Cette modification porterait le grand livre à {size}, au-delà de sa limite de taille de {limit}. Supprimer des fichiers ou des écritures libère de l’espace ; seul le propriétaire du grand livre peut augmenter la limite.",
    description:
      "A collaborator (or a reader not known to be the owner): a write refused because the ledger would grow past the size limit its owner's plan sets; no purchase is offered. {size} is the size the change would leave and {limit} the limit, both written with units",
  },
  "common.errors.entryMaybeSaved": {
    message:
      "Cette écriture était encore en cours d'enregistrement ; elle est peut-être déjà dans votre registre. Vérifiez le journal avant de l'enregistrer à nouveau.",
    description:
      "Shown when an entry save was still in progress after every retry (w3-routine/m61)",
  },
  "common.errors.ledgerCreateUnconfirmed": {
    message:
      "Le serveur n’a pas confirmé le nouveau grand livre. Choisissez à nouveau « Créer un grand livre ». Il ne sera pas créé deux fois.",
    description:
      "Shown when no answer came back to a new ledger, which may exist: creating it again opens it. Names the button of page.dashboard.createLedger",
  },
  "common.errors.conflict": {
    message:
      "Cette modification est en conflit avec l'état actuel. Veuillez actualiser la page et réessayer.",
    description:
      "Error shown when a change conflicts with current state (CONFLICT)",
  },
  "common.errors.rateLimited": {
    message: "Trop de requêtes. Veuillez patienter un instant et réessayer.",
    description: "Error shown when the user is rate limited (RATE_LIMITED)",
  },
  "common.errors.internal": {
    message:
      "Une erreur s'est produite de notre côté. Veuillez réessayer plus tard.",
    description:
      "Error shown for unexpected server errors (INTERNAL_SERVER_ERROR)",
  },
  "common.errors.serviceUnavailable": {
    message:
      "Le service est temporairement indisponible. Veuillez réessayer sous peu.",
    description:
      "Error shown when a backing service is down (SERVICE_UNAVAILABLE)",
  },
  "common.errors.aiTokensUsed": {
    message:
      "Cette tentative a utilisé une partie des jetons d'IA de ce mois-ci.",
    description:
      "Follows the message of a failed AI request, such as a parse or a category suggestion, that the AI had answered, so it counts in the month's AI tokens",
  },
  "common.errors.resourceLimitReached": {
    message:
      "Vous avez atteint la limite de votre forfait. Passez à un forfait supérieur pour continuer.",
    description:
      "Error shown when a plan resource limit is hit (RESOURCE_LIMIT_REACHED)",
  },
  "common.errors.operationNotAllowed": {
    message: "Cette action n'est pas autorisée.",
    description:
      "Error shown when business rules forbid the action (OPERATION_NOT_ALLOWED)",
  },
  "common.errors.premiumRequired": {
    message: "Cette fonctionnalité nécessite un abonnement Premium.",
    description:
      "Error shown when a feature needs a premium plan (PREMIUM_REQUIRED)",
  },
  "common.errors.unbalanced": {
    message:
      "Les écritures ne sont pas équilibrées. Ajustez un montant et réessayez.",
    description:
      "Error shown when the ledger refuses a transaction whose postings do not balance (UNBALANCED)",
  },
  "common.errors.notConfigured": {
    message: "Cette fonctionnalité n'est pas configurée sur ce serveur.",
    description:
      "Lead-in shown before the server's own message and operator hint when the deployment has not configured a feature, such as the AI model or file storage (CONFIGURATION_ERROR)",
  },
  "common.writeLeftErrors": {
    message:
      "Enregistré, mais votre grand livre signale maintenant une erreur : {error}",
    description:
      "Warning after a write that succeeded but left the ledger with a new validation error; {error} is the first new error",
  },
  "common.viewErrors": {
    message: "Voir les erreurs",
    description: "Action that opens the ledger's Errors page",
  },
  "common.errors.wouldBreakLedger": {
    message: "Cela ajouterait une erreur à votre grand livre : {detail}",
    description:
      "Error shown when the ledger refuses entries that would add bean-check errors; {detail} is the ledger’s own error text, e.g. Duplicate open directive for Assets:Cash (main.bean:74)",
  },
  "common.errors.network": {
    message:
      "Problème de connexion. Vérifiez votre connexion internet et réessayez.",
    description:
      "Error shown when the network request itself fails (offline, DNS)",
  },
  "common.errors.generic": {
    message: "Une erreur s'est produite. Veuillez réessayer.",
    description: "Generic fallback error message for unrecognized errors",
  },
  "common.errorBoundary.title": {
    message: "Une erreur s'est produite",
    description: "Title of the error boundary fallback panel",
  },
  "common.errorBoundary.description": {
    message:
      "Cette section n'a pas pu être affichée. Le reste de la page devrait continuer à fonctionner.",
    description: "Body of the error boundary fallback panel",
  },
  "common.errorBoundary.updateTitle": {
    message: "Une nouvelle version est disponible",
    description:
      "Title of the error boundary fallback when the page predates a deploy",
  },
  "common.errorBoundary.updateDescription": {
    message:
      "Cette page a été mise à jour pendant qu'elle était ouverte. Rechargez-la pour continuer.",
    description:
      "Body of the error boundary fallback when the page predates a deploy",
  },
  "common.reloadPage": {
    message: "Recharger la page",
    description: "Button that reloads the whole page",
  },
  "common.copyCode": {
    message: "Copier le code",
    description: "Aria label for the copy button on code blocks",
  },
  "common.copiedToClipboard": {
    message: "Copié dans le presse-papiers",
    description: "Toast after content was copied to the clipboard",
  },
  "common.copyFailed": {
    message: "Échec de la copie",
    description: "Toast when copying to the clipboard failed",
  },
  "common.outOfDateRefresh": {
    message: "Obsolète — cliquez pour actualiser",
    description: "Tooltip for refreshing a stale ledger",
  },
  "common.ledgerRefreshing": {
    message: "Actualisation du registre…",
    description:
      "Notification after the reader starts refreshing a stale ledger",
  },
  "common.printoutOutOfDate": {
    message:
      "Cette impression n’est peut-être pas à jour : le registre n’a pas pu être actualisé.",
    description:
      "Line at the top of a printed ledger page or statement whose last refresh failed",
  },
  "common.view": {
    message: "Afficher",
    description: "Accessible label for a view selector",
  },
  "common.today": {
    message: "Aujourd'hui",
    description: "Button that selects today's date",
  },
  "common.author": {
    message: "Auteur",
    description: "Label for an author",
  },
  "common.from": {
    message: "De",
    description: "Label for a source branch or account",
  },
  "common.to": {
    message: "À",
    description: "Label for a destination branch or account",
  },
  "common.option": {
    message: "Option",
    description: "Table heading for an option name",
  },
  "common.value": {
    message: "Valeur",
    description: "Table heading for an option value",
  },
  "common.otherBalancesLabel": {
    message: "Tous les montants pour {account}",
    description:
      "Accessible name for the control that reveals every non-primary commodity amount in a statement row. {account} is the account or summary row name.",
  },
  "common.showLess": {
    message: "Afficher moins",
    description:
      "Label that collapses a revealed list back to its compact form",
  },
  "common.moreCount": {
    message: "+{count} plus",
    description: "Count of additional hidden items",
  },
  "common.hideCharts": {
    message: "Masquer les graphiques",
    description: "Accessible label for hiding report charts",
  },
  "common.showCharts": {
    message: "Afficher les graphiques",
    description: "Accessible label for showing report charts",
  },
  "component.combobox.useCustomValue": {
    message: 'Appuyez sur Entrée pour utiliser "{value}"',
    description: "Hint for accepting a custom combobox value",
  },
  "common.whatsNew": {
    message: "Nouveautés",
    description:
      "Section heading and header control label for product releases",
  },
  "common.whatsNewUnread_one": {
    message: "{count} nouveauté depuis votre dernière visite",
    description:
      "Count of releases published since the user's last visit (singular, contains {count})",
  },
  "common.whatsNewUnread_many": {
    message: "{count} nouveautés depuis votre dernière visite",
    description: "Unread release count (many plural form)",
  },
  "common.whatsNewUnread_other": {
    message: "{count} nouveautés depuis votre dernière visite",
    description:
      "Count of releases published since the user's last visit (plural, contains {count})",
  },
  "common.whatsNewMarkRead": {
    message: "Tout marquer comme lu",
    description: "Button that clears every unread release flag",
  },
  "common.whatsNewChangelog": {
    message: "Journal des modifications",
    description: "Link from the What's new block to the full changelog page",
  },
  "common.whatsNewUnreadFlag": {
    message: "Non lu",
    description:
      "Screen-reader label for the ! flag on a release the user has not seen",
  },
  "common.whatsNewReadFlag": {
    message: "Lu",
    description:
      "Screen-reader label for the * flag on a release the user has seen",
  },
  "common.whatsNewExpand": {
    message: "Afficher les versions récentes",
    description:
      "Aria label of the chevron that expands the collapsed What's new line",
  },
  "common.whatsNewCollapse": {
    message: "Masquer les versions récentes",
    description:
      "Aria label of the chevron that collapses the expanded What's new block",
  },
  "common.whatsNewUnread": {
    message: "{count} nouveautés depuis votre dernière visite",
    description:
      "Base key for plural selection; i18next picks the _one or _other variant",
  },
  "common.whatsNewUpToDate": {
    message: "Vous êtes à jour",
    description:
      "Description under the What's new heading when every release has been read",
  },
  "common.failedRenewal": {
    message:
      "Nous n'avons pas pu débiter {card} pour {plan}. Mettez-la à jour avant le {date} pour conserver {plan}.",
    description:
      "Banner while a renewal payment is past due: the card, the plan and the next retry date",
  },
  "common.failedRenewalUpdate": {
    message: "Mettre à jour le moyen de paiement",
    description: "Button that opens the billing portal to fix a failed renewal",
  },
  "common.failedRenewalYourCard": {
    message: "votre carte",
    description: "Stands in for the card name when it is unknown",
  },
  "common.failedRenewalDismiss": {
    message: "Masquer pour l'instant",
    description:
      "Accessible name of the button that hides the failed-renewal banner for this session",
  },
  "common.collapseSidebar": {
    message: "Réduire la barre latérale",
    description:
      "Control at the bottom of the ledger sidebar that collapses it to its icon rail",
  },
  "common.expandSidebar": {
    message: "Développer la barre latérale",
    description:
      "Control at the bottom of the ledger sidebar's icon rail that expands it to show its labels",
  },
  "common.openAccount.currencies": {
    message: "Devises",
    description:
      "Label of the optional Open Account field naming the only commodities a new account may hold",
  },
  "common.openAccount.currenciesHint": {
    message:
      "Facultatif. Les seules devises que le compte peut détenir, par exemple USD ou EUR, séparées par des virgules. Laissez vide pour toutes les autoriser.",
    description:
      "Help under the Open Account currencies field; left empty, the account is opened without a currency constraint",
  },
  "common.openAccount.booking": {
    message: "Méthode de comptabilisation",
    description:
      "Label of the optional Open Account select choosing how sales reduce the account's lots (Beancount's booking method)",
  },
  "common.openAccount.bookingDefault": {
    message: "Valeur par défaut du livre",
    description:
      "Booking method choice that writes no method, so the ledger's own default applies",
  },
  "common.openAccount.bookingHint": {
    message:
      "Facultatif. La façon dont une vente choisit les lots qu’elle réduit.",
    description: "Help under the Open Account booking method select",
  },
  // Sidebar labels for pages whose own catalog loads with the page (w1/m51).
  "plaid.sidebar.label": {
    message: "Synchronisation bancaire",
    description:
      "Main ledger sidebar nav label for the bank/Plaid page — a stable noun that covers both the not-yet-connected (connect a bank) and already-connected (review bank transactions) states, unlike an action phrase such as 'Connect Bank'",
  },
  "page.bql.query": {
    message: "Requête",
    description: "Sidebar navigation label for the BQL query page",
  },
  "page.budget.budget": {
    message: "Budget",
    description: "Page title and label for the budget feature",
  },
  // Shared ledger-page and billing copy; the rest of userSettings loads with
  // the settings pages (w1/m51).
  "userSettings.invite": {
    message: "Inviter",
    description: "Invite action button",
  },
  "userSettings.dangerZone": {
    message: "Zone de danger",
    description: "Section title for dangerous account actions",
  },
  "userSettings.themeLight": {
    message: "Clair",
    description: "Light theme option",
  },
  "userSettings.themeSystem": {
    message: "Système",
    description: "System theme option (follows OS preference)",
  },
  "userSettings.theme": {
    message: "Thème",
    description: "Label for theme selection",
  },
  "userSettings.themeDark": {
    message: "Sombre",
    description: "Dark theme option",
  },
  "userSettings.currentLanguage": {
    message: "Langue",
    description: "Label showing current language selection",
  },
  "userSettings.monthly": {
    message: "Mensuel",
    description: "Monthly frequency option",
  },
  "userSettings.weekly": {
    message: "Hebdomadaire",
    description: "Weekly frequency option",
  },
  "userSettings.manageOnGooglePlay": {
    message: "Gérer sur Google Play",
    description: "Link to Google Play's subscriptions page",
  },
  "userSettings.billing": {
    message: "Facturation",
    description: "Section header for billing management",
  },
  "userSettings.freePlan": {
    message: "Forfait gratuit",
    description: "Display name for the free tier",
  },
  "userSettings.enterprisePlan": {
    message: "Entreprise",
    description: "Display name for the enterprise tier",
  },
  "userSettings.featureAutomationIntegrations": {
    message: "Automatisation et intégrations avancées",
    description: "Plan feature from the pricing table",
  },
  "userSettings.featureMultiEntity": {
    message: "Consolidation multi-entités",
    description: "Plan feature from the pricing table",
  },
  "userSettings.featureOidcSso": {
    message: "Authentification unique (SSO) via OIDC",
    description:
      "Plan feature from the pricing table; OIDC and SSO stay as written",
  },
  "userSettings.featureAutomaticBackups": {
    message: "Sauvegardes automatiques",
    description: "Plan feature from the pricing table",
  },
  "userSettings.deferredStartAppStore": {
    message:
      "Votre forfait App Store prend fin le {date}. Ce forfait commence alors.",
    description: "A Stripe plan that starts when an App Store plan ends",
  },
  "userSettings.overlapGooglePlay": {
    message:
      "Votre forfait Google Play court jusqu’au {date}, et ce forfait est facturé aujourd’hui.",
    description:
      "A Stripe plan charged today beside a running Google Play plan",
  },
  "userSettings.deferredStartGooglePlay": {
    message:
      "Votre forfait Google Play prend fin le {date}. Ce forfait commence alors.",
    description: "A Stripe plan that starts when a Google Play plan ends",
  },
  "userSettings.billedByAppStore": {
    message: "Facturé via l’App Store",
    description: "Billing source on the plan card: the App Store",
  },
  "userSettings.overlapAppStore": {
    message:
      "Votre forfait App Store court jusqu’au {date}, et ce forfait est facturé aujourd’hui.",
    description: "A Stripe plan charged today beside a running App Store plan",
  },
  "userSettings.billedByGooglePlay": {
    message: "Facturé via Google Play",
    description: "Billing source on the plan card: Google Play",
  },
  // Sidebar, Overview and plan copy; the rest of aiAgent loads with Ask AI
  // (w31-routine/760).
  "aiAgent.title": {
    message: "Demandez à Beancount.io",
    description: "Title for AI chat feature",
  },
  "aiAgent.quickAskPlaceholder": {
    message: "Posez-moi n'importe quelle question sur ce grand livre...",
    description: "Placeholder for quick ask input on overview page",
  },
  "aiAgent.ask": {
    message: "Demander",
    description: "Button text to submit quick question",
  },
  "aiAgent.upgradeTitle": {
    message: "Il reste peu de jetons d’IA",
    description: "Title for upgrade panel when near AI usage cap",
  },
  "aiAgent.upgradeDescription": {
    message:
      "Jetons utilisés ce mois-ci ({used} sur {max}). Passez à un plan supérieur pour en obtenir plus.",
    description: "Description for upgrade panel showing usage",
  },
  "aiAgent.upgradeCta": {
    message: "Mettre à niveau",
    description: "Button text to upgrade plan",
  },
  "aiAgent.premiumTier": {
    message: "Premium",
    description: "Premium tier name",
  },
  "aiAgent.growthTier": {
    message: "Croissance",
    description: "Growth tier name",
  },
  "aiAgent.organizationTier": {
    message: "Organisation",
    description: "Organization tier name",
  },
  "aiAgent.perMonth": {
    message: "/mois",
    description: "Per month pricing suffix",
  },
  "aiAgent.tokensPerMonth": {
    message: "{count} jetons / mois",
    description: "Number of AI tokens included in a tier",
  },
  "aiAgent.popular": {
    message: "Populaire",
    description: "Badge label for the most popular tier",
  },
  // Named outside their own pages, which load the rest of their keys
  // (w31-routine/761).
  "journal.addNewJournalEntry": {
    message: "Ajouter une nouvelle écriture de journal",
    description: "Aria label for add new journal entry button",
  },
  "journal.balance": {
    message: "Solde",
    description: "Balance entry type",
  },
  "journal.close": {
    message: "Fermer",
    description: "Close account entry type filter",
  },
  "journal.custom": {
    message: "Personnalisé",
    description: "Custom entry type filter",
  },
  "journal.commodity": {
    message: "Marchandise",
    description: "Name of the Commodity directive type",
  },
  "journal.event": {
    message: "Événement",
    description: "Name of the Event directive type",
  },
  "journal.query": {
    message: "Requête",
    description: "Name of the Query directive type",
  },
  "journal.date": {
    message: "Date",
    description: "Label for date field",
  },
  "journal.document": {
    message: "Document",
    description: "Document entry type filter",
  },
  "journal.entryNotFound": {
    message: "Écriture introuvable dans {ledgerName}",
    description: "Heading for a missing entry in the named ledger",
  },
  "journal.entryLinkChanged": {
    message:
      "L’écriture a peut-être été modifiée ou supprimée. Modifier une écriture change son lien.",
    description: "Explains why a previously copied entry link may stop working",
  },
  "journal.journal": {
    message: "Journal",
    description: "Navigation label for journal/transaction history page",
  },
  "journal.newEntry": {
    message: "Nouvelle écriture",
    description: "Dialog title for creating new journal entry",
  },
  "journal.noCurrenciesFound": {
    message: "Aucune devise trouvée",
    description: "Message when no currencies match search",
  },
  "journal.noJournalEntriesFound": {
    message: "Aucune écriture de journal trouvée pour les filtres actuels.",
    description: "Message when journal has no entries matching filters",
  },
  "journal.noNarrationsFound": {
    message: "Aucun libellé trouvé",
    description: "Message when no narrations match search",
  },
  "journal.noPayeesFound": {
    message: "Aucun bénéficiaire trouvé",
    description: "Message when no payees match search",
  },
  "journal.note": {
    message: "Note",
    description: "Note entry type",
  },
  "journal.open": {
    message: "Ouverture",
    description: "Open account entry type filter",
  },
  "journal.pad": {
    message: "Ajustement",
    description: "Pad entry type filter",
  },
  "journal.price": {
    message: "Prix",
    description: "Price entry type filter",
  },
  "journal.selectAccount": {
    message: "Sélectionner un compte...",
    description: "Placeholder for account selection combobox",
  },
  "journal.selectCurrency": {
    message: "Sélectionner une devise...",
    description: "Placeholder for currency selection combobox",
  },
  "journal.selectNarration": {
    message: "Sélectionner un libellé...",
    description: "Placeholder for narration selection combobox",
  },
  "journal.selectPayee": {
    message: "Sélectionner un bénéficiaire...",
    description: "Placeholder for payee selection combobox",
  },
  "journal.transaction": {
    message: "Transaction",
    description: "Singular form of transaction",
  },
  "journal.accountNotOpen": {
    message: "{account} n'est pas ouvert dans ce grand livre.",
    description:
      "Shown under a New Entry account field naming an account the ledger never opened; {account} is the name",
  },
  "journal.alsoOpenAccount": {
    message: "Ouvrir aussi {account} le {date}",
    description:
      "Checkbox label that adds an open directive for {account} dated {date} to the same New Entry write",
  },
  "journal.accountClosedBefore": {
    message: "{account} a été clôturé le {date}, avant cette écriture.",
    description:
      "Shown under a New Entry account field naming an account closed before the entry; {date} is its close date",
  },
  "journal.accountOpensAfter": {
    message: "{account} ouvre le {date}, après cette écriture.",
    description:
      "Shown under a New Entry account field naming an account opened after the entry; {date} is its open date",
  },
  "journal.currencyNotAllowed": {
    message:
      "{account} n'est ouvert que pour {currencies}, donc le grand livre refusera {currency}.",
    description:
      "Shown under a New Entry posting whose currency its account's open directive does not allow; {currencies} is the allowed list, e.g. VACHR or USD and EUR; {currency} is the posting's",
  },
  "page.accounts.account": {
    message: "Compte",
    description: "Table column header for account name",
  },
  "page.accounts.accountNeedsChild": {
    message: "Ajoutez un nom après {root}, comme dans {example}.",
    description:
      "Validation error for a bare account root. {root} is the configured root and {example} is a valid full account name.",
  },
  "page.accounts.accountMustStartWith": {
    message:
      "Le compte doit commencer par l'un des éléments suivants : {prefixes}",
    description: "Validation error when account prefix is invalid",
  },
  "page.accounts.accountAlreadyOpen": {
    message: "{account} est déjà ouvert (depuis le {date}).",
    description:
      "Validation error when the account to open is already open; {account} is the name, {date} its open date",
  },
  "page.accounts.accountAlreadyClosed": {
    message:
      "{account} a été clôturé le {date} ; Beancount ne permet pas de le rouvrir.",
    description:
      "Validation error when the account to open was opened and later closed; {account} is the name, {date} its close date",
  },
  "page.accounts.accountClosesLater": {
    message:
      "{account} est déjà ouvert dans ce grand livre et sera clôturé le {date}.",
    description:
      "Validation error for a duplicate account scheduled to close. {account} is the account name and {date} is its future close date.",
  },
  "page.accounts.accountNameRequired": {
    message: "Le nom du compte est requis",
    description: "Validation error when account name field is empty",
  },
  "page.accounts.accountNameInvalid": {
    message:
      "Utilisez des composants de compte séparés par des deux-points, sans espaces ni parties vides",
    description:
      "Validation error when the account name is not a complete Beancount account token",
  },
  "page.accounts.accountNameWhitespace": {
    message: "Les noms de compte ne peuvent pas contenir d’espaces.",
    description: "Validation error when the account name contains whitespace",
  },
  "page.accounts.accountNameEmptyComponent": {
    message:
      "Supprimez la partie vide : pas de « :: », ni de « : » au début ou à la fin.",
    description:
      "Validation error when the account name has an empty colon-separated part",
  },
  "page.accounts.accountNameComponentStart": {
    message:
      "Chaque partie doit commencer par une majuscule ou un chiffre de 0 à 9 — « {component} » ne le fait pas (par exemple Assets:Bank).",
    description:
      "Validation error when a part does not start with an uppercase letter or digit; {component} is that part",
  },
  "page.accounts.accountNameFirstComponentStart": {
    message:
      "La partie juste après {root} doit commencer par une majuscule ou un chiffre de 0 à 9 — « {component} » ne le fait pas. Une partie plus bas peut commencer par une lettre comme 食, par exemple Expenses:Food:食物.",
    description:
      "Validation error when the part right after the root starts with a caseless or titlecase letter, which stock Beancount refuses there; {root} is the root and {component} that part",
  },
  "page.accounts.accountNameRoot": {
    message:
      "« {component} » ne peut pas commencer un nom de compte : utilisez une majuscule suivie de lettres, de chiffres ou de traits d'union, comme dans Assets.",
    description:
      "Validation error when the account's root is not a capital letter followed by letters, digits or hyphens; {component} is the root",
  },
  "page.accounts.accountNameInvalidCharacter": {
    message:
      "« {component} » ne peut contenir que des lettres, des chiffres et des tirets.",
    description:
      "Validation error when a part contains a character other than letters, digits and hyphens; {component} is that part",
  },
  "page.accounts.accounts": {
    message: "Comptes",
    description: "Page title for the accounts list page",
  },
  "page.accounts.allTypes": {
    message: "Tous les types",
    description: "Filter option to show all event types",
  },
  "page.accounts.closed": {
    message: "Fermé",
    description: "Badge text showing an account is closed",
  },
  "page.accounts.closes": {
    message: "Clôture le",
    description: "Badge before an account's future close date",
  },
  "page.accounts.noAccountsFound": {
    message: "Aucun compte trouvé",
    description: "Empty state title when no accounts exist or match filters",
  },
  "page.accounts.searchAccounts": {
    message: "Rechercher des comptes...",
    description: "Placeholder text for accounts search input",
  },
  "page.accounts.type": {
    message: "Type",
    description: "Table column header for type",
  },
  "page.commodities.commodities": {
    message: "Produits",
    description: "Commodities/currencies view in ledger",
  },
  "page.documents.documents": {
    message: "Documents",
    description: "Documents attached to ledger entries",
  },
  "page.documents.filename": {
    message: "Nom de fichier",
    description: "Table column header for filename",
  },
  "page.errors.errors": {
    message: "Erreurs",
    description: "Errors in ledger file parsing",
  },
  "page.errors.line": {
    message: "Ligne",
    description: "Table column header for line number",
  },
  "page.events.events": {
    message: "Événements",
    description: "Events in the ledger",
  },
  "page.holdings.holdings": {
    message: "Avoirs",
    description: "Holdings/investments view in ledger",
  },
  "page.statistics.statistics": {
    message: "Statistiques",
    description: "Statistics about the ledger",
  },
  "page.settings.makePublicTitle": {
    message: "Rendre ce grand livre public ?",
    description:
      "Title of the confirmation before a private ledger becomes public",
  },
  "page.settings.makePublicDescription": {
    message:
      "Toute personne disposant du lien, ainsi que les moteurs de recherche, pourra voir les transactions, soldes, fichiers et l'historique complet des modifications de ce grand livre, y compris chaque version antérieure de chaque fichier ainsi que le nom et l'adresse e-mail de l'auteur de chaque modification.",
    description: "What becomes visible when a private ledger is made public",
  },
  "page.settings.makePublic": {
    message: "Rendre public",
    description: "Button that confirms making a private ledger public",
  },

  "common.earlierSaveTitle": {
    message:
      "Cette écriture est peut-être déjà dans votre registre après un enregistrement précédent",
    description:
      "Title of the question in New Entry when the entry was not saved, because an earlier save of it, perhaps with other content, got no answer and may be in the ledger",
  },
  "common.earlierSaveDescription": {
    message:
      "Rien n'a été enregistré cette fois-ci. Si le journal affiche l'écriture, corrigez-la à cet endroit. Sinon, enregistrez à nouveau dans une minute, ou enregistrez-la comme une autre écriture.",
    description:
      "Follows common.earlierSaveTitle. The link common.earlierSaveJournal and the button common.saveAsAnother follow; the form's own button saves again",
  },
  "common.earlierSaveJournal": {
    message: "Voir le journal",
    description:
      "Link in the question of common.earlierSaveTitle that opens the Journal on the day of that earlier save, in a new tab",
  },
  "common.saveAsAnother": {
    message: "Enregistrer comme une autre écriture",
    description:
      "Button that saves the entry as one of its own, next to the earlier one",
  },
};

export default frCommon;
