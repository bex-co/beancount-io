export interface TranslationEntry {
  message: string;
  description: string;
}

const caUserProfile: Record<string, TranslationEntry> = {
  "userProfile.errorLoadingProfile": {
    message: "Error en carregar el perfil",
    description: "Error title when profile fails to load",
  },
  "userProfile.followError": {
    message: "No s'ha pogut seguir l'usuari",
    description: "Error toast message when follow operation fails",
  },
  "userProfile.followSuccess": {
    message: "Heu seguit {username} correctament",
    description: "Success toast message after following a user",
  },
  "userProfile.joined": {
    message: "Unit",
    description: "Label for account creation date",
  },
  "userProfile.noActivity": {
    message: "Sense activitat recent",
    description: "Message shown when user has no recent activity",
  },
  "userProfile.noRepositories": {
    message: "No hi ha llibres",
    description: "Message shown when user has no repositories",
  },
  "userProfile.private": {
    message: "Privat",
    description: "Badge label for private repositories",
  },
  "userProfile.public": {
    message: "Públic",
    description: "Badge label for public repositories",
  },
  "userProfile.recentActivity": {
    message: "Activitat recent",
    description: "Heading for recent activity section",
  },
  "userProfile.repositories": {
    message: "Llibres",
    description: "Heading for repositories section",
  },
  "userProfile.follow": {
    message: "Segueix",
    description: "Button label to follow a user",
  },
  "userProfile.unfollowError": {
    message: "No s'ha pogut deixar de seguir l'usuari",
    description: "Error toast message when unfollow operation fails",
  },
  "userProfile.unfollowSuccess": {
    message: "Heu deixat de seguir {username} correctament",
    description: "Success toast message after unfollowing a user",
  },
  "userProfile.unfollow": {
    message: "Deixa de seguir",
    description: "Button label to unfollow a user",
  },
  "userProfile.updated": {
    message: "Actualitzat",
    description: "Label prefix for last updated timestamp",
  },
  "userProfile.userNotFound": {
    message: "Usuari no trobat",
    description: "Error title when user profile does not exist",
  },
  "userProfile.userNotFoundMessage": {
    message: "L'usuari @{username} no s'ha pogut trobar.",
    description: "Error message explaining user was not found",
  },
  "seo.userProfile.title": {
    message: "{username} - Perfil d'usuari",
    description: "SEO title for user profile page",
  },
  "seo.userProfile.description": {
    message:
      "Consulteu el perfil, els llibres i l'activitat de {username} a beancount.io.",
    description: "SEO description for user profile page",
  },
  "userProfile.tabs.overview": {
    message: "Llibres",
    description: "Tab label for overview section",
  },
  "userProfile.tabs.followers": {
    message: "Seguidors",
    description: "Tab label for followers list",
  },
  "userProfile.followersCount": {
    message: "{count} seguidors",
    description:
      "Follower count in the profile header (base key for pluralization)",
  },
  "userProfile.followersCount_one": {
    message: "{count} seguidor",
    description: "Follower count in the profile header (one plural form)",
  },
  "userProfile.followersCount_many": {
    message: "{count} de seguidors",
    description: "Follower count in the profile header (many plural form)",
  },
  "userProfile.followersCount_other": {
    message: "{count} seguidors",
    description: "Follower count in the profile header (other plural form)",
  },
  "userProfile.tabs.following": {
    message: "Seguint",
    description: "Tab label for following list",
  },
  "userProfile.tabs.starred": {
    message: "Destacats",
    description: "Tab label for starred repositories",
  },
  "userProfile.noFollowers": {
    message: "Encara no té seguidors",
    description: "Message shown when user has no followers",
  },
  "userProfile.noFollowing": {
    message: "Encara no segueix ningú",
    description: "Message shown when user is not following anyone",
  },
  "userProfile.noStarredRepos": {
    message: "No hi ha llibres destacats",
    description: "Message shown when user has no starred repos",
  },
  "userProfile.community": {
    message: "Comunitat",
    description: "Public profile: community",
  },
  "userProfile.ledgerDescription": {
    message: "Exploreu comptes, transaccions i informes financers.",
    description: "Public profile: ledgerDescription",
  },
  "userProfile.browseDescription": {
    message: "Trobeu un llibre. Seguiu els números.",
    description: "Public profile: browseDescription",
  },
  "userProfile.searchLedgers": {
    message: "Cerca llibres…",
    description: "Public profile: searchLedgers",
  },
  "userProfile.clearSearch": {
    message: "Esborra la cerca",
    description: "Public profile: clearSearch",
  },
  "userProfile.sortLedgers": {
    message: "Ordena els llibres",
    description: "Public profile: sortLedgers",
  },
  "userProfile.recentlyUpdated": {
    message: "Actualitzats recentment",
    description: "Public profile: recentlyUpdated",
  },
  "userProfile.nameAZ": {
    message: "Nom (A–Z)",
    description: "Public profile: nameAZ",
  },
  "userProfile.noMatches": {
    message:
      "Cap llibre coincideix amb la cerca. Proveu un altre nom o paraula clau.",
    description: "Public profile: noMatches",
  },
  "userProfile.results": {
    message: "Es mostren {shown} de {total} llibres",
    description: "Public profile: results",
  },
  "userProfile.previewNotice": {
    message:
      "Aquí només es carreguen els primers {count} llibres. Aquest perfil en pot tenir més.",
    description:
      "Public profile: shown when the ledger list reached the server's preview limit; {count} is the number loaded",
  },
  "userProfile.noMatchesInPreview": {
    message:
      "Cap dels {count} llibres carregats coincideix amb la cerca. Aquest perfil pot tenir més llibres que no es carreguen aquí.",
    description:
      "Public profile: no search match within a capped preview; {count} is the number loaded",
  },
  "userProfile.resultsInPreview": {
    message: "Es mostren {shown} de {total} llibres carregats",
    description:
      "Public profile: result count within a capped preview of loaded ledgers",
  },
  "userProfile.showMore": {
    message: "Mostra'n més",
    description: "Public profile: show more social list items",
  },
  "userProfile.listLoadError": {
    message: "No s'ha pogut carregar aquesta llista.",
    description:
      "Public profile: the first page of a social list failed to load",
  },
  "userProfile.loadMoreError": {
    message: "No s'han pogut carregar més resultats.",
    description: "Public profile: failed to load the next social page",
  },
  "userProfile.showMoreLedgers": {
    message: "Mostra més llibres",
    description: "Public profile: showMoreLedgers",
  },
  "userProfile.newToBeancount": {
    message: "És el vostre primer cop a Beancount?",
    description: "Public profile: newToBeancount",
  },
  "userProfile.startExample": {
    message: "Comença amb un exemple",
    description: "Public profile: startExample",
  },
  "userProfile.exampleDescription": {
    message:
      "Descobriu com funcionen els llibres. Exploreu un llibre d’exemple amb comptes, transaccions i informes.",
    description: "Public profile: exampleDescription",
  },
  "userProfile.openExample": {
    message: "Explora l’exemple",
    description: "Public profile: openExample",
  },
  "userProfile.showLessActivity": {
    message: "Mostra menys activitat",
    description: "Public profile: showLessActivity",
  },
  "userProfile.showAllActivity": {
    message: "Mostra tota l’activitat",
    description: "Public profile: showAllActivity",
  },
  "userProfile.linkCopied": {
    message: "S’ha copiat l’enllaç del perfil",
    description: "Public profile: linkCopied",
  },
  "userProfile.copyLinkError": {
    message:
      "No s’ha pogut copiar l’enllaç. El podeu copiar de la barra d’adreces.",
    description: "Public profile: copyLinkError",
  },
  "userProfile.tryAgain": {
    message: "Torna-ho a provar",
    description: "Public profile: tryAgain",
  },
  "userProfile.collectionLabel": {
    message: "Una col·lecció de llibres oberts",
    description: "Public profile: collectionLabel",
  },
  "userProfile.collectionDescription": {
    message:
      "Finances reals, obertes a l’exploració. Consulteu llibres d’empreses i exemples pràctics per veure Beancount en acció.",
    description: "Public profile: collectionDescription",
  },
  "userProfile.copyLink": {
    message: "Copia l’enllaç",
    description: "Public profile: copyLink",
  },
  "userProfile.unfollowDescription": {
    message: "Elimineu aquest perfil de la llista de perfils que seguiu.",
    description:
      "Hint for the unfollow action when this profile is already followed",
  },
  "userProfile.followDescription": {
    message: "Afegiu aquest perfil a la llista de perfils que seguiu.",
    description: "Public profile: followDescription",
  },
  "userProfile.footer": {
    message: "Llibres oberts. Finances més clares. Amb Beancount.",
    description: "Public profile: footer",
  },
  "userProfile.openLedgerName": {
    message: "Open Ledger",
    description:
      "Proper name of the Open Ledger collection; keep the name unchanged",
  },
};

export default caUserProfile;
