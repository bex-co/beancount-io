export interface TranslationEntry {
  message: string;
  description: string;
}

const skUserProfile: Record<string, TranslationEntry> = {
  "userProfile.errorLoadingProfile": {
    message: "Chyba pri načítavaní profilu",
    description: "Error title when profile fails to load",
  },
  "userProfile.followError": {
    message: "Nepodarilo sa sledovať používateľa",
    description: "Error toast message when follow operation fails",
  },
  "userProfile.followSuccess": {
    message: "Teraz sledujete {username}",
    description: "Success toast message after following a user",
  },
  "userProfile.joined": {
    message: "Pridal sa",
    description: "Label for account creation date",
  },
  "userProfile.noActivity": {
    message: "Žiadna nedávna aktivita",
    description: "Message shown when user has no recent activity",
  },
  "userProfile.noRepositories": {
    message: "Žiadne knihy",
    description: "Message shown when user has no repositories",
  },
  "userProfile.private": {
    message: "Súkromný",
    description: "Badge label for private repositories",
  },
  "userProfile.public": {
    message: "Verejný",
    description: "Badge label for public repositories",
  },
  "userProfile.recentActivity": {
    message: "Nedávna aktivita",
    description: "Heading for recent activity section",
  },
  "userProfile.repositories": {
    message: "Knihy",
    description: "Heading for repositories section",
  },
  "userProfile.follow": {
    message: "Sledovať",
    description: "Button label to follow a user",
  },
  "userProfile.unfollowError": {
    message: "Nepodarilo sa prestať sledovať používateľa",
    description: "Error toast message when unfollow operation fails",
  },
  "userProfile.unfollowSuccess": {
    message: "Prestali ste sledovať {username}",
    description: "Success toast message after unfollowing a user",
  },
  "userProfile.unfollow": {
    message: "Prestať sledovať",
    description: "Button label to unfollow a user",
  },
  "userProfile.updated": {
    message: "Aktualizované",
    description: "Label prefix for last updated timestamp",
  },
  "userProfile.userNotFound": {
    message: "Používateľ nebol nájdený",
    description: "Error title when user profile does not exist",
  },
  "userProfile.userNotFoundMessage": {
    message: "Používateľ @{username} nebol nájdený.",
    description: "Error message explaining user was not found",
  },
  "seo.userProfile.title": {
    message: "{username} - Profil používateľa",
    description: "SEO title for user profile page",
  },
  "seo.userProfile.description": {
    message:
      "Pozrite si profil, knihy a aktivitu používateľa {username} na beancount.io.",
    description: "SEO description for user profile page",
  },
  "userProfile.tabs.overview": {
    message: "Knihy",
    description: "Tab label for overview section",
  },
  "userProfile.tabs.followers": {
    message: "Sledujúci",
    description: "Tab label for followers list",
  },
  "userProfile.followersCount": {
    message: "{count} sledujúcich",
    description:
      "Follower count in the profile header (base key for pluralization)",
  },
  "userProfile.followersCount_one": {
    message: "{count} sledujúci",
    description: "Follower count in the profile header (one plural form)",
  },
  "userProfile.followersCount_few": {
    message: "{count} sledujúci",
    description: "Follower count in the profile header (few plural form)",
  },
  "userProfile.followersCount_many": {
    message: "{count} sledujúceho",
    description: "Follower count in the profile header (many plural form)",
  },
  "userProfile.followersCount_other": {
    message: "{count} sledujúcich",
    description: "Follower count in the profile header (other plural form)",
  },
  "userProfile.tabs.following": {
    message: "Sleduje",
    description: "Tab label for following list",
  },
  "userProfile.tabs.starred": {
    message: "S hviezdou",
    description: "Tab label for starred repositories",
  },
  "userProfile.noFollowers": {
    message: "Zatiaľ žiadni sledujúci",
    description: "Message shown when user has no followers",
  },
  "userProfile.noFollowing": {
    message: "Zatiaľ nikoho nesleduje",
    description: "Message shown when user is not following anyone",
  },
  "userProfile.noStarredRepos": {
    message: "Žiadne označené knihy",
    description: "Message shown when user has no starred repos",
  },
  "userProfile.community": {
    message: "Komunita",
    description: "Public profile: community",
  },
  "userProfile.ledgerDescription": {
    message: "Preskúmajte účty, transakcie a finančné výkazy.",
    description: "Public profile: ledgerDescription",
  },
  "userProfile.browseDescription": {
    message: "Nájdite knihu. Sledujte čísla.",
    description: "Public profile: browseDescription",
  },
  "userProfile.searchLedgers": {
    message: "Hľadať knihy…",
    description: "Public profile: searchLedgers",
  },
  "userProfile.clearSearch": {
    message: "Vymazať vyhľadávanie",
    description: "Public profile: clearSearch",
  },
  "userProfile.sortLedgers": {
    message: "Zoradiť knihy",
    description: "Public profile: sortLedgers",
  },
  "userProfile.recentlyUpdated": {
    message: "Nedávno aktualizované",
    description: "Public profile: recentlyUpdated",
  },
  "userProfile.nameAZ": {
    message: "Názov (A–Z)",
    description: "Public profile: nameAZ",
  },
  "userProfile.noMatches": {
    message:
      "Žiadne knihy nezodpovedajú vyhľadávaniu. Skúste iný názov alebo kľúčové slovo.",
    description: "Public profile: noMatches",
  },
  "userProfile.results_one": {
    message: "Zobrazená {shown} z {count} knihy",
    description:
      "Polite feedback for the profile ledger list. The noun agrees with the total {count}. {shown} is the number displayed.",
  },
  "userProfile.results_few": {
    message: "Zobrazených {shown} z {count} kníh",
    description:
      "Polite feedback for the profile ledger list. The noun agrees with the total {count}. {shown} is the number displayed.",
  },
  "userProfile.results_many": {
    message: "Zobrazených {shown} z {count} knihy",
    description:
      "Polite feedback for the profile ledger list. The noun agrees with the total {count}. {shown} is the number displayed.",
  },
  "userProfile.results_other": {
    message: "Zobrazených {shown} z {count} kníh",
    description:
      "Polite feedback for the profile ledger list. The noun agrees with the total {count}. {shown} is the number displayed.",
  },
  "userProfile.showMore": {
    message: "Zobraziť viac",
    description: "Public profile: show more social list items",
  },
  "userProfile.listLoadError": {
    message: "Tento zoznam sa nepodarilo načítať.",
    description:
      "Public profile: the first page of a social list failed to load",
  },
  "userProfile.loadMoreError": {
    message: "Ďalšie výsledky sa nepodarilo načítať.",
    description: "Public profile: failed to load the next social page",
  },
  "userProfile.showMoreLedgers": {
    message: "Zobraziť ďalšie knihy",
    description: "Public profile: showMoreLedgers",
  },
  "userProfile.newToBeancount": {
    message: "Ste v Beancount noví?",
    description: "Public profile: newToBeancount",
  },
  "userProfile.startExample": {
    message: "Začnite príkladom",
    description: "Public profile: startExample",
  },
  "userProfile.exampleDescription": {
    message:
      "Spoznajte knihy. Preskúmajte vzorovú knihu s účtami, transakciami a výkazmi.",
    description: "Public profile: exampleDescription",
  },
  "userProfile.openExample": {
    message: "Preskúmať príklad",
    description: "Public profile: openExample",
  },
  "userProfile.showLessActivity": {
    message: "Zobraziť menej aktivít",
    description: "Public profile: showLessActivity",
  },
  "userProfile.showAllActivity": {
    message: "Zobraziť všetky aktivity",
    description: "Public profile: showAllActivity",
  },
  "userProfile.linkCopied": {
    message: "Odkaz na profil bol skopírovaný",
    description: "Public profile: linkCopied",
  },
  "userProfile.copyLinkError": {
    message:
      "Odkaz sa nepodarilo skopírovať. Môžete ho skopírovať z panela s adresou.",
    description: "Public profile: copyLinkError",
  },
  "userProfile.tryAgain": {
    message: "Skúsiť znova",
    description: "Public profile: tryAgain",
  },
  "userProfile.collectionLabel": {
    message: "Zbierka otvorených kníh",
    description: "Public profile: collectionLabel",
  },
  "userProfile.collectionDescription": {
    message:
      "Skutočné financie otvorené na preskúmanie. Prezrite si firemné knihy a praktické príklady a objavte Beancount v praxi.",
    description: "Public profile: collectionDescription",
  },
  "userProfile.copyLink": {
    message: "Kopírovať odkaz",
    description: "Public profile: copyLink",
  },
  "userProfile.unfollowDescription": {
    message: "Odstráňte tento profil zo zoznamu sledovaných.",
    description:
      "Hint for the unfollow action when this profile is already followed",
  },
  "userProfile.followDescription": {
    message: "Pridajte tento profil do zoznamu sledovaných.",
    description: "Public profile: followDescription",
  },
  "userProfile.footer": {
    message: "Otvorené knihy. Prehľadnejšie financie. S Beancount.",
    description: "Public profile: footer",
  },
  "userProfile.openLedgerName": {
    message: "Open Ledger",
    description:
      "Proper name of the Open Ledger collection; keep the name unchanged",
  },
};

export default skUserProfile;
