export interface TranslationEntry {
  message: string;
  description: string;
}

const caAuth: Record<string, TranslationEntry> = {
  "auth.alreadyHaveAccountQuestion": {
    message: "Ja teniu un compte?",
    description: "Prompt asking if user has existing account",
  },
  "auth.authenticating": {
    message: "Autenticant...",
    description: "Message shown during authentication process",
  },
  "auth.backToSignIn": {
    message: "Tornar a iniciar sessió",
    description: "Link text to return to sign in page",
  },
  "auth.backToSignUp": {
    message: "Tornar al registre",
    description: "Link text to return to sign up page",
  },
  "auth.confirmNewPassword": {
    message: "Confirmar la contrasenya nova",
    description: "Label for confirm password field",
  },
  "auth.confirmPassword": {
    message: "Confirmar contrasenya",
    description: "Label for password confirmation input field",
  },
  "auth.confirmPasswordRequired": {
    message: "Si us plau, confirmeu la contrasenya",
    description: "Validation error when password confirmation is missing",
  },
  "auth.confirmYourNewPassword": {
    message: "Confirmeu la vostra contrasenya nova",
    description: "Placeholder for confirm password input",
  },
  "auth.confirmYourPassword": {
    message: "Confirmeu la vostra contrasenya",
    description: "Placeholder for password confirmation",
  },
  "auth.continueInNewTab": {
    message: "Continua en una pestanya nova",
    description: "Link on an embedded auth page that opens it in its own tab",
  },
  "auth.chooseYourPassword": {
    message: "Trieu una contrasenya (mínim 8 caràcters)",
    description:
      "Placeholder for the password a new account chooses, with the minimum length",
  },
  "auth.createAccount": {
    message: "Crear compte",
    description: "Button to submit registration",
  },
  "auth.createYourAccount": {
    message: "Crea el vostre compte",
    description: "Registration page title",
  },
  "auth.creatingAccount": {
    message: "Creant compte...",
    description: "Button state while creating account",
  },
  "auth.didNotReceiveOtp": {
    message: "No heu rebut el codi?",
    description: "Prompt asking if user didn't receive OTP",
  },
  "auth.dontHaveAccount": {
    message: "No teniu un compte?",
    description: "Prompt text asking if user doesn't have account",
  },
  "auth.email": {
    message: "Correu electrònic",
    description: "Label for email input field",
  },
  "auth.emailAddress": {
    message: "Adreça de correu electrònic",
    description: "Email address field label",
  },
  "auth.emailInvalid": {
    message: "Si us plau, introduïu una adreça de correu electrònic vàlida",
    description: "Validation error when email format is invalid",
  },
  "auth.emailRequired": {
    message: "El correu electrònic és obligatori",
    description: "Validation error when email is not provided",
  },
  "auth.emailSent": {
    message: "Correu enviat!",
    description: "Success title after email sent",
  },
  "auth.emailSentDescription": {
    message:
      "Hem enviat un enllaç per restablir la contrasenya a la vostra adreça de correu. Si us plau, comproveu la safata d'entrada i seguiu les instruccions per restablir la contrasenya.",
    description: "Detailed success message after reset email sent",
  },
  "auth.emailUnavailable": {
    message: "Aquest servidor no pot enviar correus",
    description:
      "Title on the forgot-password page when the server has no mail provider",
  },
  "auth.emailUnavailableDescription": {
    message:
      "Aquest servidor no pot enviar correus per restablir la contrasenya. Demaneu a la persona que gestiona aquest servidor de Beancount.io (l'operador) un enllaç d'un sol ús per restablir la contrasenya.",
    description:
      "Forgot-password page text when the server cannot send email; tells the user to ask the server operator for a reset link",
  },
  "auth.enterDetailsToGetStarted": {
    message: "Introduïu les vostres dades per començar amb el tauler",
    description: "Registration page description",
  },
  "auth.enterEmailForReset": {
    message:
      "Introduïu la vostra adreça de correu electrònic i us enviarem un enllaç per restablir la contrasenya",
    description: "Instructions on forgot password page",
  },
  "auth.enterFirstName": {
    message: "Introduïu el vostre nom",
    description: "Placeholder for first name input",
  },
  "auth.enterLastName": {
    message: "Introduïu els vostres cognoms",
    description: "Placeholder for last name input",
  },
  "auth.enterNewPasswordBelow": {
    message: "Introduïu la vostra contrasenya nova a continuació",
    description: "Instruction for reset password form",
  },
  "auth.enterOtpCode": {
    message: "Introdueix el codi",
    description: "Label for OTP input field",
  },
  "auth.enterUsername": {
    message: "Introduïu el vostre nom d'usuari (màxim 20 caràcters)",
    description: "Placeholder for username input with character limit",
  },
  "auth.enterYourEmail": {
    message: "Introduïu el vostre correu electrònic",
    description: "Placeholder for email input",
  },
  "auth.enterYourNewPassword": {
    message: "Introduïu la vostra contrasenya nova",
    description: "Placeholder for new password input",
  },
  "auth.enterYourPassword": {
    message: "Introduïu la vostra contrasenya",
    description: "Placeholder for password input with requirement",
  },
  "auth.failedToResetPassword": {
    message:
      "Error en restablir la contrasenya. Si us plau, torneu-ho a intentar.",
    description: "Error message when password reset fails",
  },
  "auth.failedToSendResetEmail": {
    message:
      "Error en enviar el correu de restabliment de contrasenya. Si us plau, torneu-ho a intentar.",
    description: "Error when reset email fails to send",
  },
  "auth.firstName": {
    message: "Nom",
    description: "Label for first name input field",
  },
  "auth.firstNameMaxLength": {
    message: "El nom ha de tenir com a màxim 50 caràcters",
    description: "Validation error when first name is too long",
  },
  "auth.forgotPassword": {
    message: "Heu oblidat la contrasenya?",
    description: "Link text for forgot password feature",
  },
  "auth.forgotYourPassword": {
    message: "Heu oblidat la contrasenya?",
    description: "Forgot password page title",
  },
  "auth.lastName": {
    message: "Cognoms",
    description: "Label for last name input field",
  },
  "auth.lastNameMaxLength": {
    message: "Els cognoms han de tenir com a màxim 50 caràcters",
    description: "Validation error when last name is too long",
  },
  "auth.loggingOut": {
    message: "Tancant sessió",
    description: "Title shown while logging out",
  },
  "auth.loggingOutMessage": {
    message: "Si us plau, espereu mentre tanquem la vostra sessió...",
    description: "Message shown while logging out",
  },
  "auth.login": {
    message: "Iniciar sessió / Registrar-se",
    description: "Button label for login or signup",
  },
  "auth.loginFailed": {
    message: "L’adreça electrònica o la contrasenya no són correctes.",
    description: "Error title when login fails",
  },
  "auth.loginBlocked": {
    message:
      "Aquest compte s'ha bloquejat. Si creieu que és un error, contacteu amb l'assistència de Beancount.io.",
    description:
      "Sign-in error for a blocked account on the managed service; a support link follows",
  },
  "auth.loginBlockedSelfHosted": {
    message:
      "Aquest compte s'ha bloquejat. Si creieu que és un error, contacteu amb la persona que gestiona aquest servidor.",
    description: "Sign-in error for a blocked account on a self-hosted server",
  },
  "auth.contactSupport": {
    message: "Contacteu amb l'assistència",
    description: "Support link after the blocked-account sign-in error",
  },
  "auth.cookiesBlocked": {
    message:
      "El vostre navegador bloqueja les galetes de {site}, de manera que no podeu mantenir la sessió iniciada. Permeteu les galetes d'aquest lloc a la configuració del navegador i torneu a iniciar la sessió.",
    description:
      "Sign-in error when the browser refuses cookies; {site} is the host name",
  },
  "auth.loginRateLimited": {
    message:
      "Massa intents d'inici de sessió. Espereu uns minuts i torneu-ho a provar, o restabliu la contrasenya.",
    description:
      "Shown on any password sign-in form when sign-in is rate limited, by address or by too many wrong passwords for the account",
  },
  "auth.logout": {
    message: "Tancar sessió",
    description: "Button label to log out",
  },
  "auth.lovedByUsers": {
    message: "Estimat pels usuaris",
    description: "Loved by users feature title",
  },
  "auth.lovedByUsersDescription": {
    message:
      "Uniu-vos a milers d'usuaris satisfets que confien en Beancount per a les seves necessitats comptables",
    description: "Loved by users feature description",
  },
  "auth.selfHosted": {
    message: "Allotjat pel propietari",
    description:
      "Feature title beside the sign-in and sign-up forms of a self-hosted deployment, in place of the hosted service's security claim",
  },
  "auth.selfHostedDescription": {
    message:
      "Aquest Beancount.io el gestiona el seu propietari, no el servei Beancount.io. La vostra comptabilitat es desa al seu propi servidor.",
    description:
      "Feature description on a self-hosted deployment: who runs it, and where the books are stored",
  },
  "auth.plainTextBooks": {
    message: "Comptabilitat en text pla",
    description:
      "Feature title beside the sign-in and sign-up forms of a self-hosted deployment, in place of the hosted service's user count",
  },
  "auth.plainTextBooksDescription": {
    message:
      "El vostre llibre és text pla de Beancount en un repositori Git, així que el podeu clonar, fer-ne una còpia de seguretat o moure'l quan vulgueu.",
    description:
      "Feature description on a self-hosted deployment: the ledger is plain text in Git the user can take",
  },
  "auth.newPassword": {
    message: "Contrasenya nova",
    description: "Label for new password field",
  },
  "auth.newPasswordMinLength": {
    message: "La contrasenya ha de tenir almenys 8 caràcters",
    description: "Validation error for password length",
  },
  "auth.newPasswordMaxLength": {
    message:
      "La contrasenya és massa llarga. Utilitzeu com a màxim 72 caràcters; les lletres accentuades, els alfabets no llatins i els emojis compten com a 2 a 4 cadascun.",
    description:
      "Validation error when new password exceeds the maximum length",
  },
  "auth.newPasswordRequired": {
    message: "La contrasenya és obligatòria",
    description: "Validation error for missing new password",
  },
  "auth.otpInvalidLength": {
    message: "El codi OTP ha de tenir 4 dígits",
    description: "Validation error when OTP length is invalid",
  },
  "auth.otpRequired": {
    message: "El codi OTP és obligatori",
    description: "Validation error when OTP is missing",
  },
  "auth.otpSentToYourEmail": {
    message:
      "Hem enviat un codi de 4 dígits a la vostra adreça de correu electrònic",
    description: "Message showing OTP was sent to email",
  },
  "auth.otpVerificationError": {
    message: "S'ha produït un error durant la verificació OTP",
    description: "Generic error message for OTP verification",
  },
  "auth.otpVerificationFailed": {
    message: "La verificació OTP ha fallat",
    description: "Error message when OTP verification fails",
  },
  "auth.password": {
    message: "Contrasenya",
    description: "Label for password input field",
  },
  "auth.passwordMaxLength": {
    message: "La contrasenya ha de tenir com a màxim 128 caràcters",
    description: "Validation error when password exceeds the maximum length",
  },
  "auth.passwordRequired": {
    message: "La contrasenya és obligatòria",
    description: "Validation error when password is not provided",
  },
  "auth.passwordBreached": {
    message:
      "Aquesta contrasenya ha aparegut en una filtració de dades. Trieu-ne una que no feu servir enlloc més.",
    description:
      "Error when the server finds the new password in a known data breach (Have I Been Pwned)",
  },
  "auth.passwordTooSimilar": {
    message:
      "La contrasenya s'assembla massa al vostre correu electrònic o nom d'usuari.",
    description:
      "Error when the new password is too close to the account's email or username",
  },
  "auth.passwordResetSuccessMessage": {
    message:
      "La vostra contrasenya s'ha restablert i s'ha tancat la sessió a tots els dispositius i aplicacions connectades. Redirigint a l'inici de sessió...",
    description: "Success message description",
  },
  "auth.passwordResetSuccessful": {
    message: "Contrasenya restablerta correctament!",
    description: "Success message title",
  },
  "auth.passwordsDoNotMatch": {
    message: "Les contrasenyes no coincideixen",
    description: "Validation error when passwords don't match",
  },
  "auth.privacyPolicy": {
    message: "Política de privacitat",
    description: "Link text for privacy policy",
  },
  "auth.realTimeInsights": {
    message: "Informació en temps real",
    description: "Real-time insights feature title",
  },
  "auth.realTimeInsightsDescription": {
    message:
      "Obteniu visibilitat instantània de la vostra posició financera i tendències",
    description: "Real-time insights feature description",
  },
  "auth.redirectingToLogin": {
    message: "Redirigint a la pàgina d'inici de sessió...",
    description: "Message shown after successful logout",
  },
  "auth.registrationFailed": {
    message: "El registre ha fallat",
    description: "Error when registration fails",
  },
  "auth.resetPasswordButton": {
    message: "Restablir contrasenya",
    description: "Button text to reset password",
  },
  "auth.resetYourPassword": {
    message: "Restableix la vostra contrasenya",
    description: "Title for reset password page",
  },
  "auth.resettingPassword": {
    message: "Restablint contrasenya...",
    description: "Button text while resetting password",
  },
  "auth.secureAccess": {
    message: "Accés segur",
    description: "Secure access feature title",
  },
  "auth.secureAccessDescription": {
    message:
      "Les vostres dades financeres estan protegides amb seguretat de nivell empresarial",
    description: "Secure access feature description",
  },
  "auth.requestNewResetLink": {
    message: "Demana un enllaç nou",
    description:
      "Link to request a new password reset after an expired or invalid token",
  },
  "auth.sendResetLink": {
    message: "Enviar enllaç de restabliment",
    description: "Button to send password reset link",
  },
  "auth.sending": {
    message: "Enviant...",
    description: "Button state while sending email",
  },
  "auth.sessionExpired": {
    message: "Sessió caducada",
    description: "Title when signup session is expired",
  },
  "auth.sessionExpiredDescription": {
    message: "La sessió de registre ha caducat o és invàlida",
    description: "Description when session is expired",
  },
  "auth.sessionExpiredMessage": {
    message:
      "Aquesta sessió de registre ha caducat. Si us plau, inicieu el procés de registre de nou.",
    description: "Alert message for expired session",
  },
  "auth.scriptRequired": {
    message:
      "L'inici de sessió necessita JavaScript. Activeu-lo i torneu a carregar la pàgina.",
    description:
      "Notice shown in place of the submit button when JavaScript is unavailable, explaining why sign-in and registration cannot be completed. Rendered inside <noscript>.",
  },
  "auth.signIn": {
    message: "Iniciar sessió",
    description: "Button label for sign in action",
  },
  "auth.signInWith": {
    message: "Inicia la sessió amb {name}",
    description:
      "Button label to sign in with the identity provider set up by the operator; {name} is its name",
  },
  "auth.oidcErrorEmailInUse": {
    message:
      "Ja hi ha un compte amb aquest correu. Inicieu la sessió amb la contrasenya i enllaceu-lo a Configuració.",
    description:
      "Error after provider sign-in when the email already belongs to an account",
  },
  "auth.oidcErrorEmailUnverified": {
    message: "El vostre proveïdor d'inici de sessió no ha verificat el correu.",
    description:
      "Error after provider sign-in when the provider has not verified the email",
  },
  "auth.oidcErrorBlocked": {
    message: "Aquest compte està bloquejat.",
    description: "Error after provider sign-in when the account is blocked",
  },
  "auth.oidcErrorAlreadyLinked": {
    message: "Aquest inici de sessió ja està enllaçat a un altre compte.",
    description:
      "Error when the provider identity is already linked to another account",
  },
  "auth.oidcErrorAccountLinked": {
    message: "Aquest compte ja està vinculat a un altre inici de sessió.",
    description:
      "Error when the account is already linked to a different provider identity",
  },
  "auth.oidcErrorNotAllowed": {
    message: "Aquest correu no té permís per iniciar la sessió aquí.",
    description:
      "Error when the operator has not allowed this email to sign in with the provider",
  },
  "auth.oidcErrorFailed": {
    message: "No s'ha pogut iniciar la sessió. Torneu-ho a provar.",
    description: "Generic error when provider sign-in fails",
  },
  "auth.oidcLinked": {
    message: "El compte està enllaçat. Podeu iniciar la sessió amb {name}.",
    description:
      "Settings text when the account is linked to the provider; {name} is its name",
  },
  "auth.oidcNotLinked": {
    message:
      "Enllaceu el vostre compte de {name} per iniciar la sessió amb ell.",
    description:
      "Settings text when the account is not linked to the provider; {name} is its name",
  },
  "auth.oidcLink": {
    message: "Enllaça",
    description: "Settings button to link the provider",
  },
  "auth.oidcUnlink": {
    message: "Desenllaça",
    description: "Settings button to unlink the provider",
  },
  "auth.oidcUnlinkNeedsPassword": {
    message:
      'El compte no té contrasenya. Definiu-ne una amb "He oblidat la contrasenya" abans de desenllaçar.',
    description: "Error when unlinking an account that has no password",
  },
  "auth.signInToAccount": {
    message: "Inicieu sessió al vostre compte de Beancount",
    description: "Login page subtitle",
  },
  "auth.signUp": {
    message: "Registrar-se",
    description: "Button label for sign up action",
  },
  "auth.termsOfUse": {
    message: "Termes d'ús",
    description: "Link text for terms of use",
  },
  "auth.tokenExpired": {
    message: "El token ha caducat",
    description: "Title when reset token is expired",
  },
  "auth.tokenExpiredDescription": {
    message: "El token de restabliment de contrasenya ha caducat o és invàlid",
    description: "Description when token is expired",
  },
  "auth.tokenValidationUnavailable": {
    message: "No s'ha pogut comprovar l'enllaç de restabliment",
    description: "Title when the reset-token validation request itself fails",
  },
  "auth.tokenValidationUnavailableDescription": {
    message:
      "No hem pogut contactar amb el servidor per verificar l'enllaç de restabliment de contrasenya. Potser encara és vàlid: torneu-ho a provar.",
    description: "Explanation shown when reset-token validation is unavailable",
  },
  "auth.tokenExpiredMessage": {
    message:
      "Aquest token de restabliment de contrasenya ha caducat. Si us plau, sol·liciteu-ne un de nou.",
    description: "Alert message for expired token",
  },
  "auth.username": {
    message: "Nom d'usuari",
    description: "Username field label",
  },
  "auth.usernameLowercaseAlphanumeric": {
    message:
      "El nom d'usuari només pot contenir lletres minúscules, números i guions baixos",
    description:
      "Validation error when username contains invalid characters (must be lowercase)",
  },
  "auth.usernameMaxLength": {
    message: "El nom d'usuari ha de tenir com a màxim 20 caràcters",
    description: "Validation error when username too long",
  },
  "auth.usernamePublicHint": {
    message: "Aquest nom d'usuari és públic i visible per a altres",
    description: "Hint text explaining that username is publicly visible",
  },
  "auth.usernameRequired": {
    message: "El nom d'usuari és obligatori",
    description: "Validation error when username is missing",
  },
  "auth.usernameReserved": {
    message: "Aquest nom d'usuari està reservat. Trieu-ne un altre.",
    description:
      "Error when the username someone chose is one the service keeps for itself",
  },
  "auth.usernameTaken": {
    message: "Aquest nom d'usuari ja està ocupat. Trieu-ne un altre.",
    description:
      "Error when the username someone chose belongs to someone else",
  },
  "auth.emailTaken": {
    message: "Ja hi ha un compte amb aquest correu.",
    description:
      "Error on the sign-up email field when the email already has an account; a Sign In link follows it",
  },
  "auth.usernameUnderscores": {
    message:
      "Al nom d'usuari, abans i després de cada guió baix hi ha d'haver una lletra o un número",
    description:
      "Validation error when an underscore starts or ends a username, or follows another one",
  },
  "auth.verifyEmail": {
    message: "Verificar correu electrònic",
    description: "Button text to verify email with OTP",
  },
  "auth.termsAgreement": {
    message:
      "En prémer «{button}», accepto «{terms}» i «{privacy}» de beancount.io.",
    description:
      "Sign-up consent with the actual button label and the two linked policy names",
  },
  "auth.verifyYourEmail": {
    message: "Verifica el vostre correu electrònic",
    description: "OTP verification page title",
  },
  "auth.verifying": {
    message: "Verificant...",
    description: "Button text while verifying OTP",
  },
  "auth.welcomeBack": {
    message: "Benvingut de nou",
    description: "Login page welcome title",
  },
  "auth.oauthSignInToContinue": {
    message: "Inicieu la sessió per continuar",
    description: "OAuth consent page login step title",
  },
  "auth.oauthAppWantsAccess": {
    message: "Una aplicació vol accedir al vostre llibre de Beancount.",
    description: "OAuth consent page login step description",
  },
  "auth.oauthRequesterHeading": {
    message: "Qui ho sol·licita",
    description:
      "OAuth consent: label of the section naming the requesting app",
  },
  "auth.oauthRequesterRedirect": {
    message: "Després d’aprovar, tornareu a {host}.",
    description:
      "OAuth consent: where the authorization code is sent ({host} is the redirect host)",
  },
  "auth.oauthRequesterName": {
    message:
      "L’aplicació s’anomena a si mateixa «{name}». Les aplicacions trien el seu propi nom, així que comproveu l’adreça de dalt.",
    description:
      "OAuth consent: the app's self-asserted name ({name}), labelled as its own claim",
  },
  "auth.oauthRequesterUnnamed": {
    message: "L’aplicació no ha indicat cap nom. Comproveu l’adreça de dalt.",
    description: "OAuth consent: shown when the app gave no name",
  },
  "auth.oauthRequesterVouchedBy": {
    message: "Les seves dades les publica {host}.",
    description:
      "OAuth consent: the domain publishing a CIMD client's metadata ({host})",
  },
  "auth.oauthRequesterLoopbackWarning": {
    message:
      "Aquesta aplicació només torna al vostre propi ordinador. Qualsevol programa que s’hi executi podria haver iniciat aquesta sol·licitud: aproveu-la només si acabeu de començar a connectar una aplicació.",
    description:
      "OAuth consent: warning when every redirect is the user's own computer (loopback)",
  },
  "auth.oauthRequesterUnavailable": {
    message:
      "És possible que aquesta sol·licitud d’autorització hagi caducat o que no s’hagi pogut completar. Torneu a començar des de l’aplicació o el servei que us ha portat aquí.",
    description: "OAuth consent: recovery instructions when the request fails",
  },
  "auth.oauthPageTitle": {
    message: "{step} · {brand}",
    description:
      "OAuth consent document title with the translated step and product name",
  },
  "auth.oauthRequestFailedTitle": {
    message: "Sol·licitud d’autorització no disponible",
    description: "OAuth consent: heading when the request cannot continue",
  },
  "auth.oauthAllLedgers": {
    message: "Tots els llibres accessibles",
    description: "MCP account-wide consent option",
  },
  "auth.oauthAllLedgersDescription": {
    message:
      "Permet les accions sol·licitades als llibres accessibles ara o en el futur, i les operacions del compte permeses per aquests permisos.",
    description: "MCP account-wide consent explanation",
  },
  "auth.oauthChooseLedger": {
    message: "Trieu un llibre",
    description: "OAuth consent page ledger step title",
  },
  "auth.oauthSelectLedger": {
    message: "Trieu a quin llibre voleu donar accés.",
    description: "OAuth consent page ledger step description",
  },
  "auth.oauthApproveAccess": {
    message: "Aprovar l'accés",
    description: "OAuth consent page approve button",
  },
  "auth.oauthNoLedgersMessage": {
    message: "No s’han trobat llibres.",
    description: "OAuth consent page empty ledger state message",
  },
  "auth.oauthRegisterToContinue": {
    message: "Creeu un compte per continuar",
    description: "OAuth consent page register step title",
  },
  "auth.oauthVerifyEmailToContinue": {
    message: "Verifiqueu el correu per continuar",
    description: "OAuth consent page OTP step title",
  },
  "auth.loginSessionExpiredMessage": {
    message:
      "La vostra sessió ha caducat. Si us plau, torneu a iniciar sessió.",
    description:
      "Banner shown on the login page when redirected here because the previous session's token expired or was revoked",
  },
  "auth.cliAuthTitle": {
    message: "Autoritza l'accés de la CLI",
    description: "Title of the CLI device authorization card",
  },
  "auth.cliAuthDescription": {
    message: "La CLI de Beancount sol·licita accés al vostre compte.",
    description: "Description under the CLI authorization title",
  },
  "auth.cliAuthPermissionsIntro": {
    message: "Això permetrà a la CLI:",
    description: "Intro line above the list of CLI permissions",
  },
  "auth.cliAuthPermissionLedgers": {
    message: "Llegir i escriure els vostres llibres",
    description: "CLI permission list item for reading and writing ledgers",
  },
  "auth.cliAuthPermissionAccount": {
    message: "Accedir a la informació del vostre compte",
    description: "CLI permission list item for accessing account information",
  },
  "auth.cliAuthAuthorize": {
    message: "Autoritza",
    description: "Button to authorize the CLI session",
  },
  "auth.cliAuthAuthorizing": {
    message: "S'està autoritzant...",
    description: "Button text while the CLI session is being authorized",
  },
  "auth.cliAuthDeny": {
    message: "Denega",
    description: "Button to deny the CLI session",
  },
  "auth.cliAuthDenying": {
    message: "S'està denegant...",
    description: "Button text while the CLI session is being denied",
  },
  "auth.cliAuthSessionExpired": {
    message: "La sessió ha caducat o no s'ha trobat.",
    description: "Error shown when the CLI auth session is expired or missing",
  },
  "auth.cliAuthCodeUnknown": {
    message:
      "Aquest codi és desconegut o ha caducat. Torneu a executar `bea cloud login` al terminal per obtenir-ne un de nou.",
    description:
      "Error when the entered CLI one-time code is unknown or expired; tells the user to rerun bea cloud login",
  },
  "auth.cliAuthSuccessTitle": {
    message: "Autorització correcta",
    description: "Title shown after the CLI session was authorized",
  },
  "auth.cliAuthSuccessDescription": {
    message: "Podeu tancar aquesta pestanya i tornar a la CLI.",
    description: "Hint shown after successful CLI authorization",
  },
  "auth.cliAuthDeniedTitle": {
    message: "Accés denegat",
    description: "Title shown after the CLI session was denied",
  },
  "auth.cliAuthDeniedDescription": {
    message: "Podeu tancar aquesta pestanya.",
    description: "Hint shown after the CLI session was denied",
  },
  "auth.cliAuthCodeEntryTitle": {
    message: "Autoritza un dispositiu",
    description: "Title of the CLI device code entry card",
  },
  "auth.cliAuthCodeEntryDescription": {
    message: "Introduïu el codi d'un sol ús que es mostra al vostre terminal.",
    description: "Description under the CLI device code entry title",
  },
  "auth.cliAuthCodeLabel": {
    message: "Codi d'un sol ús",
    description: "Label of the CLI one-time code input",
  },
  "auth.cliAuthCodeContinue": {
    message: "Continua",
    description: "Button to submit the entered CLI one-time code",
  },
  "auth.cliAuthCodeInvalid": {
    message:
      "Introduïu el codi de 8 caràcters que es mostra al vostre terminal.",
    description: "Error shown when the entered CLI code is not the right shape",
  },
  "auth.cliAuthRequestedBy": {
    message: "Sol·licitat per",
    description: "Heading above the requesting device's reported details",
  },
  "auth.cliAuthClientLabel": {
    message: "Client",
    description: "Label for the requesting client's name",
  },
  "auth.cliAuthDeviceLabel": {
    message: "Dispositiu",
    description: "Label for the requesting device's machine name",
  },
  "auth.cliAuthPlatformLabel": {
    message: "Sistema",
    description: "Label for the requesting device's operating system",
  },
  "auth.cliAuthIpLabel": {
    message: "Adreça IP",
    description: "Label for the requesting device's IP address",
  },
  "auth.cliAuthSelfReported": {
    message:
      "Dades facilitades pel mateix dispositiu. Autoritzeu-ho només si és el terminal que acabeu d'utilitzar.",
    description:
      "Warning that the requesting device's details are self-reported",
  },
  "auth.cliAuthUseAnotherCode": {
    message: "Fes servir un altre codi",
    description: "Button to enter a different CLI one-time code",
  },
  "auth.cliAuthPermissionExpiry": {
    message: "Mantenir la sessió iniciada en aquest dispositiu durant 30 dies",
    description:
      "CLI permission list item for how long the device stays signed in",
  },
  "auth.oauthIdentityWantsAccess": {
    message:
      "Una aplicació vol que inicieu sessió amb el vostre compte de Beancount.",
    description: "Identity OAuth consent page login step description",
  },
  "auth.oauthIdentityApproveTitle": {
    message: "Continua per iniciar sessió",
    description: "Identity OAuth consent page approve step title",
  },
  "auth.oauthIdentityApproveDescription": {
    message:
      "Això compartirà el vostre nom, correu electrònic i nom d'usuari amb l'aplicació.",
    description: "Identity OAuth consent page approve step description",
  },
  "auth.oauthIdentitySignedInAs": {
    message: "Sessió iniciada com a {email}",
    description:
      "Identity OAuth consent page approve step — shows which account is authorizing",
  },
  "auth.hidePassword": {
    message: "Amaga la contrasenya",
    description: "Accessible label for hiding a password",
  },
  "auth.showPassword": {
    message: "Mostra la contrasenya",
    description: "Accessible label for showing a password",
  },
  "auth.oauthLedgerRequired": {
    message: "Seleccioneu un llibre major.",
    description: "Validation shown when OAuth consent has no selected ledger",
  },
  "auth.oauthMobileSignInTitle": {
    message: "Inicia la sessió a Beancount",
    description:
      "Mobile OAuth login step title — first-party app, so it names the product rather than asking for access",
  },
  "auth.oauthMobileRegisterTitle": {
    message: "Crea el vostre compte de Beancount",
    description: "Mobile OAuth register step title",
  },
  "auth.oauthMobileChooseAccountTitle": {
    message: "Quin compte ha d'utilitzar l'aplicació?",
    description:
      "Mobile OAuth step shown when the browser is signed in but the app's Sign Up button started the flow",
  },
  "auth.oauthMobileContinueAs": {
    message: "Continua com a {email}",
    description:
      "Mobile OAuth button that keeps the signed-in browser account; {email} is the account",
  },
  "auth.oauthMobileCreateDifferentAccount": {
    message: "Crea un compte diferent",
    description:
      "Mobile OAuth button that signs the browser out and opens registration",
  },
  "auth.oauthMobileAllowTitle": {
    message: "Voleu permetre Beancount Mobile?",
    description: "Mobile OAuth approval title",
  },
  "auth.oauthMobileGrantDescription": {
    message: "Aquesta subvenció per a tot el compte permet a l'aplicació:",
    description: "Introduction to mobile OAuth permissions",
  },
  "auth.oauthSwitchAccountFailed": {
    message: "No s'ha pogut canviar de compte. Si us plau, torneu-ho a provar.",
    description: "Error shown when OAuth account switching fails",
  },
  "auth.oauthUseAnotherAccount": {
    message: "Utilitzeu un altre compte",
    description: "Button for switching OAuth accounts",
  },
  "auth.oauthMobileScopeIdentity": {
    message: "Identifiqueu el compte que aproveu",
    description: "Description of the OpenID mobile permission",
  },
  "auth.oauthMobileScopeOfflineAccess": {
    message:
      "Manteniu la sessió iniciada de manera segura fins que revoqueu l'accés",
    description: "Description of the offline access mobile permission",
  },
  "auth.oauthMobileScopeRead": {
    message: "Llegeix els vostres llibres",
    description: "Description of the ledger read mobile permission",
  },
  "auth.oauthMobileScopeWrite": {
    message: "Crear i actualitzar les dades del llibre major",
    description: "Description of the ledger write mobile permission",
  },
  "auth.oauthMobileScopeAdmin": {
    message: "Gestionar llibres i col·laboradors",
    description: "Description of the ledger admin mobile permission",
  },
  "auth.recoveryTitle": {
    message: "Verifica el correu per iniciar la sessió",
    description:
      "Title of the email ownership verification step for sign-in recovery",
  },
  "auth.recoveryDescription": {
    message:
      "Obriu l’enllaç del correu de recuperació i introduïu-ne el codi i la contrasenya actual.",
    description: "Instructions for continuing from the sign-in recovery email",
  },
  "auth.recoverySendEmail": {
    message: "Envia un correu de recuperació",
    description: "Button requesting a sign-in recovery email",
  },
  "auth.recoverySending": {
    message: "S’està enviant el correu de recuperació...",
    description: "Pending state while requesting a sign-in recovery email",
  },
  "auth.recoverySent": {
    message:
      "Si aquesta adreça té un compte, aviat rebreu un correu de recuperació. Obriu-ne l’enllaç per continuar. Un correu de recuperació recent encara és vàlid.",
    description:
      "Uniform confirmation after requesting recovery; previous valid recovery emails remain usable",
  },
  "auth.recoveryResend": {
    message: "Envia un altre correu de recuperació",
    description: "Button requesting another sign-in recovery email",
  },
  "auth.recoveryRetryAt": {
    message: "Torneu-ho a provar a les {time}.",
    description:
      "Absolute local retry time after throttling; {time} is formatted using the active locale",
  },
  "auth.recoveryCode": {
    message: "Codi de verificació de sis dígits",
    description: "Accessible label for the sign-in recovery email code",
  },
  "auth.recoveryCodeInvalid": {
    message: "Introduïu el codi de sis dígits del correu de recuperació.",
    description:
      "Validation error when the recovery code is not exactly six digits",
  },
  "auth.recoveryFailed": {
    message:
      "El correu, el codi o la contrasenya són incorrectes, o el codi ha caducat. Podeu demanar un nou correu de recuperació.",
    description:
      "Uniform invalid-credentials or expired-code error during sign-in recovery",
  },
  "auth.recoveryRequestFailed": {
    message:
      "No s’ha pogut demanar el correu de recuperació. Torneu-ho a provar.",
    description: "Error when requesting a sign-in recovery email fails",
  },
  "auth.recoveryUnavailable": {
    message:
      "L’inici de sessió no està disponible temporalment. Torneu-ho a provar.",
    description: "Temporary service outage during sign-in recovery",
  },
  "auth.recoveryExpiry": {
    message:
      "El codi caduca al cap de 10 minuts i permet un sol intent de contrasenya.",
    description:
      "Explains the expiry and single password-attempt limit of a recovery code",
  },
  "auth.recoverySubmit": {
    message: "Verifica i inicia la sessió",
    description: "Button submitting the recovery code and current password",
  },
  "auth.recoveryVerifying": {
    message: "S’està verificant...",
    description: "Pending state while verifying the recovery code and password",
  },
};

export default caAuth;
