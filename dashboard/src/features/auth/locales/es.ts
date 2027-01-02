export interface TranslationEntry {
  message: string;
  description: string;
}

const esAuth: Record<string, TranslationEntry> = {
  "auth.alreadyHaveAccountQuestion": {
    message: "¿Ya tienes una cuenta?",
    description: "Prompt asking if user has existing account",
  },
  "auth.authenticating": {
    message: "Autenticando...",
    description: "Message shown during authentication process",
  },
  "auth.backToSignIn": {
    message: "Volver a iniciar sesión",
    description: "Link text to return to sign in page",
  },
  "auth.backToSignUp": {
    message: "Volver a registrarse",
    description: "Link text to return to sign up page",
  },
  "auth.confirmNewPassword": {
    message: "Confirmar nueva contraseña",
    description: "Label for confirm password field",
  },
  "auth.confirmPassword": {
    message: "Confirmar contraseña",
    description: "Label for password confirmation input field",
  },
  "auth.confirmPasswordRequired": {
    message: "Por favor confirma tu contraseña",
    description: "Validation error when password confirmation is missing",
  },
  "auth.confirmYourNewPassword": {
    message: "Confirma tu nueva contraseña",
    description: "Placeholder for confirm password input",
  },
  "auth.confirmYourPassword": {
    message: "Confirma tu contraseña",
    description: "Placeholder for password confirmation",
  },
  "auth.continueInNewTab": {
    message: "Continuar en una pestaña nueva",
    description: "Link on an embedded auth page that opens it in its own tab",
  },
  "auth.chooseYourPassword": {
    message: "Elige una contraseña (mínimo 8 caracteres)",
    description:
      "Placeholder for the password a new account chooses, with the minimum length",
  },
  "auth.createAccount": {
    message: "Crear cuenta",
    description: "Button to submit registration",
  },
  "auth.createYourAccount": {
    message: "Crea tu cuenta",
    description: "Registration page title",
  },
  "auth.creatingAccount": {
    message: "Creando cuenta...",
    description: "Button state while creating account",
  },
  "auth.didNotReceiveOtp": {
    message: "¿No recibiste el código?",
    description: "Prompt asking if user didn't receive OTP",
  },
  "auth.dontHaveAccount": {
    message: "¿No tienes cuenta?",
    description: "Prompt text asking if user doesn't have account",
  },
  "auth.email": {
    message: "Correo electrónico",
    description: "Label for email input field",
  },
  "auth.emailAddress": {
    message: "Dirección de correo electrónico",
    description: "Email address field label",
  },
  "auth.emailInvalid": {
    message: "Por favor ingresa una dirección de correo electrónico válida",
    description: "Validation error when email format is invalid",
  },
  "auth.emailRequired": {
    message: "Se requiere el correo electrónico",
    description: "Validation error when email is not provided",
  },
  "auth.emailSent": {
    message: "¡Correo electrónico enviado!",
    description: "Success title after email sent",
  },
  "auth.emailSentDescription": {
    message:
      "Hemos enviado un enlace para restablecer la contraseña a tu dirección de correo electrónico. Por favor revisa tu bandeja de entrada y sigue las instrucciones para restablecer tu contraseña.",
    description: "Detailed success message after reset email sent",
  },
  "auth.emailUnavailable": {
    message: "Este servidor no puede enviar correos",
    description:
      "Title on the forgot-password page when the server has no mail provider",
  },
  "auth.emailUnavailableDescription": {
    message:
      "Este servidor no puede enviar correos para restablecer la contraseña. Pide a la persona que administra este servidor de Beancount.io (su operador) un enlace de un solo uso para restablecer tu contraseña.",
    description:
      "Forgot-password page text when the server cannot send email; tells the user to ask the server operator for a reset link",
  },
  "auth.enterDetailsToGetStarted": {
    message: "Ingresa tus datos para comenzar con tu panel",
    description: "Registration page description",
  },
  "auth.enterEmailForReset": {
    message:
      "Ingresa tu dirección de correo electrónico y te enviaremos un enlace para restablecer tu contraseña",
    description: "Instructions on forgot password page",
  },
  "auth.enterFirstName": {
    message: "Ingresa tu nombre",
    description: "Placeholder for first name input",
  },
  "auth.enterLastName": {
    message: "Ingresa tu apellido",
    description: "Placeholder for last name input",
  },
  "auth.enterNewPasswordBelow": {
    message: "Ingresa tu nueva contraseña a continuación",
    description: "Instruction for reset password form",
  },
  "auth.enterOtpCode": {
    message: "Ingresa el código",
    description: "Label for OTP input field",
  },
  "auth.enterUsername": {
    message: "Ingresa tu nombre de usuario (máximo 20 caracteres)",
    description: "Placeholder for username input with character limit",
  },
  "auth.enterYourEmail": {
    message: "Ingresa tu correo electrónico",
    description: "Placeholder for email input",
  },
  "auth.enterYourNewPassword": {
    message: "Ingresa tu nueva contraseña",
    description: "Placeholder for new password input",
  },
  "auth.enterYourPassword": {
    message: "Ingresa tu contraseña",
    description: "Placeholder for password input with requirement",
  },
  "auth.failedToResetPassword": {
    message:
      "Error al restablecer la contraseña. Por favor, inténtalo de nuevo.",
    description: "Error message when password reset fails",
  },
  "auth.failedToSendResetEmail": {
    message:
      "Error al enviar el correo electrónico de restablecimiento de contraseña. Por favor, inténtalo de nuevo.",
    description: "Error when reset email fails to send",
  },
  "auth.firstName": {
    message: "Nombre",
    description: "Label for first name input field",
  },
  "auth.firstNameMaxLength": {
    message: "El nombre debe tener como máximo 50 caracteres",
    description: "Validation error when first name is too long",
  },
  "auth.forgotPassword": {
    message: "¿Olvidaste tu contraseña?",
    description: "Link text for forgot password feature",
  },
  "auth.forgotYourPassword": {
    message: "¿Olvidaste tu contraseña?",
    description: "Forgot password page title",
  },
  "auth.lastName": {
    message: "Apellido",
    description: "Label for last name input field",
  },
  "auth.lastNameMaxLength": {
    message: "El apellido debe tener como máximo 50 caracteres",
    description: "Validation error when last name is too long",
  },
  "auth.loggingOut": {
    message: "Cerrando sesión",
    description: "Title shown while logging out",
  },
  "auth.loggingOutMessage": {
    message: "Por favor espera mientras cerramos tu sesión...",
    description: "Message shown while logging out",
  },
  "auth.login": {
    message: "Iniciar sesión / Registrarse",
    description: "Button label for login or signup",
  },
  "auth.loginFailed": {
    message: "El correo electrónico o la contraseña no son correctos.",
    description: "Error title when login fails",
  },
  "auth.loginBlocked": {
    message:
      "Esta cuenta ha sido bloqueada. Si crees que es un error, contacta con el soporte de Beancount.io.",
    description:
      "Sign-in error for a blocked account on the managed service; a support link follows",
  },
  "auth.loginBlockedSelfHosted": {
    message:
      "Esta cuenta ha sido bloqueada. Si crees que es un error, contacta con la persona que administra este servidor.",
    description: "Sign-in error for a blocked account on a self-hosted server",
  },
  "auth.contactSupport": {
    message: "Contactar con soporte",
    description: "Support link after the blocked-account sign-in error",
  },
  "auth.cookiesBlocked": {
    message:
      "Tu navegador está bloqueando las cookies de {site}, así que no puedes mantener la sesión iniciada. Permite las cookies de este sitio en la configuración del navegador y vuelve a iniciar sesión.",
    description:
      "Sign-in error when the browser refuses cookies; {site} is the host name",
  },
  "auth.loginRateLimited": {
    message:
      "Demasiados intentos de inicio de sesión. Espera unos minutos e inténtalo de nuevo, o restablece tu contraseña.",
    description:
      "Shown on any password sign-in form when sign-in is rate limited, by address or by too many wrong passwords for the account",
  },
  "auth.logout": {
    message: "Cerrar sesión",
    description: "Button label to log out",
  },
  "auth.lovedByUsers": {
    message: "Amado por los usuarios",
    description: "Loved by users feature title",
  },
  "auth.lovedByUsersDescription": {
    message:
      "Únete a miles de usuarios satisfechos que confían en Beancount para sus necesidades contables",
    description: "Loved by users feature description",
  },
  "auth.selfHosted": {
    message: "Autoalojado",
    description:
      "Feature title beside the sign-in and sign-up forms of a self-hosted deployment, in place of the hosted service's security claim",
  },
  "auth.selfHostedDescription": {
    message:
      "Este Beancount.io lo gestiona su propietario, no el servicio Beancount.io. Tu contabilidad se guarda en su propio servidor.",
    description:
      "Feature description on a self-hosted deployment: who runs it, and where the books are stored",
  },
  "auth.plainTextBooks": {
    message: "Contabilidad en texto plano",
    description:
      "Feature title beside the sign-in and sign-up forms of a self-hosted deployment, in place of the hosted service's user count",
  },
  "auth.plainTextBooksDescription": {
    message:
      "Tu libro es texto plano de Beancount en un repositorio Git, así que puedes clonarlo, hacer una copia de seguridad o moverlo cuando quieras.",
    description:
      "Feature description on a self-hosted deployment: the ledger is plain text in Git the user can take",
  },
  "auth.newPassword": {
    message: "Nueva contraseña",
    description: "Label for new password field",
  },
  "auth.newPasswordMinLength": {
    message: "La contraseña debe tener al menos 8 caracteres",
    description: "Validation error for password length",
  },
  "auth.newPasswordMaxLength": {
    message:
      "La contraseña es demasiado larga. Usa como máximo 72 caracteres; las letras acentuadas, los alfabetos no latinos y los emojis cuentan como 2 a 4 cada uno.",
    description:
      "Validation error when new password exceeds the maximum length",
  },
  "auth.newPasswordRequired": {
    message: "Se requiere la contraseña",
    description: "Validation error for missing new password",
  },
  "auth.otpInvalidLength": {
    message: "El código OTP debe tener 4 dígitos",
    description: "Validation error when OTP length is invalid",
  },
  "auth.otpRequired": {
    message: "El código OTP es obligatorio",
    description: "Validation error when OTP is missing",
  },
  "auth.otpSentToYourEmail": {
    message:
      "Hemos enviado un código de 4 dígitos a tu dirección de correo electrónico",
    description: "Message showing OTP was sent to email",
  },
  "auth.otpVerificationError": {
    message: "Ocurrió un error durante la verificación OTP",
    description: "Generic error message for OTP verification",
  },
  "auth.otpVerificationFailed": {
    message: "La verificación OTP falló",
    description: "Error message when OTP verification fails",
  },
  "auth.password": {
    message: "Contraseña",
    description: "Label for password input field",
  },
  "auth.passwordMaxLength": {
    message: "La contraseña debe tener como máximo 128 caracteres",
    description: "Validation error when password exceeds the maximum length",
  },
  "auth.passwordRequired": {
    message: "Se requiere la contraseña",
    description: "Validation error when password is not provided",
  },
  "auth.passwordBreached": {
    message:
      "Esta contraseña ha aparecido en una filtración de datos. Elige una que no uses en ningún otro sitio.",
    description:
      "Error when the server finds the new password in a known data breach (Have I Been Pwned)",
  },
  "auth.passwordTooSimilar": {
    message:
      "La contraseña se parece demasiado a tu correo electrónico o nombre de usuario.",
    description:
      "Error when the new password is too close to the account's email or username",
  },
  "auth.passwordResetSuccessMessage": {
    message:
      "Tu contraseña ha sido restablecida y se ha cerrado la sesión en todos los dispositivos y aplicaciones conectadas. Redirigiendo al inicio de sesión...",
    description: "Success message description",
  },
  "auth.passwordResetSuccessful": {
    message: "¡Contraseña restablecida exitosamente!",
    description: "Success message title",
  },
  "auth.passwordsDoNotMatch": {
    message: "Las contraseñas no coinciden",
    description: "Validation error when passwords don't match",
  },
  "auth.privacyPolicy": {
    message: "Política de privacidad",
    description: "Link text for privacy policy",
  },
  "auth.realTimeInsights": {
    message: "Información en tiempo real",
    description: "Real-time insights feature title",
  },
  "auth.realTimeInsightsDescription": {
    message:
      "Obtén visibilidad instantánea de tu posición financiera y tendencias",
    description: "Real-time insights feature description",
  },
  "auth.redirectingToLogin": {
    message: "Redirigiendo a la página de inicio de sesión...",
    description: "Message shown after successful logout",
  },
  "auth.registrationFailed": {
    message: "Falló el registro",
    description: "Error when registration fails",
  },
  "auth.resetPasswordButton": {
    message: "Restablecer contraseña",
    description: "Button text to reset password",
  },
  "auth.resetYourPassword": {
    message: "Restablece tu contraseña",
    description: "Title for reset password page",
  },
  "auth.resettingPassword": {
    message: "Restableciendo contraseña...",
    description: "Button text while resetting password",
  },
  "auth.secureAccess": {
    message: "Acceso seguro",
    description: "Secure access feature title",
  },
  "auth.secureAccessDescription": {
    message:
      "Tus datos financieros están protegidos con seguridad de nivel empresarial",
    description: "Secure access feature description",
  },
  "auth.requestNewResetLink": {
    message: "Solicitar un enlace nuevo",
    description:
      "Link to request a new password reset after an expired or invalid token",
  },
  "auth.sendResetLink": {
    message: "Enviar enlace de restablecimiento",
    description: "Button to send password reset link",
  },
  "auth.sending": {
    message: "Enviando...",
    description: "Button state while sending email",
  },
  "auth.sessionExpired": {
    message: "Sesión expirada",
    description: "Title when signup session is expired",
  },
  "auth.sessionExpiredDescription": {
    message: "La sesión de registro ha expirado o es inválida",
    description: "Description when session is expired",
  },
  "auth.sessionExpiredMessage": {
    message:
      "Esta sesión de registro ha expirado. Por favor, inicia el proceso de registro nuevamente.",
    description: "Alert message for expired session",
  },
  "auth.scriptRequired": {
    message:
      "El inicio de sesión necesita JavaScript. Actívalo y vuelve a cargar la página.",
    description:
      "Notice shown in place of the submit button when JavaScript is unavailable, explaining why sign-in and registration cannot be completed. Rendered inside <noscript>.",
  },
  "auth.signIn": {
    message: "Iniciar sesión",
    description: "Button label for sign in action",
  },
  "auth.signInWith": {
    message: "Iniciar sesión con {name}",
    description:
      "Button label to sign in with the identity provider set up by the operator; {name} is its name",
  },
  "auth.oidcErrorEmailInUse": {
    message:
      "Ya hay una cuenta con este correo. Inicia sesión con tu contraseña y vincúlala en Configuración.",
    description:
      "Error after provider sign-in when the email already belongs to an account",
  },
  "auth.oidcErrorEmailUnverified": {
    message: "Tu proveedor de inicio de sesión no ha verificado tu correo.",
    description:
      "Error after provider sign-in when the provider has not verified the email",
  },
  "auth.oidcErrorBlocked": {
    message: "Esta cuenta está bloqueada.",
    description: "Error after provider sign-in when the account is blocked",
  },
  "auth.oidcErrorAlreadyLinked": {
    message: "Este inicio de sesión ya está vinculado a otra cuenta.",
    description:
      "Error when the provider identity is already linked to another account",
  },
  "auth.oidcErrorAccountLinked": {
    message: "Esta cuenta ya está vinculada a otro inicio de sesión.",
    description:
      "Error when the account is already linked to a different provider identity",
  },
  "auth.oidcErrorNotAllowed": {
    message: "Este correo no tiene permiso para iniciar sesión aquí.",
    description:
      "Error when the operator has not allowed this email to sign in with the provider",
  },
  "auth.oidcErrorFailed": {
    message: "No se pudo iniciar sesión. Inténtalo de nuevo.",
    description: "Generic error when provider sign-in fails",
  },
  "auth.oidcLinked": {
    message: "Tu cuenta está vinculada. Puedes iniciar sesión con {name}.",
    description:
      "Settings text when the account is linked to the provider; {name} is its name",
  },
  "auth.oidcNotLinked": {
    message: "Vincula tu cuenta de {name} para iniciar sesión con ella.",
    description:
      "Settings text when the account is not linked to the provider; {name} is its name",
  },
  "auth.oidcLink": {
    message: "Vincular",
    description: "Settings button to link the provider",
  },
  "auth.oidcUnlink": {
    message: "Desvincular",
    description: "Settings button to unlink the provider",
  },
  "auth.oidcUnlinkNeedsPassword": {
    message:
      'Tu cuenta no tiene contraseña. Crea una con "Olvidé mi contraseña" antes de desvincular.',
    description: "Error when unlinking an account that has no password",
  },
  "auth.signInToAccount": {
    message: "Inicia sesión en tu cuenta de Beancount",
    description: "Login page subtitle",
  },
  "auth.signUp": {
    message: "Registrarse",
    description: "Button label for sign up action",
  },
  "auth.termsOfUse": {
    message: "Términos de uso",
    description: "Link text for terms of use",
  },
  "auth.tokenExpired": {
    message: "Token expirado",
    description: "Title when reset token is expired",
  },
  "auth.tokenExpiredDescription": {
    message:
      "El token de restablecimiento de contraseña está expirado o no es válido",
    description: "Description when token is expired",
  },
  "auth.tokenValidationUnavailable": {
    message: "No se pudo comprobar tu enlace de restablecimiento",
    description: "Title when the reset-token validation request itself fails",
  },
  "auth.tokenValidationUnavailableDescription": {
    message:
      "No pudimos contactar con el servidor para verificar tu enlace de restablecimiento de contraseña. Puede que siga siendo válido: inténtalo de nuevo.",
    description: "Explanation shown when reset-token validation is unavailable",
  },
  "auth.tokenExpiredMessage": {
    message:
      "Este token de restablecimiento de contraseña está expirado. Por favor solicita uno nuevo.",
    description: "Alert message for expired token",
  },
  "auth.username": {
    message: "Usuarioname",
    description: "Username field label",
  },
  "auth.usernameLowercaseAlphanumeric": {
    message:
      "El nombre de usuario solo puede contener letras minúsculas, números y guiones bajos",
    description:
      "Validation error when username contains invalid characters (must be lowercase)",
  },
  "auth.usernameMaxLength": {
    message: "El nombre de usuario debe tener como máximo 20 caracteres",
    description: "Validation error when username too long",
  },
  "auth.usernamePublicHint": {
    message: "Este nombre de usuario es público y visible para otros",
    description: "Hint text explaining that username is publicly visible",
  },
  "auth.usernameRequired": {
    message: "El nombre de usuario es obligatorio",
    description: "Validation error when username is missing",
  },
  "auth.usernameReserved": {
    message: "Este nombre de usuario está reservado. Elige otro.",
    description:
      "Error when the username someone chose is one the service keeps for itself",
  },
  "auth.usernameTaken": {
    message: "Este nombre de usuario ya está en uso. Elige otro.",
    description:
      "Error when the username someone chose belongs to someone else",
  },
  "auth.emailTaken": {
    message: "Ya hay una cuenta con este correo.",
    description:
      "Error on the sign-up email field when the email already has an account; a Sign In link follows it",
  },
  "auth.usernameUnderscores": {
    message:
      "En el nombre de usuario, antes y después de cada guion bajo debe haber una letra o un número",
    description:
      "Validation error when an underscore starts or ends a username, or follows another one",
  },
  "auth.verifyEmail": {
    message: "Verificar correo electrónico",
    description: "Button text to verify email with OTP",
  },
  "auth.termsAgreement": {
    message:
      "Al hacer clic en «{button}», acepto los {terms} y la {privacy} de beancount.io.",
    description:
      "Sign-up consent with the actual button label and the two linked policy names",
  },
  "auth.verifyYourEmail": {
    message: "Verifica tu correo electrónico",
    description: "OTP verification page title",
  },
  "auth.verifying": {
    message: "Verificando...",
    description: "Button text while verifying OTP",
  },
  "auth.welcomeBack": {
    message: "Bienvenido de nuevo",
    description: "Login page welcome title",
  },
  "auth.oauthSignInToContinue": {
    message: "Inicia sesión para continuar",
    description: "OAuth consent page login step title",
  },
  "auth.oauthAppWantsAccess": {
    message: "Una aplicación quiere acceder a tu libro de Beancount.",
    description: "OAuth consent page login step description",
  },
  "auth.oauthRequesterHeading": {
    message: "Quién lo solicita",
    description:
      "OAuth consent: label of the section naming the requesting app",
  },
  "auth.oauthRequesterRedirect": {
    message: "Después de aprobar, volverás a {host}.",
    description:
      "OAuth consent: where the authorization code is sent ({host} is the redirect host)",
  },
  "auth.oauthRequesterName": {
    message:
      "La aplicación se llama a sí misma «{name}». Las aplicaciones eligen su propio nombre, así que comprueba la dirección de arriba.",
    description:
      "OAuth consent: the app's self-asserted name ({name}), labelled as its own claim",
  },
  "auth.oauthRequesterUnnamed": {
    message:
      "La aplicación no indicó un nombre. Comprueba la dirección de arriba.",
    description: "OAuth consent: shown when the app gave no name",
  },
  "auth.oauthRequesterVouchedBy": {
    message: "Sus datos los publica {host}.",
    description:
      "OAuth consent: the domain publishing a CIMD client's metadata ({host})",
  },
  "auth.oauthRequesterLoopbackWarning": {
    message:
      "Esta aplicación solo vuelve a tu propio ordenador. Cualquier programa que se ejecute en él podría haber iniciado esta solicitud: apruébala solo si acabas de empezar a conectar una aplicación.",
    description:
      "OAuth consent: warning when every redirect is the user's own computer (loopback)",
  },
  "auth.oauthRequesterUnavailable": {
    message:
      "Es posible que esta solicitud de autorización haya caducado o que no se haya podido completar. Vuelve a empezar desde la aplicación o el servicio que te trajo aquí.",
    description: "OAuth consent: recovery instructions when the request fails",
  },
  "auth.oauthPageTitle": {
    message: "{step} · {brand}",
    description:
      "OAuth consent document title with the translated step and product name",
  },
  "auth.oauthRequestFailedTitle": {
    message: "Solicitud de autorización no disponible",
    description: "OAuth consent: heading when the request cannot continue",
  },
  "auth.oauthAllLedgers": {
    message: "Todos los libros accesibles",
    description: "MCP account-wide consent option",
  },
  "auth.oauthAllLedgersDescription": {
    message:
      "Permite las acciones solicitadas en los libros accesibles ahora o en el futuro y las operaciones de cuenta autorizadas por estos permisos.",
    description: "MCP account-wide consent explanation",
  },
  "auth.oauthChooseLedger": {
    message: "Elige un libro",
    description: "OAuth consent page ledger step title",
  },
  "auth.oauthSelectLedger": {
    message: "Elige a qué libro dar acceso.",
    description: "OAuth consent page ledger step description",
  },
  "auth.oauthApproveAccess": {
    message: "Aprobar acceso",
    description: "OAuth consent page approve button",
  },
  "auth.oauthNoLedgersMessage": {
    message: "No se encontraron libros.",
    description: "OAuth consent page empty ledger state message",
  },
  "auth.oauthRegisterToContinue": {
    message: "Crea una cuenta para continuar",
    description: "OAuth consent page register step title",
  },
  "auth.oauthVerifyEmailToContinue": {
    message: "Verifica tu correo para continuar",
    description: "OAuth consent page OTP step title",
  },
  "auth.loginSessionExpiredMessage": {
    message: "Tu sesión ha expirado. Por favor, inicia sesión de nuevo.",
    description:
      "Banner shown on the login page when redirected here because the previous session's token expired or was revoked",
  },
  "auth.cliAuthTitle": {
    message: "Autorizar acceso de la CLI",
    description: "Title of the CLI device authorization card",
  },
  "auth.cliAuthDescription": {
    message: "La CLI de Beancount solicita acceso a tu cuenta.",
    description: "Description under the CLI authorization title",
  },
  "auth.cliAuthPermissionsIntro": {
    message: "Esto permitirá a la CLI:",
    description: "Intro line above the list of CLI permissions",
  },
  "auth.cliAuthPermissionLedgers": {
    message: "Leer y escribir tus libros",
    description: "CLI permission list item for reading and writing ledgers",
  },
  "auth.cliAuthPermissionAccount": {
    message: "Acceder a la información de tu cuenta",
    description: "CLI permission list item for accessing account information",
  },
  "auth.cliAuthAuthorize": {
    message: "Autorizar",
    description: "Button to authorize the CLI session",
  },
  "auth.cliAuthAuthorizing": {
    message: "Autorizando...",
    description: "Button text while the CLI session is being authorized",
  },
  "auth.cliAuthDeny": {
    message: "Denegar",
    description: "Button to deny the CLI session",
  },
  "auth.cliAuthDenying": {
    message: "Denegando...",
    description: "Button text while the CLI session is being denied",
  },
  "auth.cliAuthSessionExpired": {
    message: "La sesión ha caducado o no se ha encontrado.",
    description: "Error shown when the CLI auth session is expired or missing",
  },
  "auth.cliAuthCodeUnknown": {
    message:
      "Este código es desconocido o ha caducado. Vuelve a ejecutar `bea cloud login` en tu terminal para obtener uno nuevo.",
    description:
      "Error when the entered CLI one-time code is unknown or expired; tells the user to rerun bea cloud login",
  },
  "auth.cliAuthSuccessTitle": {
    message: "Autorización correcta",
    description: "Title shown after the CLI session was authorized",
  },
  "auth.cliAuthSuccessDescription": {
    message: "Puedes cerrar esta pestaña y volver a la CLI.",
    description: "Hint shown after successful CLI authorization",
  },
  "auth.cliAuthDeniedTitle": {
    message: "Acceso denegado",
    description: "Title shown after the CLI session was denied",
  },
  "auth.cliAuthDeniedDescription": {
    message: "Puedes cerrar esta pestaña.",
    description: "Hint shown after the CLI session was denied",
  },
  "auth.cliAuthCodeEntryTitle": {
    message: "Autorizar un dispositivo",
    description: "Title of the CLI device code entry card",
  },
  "auth.cliAuthCodeEntryDescription": {
    message: "Introduce el código de un solo uso que aparece en tu terminal.",
    description: "Description under the CLI device code entry title",
  },
  "auth.cliAuthCodeLabel": {
    message: "Código de un solo uso",
    description: "Label of the CLI one-time code input",
  },
  "auth.cliAuthCodeContinue": {
    message: "Continuar",
    description: "Button to submit the entered CLI one-time code",
  },
  "auth.cliAuthCodeInvalid": {
    message: "Introduce el código de 8 caracteres que aparece en tu terminal.",
    description: "Error shown when the entered CLI code is not the right shape",
  },
  "auth.cliAuthRequestedBy": {
    message: "Solicitado por",
    description: "Heading above the requesting device's reported details",
  },
  "auth.cliAuthClientLabel": {
    message: "Cliente",
    description: "Label for the requesting client's name",
  },
  "auth.cliAuthDeviceLabel": {
    message: "Dispositivo",
    description: "Label for the requesting device's machine name",
  },
  "auth.cliAuthPlatformLabel": {
    message: "Sistema",
    description: "Label for the requesting device's operating system",
  },
  "auth.cliAuthIpLabel": {
    message: "Dirección IP",
    description: "Label for the requesting device's IP address",
  },
  "auth.cliAuthSelfReported": {
    message:
      "Datos facilitados por el propio dispositivo. Autoriza solo si es la terminal que acabas de usar.",
    description:
      "Warning that the requesting device's details are self-reported",
  },
  "auth.cliAuthUseAnotherCode": {
    message: "Usar otro código",
    description: "Button to enter a different CLI one-time code",
  },
  "auth.cliAuthPermissionExpiry": {
    message: "Mantener la sesión iniciada en ese dispositivo durante 30 días",
    description:
      "CLI permission list item for how long the device stays signed in",
  },
  "auth.oauthIdentityWantsAccess": {
    message:
      "Una aplicación quiere que inicies sesión con tu cuenta de Beancount.",
    description: "Identity OAuth consent page login step description",
  },
  "auth.oauthIdentityApproveTitle": {
    message: "Continuar para iniciar sesión",
    description: "Identity OAuth consent page approve step title",
  },
  "auth.oauthIdentityApproveDescription": {
    message:
      "Esto compartirá tu nombre, correo electrónico y nombre de usuario con la aplicación.",
    description: "Identity OAuth consent page approve step description",
  },
  "auth.oauthIdentitySignedInAs": {
    message: "Sesión iniciada como {email}",
    description:
      "Identity OAuth consent page approve step — shows which account is authorizing",
  },
  "auth.hidePassword": {
    message: "Ocultar contraseña",
    description: "Accessible label for hiding a password",
  },
  "auth.showPassword": {
    message: "Mostrar contraseña",
    description: "Accessible label for showing a password",
  },
  "auth.oauthLedgerRequired": {
    message: "Selecciona un libro mayor.",
    description: "Validation shown when OAuth consent has no selected ledger",
  },
  "auth.oauthMobileSignInTitle": {
    message: "Inicia sesión en Beancount",
    description:
      "Mobile OAuth login step title — first-party app, so it names the product rather than asking for access",
  },
  "auth.oauthMobileRegisterTitle": {
    message: "Crea tu cuenta de Beancount",
    description: "Mobile OAuth register step title",
  },
  "auth.oauthMobileChooseAccountTitle": {
    message: "¿Qué cuenta debe usar la aplicación?",
    description:
      "Mobile OAuth step shown when the browser is signed in but the app's Sign Up button started the flow",
  },
  "auth.oauthMobileContinueAs": {
    message: "Continuar como {email}",
    description:
      "Mobile OAuth button that keeps the signed-in browser account; {email} is the account",
  },
  "auth.oauthMobileCreateDifferentAccount": {
    message: "Crear una cuenta diferente",
    description:
      "Mobile OAuth button that signs the browser out and opens registration",
  },
  "auth.oauthMobileAllowTitle": {
    message: "¿Permitir Beancount Mobile?",
    description: "Mobile OAuth approval title",
  },
  "auth.oauthMobileGrantDescription": {
    message: "Esta subvención para toda la cuenta permite a la aplicación:",
    description: "Introduction to mobile OAuth permissions",
  },
  "auth.oauthSwitchAccountFailed": {
    message: "No se pudo cambiar de cuenta. Por favor inténtalo de nuevo.",
    description: "Error shown when OAuth account switching fails",
  },
  "auth.oauthUseAnotherAccount": {
    message: "Usar otra cuenta",
    description: "Button for switching OAuth accounts",
  },
  "auth.oauthMobileScopeIdentity": {
    message: "Identificar la cuenta que apruebas",
    description: "Description of the OpenID mobile permission",
  },
  "auth.oauthMobileScopeOfflineAccess": {
    message:
      "Mantenerse conectada de forma segura hasta que revoques el acceso",
    description: "Description of the offline access mobile permission",
  },
  "auth.oauthMobileScopeRead": {
    message: "Leer tus libros de contabilidad",
    description: "Description of the ledger read mobile permission",
  },
  "auth.oauthMobileScopeWrite": {
    message: "Crear y actualizar datos del libro mayor",
    description: "Description of the ledger write mobile permission",
  },
  "auth.oauthMobileScopeAdmin": {
    message: "Administrar libros de contabilidad y colaboradores.",
    description: "Description of the ledger admin mobile permission",
  },
  "auth.recoveryTitle": {
    message: "Verifica tu correo para iniciar sesión",
    description:
      "Title of the email ownership verification step for sign-in recovery",
  },
  "auth.recoveryDescription": {
    message:
      "Abre el enlace del correo de recuperación e introduce su código y tu contraseña actual.",
    description: "Instructions for continuing from the sign-in recovery email",
  },
  "auth.recoverySendEmail": {
    message: "Enviar correo de recuperación",
    description: "Button requesting a sign-in recovery email",
  },
  "auth.recoverySending": {
    message: "Enviando correo de recuperación...",
    description: "Pending state while requesting a sign-in recovery email",
  },
  "auth.recoverySent": {
    message:
      "Si existe una cuenta con esta dirección, recibirás un correo de recuperación en breve. Abre su enlace para continuar. Un correo de recuperación reciente sigue siendo válido.",
    description:
      "Uniform confirmation after requesting recovery; previous valid recovery emails remain usable",
  },
  "auth.recoveryResend": {
    message: "Enviar otro correo de recuperación",
    description: "Button requesting another sign-in recovery email",
  },
  "auth.recoveryRetryAt": {
    message: "Vuelve a intentarlo a las {time}.",
    description:
      "Absolute local retry time after throttling; {time} is formatted using the active locale",
  },
  "auth.recoveryCode": {
    message: "Código de verificación de seis dígitos",
    description: "Accessible label for the sign-in recovery email code",
  },
  "auth.recoveryCodeInvalid": {
    message: "Introduce el código de seis dígitos del correo de recuperación.",
    description:
      "Validation error when the recovery code is not exactly six digits",
  },
  "auth.recoveryFailed": {
    message:
      "El correo, el código o la contraseña son incorrectos, o el código ha caducado. Puedes solicitar otro correo de recuperación.",
    description:
      "Uniform invalid-credentials or expired-code error during sign-in recovery",
  },
  "auth.recoveryRequestFailed": {
    message:
      "No se ha podido solicitar el correo de recuperación. Vuelve a intentarlo.",
    description: "Error when requesting a sign-in recovery email fails",
  },
  "auth.recoveryUnavailable": {
    message:
      "El inicio de sesión no está disponible temporalmente. Vuelve a intentarlo.",
    description: "Temporary service outage during sign-in recovery",
  },
  "auth.recoveryExpiry": {
    message:
      "El código caduca en 10 minutos y sirve para un solo intento de contraseña.",
    description:
      "Explains the expiry and single password-attempt limit of a recovery code",
  },
  "auth.recoverySubmit": {
    message: "Verificar e iniciar sesión",
    description: "Button submitting the recovery code and current password",
  },
  "auth.recoveryVerifying": {
    message: "Verificando...",
    description: "Pending state while verifying the recovery code and password",
  },
};

export default esAuth;
