import { toApiKeyEntries } from "../pages/api-keys/translations";

export interface TranslationEntry {
  message: string;
  description: string;
}

const caUserSettings: Record<string, TranslationEntry> = {
  ...toApiKeyEntries({
    "userSettings.apiKeys": "Tokens d'accés personal",
    "userSettings.apiKeysDescription":
      "Creeu credencials limitades per a scripts i integracions que utilitzen l'API de Beancount.io. Feu servir un token com a contrasenya de Git per HTTPS.",
    "userSettings.apiKeyNew": "Token nou",
    "userSettings.apiKeysLoading": "S'estan carregant els tokens…",
    "userSettings.apiKeysLoadFailed": "No s'han pogut carregar els tokens",
    "userSettings.apiKeysLoadFailedDescription":
      "No hem pogut carregar els vostres tokens. Torneu-ho a provar.",
    "userSettings.apiKeysRetry": "Torna-ho a provar",
    "userSettings.apiKeysEmpty": "No hi ha tokens d'accés personal",
    "userSettings.apiKeysEmptyDescription":
      "Creeu un token quan un script o una integració necessiti accés a l'API.",
    "userSettings.createPersonalAccessToken": "Crea un token d'accés personal",
    "userSettings.createPersonalAccessTokenDescription":
      "Trieu només l'accés necessari. Feu servir aquest token com a contrasenya de Git per HTTPS.",
    "userSettings.apiKeyCreateFailed": "No s'ha pogut crear el token",
    "userSettings.apiKeyName": "Nom del token",
    "userSettings.apiKeyNamePlaceholder": "p. ex. Script d'informes mensuals",
    "userSettings.apiKeyNameDescription":
      "Utilitzeu un nom que identifiqui on s'utilitzarà.",
    "userSettings.apiKeyScopes": "Permisos",
    "userSettings.apiKeyScopesDescription":
      "Comenceu amb lectura i concediu més accés només quan calgui.",
    "userSettings.apiKeyReadScopeDescription":
      "Llegeix les dades del llibre. Clona i descarrega canvis amb Git per HTTPS.",
    "userSettings.apiKeyWriteScopeDescription":
      "Crea i actualitza les dades del llibre. Envia canvis amb Git per HTTPS.",
    "userSettings.apiKeyAdminScopeDescription":
      "Executa operacions administratives del llibre.",
    "userSettings.apiKeyLedgerScope": "Restricció de llibre (opcional)",
    "userSettings.apiKeyLedgerScopePlaceholder": "owner/ledger",
    "userSettings.apiKeyLedgerScopeDescription":
      "Limiteu el token a un llibre amb owner/ledger.",
    "userSettings.apiKeyExpiration": "Data de caducitat (opcional)",
    "userSettings.apiKeyExpirationDescription":
      "El token és vàlid fins al final d'aquesta data UTC.",
    "userSettings.apiKeyPaidFeature":
      "Per crear tokens d'accés personal cal un pla de pagament.",
    "userSettings.apiKeyCreating": "S'està creant…",
    "userSettings.apiKeyCreate": "Crea el token",
    "userSettings.apiKeyCreated": "Token creat",
    "userSettings.apiKeyCreatedDescription":
      "El vostre token d'accés personal està a punt.",
    "userSettings.apiKeyCopyNow": "Copieu aquest token ara",
    "userSettings.apiKeySecretWarning":
      "Per seguretat, Beancount.io no el tornarà a mostrar. Deseu-lo en un gestor de secrets.",
    "userSettings.personalAccessToken": "Token d'accés personal",
    "userSettings.apiKeyDone": "Fet",
    "userSettings.apiKeyNameRequired": "Introduïu un nom per al token.",
    "userSettings.apiKeyNameTooLong":
      "El nom ha de tenir 100 caràcters o menys.",
    "userSettings.apiKeyScopeRequired": "Seleccioneu almenys un permís.",
    "userSettings.apiKeyLedgerScopeInvalid":
      "Utilitzeu el format owner/ledger.",
    "userSettings.apiKeyExpirationFuture": "Trieu una data futura.",
    "userSettings.apiKeySecretMissing":
      "El servidor no ha retornat el token. Torneu-ho a provar.",
    "userSettings.apiKeyActive": "Actiu",
    "userSettings.apiKeyExpired": "Caducat",
    "userSettings.apiKeyRevoked": "Revocat",
    "userSettings.apiKeyLedger": "Llibre",
    "userSettings.apiKeyAllLedgers": "Tots els llibres",
    "userSettings.apiKeyCreatedAt": "Creat",
    "userSettings.apiKeyLastUsed": "Darrer ús",
    "userSettings.apiKeyExpiresAt": "Caduca",
    "userSettings.apiKeyNoExpiration": "Sense caducitat",
    "userSettings.apiKeyRevoke": "Revoca",
    "userSettings.apiKeyRevokeNamed": "Revoca el testimoni {name}",
    "userSettings.apiKeyRevokeNamedWithId":
      "Revoca el testimoni {name} (ID: {id})",
    "userSettings.apiKeyRevokeTitle": "Voleu revocar el token?",
    "userSettings.apiKeyRevokeDescription":
      "Voleu revocar «{name}» immediatament? Els clients perdran l'accés.",
    "userSettings.apiKeyRevoking": "S'està revocant…",
    "userSettings.apiKeyRevokedSuccess": "Token d'accés personal revocat",
  }),
  "userSettings.accountDeleted": {
    message: "Compte eliminat correctament",
    description: "Success message when account is deleted",
  },
  "userSettings.addNewKey": {
    message: "Afegir clau nova",
    description: "Button text to add new key",
  },
  "userSettings.added": {
    message: "Afegit",
    description: "Label for when key was added",
  },
  "userSettings.allDocumentsAndAttachments": {
    message: "Tots els documents i adjunts pujats",
    description: "Item in delete account list",
  },
  "userSettings.allLedgersAndTransactions": {
    message: "Tots els vostres llibres i historial de transaccions",
    description: "Item in delete account list",
  },
  "userSettings.allPreferencesAndSettings": {
    message: "Totes les preferències i configuracions",
    description: "Item in delete account list",
  },
  "userSettings.allTransactionsAndRecords": {
    message: "Totes les transaccions i registres",
    description: "Item in delete account list",
  },
  "userSettings.appearance": {
    message: "Aparença",
    description: "Appearance settings section label",
  },
  "userSettings.cancelSubscription": {
    message: "Cancel·la la subscripció",
    description: "Button text to cancel subscription",
  },
  "userSettings.canceling": {
    message: "S'està cancel·lant...",
    description: "Button text while canceling subscription",
  },
  "userSettings.cannotBeUndone": {
    message: "Aquesta acció no es pot desfer.",
    description: "Warning that action is irreversible",
  },
  "userSettings.changeName": {
    message: "Canviar nom",
    description: "Dialog title for changing name",
  },
  "userSettings.changeUsername": {
    message: "Canviar nom d'usuari",
    description: "Dialog title for changing username",
  },
  "userSettings.createKey": {
    message: "Crear clau",
    description: "Button text to create key",
  },
  "userSettings.createNewApiKey": {
    message: "Crea una clau SSH nova",
    description: "Dialog title for creating an SSH public key",
  },
  "userSettings.createNewApiKeyDescription": {
    message:
      "Afegiu una clau pública SSH nova per a l’accés al repositori Git.",
    description:
      "Dialog description for creating an SSH public key for Git access",
  },
  "userSettings.createNewKey": {
    message: "Crear clau nova",
    description: "Button text to create new key",
  },
  "userSettings.creating": {
    message: "Creant...",
    description: "Button text while creating key",
  },
  "userSettings.currentLanguage": {
    message: "Idioma",
    description: "Label showing current language selection",
  },
  "userSettings.customizeAppearance": {
    message: "Personalitzeu com es veu i se sent l'aplicació",
    description: "Description for appearance settings",
  },
  "userSettings.dangerZone": {
    message: "Zona perillosa",
    description: "Section title for dangerous account actions",
  },
  "userSettings.dark": {
    message: "Fosc",
    description: "Dark theme option",
  },
  "userSettings.deleteAccount": {
    message: "Suprimeix el compte",
    description: "Button or menu item to delete user account",
  },
  "userSettings.deleteAccountAppStoreTitle": {
    message: "La vostra subscripció de l’App Store continua facturant-se",
    description:
      "Heading of the delete account dialog's warning for a subscriber whose plan the App Store bills; Apple keeps charging after the account is deleted",
  },
  "userSettings.deleteAccountAppStoreMessage": {
    message:
      "Eliminar el compte no la cancel·la. Apple us continuarà cobrant fins que la cancel·leu.",
    description:
      "Body of the delete account dialog's App Store warning, followed by where the subscription is managed",
  },
  "userSettings.deleteAccountConfirmMessage": {
    message:
      'Per confirmar, escriviu el vostre nom d\'usuari "{username}" a continuació:',
    description:
      "Instructions for confirming account deletion by typing username",
  },
  "userSettings.deleteAccountConfirmPlaceholder": {
    message: "Introduïu el vostre nom d'usuari",
    description: "Placeholder text for deletion confirmation input",
  },
  "userSettings.deleteAccountDialogDescription": {
    message:
      "Aquesta acció no es pot desfer. Això eliminarà permanentment el vostre compte i totes les vostres dades.",
    description: "Detailed warning in delete account dialog",
  },
  "userSettings.deleteAccountQuestion": {
    message: "Eliminar compte?",
    description: "Dialog title confirming account deletion",
  },
  "userSettings.deleteAccountWarning": {
    message:
      "Elimineu permanentment el vostre compte i totes les dades associades. Aquesta acció no es pot desfer.",
    description: "Warning text for account deletion",
  },
  "userSettings.deleteKey": {
    message: "Eliminar clau",
    description: "Button text to delete key",
  },
  "userSettings.deleteSshKey": {
    message: "Eliminar clau SSH",
    description: "Dialog title for deleting SSH key",
  },
  "userSettings.deleteSshKeyConfirmation": {
    message: "Voleu suprimir la clau SSH «{title}»?",
    description: "Complete confirmation question with the SSH key title",
  },
  "userSettings.deleteSshKeyNamed": {
    message: "Suprimeix la clau SSH {name}",
    description: "Accessible name of the SSH key card's Delete button",
  },
  "userSettings.deleteSshKeyNamedWithFingerprint": {
    message: "Suprimeix la clau SSH {name} ({fingerprint})",
    description:
      "Accessible name for a Delete button when SSH key titles are the same",
  },
  "userSettings.deletingKey": {
    message: "Eliminant...",
    description: "Button text while deleting key",
  },
  "userSettings.enterNewName": {
    message: "Introduïu el vostre nom a continuació",
    description: "Instructions in change name dialog",
  },
  "userSettings.nameUpdatedSuccess": {
    message: "Nom actualitzat correctament",
    description:
      "Success toast after saving the first and last name in the Change Name dialog",
  },
  "userSettings.enterNewUsername": {
    message: "Introduïu el vostre nom d'usuari nou a continuació",
    description: "Instructions in change username dialog",
  },
  "userSettings.enterNewUsernamePlaceholder": {
    message: "Introduïu el nom d'usuari nou",
    description: "Placeholder for new username input",
  },
  "userSettings.errorCreatingKey": {
    message: "Error en crear la clau",
    description: "Error title when key creation fails",
  },
  "userSettings.errorLoadingSettings": {
    message: "Error en carregar la configuració",
    description: "Error message when settings fail to load",
  },
  "userSettings.failedToCancelSubscription": {
    message: "No s'ha pogut cancel·lar la subscripció",
    description: "Error message when canceling subscription fails",
  },
  "userSettings.resumeSubscription": {
    message: "Reprendre subscripció",
    description: "Button text to resume a subscription scheduled to cancel",
  },
  "userSettings.resumeSubscriptionTitle": {
    message: "Voleu reprendre la subscripció?",
    description: "Confirmation dialog title for resuming subscription",
  },
  "userSettings.resumeSubscriptionDescription": {
    message:
      "Segur que voleu reprendre la subscripció? La subscripció es continuarà renovant automàticament i se us tornarà a cobrar al final del període de facturació actual.",
    description: "Confirmation dialog description for resuming subscription",
  },
  "userSettings.confirmResume": {
    message: "Sí, reprèn la subscripció",
    description: "Button text to confirm subscription resumption",
  },
  "userSettings.resuming": {
    message: "Reprenent...",
    description: "Button text while resuming subscription",
  },
  "userSettings.subscriptionResumedSuccess": {
    message: "Subscripció represa correctament",
    description: "Success message after resuming subscription",
  },
  "userSettings.failedToResumeSubscription": {
    message: "Error en reprendre la subscripció",
    description: "Error message when resuming subscription fails",
  },
  "userSettings.failedToCreateCheckoutSession": {
    message: "No s'ha pogut crear la sessió de pagament. Torneu-ho a provar.",
    description: "Error message when creating checkout session fails",
  },
  "userSettings.failedToLoadKeys": {
    message: "Error en carregar les claus",
    description: "Error title when keys fail to load",
  },
  "userSettings.failedToLoadKeysDescription": {
    message:
      "S'ha produït un error en carregar les vostres claus SSH. Si us plau, torneu-ho a intentar.",
    description: "Error description when keys fail to load",
  },
  "userSettings.failedToLoadSettings": {
    message: "Error en carregar la configuració",
    description: "Error heading when settings page fails",
  },
  "userSettings.failedToLoadSubscription": {
    message: "Error en carregar l'estat de la subscripció",
    description: "Error message when subscription fails to load",
  },
  "userSettings.firstName": {
    message: "Nom",
    description: "Label for first name field",
  },
  "userSettings.followingWillBeDeleted": {
    message: "Els elements següents s'eliminaran permanentment:",
    description: "Heading before list of items to be deleted",
  },
  "userSettings.general": {
    message: "General",
    description: "General settings section label",
  },
  "userSettings.invite": {
    message: "Convida",
    description: "Invite action button",
  },
  "userSettings.irreversibleActions": {
    message: "Accions irreversibles i destructives",
    description: "Description for danger zone",
  },
  "userSettings.keyTitle": {
    message: "Títol de la clau",
    description: "Label for key title field",
  },
  "userSettings.keyListRefreshFailed": {
    message: "No s’ha pogut actualitzar la llista",
    description:
      "Shown above the retained list of SSH keys or tokens after a refresh fails",
  },
  "userSettings.keyTitleDescription": {
    message:
      "Un nom descriptiu per a aquesta clau per ajudar-vos a identificar-la més endavant.",
    description: "Description for key title field",
  },
  "userSettings.keyTitlePlaceholder": {
    message: "p. ex., La meva clau de desenvolupament",
    description: "Placeholder for key title input",
  },
  "userSettings.lastName": {
    message: "Cognoms",
    description: "Label for last name field",
  },
  "userSettings.lastUsed3Months": {
    message: "Utilitzada per última vegada en els últims 3 mesos",
    description: "Status when key was used within last 3 months",
  },
  "userSettings.lastUsed3Weeks": {
    message: "Utilitzada per última vegada en les últimes 3 setmanes",
    description: "Status when key was used within last 3 weeks",
  },
  "userSettings.lastUsedLongAgo": {
    message: "Utilitzada per última vegada fa més de 3 mesos",
    description: "Status when key was used long ago",
  },
  "userSettings.lastUsedWeek": {
    message: "Utilitzada per última vegada en l'última setmana",
    description: "Status when key was used within last week",
  },
  "userSettings.light": {
    message: "Clar",
    description: "Light theme option",
  },
  "userSettings.loadingAccountInformation": {
    message: "Carregant la informació del vostre compte...",
    description: "Loading message for account information",
  },
  "userSettings.loadingSessionInformation": {
    message: "Carregant la informació de la sessió...",
    description: "Loading message for session data",
  },
  "userSettings.loadingSshKeys": {
    message: "Carregant les vostres claus SSH...",
    description: "Loading state message for SSH keys",
  },
  "userSettings.loadingSubscriptionDetails": {
    message: "Carregant els detalls de la subscripció...",
    description: "Loading message for subscription info",
  },
  "userSettings.loadingThemePreferences": {
    message: "Carregant les preferències del tema...",
    description: "Loading message for theme settings",
  },
  "userSettings.manageActiveSession": {
    message: "Gestioneu la vostra sessió activa",
    description: "Description for session section",
  },
  "userSettings.manageBilling": {
    message: "Gestiona la facturació",
    description: "Button text to manage billing portal",
  },
  "userSettings.manageSubscription": {
    message: "Gestioneu la vostra subscripció i facturació",
    description: "Description for subscription section",
  },
  "userSettings.monthly": {
    message: "Mensual",
    description: "Monthly frequency option",
  },
  "userSettings.name": {
    message: "Nom",
    description: "Label for combined name field",
  },
  "userSettings.neverUsed": {
    message: "Mai utilitzada",
    description: "Status when key has never been used",
  },
  "userSettings.newSshKey": {
    message: "Clau SSH nova",
    description: "Button text to create new SSH key",
  },
  "userSettings.noSshKeys": {
    message: "Sense claus SSH",
    description: "Empty state title when no SSH keys exist",
  },
  "userSettings.noSshKeysDescription": {
    message:
      "Encara no heu creat cap clau SSH. Creeu la vostra primera clau per començar amb l'accés segur al repositori.",
    description: "Empty state description for SSH keys",
  },
  "userSettings.notSet": {
    message: "No establert",
    description: "Placeholder when a field has no value",
  },
  "userSettings.opening": {
    message: "S'està obrint...",
    description: "Button text while opening billing portal",
  },
  "userSettings.publicKey": {
    message: "Clau pública",
    description: "Label for public key field",
  },
  "userSettings.publicKeyDescription": {
    message:
      "Enganxeu aquí la vostra clau pública. Normalment comença per ssh-ed25519 o ssh-rsa; la podeu mostrar amb cat ~/.ssh/id_ed25519.pub. També s’accepten claus públiques PEM.",
    description: "Description for public key field",
  },
  "userSettings.publicKeyPlaceholder": {
    message: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAA…",
    description: "Placeholder for public key textarea",
  },
  "userSettings.publicKeyRequired": {
    message: "La clau pública és obligatòria",
    description: "Validation error for missing public key",
  },
  "userSettings.privateKeyPasted": {
    message:
      "Aquesta és una clau privada i no s'ha enviat. Guardeu-la al vostre ordinador i enganxeu-hi en canvi la vostra clau pública, com ara la sortida de cat ~/.ssh/id_ed25519.pub.",
    description:
      "Validation error when a private key is pasted into the public key field; nothing was sent",
  },
  "userSettings.keyTitleInUse": {
    message: "Ja teniu una clau amb aquest títol. Trieu-ne un altre.",
    description:
      "Error when the server refuses a new SSH key because another key of the user has the same title",
  },
  "userSettings.keyAlreadyAdded": {
    message:
      "Aquesta clau ja està afegida, en aquest compte o en un altre. Afegiu una clau diferent o elimineu aquesta d'on s'estigui fent servir.",
    description:
      "Error when the server refuses a new SSH key because the same key is already added to an account",
  },
  "userSettings.keyInvalid": {
    message:
      "Aquesta no és una clau pública vàlida. Enganxeu la línia sencera de la clau pública, com ara la sortida de cat ~/.ssh/id_ed25519.pub.",
    description:
      "Error when the server refuses a new SSH key because it is not a valid public key",
  },
  "userSettings.keyRefused": {
    message:
      "No s'ha acceptat la clau. Comproveu que sigui una clau pública vàlida, que no estigui ja afegida a un compte i que cap altra de les vostres claus no tingui aquest títol.",
    description:
      "Error when the server refuses a new SSH key without saying why; lists the likely causes",
  },
  "userSettings.startsOn": {
    message: "Comença el",
    description: "Label for when a deferred Stripe plan starts",
  },
  "userSettings.renewsOn": {
    message: "Es renova el",
    description: "Label for subscription renewal date",
  },
  "userSettings.deferredStartAppStore": {
    message:
      "El vostre pla de l’App Store acaba el {date}. Aquest pla comença llavors.",
    description: "A Stripe plan that starts when an App Store plan ends",
  },
  "userSettings.deferredStartGooglePlay": {
    message:
      "El vostre pla de Google Play acaba el {date}. Aquest pla comença llavors.",
    description: "A Stripe plan that starts when a Google Play plan ends",
  },
  "userSettings.overlapAppStore": {
    message:
      "El vostre pla de l’App Store continua fins al {date}, i aquest pla es cobra avui.",
    description: "A Stripe plan charged today beside a running App Store plan",
  },
  "userSettings.overlapGooglePlay": {
    message:
      "El vostre pla de Google Play continua fins al {date}, i aquest pla es cobra avui.",
    description:
      "A Stripe plan charged today beside a running Google Play plan",
  },
  "userSettings.billedByStripe": {
    message: "Facturat a través de Stripe",
    description: "Billing source on the plan card: Stripe",
  },
  "userSettings.billedByAppStore": {
    message: "Facturat a través de l’App Store",
    description: "Billing source on the plan card: the App Store",
  },
  "userSettings.billedByGooglePlay": {
    message: "Facturat a través de Google Play",
    description: "Billing source on the plan card: Google Play",
  },
  "userSettings.appStoreManagePath": {
    message:
      "Gestioneu-ho al vostre iPhone o iPad: Configuració → el vostre nom → Subscripcions.",
    description:
      "Where an App Store plan is managed; Apple has no web page for it",
  },
  "userSettings.manageOnGooglePlay": {
    message: "Gestiona a Google Play",
    description: "Link to Google Play's subscriptions page",
  },
  "userSettings.planEndsOn": {
    message: "Acaba el {date}",
    description: "Plan card: a store plan that will not renew",
  },
  "userSettings.planChangesOn": {
    message: "Canvia a {plan} el {date}",
    description: "Plan card: a store plan with a scheduled change",
  },
  "userSettings.selectColorTheme": {
    message: "Seleccioneu el vostre tema de color preferit",
    description: "Label for theme selection",
  },
  "userSettings.selectLanguage": {
    message: "Seleccioneu el vostre idioma preferit",
    description: "Label for language selection",
  },
  "userSettings.session": {
    message: "Sessió",
    description: "Session management section title",
  },
  "userSettings.signOutDescription": {
    message: "Tanqueu la sessió del vostre compte i esborreu la vostra sessió.",
    description: "Description for logout action",
  },
  "userSettings.sshKeys": {
    message: "Claus SSH",
    description: "Page title for SSH keys",
  },
  "userSettings.sshKeyAdded": {
    message: "Clau SSH afegida",
    description: "Confirmation shown after a new SSH key is saved",
  },
  "userSettings.sshKeyDeleted": {
    message: "Clau SSH suprimida",
    description: "Confirmation shown after an SSH key is deleted",
  },
  "userSettings.subscriptionStatus.active": {
    message: "Actiu",
    description:
      "Billing badge for a subscription whose Stripe status is active: paid and current.",
  },
  "userSettings.subscriptionStatus.trialing": {
    message: "Comença més tard",
    description:
      "Billing badge for a Stripe subscription waiting for a store plan to end before its first charge (ADR 001 D15). No plan is sold with a trial.",
  },
  "userSettings.subscriptionStatus.past_due": {
    message: "Pagament endarrerit",
    description:
      "Billing badge for a subscription whose Stripe status is past_due: the last renewal failed and Stripe is retrying.",
  },
  "userSettings.subscriptionStatus.unpaid": {
    message: "Impagat",
    description:
      "Billing badge for a subscription whose Stripe status is unpaid: Stripe stopped retrying a failed renewal.",
  },
  "userSettings.subscriptionStatus.incomplete": {
    message: "Incomplet",
    description:
      "Billing badge for a subscription whose Stripe status is incomplete: the first payment has not completed.",
  },
  "userSettings.subscriptionStatus.incomplete_expired": {
    message: "Caducat",
    description:
      "Billing badge for a subscription whose Stripe status is incomplete_expired: the first payment never completed.",
  },
  "userSettings.subscriptionStatus.canceled": {
    message: "Cancel·lat",
    description:
      "Billing badge for a subscription whose Stripe status is canceled: ended.",
  },
  "userSettings.subscriptionStatus.paused": {
    message: "En pausa",
    description:
      "Billing badge for a subscription whose Stripe status is paused: paused.",
  },
  "userSettings.subscription": {
    message: "Subscripció",
    description: "Subscription section title",
  },
  "userSettings.subscriptionCanceledSuccess": {
    message: "La subscripció s'ha cancel·lat correctament",
    description: "Success message after canceling subscription",
  },
  "userSettings.subscriptionUpgraded": {
    message: "Subscripció actualitzada correctament",
    description: "Success message after upgrading subscription",
  },
  "userSettings.system": {
    message: "Sistema",
    description: "System theme option",
  },
  "userSettings.theme": {
    message: "Tema",
    description: "Label for theme selection",
  },
  "userSettings.themeDark": {
    message: "Fosc",
    description: "Dark theme option",
  },
  "userSettings.themeLight": {
    message: "Clar",
    description: "Light theme option",
  },
  "userSettings.themeSystem": {
    message: "Sistema",
    description: "System theme option (follows OS preference)",
  },
  "userSettings.titleMaxLength": {
    message: "El títol ha de tenir menys de 100 caràcters",
    description: "Validation error for title too long",
  },
  "userSettings.titleRequired": {
    message: "El títol és obligatori",
    description: "Validation error for missing title",
  },
  "userSettings.unableToOpenBillingPortal": {
    message:
      "No s'ha pogut obrir el portal de facturació. Torneu-ho a provar més tard.",
    description: "Error message when billing portal fails to open",
  },
  "userSettings.unknownPlan": {
    message: "Pla desconegut",
    description: "Fallback when plan name is not available",
  },
  "userSettings.userProfile": {
    message: "Perfil d'usuari",
    description: "Section title for user profile settings",
  },
  "userSettings.usernameUpdatedSuccess": {
    message: "Nom d'usuari actualitzat correctament",
    description: "Success message after updating username",
  },
  "userSettings.weekly": {
    message: "Setmanal",
    description: "Weekly frequency option",
  },
  "userSettings.yesDeleteMyAccount": {
    message: "Sí, eliminar el meu compte",
    description: "Confirmation button for account deletion",
  },
  "userSettings.yourAccountInformation": {
    message: "La informació del vostre compte",
    description: "Description for user profile section",
  },
  "userSettings.aiCfoUsage": {
    message: "Tokens d'IA",
    description: "Label for AI CFO usage section",
  },
  "userSettings.aiCfoUsageCount": {
    message: "Tokens utilitzats aquest mes ({used} / {max})",
    description: "AI CFO usage count display",
  },
  "userSettings.aiCfoUsageUnlimited": {
    message: "{used} tokens utilitzats aquest mes (il·limitat)",
    description: "AI CFO usage display for unlimited tier",
  },
  "userSettings.aiCfoUsageUnavailable": {
    message: "L'ús no està disponible ara mateix.",
    description: "Shown in place of AI token usage when its read fails",
  },
  "userSettings.currentPlan": {
    message: "Pla actual",
    description: "Badge label for the user's current subscription tier",
  },
  "userSettings.freePlan": {
    message: "Pla gratuït",
    description: "Display name for the free tier",
  },
  "userSettings.enterprisePlan": {
    message: "Empresa",
    description: "Display name for the enterprise tier",
  },
  "userSettings.usage": {
    message: "Ús",
    description: "Section header for usage overview",
  },
  "userSettings.ledgers": {
    message: "Llibres",
    description: "Label for ledger usage metric",
  },
  "userSettings.ledgerUsageCount_one": {
    message: "{used} / {max} llibre",
    description:
      "Ledger quota count display. The unit agrees with the maximum {count}.",
  },
  "userSettings.ledgerUsageCount_many": {
    message: "{used} / {max} llibres",
    description:
      "Ledger quota count display. The unit agrees with the maximum {count}.",
  },
  "userSettings.ledgerUsageCount_other": {
    message: "{used} / {max} llibres",
    description:
      "Ledger quota count display. The unit agrees with the maximum {count}.",
  },
  "userSettings.billing": {
    message: "Facturació",
    description: "Section header for billing management",
  },
  "userSettings.unlimited": {
    message: "Il·limitat",
    description: "Label for unlimited usage",
  },
  "userSettings.perMonth": {
    message: "/mes",
    description: "Price interval suffix",
  },
  "userSettings.aiTokensPerMonth": {
    message: "{count} tokens d'IA/mes",
    description: "AI token allowance for a subscription tier",
  },
  "userSettings.unlimitedAiTokens": {
    message: "Tokens d'IA il·limitats",
    description: "Unlimited AI token allowance",
  },
  "userSettings.unlimitedLedgers": {
    message: "Llibres il·limitats",
    description: "Unlimited ledger allowance",
  },
  "userSettings.includedLedgers": {
    message: "{formattedCount} llibres majors",
    description:
      "Ledger allowance for a subscription tier - interpolation: {formattedCount} is the count formatted in the app language; {count} selects the plural form (base key for pluralization)",
  },
  "userSettings.includedLedgers_one": {
    message: "{formattedCount} llibre major",
    description:
      "Ledger allowance for a subscription tier - interpolation: {formattedCount} is the count formatted in the app language; {count} selects the plural form - singular form",
  },
  "userSettings.includedLedgers_many": {
    message: "{formattedCount} llibres majors",
    description:
      "Ledger allowance for a subscription tier - interpolation: {formattedCount} is the count formatted in the app language; {count} selects the plural form - form for large round counts such as millions",
  },
  "userSettings.includedLedgers_other": {
    message: "{formattedCount} llibres majors",
    description:
      "Ledger allowance for a subscription tier - interpolation: {formattedCount} is the count formatted in the app language; {count} selects the plural form - plural form",
  },
  "userSettings.unlimitedDirectives": {
    message: "Directives il·limitades",
    description: "Unlimited directive allowance",
  },
  "userSettings.includedDirectives": {
    message: "{count} directives",
    description: "Directive allowance for a subscription tier",
  },
  "userSettings.ledgerSizePerLedger": {
    message: "Fins a {size} per llibre major",
    description:
      "Size limit of each ledger on a subscription tier, files and attached documents included. {size} is written with its unit, such as '100 MB' or '1 GB'",
  },
  "userSettings.unlimitedLedgerSize": {
    message: "Mida dels llibres il·limitada",
    description: "A subscription tier with no size limit on its ledgers",
  },
  "userSettings.unlimitedCollaborators": {
    message: "Col·laboradors il·limitats",
    description: "Unlimited collaborator allowance",
  },
  "userSettings.collaboratorsPerLedger": {
    message: "Fins a {formattedCount} col·laboradors per llibre major",
    description:
      "Collaborator allowance for each ledger - interpolation: {formattedCount} is the count formatted in the app language; {count} selects the plural form (base key for pluralization)",
  },
  "userSettings.collaboratorsPerLedger_one": {
    message: "Fins a {formattedCount} col·laborador per llibre major",
    description:
      "Collaborator allowance for each ledger - interpolation: {formattedCount} is the count formatted in the app language; {count} selects the plural form - singular form",
  },
  "userSettings.collaboratorsPerLedger_many": {
    message: "Fins a {formattedCount} col·laboradors per llibre major",
    description:
      "Collaborator allowance for each ledger - interpolation: {formattedCount} is the count formatted in the app language; {count} selects the plural form - form for large round counts such as millions",
  },
  "userSettings.collaboratorsPerLedger_other": {
    message: "Fins a {formattedCount} col·laboradors per llibre major",
    description:
      "Collaborator allowance for each ledger - interpolation: {formattedCount} is the count formatted in the app language; {count} selects the plural form - plural form",
  },
  "userSettings.aiUsageUpgradeNudge": {
    message:
      "Esteu utilitzant el {percentage}% dels vostres tokens d'IA mensuals. Actualitzeu per evitar interrupcions.",
    description: "Upgrade suggestion when AI token usage is high",
  },
  "userSettings.fingerprint": {
    message: "empremta digital",
    description: "Label for an SSH key fingerprint",
  },
  "userSettings.yearly": {
    message: "Anual",
    description: "Yearly billing option in the billing-cycle toggle",
  },
  "userSettings.billingCycle": {
    message: "Cicle de facturació",
    description: "Accessible label for the monthly/yearly billing-cycle toggle",
  },
  "userSettings.plans": {
    message: "Plans",
    description: "Section header above every plan on the Billing page",
  },
  "userSettings.switchToYearly": {
    message: "Canvia a anual",
    description: "Button that moves a monthly subscription to yearly billing",
  },
  "userSettings.switchToMonthly": {
    message: "Canvia a mensual",
    description: "Button that moves a yearly subscription to monthly billing",
  },
  "userSettings.downgrade": {
    message: "Baixa de pla",
    description: "Button for moving to a lower plan",
  },
  "userSettings.contactUs": {
    message: "Contacta'ns",
    description: "Enterprise plan call to action and price label",
  },
  "userSettings.billedYearly": {
    message: "{amount} facturats anualment",
    description: "Total charged once a year; {amount} is a formatted price",
  },
  "userSettings.saveYearlyPercent": {
    message: "Estalvia un {percent}%",
    description: "Badge with the yearly saving; {percent} is a whole number",
  },
  "userSettings.payYearlyOffer": {
    message:
      "Pagueu anualment: {yearly} l'any en lloc de {monthlyTotal}, i estalvieu {saving} cada any.",
    description:
      "Offer on a monthly plan; {yearly}, {monthlyTotal} and {saving} are formatted prices",
  },
  "userSettings.perYear": {
    message: "/any",
    description: "Price interval suffix for yearly prices",
  },
  "userSettings.legacyPrice": {
    message: "Preu antic",
    description: "Label for an older price an existing subscriber keeps",
  },
  "userSettings.checkoutConfirming": {
    message: "Confirmant el pagament…",
    description:
      "Shown while waiting for Stripe to confirm a just-completed checkout",
  },
  "userSettings.checkoutDone": {
    message: "Ara teniu {plan}",
    description:
      "Confirmation after checkout; {plan} is a plan name and billing cycle such as 'Premium \u00b7 Yearly'",
  },
  "userSettings.checkoutRenews": {
    message:
      "Es renova el {date} per {amount}. Rebreu el rebut per correu electrònic.",
    description:
      "Renewal line after checkout; {date} is a formatted date and {amount} a formatted price",
  },
  "userSettings.checkoutUnlocked": {
    message: "Ara inclou: {limits}",
    description: "What the new plan includes; {limits} is a list of quotas",
  },
  "userSettings.checkoutPending": {
    message:
      "Pagament rebut. El vostre pla apareixerà d'aquí a un minut; actualitzeu per comprovar-ho.",
    description:
      "Shown when the payment is done but the subscription is not recorded yet",
  },
  "userSettings.refresh": {
    message: "Actualitza",
    description: "Button that reloads the subscription status",
  },
  "userSettings.backToWork": {
    message: "Torna on éreu",
    description: "Button that returns to the page where the purchase began",
  },
  "userSettings.startUsingPlan": {
    message: "Comença a fer servir {plan}",
    description:
      "Primary button on the checkout confirmation when the purchase did not start at an in-product prompt; opens the ledgers. {plan} is the plan name, e.g. Premium",
  },
  "userSettings.checkoutCanceled": {
    message: "S'ha cancel·lat el pagament. No s'ha cobrat res.",
    description:
      "Notice on Billing after the customer leaves Stripe Checkout without paying",
  },
  "userSettings.viewBilling": {
    message: "Mostra la facturació",
    description:
      "Button that closes the checkout confirmation and shows billing settings",
  },
  "userSettings.planChangeTitle": {
    message: "Canvia a {plan}",
    description:
      "Title of the plan-change sheet; {plan} is a plan and cycle such as 'Premium \u00b7 Yearly'",
  },
  "userSettings.planChangePreviewing": {
    message: "Calculant quant costa aquest canvi…",
    description: "Shown while the server prices a plan change",
  },
  "userSettings.planChangePreviewFailed": {
    message:
      "No hem pogut calcular el preu d'aquest canvi. Torneu-ho a provar.",
    description: "Shown when the plan-change price could not be loaded",
  },
  "userSettings.planChangeStartsToday": {
    message: "Comença avui.",
    description: "The plan change takes effect immediately",
  },
  "userSettings.planChangeDueToday": {
    message: "A pagar avui",
    description: "Label for the amount charged today",
  },
  "userSettings.planChangeCredit": {
    message:
      "Inclou un crèdit de {credit} pel temps no utilitzat del pla actual.",
    description: "Credit for unused time; {credit} is a formatted price",
  },
  "userSettings.planChangeNext": {
    message: "Després {amount}, el proper cobrament el {date}.",
    description:
      "Next charge; {amount} is a price with its interval and {date} a formatted date",
  },
  "userSettings.planChangeChargedTo": {
    message: "Es carrega a {card}",
    description:
      "Card the change is charged to; {card} is a card brand and its last four digits",
  },
  "userSettings.planChangeWhatYouGet": {
    message: "Què hi guanyeu",
    description: "Heading above what the new plan adds",
  },
  "userSettings.planChangePayAndSwitch": {
    message: "Paga {amount} i canvia",
    description:
      "Confirm button; {amount} is the formatted amount charged today",
  },
  "userSettings.planChangeContinueToCheckout": {
    message: "Continua al pagament",
    description: "Confirm button that opens Stripe Checkout",
  },
  "userSettings.planChangeNotNow": {
    message: "Ara no",
    description:
      "Button that closes the plan-change sheet without changing anything",
  },
  "userSettings.planChangeCreditNote": {
    message:
      "El temps no utilitzat sempre es descompta: mai no pagueu dues vegades.",
    description: "Reassurance under the confirm button",
  },
  "userSettings.planChangeRefusalCurrent": {
    message: "Ja teniu aquest pla.",
    description: "The chosen plan is the one the customer already has",
  },
  "userSettings.planChangeRefusalSameTier": {
    message:
      "Manteniu aquest pla a un preu antic i més baix; canviar-lo només l'apujaria.",
    description:
      "The customer keeps an older, cheaper price for the same plan and cycle",
  },
  "userSettings.planChangeRefusalMultiple": {
    message:
      "El vostre compte té més d'una subscripció activa. Contacteu amb el servei d'assistència per canviar de pla.",
    description: "The account has duplicate subscriptions and needs support",
  },
  "userSettings.planChangeRefusalNoSubscription": {
    message:
      "No hi ha cap subscripció activa per canviar. Actualitzeu la pàgina per triar un pla.",
    description: "The subscription ended before the change was confirmed",
  },
  "userSettings.planChangeRefusalPastDue": {
    message:
      "L'últim pagament de renovació no s'ha completat. Actualitzeu el mètode de pagament a Gestiona la facturació i després canvieu de pla.",
    description:
      "A plan change is refused until a failed renewal payment is fixed",
  },
  "userSettings.planChangeStartsOn": {
    message: "Comença el {date}. Conserveu {plan} fins aleshores.",
    description:
      "When a scheduled change takes effect and the plan kept until then",
  },
  "userSettings.planChangeNothingToday": {
    message: "Avui no heu de pagar res.",
    description: "A scheduled change charges nothing today",
  },
  "userSettings.planChangeWhatChanges": {
    message: "Què canvia el {date}",
    description:
      "Heading for the limits and features that change on the effective date",
  },
  "userSettings.planChangeLimitCollaborators": {
    message: "Col·laboradors per llibre major",
    description: "Row label: collaborators allowed per ledger",
  },
  "userSettings.planChangeLimitAiTokens": {
    message: "Tokens d'IA al mes",
    description: "Row label: AI tokens allowed per month",
  },
  "userSettings.planChangeYouHave": {
    message: "en teniu {count}",
    description: "The reader's current usage beside a limit row",
  },
  "userSettings.planChangeOverLimit": {
    message:
      "Tots els vostres llibres segueixen sent vostres i funcionant. No en podreu crear un de nou fins que estigueu per sota del nou límit de {max}.",
    description:
      "Explains what happens when usage is above the lower plan's ledger limit",
  },
  "userSettings.planChangeScheduleDowngrade": {
    message: "Programa la baixada de pla",
    description:
      "Button that schedules a downgrade for the end of the paid period",
  },
  "userSettings.planChangeScheduleSwitch": {
    message: "Programa el canvi",
    description:
      "Button that schedules a billing-cycle switch for the end of the paid period",
  },
  "userSettings.planChangeKeep": {
    message: "Mantén {plan}",
    description: "Button that keeps the current plan and closes the sheet",
  },
  "userSettings.planChangeScheduled": {
    message: "Programat per al {date}. No canvia res fins aleshores.",
    description: "Toast after a change was scheduled",
  },
  "userSettings.planChangeReplacesScheduled": {
    message: "Això substitueix el canvi programat a {plan} del {date}.",
    description: "Note that this choice replaces an already scheduled change",
  },
  "userSettings.planChangeWithdrawsCancellation": {
    message: "També retira la cancel·lació, així que la subscripció continua.",
    description: "Note that this choice withdraws a pending cancellation",
  },
  "userSettings.planChangeLegacyEnds": {
    message:
      "El vostre preu actual ja no s'ofereix, així que s'acaba amb aquest canvi.",
    description: "Note for a subscriber on a price that is no longer offered",
  },
  "userSettings.planChangeSplitIntro": {
    message:
      "{plan} amb facturació mensual pot començar a la renovació del {date}. Voleu {plan} avui?",
    description:
      "Introduces the two options when choosing a higher tier on monthly while on yearly",
  },
  "userSettings.planChangeSplitNow": {
    message: "Obtén {plan} avui amb facturació anual — {amount} ara",
    description:
      "Option: the higher tier today on yearly billing, with the amount due now",
  },
  "userSettings.planChangeSplitLater": {
    message: "Canvia a {plan} mensual el {date} — res avui",
    description: "Option: the higher tier on monthly from the renewal date",
  },
  "userSettings.planChangeAtRenewal": {
    message: "Entra en vigor a la renovació",
    description:
      "Under a plan card whose change waits for the end of the paid period",
  },
  "userSettings.planChangeFeaturesEnd": {
    message: "Ja no s'inclou",
    description:
      "Heading above the plan features the lower plan does not include",
  },
  "userSettings.planChangeLimitDirectives": {
    message: "Directives",
    description: "Row label: entries (Beancount directives) allowed in total",
  },
  "userSettings.planChangeLimitLedgerSize": {
    message: "Mida del llibre",
    description:
      "Row label: the size each ledger may reach, files and attached documents included",
  },
  "userSettings.scheduledHeading": {
    message: "Programat",
    description:
      "Heading of the panel listing what happens at the end of the paid period",
  },
  "userSettings.scheduledChangesTo": {
    message: "Canvia a {plan} el {date}.",
    description: "A scheduled plan change and its date",
  },
  "userSettings.scheduledEnds": {
    message: "{plan} acaba el {date}.",
    description: "A pending cancellation and the date the plan ends",
  },
  "userSettings.scheduledKeepCurrent": {
    message: "Mantén l'actual",
    description: "Button that undoes a scheduled plan change",
  },
  "userSettings.scheduledKept": {
    message: "El vostre pla es queda com està.",
    description: "Toast after undoing a scheduled plan change",
  },
  "userSettings.scheduledKeepFailed": {
    message: "No s'ha pogut desfer el canvi programat. Torneu-ho a provar.",
    description: "Toast when undoing a scheduled plan change fails",
  },
  "userSettings.cancelSheetTitle": {
    message: "Voleu cancel·lar {plan}?",
    description: "Title of the sheet shown before cancelling",
  },
  "userSettings.cancelSheetKeepUntil": {
    message:
      "Conserveu {plan} fins al {date}. Després passeu al pla gratuït: {limits}.",
    description:
      "What the reader keeps until the period ends, and the Free limits afterwards",
  },
  "userSettings.cancelSheetPlainText": {
    message:
      "Els vostres llibres són text pla: exporteu-los quan vulgueu. No s'esborra res.",
    description: "Reassurance that cancelling deletes nothing",
  },
  "userSettings.cancelSheetOtherOptions": {
    message: "Altres opcions",
    description: "Heading above the cheaper alternative to cancelling",
  },
  "userSettings.cancelSheetSwitchToYearly": {
    message: "Canvia a anual — {price}/mes",
    description:
      "Alternative to cancelling: switch to yearly at the per-month price",
  },
  "userSettings.cancelSheetDowngradeTo": {
    message: "Baixa a {plan}",
    description: "Alternative to cancelling: the next lower plan",
  },
  "userSettings.cancelSheetReason": {
    message: "Quin és el motiu principal? (opcional)",
    description: "Optional question about why the reader cancels",
  },
  "userSettings.cancelReasonTooExpensive": {
    message: "Massa car",
    description: "Cancellation reason",
  },
  "userSettings.cancelReasonMissingFeatures": {
    message: "Hi falta una funció",
    description: "Cancellation reason",
  },
  "userSettings.cancelReasonUnused": {
    message: "No el faig servir",
    description: "Cancellation reason",
  },
  "userSettings.cancelReasonSwitchedService": {
    message: "Canvio d'eina",
    description: "Cancellation reason: moving to another tool",
  },
  "userSettings.cancelReasonOther": {
    message: "Un altre",
    description: "Cancellation reason",
  },
  "userSettings.planChangeRequiresAction": {
    message:
      "El vostre banc ha d'aprovar aquest pagament. No canvia res fins aleshores; després d'aprovar-lo, actualitzeu aquesta pàgina.",
    description: "The bank must approve the payment before the change applies",
  },
  "userSettings.planChangeApproving": {
    message: "S'està esperant que el vostre banc aprovi el pagament…",
    description:
      "Shown while Stripe asks the bank to approve a plan change's payment",
  },
  "userSettings.planChangeApprovePayment": {
    message: "Aprova el pagament",
    description: "Button that opens Stripe's page to approve the payment",
  },
  "userSettings.planChangeFailed": {
    message: "El vostre banc no ha aprovat el pagament. No ha canviat res.",
    description: "The payment was declined and the plan did not change",
  },
  "userSettings.planChangeUseAnotherCard": {
    message: "Fes servir una altra targeta",
    description: "Button that opens billing settings to change the card",
  },
  "userSettings.featureAutomaticBackups": {
    message: "Còpies de seguretat automàtiques",
    description: "Plan feature from the pricing table",
  },
  "userSettings.featureAutomationIntegrations": {
    message: "Automatització i integracions avançades",
    description: "Plan feature from the pricing table",
  },
  "userSettings.featureOidcSso": {
    message: "Inici de sessió únic (SSO) amb OIDC",
    description:
      "Plan feature from the pricing table; OIDC and SSO stay as written",
  },
  "userSettings.featureMultiEntity": {
    message: "Consolidació de diverses entitats",
    description: "Plan feature from the pricing table",
  },
};

export default caUserSettings;
