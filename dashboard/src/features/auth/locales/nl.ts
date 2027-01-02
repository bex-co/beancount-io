export interface TranslationEntry {
  message: string;
  description: string;
}

const nlAuth: Record<string, TranslationEntry> = {
  "auth.alreadyHaveAccountQuestion": {
    message: "Heb je al een account?",
    description: "Prompt asking if user has existing account",
  },
  "auth.authenticating": {
    message: "Authenticeren...",
    description: "Message shown during authentication process",
  },
  "auth.backToSignIn": {
    message: "Terug naar inloggen",
    description: "Link text to return to sign in page",
  },
  "auth.backToSignUp": {
    message: "Terug naar registreren",
    description: "Link text to return to sign up page",
  },
  "auth.confirmNewPassword": {
    message: "Bevestig nieuw wachtwoord",
    description: "Label for confirm password field",
  },
  "auth.confirmPassword": {
    message: "Bevestig wachtwoord",
    description: "Label for password confirmation input field",
  },
  "auth.confirmPasswordRequired": {
    message: "Bevestig je wachtwoord alsjeblieft",
    description: "Validation error when password confirmation is missing",
  },
  "auth.confirmYourNewPassword": {
    message: "Bevestig je nieuwe wachtwoord",
    description: "Placeholder for confirm password input",
  },
  "auth.confirmYourPassword": {
    message: "Bevestig je wachtwoord",
    description: "Placeholder for password confirmation",
  },
  "auth.continueInNewTab": {
    message: "Doorgaan in een nieuw tabblad",
    description: "Link on an embedded auth page that opens it in its own tab",
  },
  "auth.chooseYourPassword": {
    message: "Kies een wachtwoord (min. 8 tekens)",
    description:
      "Placeholder for the password a new account chooses, with the minimum length",
  },
  "auth.createAccount": {
    message: "Account aanmaken",
    description: "Button to submit registration",
  },
  "auth.createYourAccount": {
    message: "Maak je account aan",
    description: "Registration page title",
  },
  "auth.creatingAccount": {
    message: "Account aanmaken...",
    description: "Button state while creating account",
  },
  "auth.didNotReceiveOtp": {
    message: "Code niet ontvangen?",
    description: "Prompt asking if user didn't receive OTP",
  },
  "auth.dontHaveAccount": {
    message: "Heb je nog geen account?",
    description: "Prompt text asking if user doesn't have account",
  },
  "auth.email": {
    message: "E-mail",
    description: "Label for email input field",
  },
  "auth.emailAddress": {
    message: "E-mailadres",
    description: "Email address field label",
  },
  "auth.emailInvalid": {
    message: "Voer een geldig e-mailadres in",
    description: "Validation error when email format is invalid",
  },
  "auth.emailRequired": {
    message: "E-mail is verplicht",
    description: "Validation error when email is not provided",
  },
  "auth.emailSent": {
    message: "E-mail verzonden!",
    description: "Success title after email sent",
  },
  "auth.emailSentDescription": {
    message:
      "We hebben een link om je wachtwoord te resetten naar je e-mailadres verzonden. Controleer je inbox en volg de instructies om je wachtwoord te resetten.",
    description: "Detailed success message after reset email sent",
  },
  "auth.emailUnavailable": {
    message: "Deze server kan geen e-mail versturen",
    description:
      "Title on the forgot-password page when the server has no mail provider",
  },
  "auth.emailUnavailableDescription": {
    message:
      "Deze server kan geen e-mails voor het resetten van je wachtwoord versturen. Vraag de persoon die deze Beancount.io-server beheert (de beheerder) om een eenmalige link om je wachtwoord te resetten.",
    description:
      "Forgot-password page text when the server cannot send email; tells the user to ask the server operator for a reset link",
  },
  "auth.enterDetailsToGetStarted": {
    message: "Voer je gegevens in om aan de slag te gaan met je dashboard",
    description: "Registration page description",
  },
  "auth.enterEmailForReset": {
    message:
      "Voer je e-mailadres in en we sturen je een link om je wachtwoord te resetten",
    description: "Instructions on forgot password page",
  },
  "auth.enterFirstName": {
    message: "Voer je voornaam in",
    description: "Placeholder for first name input",
  },
  "auth.enterLastName": {
    message: "Voer je achternaam in",
    description: "Placeholder for last name input",
  },
  "auth.enterNewPasswordBelow": {
    message: "Voer hieronder je nieuwe wachtwoord in",
    description: "Instruction for reset password form",
  },
  "auth.enterOtpCode": {
    message: "Voer de code in",
    description: "Label for OTP input field",
  },
  "auth.enterUsername": {
    message: "Voer je gebruikersnaam in (max. 20 tekens)",
    description: "Placeholder for username input with character limit",
  },
  "auth.enterYourEmail": {
    message: "Voer je e-mailadres in",
    description: "Placeholder for email input",
  },
  "auth.enterYourNewPassword": {
    message: "Voer je nieuwe wachtwoord in",
    description: "Placeholder for new password input",
  },
  "auth.enterYourPassword": {
    message: "Voer je wachtwoord in",
    description: "Placeholder for password input with requirement",
  },
  "auth.failedToResetPassword": {
    message: "Wachtwoord resetten mislukt. Probeer het opnieuw.",
    description: "Error message when password reset fails",
  },
  "auth.failedToSendResetEmail": {
    message:
      "Verzenden van wachtwoord reset e-mail mislukt. Probeer het opnieuw.",
    description: "Error when reset email fails to send",
  },
  "auth.firstName": {
    message: "Voornaam",
    description: "Label for first name input field",
  },
  "auth.firstNameMaxLength": {
    message: "Voornaam mag maximaal 50 tekens bevatten",
    description: "Validation error when first name is too long",
  },
  "auth.forgotPassword": {
    message: "Wachtwoord vergeten?",
    description: "Link text for forgot password feature",
  },
  "auth.forgotYourPassword": {
    message: "Wachtwoord vergeten?",
    description: "Forgot password page title",
  },
  "auth.lastName": {
    message: "Achternaam",
    description: "Label for last name input field",
  },
  "auth.lastNameMaxLength": {
    message: "Achternaam mag maximaal 50 tekens bevatten",
    description: "Validation error when last name is too long",
  },
  "auth.loggingOut": {
    message: "Uitloggen",
    description: "Title shown while logging out",
  },
  "auth.loggingOutMessage": {
    message: "Een moment geduld terwijl we je uitloggen...",
    description: "Message shown while logging out",
  },
  "auth.login": {
    message: "Inloggen / Registreren",
    description: "Button label for login or signup",
  },
  "auth.loginFailed": {
    message: "Het e-mailadres of wachtwoord is onjuist.",
    description: "Error title when login fails",
  },
  "auth.loginBlocked": {
    message:
      "Dit account is geblokkeerd. Denk je dat dit een vergissing is, neem dan contact op met de support van Beancount.io.",
    description:
      "Sign-in error for a blocked account on the managed service; a support link follows",
  },
  "auth.loginBlockedSelfHosted": {
    message:
      "Dit account is geblokkeerd. Denk je dat dit een vergissing is, neem dan contact op met de persoon die deze server beheert.",
    description: "Sign-in error for a blocked account on a self-hosted server",
  },
  "auth.contactSupport": {
    message: "Contact opnemen met support",
    description: "Support link after the blocked-account sign-in error",
  },
  "auth.cookiesBlocked": {
    message:
      "Je browser blokkeert cookies voor {site}, waardoor je niet ingelogd kunt blijven. Sta cookies voor deze site toe in je browserinstellingen en log daarna opnieuw in.",
    description:
      "Sign-in error when the browser refuses cookies; {site} is the host name",
  },
  "auth.loginRateLimited": {
    message:
      "Te veel inlogpogingen. Wacht een paar minuten en probeer het opnieuw, of reset je wachtwoord.",
    description:
      "Shown on any password sign-in form when sign-in is rate limited, by address or by too many wrong passwords for the account",
  },
  "auth.logout": {
    message: "Uitloggen",
    description: "Button label to log out",
  },
  "auth.lovedByUsers": {
    message: "Geliefd bij gebruikers",
    description: "Loved by users feature title",
  },
  "auth.lovedByUsersDescription": {
    message:
      "Sluit je aan bij duizenden tevreden gebruikers die Beancount vertrouwen voor hun boekhoudbehoeften",
    description: "Loved by users feature description",
  },
  "auth.selfHosted": {
    message: "Zelf gehost",
    description:
      "Feature title beside the sign-in and sign-up forms of a self-hosted deployment, in place of the hosted service's security claim",
  },
  "auth.selfHostedDescription": {
    message:
      "Deze Beancount.io wordt beheerd door de eigenaar, niet door de Beancount.io-dienst. Je boekhouding staat op deze eigen server.",
    description:
      "Feature description on a self-hosted deployment: who runs it, and where the books are stored",
  },
  "auth.plainTextBooks": {
    message: "Boekhouding in platte tekst",
    description:
      "Feature title beside the sign-in and sign-up forms of a self-hosted deployment, in place of the hosted service's user count",
  },
  "auth.plainTextBooksDescription": {
    message:
      "Je grootboek is platte Beancount-tekst in een Git-repository, dus je kunt het klonen, er een back-up van maken of het verhuizen wanneer je maar wilt.",
    description:
      "Feature description on a self-hosted deployment: the ledger is plain text in Git the user can take",
  },
  "auth.newPassword": {
    message: "Nieuw wachtwoord",
    description: "Label for new password field",
  },
  "auth.newPasswordMinLength": {
    message: "Wachtwoord moet minimaal 8 tekens bevatten",
    description: "Validation error for password length",
  },
  "auth.newPasswordMaxLength": {
    message:
      "Wachtwoord is te lang. Gebruik maximaal 72 tekens; letters met accenten, niet-Latijnse schriften en emoji tellen elk als 2 tot 4.",
    description:
      "Validation error when new password exceeds the maximum length",
  },
  "auth.newPasswordRequired": {
    message: "Wachtwoord is verplicht",
    description: "Validation error for missing new password",
  },
  "auth.otpInvalidLength": {
    message: "OTP-code moet 4 cijfers bevatten",
    description: "Validation error when OTP length is invalid",
  },
  "auth.otpRequired": {
    message: "OTP-code is verplicht",
    description: "Validation error when OTP is missing",
  },
  "auth.otpSentToYourEmail": {
    message: "We hebben een 4-cijferige code naar je e-mailadres gestuurd",
    description: "Message showing OTP was sent to email",
  },
  "auth.otpVerificationError": {
    message: "Er is een fout opgetreden tijdens de OTP-verificatie",
    description: "Generic error message for OTP verification",
  },
  "auth.otpVerificationFailed": {
    message: "OTP-verificatie mislukt",
    description: "Error message when OTP verification fails",
  },
  "auth.password": {
    message: "Wachtwoord",
    description: "Label for password input field",
  },
  "auth.passwordMaxLength": {
    message: "Wachtwoord mag maximaal 128 tekens bevatten",
    description: "Validation error when password exceeds the maximum length",
  },
  "auth.passwordRequired": {
    message: "Wachtwoord is verplicht",
    description: "Validation error when password is not provided",
  },
  "auth.passwordBreached": {
    message:
      "Dit wachtwoord is aangetroffen in een datalek. Kies er een dat je nergens anders gebruikt.",
    description:
      "Error when the server finds the new password in a known data breach (Have I Been Pwned)",
  },
  "auth.passwordTooSimilar": {
    message: "Wachtwoord lijkt te veel op je e-mailadres of gebruikersnaam.",
    description:
      "Error when the new password is too close to the account's email or username",
  },
  "auth.passwordResetSuccessMessage": {
    message:
      "Je wachtwoord is gereset en je bent op alle apparaten en in gekoppelde apps uitgelogd. Doorverwijzen naar inlogpagina...",
    description: "Success message description",
  },
  "auth.passwordResetSuccessful": {
    message: "Wachtwoord succesvol gereset!",
    description: "Success message title",
  },
  "auth.passwordsDoNotMatch": {
    message: "Wachtwoorden komen niet overeen",
    description: "Validation error when passwords don't match",
  },
  "auth.privacyPolicy": {
    message: "Privacybeleid",
    description: "Link text for privacy policy",
  },
  "auth.realTimeInsights": {
    message: "Real-time inzichten",
    description: "Real-time insights feature title",
  },
  "auth.realTimeInsightsDescription": {
    message: "Krijg direct inzicht in je financiële positie en trends",
    description: "Real-time insights feature description",
  },
  "auth.redirectingToLogin": {
    message: "Doorverwijzen naar inlogpagina...",
    description: "Message shown after successful logout",
  },
  "auth.registrationFailed": {
    message: "Registratie mislukt",
    description: "Error when registration fails",
  },
  "auth.resetPasswordButton": {
    message: "Wachtwoord resetten",
    description: "Button text to reset password",
  },
  "auth.resetYourPassword": {
    message: "Reset je wachtwoord",
    description: "Title for reset password page",
  },
  "auth.resettingPassword": {
    message: "Wachtwoord resetten...",
    description: "Button text while resetting password",
  },
  "auth.secureAccess": {
    message: "Veilige toegang",
    description: "Secure access feature title",
  },
  "auth.secureAccessDescription": {
    message:
      "Je financiële gegevens zijn beschermd met beveiliging op bedrijfsniveau",
    description: "Secure access feature description",
  },
  "auth.requestNewResetLink": {
    message: "Een nieuwe link aanvragen",
    description:
      "Link to request a new password reset after an expired or invalid token",
  },
  "auth.sendResetLink": {
    message: "Verstuur resetlink",
    description: "Button to send password reset link",
  },
  "auth.sending": {
    message: "Verzenden...",
    description: "Button state while sending email",
  },
  "auth.sessionExpired": {
    message: "Sessie verlopen",
    description: "Title when signup session is expired",
  },
  "auth.sessionExpiredDescription": {
    message: "De registratiesessie is verlopen of ongeldig",
    description: "Description when session is expired",
  },
  "auth.sessionExpiredMessage": {
    message:
      "Deze registratiesessie is verlopen. Start het registratieproces opnieuw.",
    description: "Alert message for expired session",
  },
  "auth.scriptRequired": {
    message:
      "Inloggen vereist JavaScript. Schakel het in en laad de pagina opnieuw.",
    description:
      "Notice shown in place of the submit button when JavaScript is unavailable, explaining why sign-in and registration cannot be completed. Rendered inside <noscript>.",
  },
  "auth.signIn": {
    message: "Inloggen",
    description: "Button label for sign in action",
  },
  "auth.signInWith": {
    message: "Inloggen met {name}",
    description:
      "Button label to sign in with the identity provider set up by the operator; {name} is its name",
  },
  "auth.oidcErrorEmailInUse": {
    message:
      "Er is al een account met dit e-mailadres. Log in met je wachtwoord en koppel het daarna in Instellingen.",
    description:
      "Error after provider sign-in when the email already belongs to an account",
  },
  "auth.oidcErrorEmailUnverified": {
    message: "Je inlogprovider heeft je e-mailadres niet bevestigd.",
    description:
      "Error after provider sign-in when the provider has not verified the email",
  },
  "auth.oidcErrorBlocked": {
    message: "Dit account is geblokkeerd.",
    description: "Error after provider sign-in when the account is blocked",
  },
  "auth.oidcErrorAlreadyLinked": {
    message: "Deze login is al gekoppeld aan een ander account.",
    description:
      "Error when the provider identity is already linked to another account",
  },
  "auth.oidcErrorAccountLinked": {
    message: "Dit account is al gekoppeld aan een andere aanmelding.",
    description:
      "Error when the account is already linked to a different provider identity",
  },
  "auth.oidcErrorNotAllowed": {
    message: "Met dit e-mailadres kun je hier niet inloggen.",
    description:
      "Error when the operator has not allowed this email to sign in with the provider",
  },
  "auth.oidcErrorFailed": {
    message: "Inloggen mislukt. Probeer het opnieuw.",
    description: "Generic error when provider sign-in fails",
  },
  "auth.oidcLinked": {
    message: "Je account is gekoppeld. Je kunt inloggen met {name}.",
    description:
      "Settings text when the account is linked to the provider; {name} is its name",
  },
  "auth.oidcNotLinked": {
    message: "Koppel je {name}-account om ermee in te loggen.",
    description:
      "Settings text when the account is not linked to the provider; {name} is its name",
  },
  "auth.oidcLink": {
    message: "Koppelen",
    description: "Settings button to link the provider",
  },
  "auth.oidcUnlink": {
    message: "Ontkoppelen",
    description: "Settings button to unlink the provider",
  },
  "auth.oidcUnlinkNeedsPassword": {
    message:
      'Je account heeft geen wachtwoord. Stel er een in via "Wachtwoord vergeten" voordat je ontkoppelt.',
    description: "Error when unlinking an account that has no password",
  },
  "auth.signInToAccount": {
    message: "Log in op je Beancount-account",
    description: "Login page subtitle",
  },
  "auth.signUp": {
    message: "Registreren",
    description: "Button label for sign up action",
  },
  "auth.termsOfUse": {
    message: "Gebruiksvoorwaarden",
    description: "Link text for terms of use",
  },
  "auth.tokenExpired": {
    message: "Token verlopen",
    description: "Title when reset token is expired",
  },
  "auth.tokenExpiredDescription": {
    message: "De wachtwoord reset token is verlopen of ongeldig",
    description: "Description when token is expired",
  },
  "auth.tokenValidationUnavailable": {
    message: "Kan je herstellink niet controleren",
    description: "Title when the reset-token validation request itself fails",
  },
  "auth.tokenValidationUnavailableDescription": {
    message:
      "We konden de server niet bereiken om je link voor het opnieuw instellen van je wachtwoord te verifiëren. De link is mogelijk nog geldig — probeer het opnieuw.",
    description: "Explanation shown when reset-token validation is unavailable",
  },
  "auth.tokenExpiredMessage": {
    message: "Deze wachtwoord reset token is verlopen. Vraag een nieuwe aan.",
    description: "Alert message for expired token",
  },
  "auth.username": {
    message: "Gebruikername",
    description: "Username field label",
  },
  "auth.usernameLowercaseAlphanumeric": {
    message:
      "Gebruikersnaam mag alleen kleine letters, cijfers en underscores bevatten",
    description:
      "Validation error when username contains invalid characters (must be lowercase)",
  },
  "auth.usernameMaxLength": {
    message: "De gebruikersnaam mag maximaal 20 tekens bevatten",
    description: "Validation error when username too long",
  },
  "auth.usernamePublicHint": {
    message: "Deze gebruikersnaam is openbaar en zichtbaar voor anderen",
    description: "Hint text explaining that username is publicly visible",
  },
  "auth.usernameRequired": {
    message: "Gebruikersnaam is verplicht",
    description: "Validation error when username is missing",
  },
  "auth.usernameReserved": {
    message: "Deze gebruikersnaam is gereserveerd. Kies een andere.",
    description:
      "Error when the username someone chose is one the service keeps for itself",
  },
  "auth.usernameTaken": {
    message: "Deze gebruikersnaam is al bezet. Kies een andere.",
    description:
      "Error when the username someone chose belongs to someone else",
  },
  "auth.emailTaken": {
    message: "Er is al een account met dit e-mailadres.",
    description:
      "Error on the sign-up email field when the email already has an account; a Sign In link follows it",
  },
  "auth.usernameUnderscores": {
    message:
      "In de gebruikersnaam moet voor en na elke underscore een letter of cijfer staan",
    description:
      "Validation error when an underscore starts or ends a username, or follows another one",
  },
  "auth.verifyEmail": {
    message: "E-mail verifiëren",
    description: "Button text to verify email with OTP",
  },
  "auth.termsAgreement": {
    message:
      "Door op ‘{button}’ te klikken, ga ik akkoord met de {terms} en het {privacy} van beancount.io.",
    description:
      "Sign-up consent with the actual button label and the two linked policy names",
  },
  "auth.verifyYourEmail": {
    message: "Verifieer je e-mail",
    description: "OTP verification page title",
  },
  "auth.verifying": {
    message: "Verifiëren...",
    description: "Button text while verifying OTP",
  },
  "auth.welcomeBack": {
    message: "Welkom terug",
    description: "Login page welcome title",
  },
  "auth.oauthSignInToContinue": {
    message: "Log in om door te gaan",
    description: "OAuth consent page login step title",
  },
  "auth.oauthAppWantsAccess": {
    message: "Een app wil toegang tot je Beancount-grootboek.",
    description: "OAuth consent page login step description",
  },
  "auth.oauthRequesterHeading": {
    message: "Wie vraagt toegang",
    description:
      "OAuth consent: label of the section naming the requesting app",
  },
  "auth.oauthRequesterRedirect": {
    message: "Na goedkeuring keer je terug naar {host}.",
    description:
      "OAuth consent: where the authorization code is sent ({host} is the redirect host)",
  },
  "auth.oauthRequesterName": {
    message:
      "De app noemt zichzelf ‘{name}’. Apps kiezen hun eigen naam, controleer dus het adres hierboven.",
    description:
      "OAuth consent: the app's self-asserted name ({name}), labelled as its own claim",
  },
  "auth.oauthRequesterUnnamed": {
    message:
      "De app heeft geen naam opgegeven. Controleer het adres hierboven.",
    description: "OAuth consent: shown when the app gave no name",
  },
  "auth.oauthRequesterVouchedBy": {
    message: "De gegevens worden gepubliceerd door {host}.",
    description:
      "OAuth consent: the domain publishing a CIMD client's metadata ({host})",
  },
  "auth.oauthRequesterLoopbackWarning": {
    message:
      "Deze app keert alleen terug naar je eigen computer. Elk programma dat daarop draait kan dit verzoek hebben gestart — keur het alleen goed als je net een app aan het koppelen bent.",
    description:
      "OAuth consent: warning when every redirect is the user's own computer (loopback)",
  },
  "auth.oauthRequesterUnavailable": {
    message:
      "Dit autorisatieverzoek is mogelijk verlopen of kon niet worden voltooid. Begin opnieuw vanuit de app of dienst die je naar deze pagina heeft geleid.",
    description: "OAuth consent: recovery instructions when the request fails",
  },
  "auth.oauthPageTitle": {
    message: "{step} · {brand}",
    description:
      "OAuth consent document title with the translated step and product name",
  },
  "auth.oauthRequestFailedTitle": {
    message: "Autorisatieverzoek niet beschikbaar",
    description: "OAuth consent: heading when the request cannot continue",
  },
  "auth.oauthAllLedgers": {
    message: "Alle toegankelijke boeken",
    description: "MCP account-wide consent option",
  },
  "auth.oauthAllLedgersDescription": {
    message:
      "Sta de gevraagde acties toe voor boeken waartoe je nu of later toegang hebt, plus accountacties die deze rechten toestaan.",
    description: "MCP account-wide consent explanation",
  },
  "auth.oauthChooseLedger": {
    message: "Kies een grootboek",
    description: "OAuth consent page ledger step title",
  },
  "auth.oauthSelectLedger": {
    message: "Kies tot welk grootboek je toegang geeft.",
    description: "OAuth consent page ledger step description",
  },
  "auth.oauthApproveAccess": {
    message: "Toegang goedkeuren",
    description: "OAuth consent page approve button",
  },
  "auth.oauthNoLedgersMessage": {
    message: "Geen boeken gevonden.",
    description: "OAuth consent page empty ledger state message",
  },
  "auth.oauthRegisterToContinue": {
    message: "Maak een account aan om door te gaan",
    description: "OAuth consent page register step title",
  },
  "auth.oauthVerifyEmailToContinue": {
    message: "Verifieer je e-mail om door te gaan",
    description: "OAuth consent page OTP step title",
  },
  "auth.loginSessionExpiredMessage": {
    message: "Je sessie is verlopen. Log opnieuw in.",
    description:
      "Banner shown on the login page when redirected here because the previous session's token expired or was revoked",
  },
  "auth.cliAuthTitle": {
    message: "CLI-toegang autoriseren",
    description: "Title of the CLI device authorization card",
  },
  "auth.cliAuthDescription": {
    message: "De Beancount CLI vraagt toegang tot je account.",
    description: "Description under the CLI authorization title",
  },
  "auth.cliAuthPermissionsIntro": {
    message: "Hiermee kan de CLI:",
    description: "Intro line above the list of CLI permissions",
  },
  "auth.cliAuthPermissionLedgers": {
    message: "Je grootboeken lezen en schrijven",
    description: "CLI permission list item for reading and writing ledgers",
  },
  "auth.cliAuthPermissionAccount": {
    message: "Toegang tot je accountgegevens",
    description: "CLI permission list item for accessing account information",
  },
  "auth.cliAuthAuthorize": {
    message: "Autoriseren",
    description: "Button to authorize the CLI session",
  },
  "auth.cliAuthAuthorizing": {
    message: "Autoriseren...",
    description: "Button text while the CLI session is being authorized",
  },
  "auth.cliAuthDeny": {
    message: "Weigeren",
    description: "Button to deny the CLI session",
  },
  "auth.cliAuthDenying": {
    message: "Weigeren...",
    description: "Button text while the CLI session is being denied",
  },
  "auth.cliAuthSessionExpired": {
    message: "Sessie verlopen of niet gevonden.",
    description: "Error shown when the CLI auth session is expired or missing",
  },
  "auth.cliAuthCodeUnknown": {
    message:
      "Deze code is onbekend of verlopen. Voer `bea cloud login` opnieuw uit in je terminal om een nieuwe code te krijgen.",
    description:
      "Error when the entered CLI one-time code is unknown or expired; tells the user to rerun bea cloud login",
  },
  "auth.cliAuthSuccessTitle": {
    message: "Autorisatie geslaagd",
    description: "Title shown after the CLI session was authorized",
  },
  "auth.cliAuthSuccessDescription": {
    message: "Je kunt dit tabblad sluiten en teruggaan naar de CLI.",
    description: "Hint shown after successful CLI authorization",
  },
  "auth.cliAuthDeniedTitle": {
    message: "Toegang geweigerd",
    description: "Title shown after the CLI session was denied",
  },
  "auth.cliAuthDeniedDescription": {
    message: "Je kunt dit tabblad sluiten.",
    description: "Hint shown after the CLI session was denied",
  },
  "auth.cliAuthCodeEntryTitle": {
    message: "Een apparaat autoriseren",
    description: "Title of the CLI device code entry card",
  },
  "auth.cliAuthCodeEntryDescription": {
    message: "Voer de eenmalige code in die in je terminal wordt getoond.",
    description: "Description under the CLI device code entry title",
  },
  "auth.cliAuthCodeLabel": {
    message: "Eenmalige code",
    description: "Label of the CLI one-time code input",
  },
  "auth.cliAuthCodeContinue": {
    message: "Doorgaan",
    description: "Button to submit the entered CLI one-time code",
  },
  "auth.cliAuthCodeInvalid": {
    message: "Voer de code van 8 tekens uit je terminal in.",
    description: "Error shown when the entered CLI code is not the right shape",
  },
  "auth.cliAuthRequestedBy": {
    message: "Aangevraagd door",
    description: "Heading above the requesting device's reported details",
  },
  "auth.cliAuthClientLabel": {
    message: "Client",
    description: "Label for the requesting client's name",
  },
  "auth.cliAuthDeviceLabel": {
    message: "Apparaat",
    description: "Label for the requesting device's machine name",
  },
  "auth.cliAuthPlatformLabel": {
    message: "Systeem",
    description: "Label for the requesting device's operating system",
  },
  "auth.cliAuthIpLabel": {
    message: "IP-adres",
    description: "Label for the requesting device's IP address",
  },
  "auth.cliAuthSelfReported": {
    message:
      "Deze gegevens komen van het apparaat zelf. Keur alleen goed als dit de terminal is die je zojuist gebruikte.",
    description:
      "Warning that the requesting device's details are self-reported",
  },
  "auth.cliAuthUseAnotherCode": {
    message: "Een andere code gebruiken",
    description: "Button to enter a different CLI one-time code",
  },
  "auth.cliAuthPermissionExpiry": {
    message: "30 dagen ingelogd blijven op dat apparaat",
    description:
      "CLI permission list item for how long the device stays signed in",
  },
  "auth.oauthIdentityWantsAccess": {
    message: "Een app wil dat je inlogt met je Beancount-account.",
    description: "Identity OAuth consent page login step description",
  },
  "auth.oauthIdentityApproveTitle": {
    message: "Doorgaan om in te loggen",
    description: "Identity OAuth consent page approve step title",
  },
  "auth.oauthIdentityApproveDescription": {
    message:
      "Hiermee worden je naam, e-mailadres en gebruikersnaam gedeeld met de app.",
    description: "Identity OAuth consent page approve step description",
  },
  "auth.oauthIdentitySignedInAs": {
    message: "Ingelogd als {email}",
    description:
      "Identity OAuth consent page approve step — shows which account is authorizing",
  },
  "auth.hidePassword": {
    message: "Wachtwoord verbergen",
    description: "Accessible label for hiding a password",
  },
  "auth.showPassword": {
    message: "Wachtwoord tonen",
    description: "Accessible label for showing a password",
  },
  "auth.oauthLedgerRequired": {
    message: "Selecteer een grootboek.",
    description: "Validation shown when OAuth consent has no selected ledger",
  },
  "auth.oauthMobileSignInTitle": {
    message: "Inloggen bij Beancount",
    description:
      "Mobile OAuth login step title — first-party app, so it names the product rather than asking for access",
  },
  "auth.oauthMobileRegisterTitle": {
    message: "Maak je Beancount-account aan",
    description: "Mobile OAuth register step title",
  },
  "auth.oauthMobileChooseAccountTitle": {
    message: "Welk account moet de app gebruiken?",
    description:
      "Mobile OAuth step shown when the browser is signed in but the app's Sign Up button started the flow",
  },
  "auth.oauthMobileContinueAs": {
    message: "Doorgaan als {email}",
    description:
      "Mobile OAuth button that keeps the signed-in browser account; {email} is the account",
  },
  "auth.oauthMobileCreateDifferentAccount": {
    message: "Een ander account aanmaken",
    description:
      "Mobile OAuth button that signs the browser out and opens registration",
  },
  "auth.oauthMobileAllowTitle": {
    message: "Beancount mobiel toestaan?",
    description: "Mobile OAuth approval title",
  },
  "auth.oauthMobileGrantDescription": {
    message: "Dankzij deze accountbrede subsidie kan de app:",
    description: "Introduction to mobile OAuth permissions",
  },
  "auth.oauthSwitchAccountFailed": {
    message: "Kon niet van account wisselen. Probeer het opnieuw.",
    description: "Error shown when OAuth account switching fails",
  },
  "auth.oauthUseAnotherAccount": {
    message: "Gebruik een ander account",
    description: "Button for switching OAuth accounts",
  },
  "auth.oauthMobileScopeIdentity": {
    message: "Identificeer het account dat je goedkeurt",
    description: "Description of the OpenID mobile permission",
  },
  "auth.oauthMobileScopeOfflineAccess": {
    message: "Blijf veilig aangemeld totdat je de toegang intrekt",
    description: "Description of the offline access mobile permission",
  },
  "auth.oauthMobileScopeRead": {
    message: "Lees je grootboeken",
    description: "Description of the ledger read mobile permission",
  },
  "auth.oauthMobileScopeWrite": {
    message: "Grootboekgegevens maken en bijwerken",
    description: "Description of the ledger write mobile permission",
  },
  "auth.oauthMobileScopeAdmin": {
    message: "Beheer grootboeken en medewerkers",
    description: "Description of the ledger admin mobile permission",
  },
  "auth.recoveryTitle": {
    message: "Bevestig je e-mailadres om in te loggen",
    description:
      "Title of the email ownership verification step for sign-in recovery",
  },
  "auth.recoveryDescription": {
    message:
      "Open de link in je herstelmail en voer daarna de code uit die mail en je huidige wachtwoord in.",
    description: "Instructions for continuing from the sign-in recovery email",
  },
  "auth.recoverySendEmail": {
    message: "Herstelmail versturen",
    description: "Button requesting a sign-in recovery email",
  },
  "auth.recoverySending": {
    message: "Herstelmail wordt verstuurd...",
    description: "Pending state while requesting a sign-in recovery email",
  },
  "auth.recoverySent": {
    message:
      "Als er een account met dit adres bestaat, ontvang je binnenkort een herstelmail. Open de link daarin om door te gaan. Een recente herstelmail blijft geldig.",
    description:
      "Uniform confirmation after requesting recovery; previous valid recovery emails remain usable",
  },
  "auth.recoveryResend": {
    message: "Nog een herstelmail versturen",
    description: "Button requesting another sign-in recovery email",
  },
  "auth.recoveryRetryAt": {
    message: "Probeer het opnieuw om {time}.",
    description:
      "Absolute local retry time after throttling; {time} is formatted using the active locale",
  },
  "auth.recoveryCode": {
    message: "Verificatiecode van zes cijfers",
    description: "Accessible label for the sign-in recovery email code",
  },
  "auth.recoveryCodeInvalid": {
    message: "Voer de zescijferige code uit je herstelmail in.",
    description:
      "Validation error when the recovery code is not exactly six digits",
  },
  "auth.recoveryFailed": {
    message:
      "Het e-mailadres, de code of het wachtwoord is onjuist, of de code is verlopen. Je kunt een nieuwe herstelmail aanvragen.",
    description:
      "Uniform invalid-credentials or expired-code error during sign-in recovery",
  },
  "auth.recoveryRequestFailed": {
    message: "De herstelmail kon niet worden aangevraagd. Probeer het opnieuw.",
    description: "Error when requesting a sign-in recovery email fails",
  },
  "auth.recoveryUnavailable": {
    message: "Inloggen is tijdelijk niet beschikbaar. Probeer het opnieuw.",
    description: "Temporary service outage during sign-in recovery",
  },
  "auth.recoveryExpiry": {
    message:
      "De code verloopt na 10 minuten en geldt voor één wachtwoordpoging.",
    description:
      "Explains the expiry and single password-attempt limit of a recovery code",
  },
  "auth.recoverySubmit": {
    message: "Bevestigen en inloggen",
    description: "Button submitting the recovery code and current password",
  },
  "auth.recoveryVerifying": {
    message: "Bezig met verifiëren...",
    description: "Pending state while verifying the recovery code and password",
  },
};

export default nlAuth;
