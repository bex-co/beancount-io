export interface TranslationEntry {
  message: string;
  description: string;
}

const ptAuth: Record<string, TranslationEntry> = {
  "auth.alreadyHaveAccountQuestion": {
    message: "Já tem uma conta?",
    description: "Prompt asking if user has existing account",
  },
  "auth.authenticating": {
    message: "Autenticando...",
    description: "Message shown during authentication process",
  },
  "auth.backToSignIn": {
    message: "Voltar ao login",
    description: "Link text to return to sign in page",
  },
  "auth.backToSignUp": {
    message: "Voltar para o cadastro",
    description: "Link text to return to sign up page",
  },
  "auth.confirmNewPassword": {
    message: "Confirmar nova senha",
    description: "Label for confirm password field",
  },
  "auth.confirmPassword": {
    message: "Confirmar senha",
    description: "Label for password confirmation input field",
  },
  "auth.confirmPasswordRequired": {
    message: "Por favor, confirme sua senha",
    description: "Validation error when password confirmation is missing",
  },
  "auth.confirmYourNewPassword": {
    message: "Confirme sua nova senha",
    description: "Placeholder for confirm password input",
  },
  "auth.confirmYourPassword": {
    message: "Confirme sua senha",
    description: "Placeholder for password confirmation",
  },
  "auth.continueInNewTab": {
    message: "Continuar em uma nova aba",
    description: "Link on an embedded auth page that opens it in its own tab",
  },
  "auth.chooseYourPassword": {
    message: "Escolha uma senha (mín. 8 caracteres)",
    description:
      "Placeholder for the password a new account chooses, with the minimum length",
  },
  "auth.createAccount": {
    message: "Criar conta",
    description: "Button to submit registration",
  },
  "auth.createYourAccount": {
    message: "Crie sua conta",
    description: "Registration page title",
  },
  "auth.creatingAccount": {
    message: "Criando conta...",
    description: "Button state while creating account",
  },
  "auth.didNotReceiveOtp": {
    message: "Não recebeu o código?",
    description: "Prompt asking if user didn't receive OTP",
  },
  "auth.dontHaveAccount": {
    message: "Não tem uma conta?",
    description: "Prompt text asking if user doesn't have account",
  },
  "auth.email": {
    message: "E-mail",
    description: "Label for email input field",
  },
  "auth.emailAddress": {
    message: "Endereço de e-mail",
    description: "Email address field label",
  },
  "auth.emailInvalid": {
    message: "Por favor, insira um endereço de e-mail válido",
    description: "Validation error when email format is invalid",
  },
  "auth.emailRequired": {
    message: "E-mail é obrigatório",
    description: "Validation error when email is not provided",
  },
  "auth.emailSent": {
    message: "E-mail enviado!",
    description: "Success title after email sent",
  },
  "auth.emailSentDescription": {
    message:
      "Enviamos um link de redefinição de senha para seu endereço de e-mail. Verifique sua caixa de entrada e siga as instruções para redefinir sua senha.",
    description: "Detailed success message after reset email sent",
  },
  "auth.emailUnavailable": {
    message: "Este servidor não pode enviar e-mails",
    description:
      "Title on the forgot-password page when the server has no mail provider",
  },
  "auth.emailUnavailableDescription": {
    message:
      "Este servidor não consegue enviar e-mails de redefinição de senha. Peça à pessoa que administra este servidor Beancount.io (o operador) um link de uso único para redefinir sua senha.",
    description:
      "Forgot-password page text when the server cannot send email; tells the user to ask the server operator for a reset link",
  },
  "auth.enterDetailsToGetStarted": {
    message: "Digite seus dados para começar com seu painel",
    description: "Registration page description",
  },
  "auth.enterEmailForReset": {
    message:
      "Digite seu endereço de e-mail e enviaremos um link para redefinir sua senha",
    description: "Instructions on forgot password page",
  },
  "auth.enterFirstName": {
    message: "Digite seu nome",
    description: "Placeholder for first name input",
  },
  "auth.enterLastName": {
    message: "Digite seu sobrenome",
    description: "Placeholder for last name input",
  },
  "auth.enterNewPasswordBelow": {
    message: "Digite sua nova senha abaixo",
    description: "Instruction for reset password form",
  },
  "auth.enterOtpCode": {
    message: "Digite o código",
    description: "Label for OTP input field",
  },
  "auth.enterUsername": {
    message: "Digite seu nome de usuário (máx. 20 caracteres)",
    description: "Placeholder for username input with character limit",
  },
  "auth.enterYourEmail": {
    message: "Digite seu e-mail",
    description: "Placeholder for email input",
  },
  "auth.enterYourNewPassword": {
    message: "Digite sua nova senha",
    description: "Placeholder for new password input",
  },
  "auth.enterYourPassword": {
    message: "Digite sua senha",
    description: "Placeholder for password input with requirement",
  },
  "auth.failedToResetPassword": {
    message: "Falha ao redefinir senha. Por favor, tente novamente.",
    description: "Error message when password reset fails",
  },
  "auth.failedToSendResetEmail": {
    message:
      "Falha ao enviar e-mail de redefinição de senha. Por favor, tente novamente.",
    description: "Error when reset email fails to send",
  },
  "auth.firstName": {
    message: "Nome",
    description: "Label for first name input field",
  },
  "auth.firstNameMaxLength": {
    message: "O nome deve ter no máximo 50 caracteres",
    description: "Validation error when first name is too long",
  },
  "auth.forgotPassword": {
    message: "Esqueceu a senha?",
    description: "Link text for forgot password feature",
  },
  "auth.forgotYourPassword": {
    message: "Esqueceu sua senha?",
    description: "Forgot password page title",
  },
  "auth.lastName": {
    message: "Sobrenome",
    description: "Label for last name input field",
  },
  "auth.lastNameMaxLength": {
    message: "O sobrenome deve ter no máximo 50 caracteres",
    description: "Validation error when last name is too long",
  },
  "auth.loggingOut": {
    message: "Saindo",
    description: "Title shown while logging out",
  },
  "auth.loggingOutMessage": {
    message: "Por favor, aguarde enquanto fazemos seu logout...",
    description: "Message shown while logging out",
  },
  "auth.login": {
    message: "Entrar / Registrar",
    description: "Button label for login or signup",
  },
  "auth.loginFailed": {
    message: "E-mail ou senha incorretos.",
    description: "Error title when login fails",
  },
  "auth.loginBlocked": {
    message:
      "Esta conta foi bloqueada. Se você acha que isso é um engano, entre em contato com o suporte do Beancount.io.",
    description:
      "Sign-in error for a blocked account on the managed service; a support link follows",
  },
  "auth.loginBlockedSelfHosted": {
    message:
      "Esta conta foi bloqueada. Se você acha que isso é um engano, entre em contato com a pessoa que administra este servidor.",
    description: "Sign-in error for a blocked account on a self-hosted server",
  },
  "auth.contactSupport": {
    message: "Falar com o suporte",
    description: "Support link after the blocked-account sign-in error",
  },
  "auth.cookiesBlocked": {
    message:
      "Seu navegador está bloqueando os cookies de {site}, por isso sua sessão não pode ser mantida. Permita os cookies deste site nas configurações do navegador e faça login novamente.",
    description:
      "Sign-in error when the browser refuses cookies; {site} is the host name",
  },
  "auth.loginRateLimited": {
    message:
      "Muitas tentativas de login. Aguarde alguns minutos e tente novamente, ou redefina sua senha.",
    description:
      "Shown on any password sign-in form when sign-in is rate limited, by address or by too many wrong passwords for the account",
  },
  "auth.logout": {
    message: "Sair",
    description: "Button label to log out",
  },
  "auth.lovedByUsers": {
    message: "Amado pelos usuários",
    description: "Loved by users feature title",
  },
  "auth.lovedByUsersDescription": {
    message:
      "Junte-se a milhares de usuários satisfeitos que confiam no Beancount para suas necessidades contábeis",
    description: "Loved by users feature description",
  },
  "auth.selfHosted": {
    message: "Auto-hospedado",
    description:
      "Feature title beside the sign-in and sign-up forms of a self-hosted deployment, in place of the hosted service's security claim",
  },
  "auth.selfHostedDescription": {
    message:
      "Este Beancount.io é administrado pelo proprietário, não pelo serviço Beancount.io. Sua contabilidade fica no próprio servidor dele.",
    description:
      "Feature description on a self-hosted deployment: who runs it, and where the books are stored",
  },
  "auth.plainTextBooks": {
    message: "Contabilidade em texto simples",
    description:
      "Feature title beside the sign-in and sign-up forms of a self-hosted deployment, in place of the hosted service's user count",
  },
  "auth.plainTextBooksDescription": {
    message:
      "Seu razão é texto simples do Beancount em um repositório Git, então você pode cloná-lo, fazer backup ou movê-lo quando quiser.",
    description:
      "Feature description on a self-hosted deployment: the ledger is plain text in Git the user can take",
  },
  "auth.newPassword": {
    message: "Nova senha",
    description: "Label for new password field",
  },
  "auth.newPasswordMinLength": {
    message: "A senha deve ter pelo menos 8 caracteres",
    description: "Validation error for password length",
  },
  "auth.newPasswordMaxLength": {
    message:
      "A senha é longa demais. Use no máximo 72 caracteres; letras acentuadas, alfabetos não latinos e emojis contam como 2 a 4 cada.",
    description:
      "Validation error when new password exceeds the maximum length",
  },
  "auth.newPasswordRequired": {
    message: "Senha é obrigatória",
    description: "Validation error for missing new password",
  },
  "auth.otpInvalidLength": {
    message: "O código OTP deve ter 4 dígitos",
    description: "Validation error when OTP length is invalid",
  },
  "auth.otpRequired": {
    message: "O código OTP é obrigatório",
    description: "Validation error when OTP is missing",
  },
  "auth.otpSentToYourEmail": {
    message: "Enviamos um código de 4 dígitos para o seu endereço de e-mail",
    description: "Message showing OTP was sent to email",
  },
  "auth.otpVerificationError": {
    message: "Ocorreu um erro durante a verificação do OTP",
    description: "Generic error message for OTP verification",
  },
  "auth.otpVerificationFailed": {
    message: "A verificação do OTP falhou",
    description: "Error message when OTP verification fails",
  },
  "auth.password": {
    message: "Senha",
    description: "Label for password input field",
  },
  "auth.passwordMaxLength": {
    message: "A senha deve ter no máximo 128 caracteres",
    description: "Validation error when password exceeds the maximum length",
  },
  "auth.passwordRequired": {
    message: "Senha é obrigatória",
    description: "Validation error when password is not provided",
  },
  "auth.passwordBreached": {
    message:
      "Esta senha apareceu em um vazamento de dados. Escolha uma que você não use em nenhum outro lugar.",
    description:
      "Error when the server finds the new password in a known data breach (Have I Been Pwned)",
  },
  "auth.passwordTooSimilar": {
    message: "A senha é parecida demais com seu e-mail ou nome de usuário.",
    description:
      "Error when the new password is too close to the account's email or username",
  },
  "auth.passwordResetSuccessMessage": {
    message:
      "Sua senha foi redefinida, e a sessão foi encerrada em todos os dispositivos e aplicativos conectados. Redirecionando para login...",
    description: "Success message description",
  },
  "auth.passwordResetSuccessful": {
    message: "Redefinição de senha bem-sucedida!",
    description: "Success message title",
  },
  "auth.passwordsDoNotMatch": {
    message: "As senhas não coincidem",
    description: "Validation error when passwords don't match",
  },
  "auth.privacyPolicy": {
    message: "Política de privacidade",
    description: "Link text for privacy policy",
  },
  "auth.realTimeInsights": {
    message: "Insights em tempo real",
    description: "Real-time insights feature title",
  },
  "auth.realTimeInsightsDescription": {
    message:
      "Obtenha visibilidade instantânea da sua posição financeira e tendências",
    description: "Real-time insights feature description",
  },
  "auth.redirectingToLogin": {
    message: "Redirecionando para a página de login...",
    description: "Message shown after successful logout",
  },
  "auth.registrationFailed": {
    message: "Registro falhou",
    description: "Error when registration fails",
  },
  "auth.resetPasswordButton": {
    message: "Redefinir senha",
    description: "Button text to reset password",
  },
  "auth.resetYourPassword": {
    message: "Redefina sua senha",
    description: "Title for reset password page",
  },
  "auth.resettingPassword": {
    message: "Redefinindo senha...",
    description: "Button text while resetting password",
  },
  "auth.secureAccess": {
    message: "Acesso seguro",
    description: "Secure access feature title",
  },
  "auth.secureAccessDescription": {
    message:
      "Seus dados financeiros estão protegidos com segurança de nível empresarial",
    description: "Secure access feature description",
  },
  "auth.requestNewResetLink": {
    message: "Solicitar um novo link",
    description:
      "Link to request a new password reset after an expired or invalid token",
  },
  "auth.sendResetLink": {
    message: "Enviar link de redefinição",
    description: "Button to send password reset link",
  },
  "auth.sending": {
    message: "Enviando...",
    description: "Button state while sending email",
  },
  "auth.sessionExpired": {
    message: "Sessão expirada",
    description: "Title when signup session is expired",
  },
  "auth.sessionExpiredDescription": {
    message: "A sessão de registro expirou ou é inválida",
    description: "Description when session is expired",
  },
  "auth.sessionExpiredMessage": {
    message:
      "Esta sessão de registro expirou. Por favor, inicie o processo de registro novamente.",
    description: "Alert message for expired session",
  },
  "auth.scriptRequired": {
    message:
      "O início de sessão precisa de JavaScript. Ative-o e recarregue a página.",
    description:
      "Notice shown in place of the submit button when JavaScript is unavailable, explaining why sign-in and registration cannot be completed. Rendered inside <noscript>.",
  },
  "auth.signIn": {
    message: "Entrar",
    description: "Button label for sign in action",
  },
  "auth.signInWith": {
    message: "Entrar com {name}",
    description:
      "Button label to sign in with the identity provider set up by the operator; {name} is its name",
  },
  "auth.oidcErrorEmailInUse": {
    message:
      "Já existe uma conta com este e-mail. Entre com sua senha e vincule-a em Configurações.",
    description:
      "Error after provider sign-in when the email already belongs to an account",
  },
  "auth.oidcErrorEmailUnverified": {
    message: "Seu provedor de login não verificou seu e-mail.",
    description:
      "Error after provider sign-in when the provider has not verified the email",
  },
  "auth.oidcErrorBlocked": {
    message: "Esta conta está bloqueada.",
    description: "Error after provider sign-in when the account is blocked",
  },
  "auth.oidcErrorAlreadyLinked": {
    message: "Este login já está vinculado a outra conta.",
    description:
      "Error when the provider identity is already linked to another account",
  },
  "auth.oidcErrorAccountLinked": {
    message: "Esta conta já está vinculada a outro início de sessão.",
    description:
      "Error when the account is already linked to a different provider identity",
  },
  "auth.oidcErrorNotAllowed": {
    message: "Este e-mail não tem permissão para entrar aqui.",
    description:
      "Error when the operator has not allowed this email to sign in with the provider",
  },
  "auth.oidcErrorFailed": {
    message: "Falha ao entrar. Tente novamente.",
    description: "Generic error when provider sign-in fails",
  },
  "auth.oidcLinked": {
    message: "Sua conta está vinculada. Você pode entrar com {name}.",
    description:
      "Settings text when the account is linked to the provider; {name} is its name",
  },
  "auth.oidcNotLinked": {
    message: "Vincule sua conta {name} para entrar com ela.",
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
      'Sua conta não tem senha. Defina uma em "Esqueci minha senha" antes de desvincular.',
    description: "Error when unlinking an account that has no password",
  },
  "auth.signInToAccount": {
    message: "Entre na sua conta Beancount",
    description: "Login page subtitle",
  },
  "auth.signUp": {
    message: "Registrar",
    description: "Button label for sign up action",
  },
  "auth.termsOfUse": {
    message: "Termos de uso",
    description: "Link text for terms of use",
  },
  "auth.tokenExpired": {
    message: "Token expirado",
    description: "Title when reset token is expired",
  },
  "auth.tokenExpiredDescription": {
    message: "O token de redefinição de senha está expirado ou inválido",
    description: "Description when token is expired",
  },
  "auth.tokenValidationUnavailable": {
    message: "Não foi possível verificar o seu link de redefinição",
    description: "Title when the reset-token validation request itself fails",
  },
  "auth.tokenValidationUnavailableDescription": {
    message:
      "Não conseguimos contactar o servidor para verificar o seu link de redefinição de senha. O link pode continuar válido — tente novamente.",
    description: "Explanation shown when reset-token validation is unavailable",
  },
  "auth.tokenExpiredMessage": {
    message:
      "Este token de redefinição de senha está expirado. Por favor, solicite um novo.",
    description: "Alert message for expired token",
  },
  "auth.username": {
    message: "Usuárioname",
    description: "Username field label",
  },
  "auth.usernameLowercaseAlphanumeric": {
    message:
      "O nome de usuário pode conter apenas letras minúsculas, números e sublinhados",
    description:
      "Validation error when username contains invalid characters (must be lowercase)",
  },
  "auth.usernameMaxLength": {
    message: "O nome de usuário deve ter no máximo 20 caracteres",
    description: "Validation error when username too long",
  },
  "auth.usernamePublicHint": {
    message: "Este nome de usuário é público e visível para outros",
    description: "Hint text explaining that username is publicly visible",
  },
  "auth.usernameRequired": {
    message: "O nome de usuário é obrigatório",
    description: "Validation error when username is missing",
  },
  "auth.usernameReserved": {
    message: "Este nome de usuário é reservado. Escolha outro.",
    description:
      "Error when the username someone chose is one the service keeps for itself",
  },
  "auth.usernameTaken": {
    message: "Este nome de usuário já está em uso. Escolha outro.",
    description:
      "Error when the username someone chose belongs to someone else",
  },
  "auth.emailTaken": {
    message: "Já existe uma conta com este e-mail.",
    description:
      "Error on the sign-up email field when the email already has an account; a Sign In link follows it",
  },
  "auth.usernameUnderscores": {
    message:
      "No nome de usuário, antes e depois de cada sublinhado deve haver uma letra ou um número",
    description:
      "Validation error when an underscore starts or ends a username, or follows another one",
  },
  "auth.verifyEmail": {
    message: "Verificar e-mail",
    description: "Button text to verify email with OTP",
  },
  "auth.termsAgreement": {
    message:
      "Ao clicar em “{button}”, concordo com os {terms} e com a {privacy} do beancount.io.",
    description:
      "Sign-up consent with the actual button label and the two linked policy names",
  },
  "auth.verifyYourEmail": {
    message: "Verifique seu e-mail",
    description: "OTP verification page title",
  },
  "auth.verifying": {
    message: "Verificando...",
    description: "Button text while verifying OTP",
  },
  "auth.welcomeBack": {
    message: "Bem-vindo de volta",
    description: "Login page welcome title",
  },
  "auth.oauthSignInToContinue": {
    message: "Entre para continuar",
    description: "OAuth consent page login step title",
  },
  "auth.oauthAppWantsAccess": {
    message: "Um aplicativo quer acessar o seu livro do Beancount.",
    description: "OAuth consent page login step description",
  },
  "auth.oauthRequesterHeading": {
    message: "Quem está pedindo",
    description:
      "OAuth consent: label of the section naming the requesting app",
  },
  "auth.oauthRequesterRedirect": {
    message: "Depois de aprovar, você voltará para {host}.",
    description:
      "OAuth consent: where the authorization code is sent ({host} is the redirect host)",
  },
  "auth.oauthRequesterName": {
    message:
      "O app se identifica como “{name}”. Os apps escolhem o próprio nome, então confira o endereço acima.",
    description:
      "OAuth consent: the app's self-asserted name ({name}), labelled as its own claim",
  },
  "auth.oauthRequesterUnnamed": {
    message: "O app não informou um nome. Confira o endereço acima.",
    description: "OAuth consent: shown when the app gave no name",
  },
  "auth.oauthRequesterVouchedBy": {
    message: "Os dados dele são publicados por {host}.",
    description:
      "OAuth consent: the domain publishing a CIMD client's metadata ({host})",
  },
  "auth.oauthRequesterLoopbackWarning": {
    message:
      "Este app só retorna ao seu próprio computador. Qualquer programa em execução nele pode ter iniciado este pedido — aprove apenas se você acabou de começar a conectar um app.",
    description:
      "OAuth consent: warning when every redirect is the user's own computer (loopback)",
  },
  "auth.oauthRequesterUnavailable": {
    message:
      "Esta solicitação de autorização pode ter expirado ou não pôde ser concluída. Comece de novo no app ou serviço que trouxe você até aqui.",
    description: "OAuth consent: recovery instructions when the request fails",
  },
  "auth.oauthPageTitle": {
    message: "{step} · {brand}",
    description:
      "OAuth consent document title with the translated step and product name",
  },
  "auth.oauthRequestFailedTitle": {
    message: "Solicitação de autorização indisponível",
    description: "OAuth consent: heading when the request cannot continue",
  },
  "auth.oauthAllLedgers": {
    message: "Todos os livros acessíveis",
    description: "MCP account-wide consent option",
  },
  "auth.oauthAllLedgersDescription": {
    message:
      "Permite as ações solicitadas nos livros acessíveis agora ou no futuro e as operações da conta autorizadas por estas permissões.",
    description: "MCP account-wide consent explanation",
  },
  "auth.oauthChooseLedger": {
    message: "Escolha um livro",
    description: "OAuth consent page ledger step title",
  },
  "auth.oauthSelectLedger": {
    message: "Escolha a qual livro conceder acesso.",
    description: "OAuth consent page ledger step description",
  },
  "auth.oauthApproveAccess": {
    message: "Aprovar acesso",
    description: "OAuth consent page approve button",
  },
  "auth.oauthNoLedgersMessage": {
    message: "Nenhum livro encontrado.",
    description: "OAuth consent page empty ledger state message",
  },
  "auth.oauthRegisterToContinue": {
    message: "Crie uma conta para continuar",
    description: "OAuth consent page register step title",
  },
  "auth.oauthVerifyEmailToContinue": {
    message: "Verifique seu e-mail para continuar",
    description: "OAuth consent page OTP step title",
  },
  "auth.loginSessionExpiredMessage": {
    message: "Sua sessão expirou. Por favor, faça login novamente.",
    description:
      "Banner shown on the login page when redirected here because the previous session's token expired or was revoked",
  },
  "auth.cliAuthTitle": {
    message: "Autorizar acesso da CLI",
    description: "Title of the CLI device authorization card",
  },
  "auth.cliAuthDescription": {
    message: "A CLI do Beancount está solicitando acesso à sua conta.",
    description: "Description under the CLI authorization title",
  },
  "auth.cliAuthPermissionsIntro": {
    message: "Isso permitirá que a CLI:",
    description: "Intro line above the list of CLI permissions",
  },
  "auth.cliAuthPermissionLedgers": {
    message: "Ler e gravar seus livros-razão",
    description: "CLI permission list item for reading and writing ledgers",
  },
  "auth.cliAuthPermissionAccount": {
    message: "Acessar as informações da sua conta",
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
    message: "Negar",
    description: "Button to deny the CLI session",
  },
  "auth.cliAuthDenying": {
    message: "Negando...",
    description: "Button text while the CLI session is being denied",
  },
  "auth.cliAuthSessionExpired": {
    message: "Sessão expirada ou não encontrada.",
    description: "Error shown when the CLI auth session is expired or missing",
  },
  "auth.cliAuthCodeUnknown": {
    message:
      "Este código é desconhecido ou expirou. Execute `bea cloud login` novamente no terminal para obter um novo código.",
    description:
      "Error when the entered CLI one-time code is unknown or expired; tells the user to rerun bea cloud login",
  },
  "auth.cliAuthSuccessTitle": {
    message: "Autorização concluída",
    description: "Title shown after the CLI session was authorized",
  },
  "auth.cliAuthSuccessDescription": {
    message: "Você pode fechar esta aba e voltar para a CLI.",
    description: "Hint shown after successful CLI authorization",
  },
  "auth.cliAuthDeniedTitle": {
    message: "Acesso negado",
    description: "Title shown after the CLI session was denied",
  },
  "auth.cliAuthDeniedDescription": {
    message: "Você pode fechar esta aba.",
    description: "Hint shown after the CLI session was denied",
  },
  "auth.cliAuthCodeEntryTitle": {
    message: "Autorizar um dispositivo",
    description: "Title of the CLI device code entry card",
  },
  "auth.cliAuthCodeEntryDescription": {
    message: "Digite o código de uso único exibido no seu terminal.",
    description: "Description under the CLI device code entry title",
  },
  "auth.cliAuthCodeLabel": {
    message: "Código de uso único",
    description: "Label of the CLI one-time code input",
  },
  "auth.cliAuthCodeContinue": {
    message: "Continuar",
    description: "Button to submit the entered CLI one-time code",
  },
  "auth.cliAuthCodeInvalid": {
    message: "Digite o código de 8 caracteres exibido no seu terminal.",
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
    message: "Endereço IP",
    description: "Label for the requesting device's IP address",
  },
  "auth.cliAuthSelfReported": {
    message:
      "Informações declaradas pelo próprio dispositivo. Autorize apenas se for o terminal que você acabou de usar.",
    description:
      "Warning that the requesting device's details are self-reported",
  },
  "auth.cliAuthUseAnotherCode": {
    message: "Usar outro código",
    description: "Button to enter a different CLI one-time code",
  },
  "auth.cliAuthPermissionExpiry": {
    message: "Manter a sessão iniciada nesse dispositivo por 30 dias",
    description:
      "CLI permission list item for how long the device stays signed in",
  },
  "auth.oauthIdentityWantsAccess": {
    message: "Um aplicativo quer que você entre com sua conta Beancount.",
    description: "Identity OAuth consent page login step description",
  },
  "auth.oauthIdentityApproveTitle": {
    message: "Continuar para entrar",
    description: "Identity OAuth consent page approve step title",
  },
  "auth.oauthIdentityApproveDescription": {
    message:
      "Isso compartilhará seu nome, e-mail e nome de usuário com o aplicativo.",
    description: "Identity OAuth consent page approve step description",
  },
  "auth.oauthIdentitySignedInAs": {
    message: "Conectado como {email}",
    description:
      "Identity OAuth consent page approve step — shows which account is authorizing",
  },
  "auth.hidePassword": {
    message: "Ocultar senha",
    description: "Accessible label for hiding a password",
  },
  "auth.showPassword": {
    message: "Mostrar senha",
    description: "Accessible label for showing a password",
  },
  "auth.oauthLedgerRequired": {
    message: "Selecione um razão.",
    description: "Validation shown when OAuth consent has no selected ledger",
  },
  "auth.oauthMobileSignInTitle": {
    message: "Entrar no Beancount",
    description:
      "Mobile OAuth login step title — first-party app, so it names the product rather than asking for access",
  },
  "auth.oauthMobileRegisterTitle": {
    message: "Crie a sua conta Beancount",
    description: "Mobile OAuth register step title",
  },
  "auth.oauthMobileChooseAccountTitle": {
    message: "Qual conta o aplicativo deve usar?",
    description:
      "Mobile OAuth step shown when the browser is signed in but the app's Sign Up button started the flow",
  },
  "auth.oauthMobileContinueAs": {
    message: "Continuar como {email}",
    description:
      "Mobile OAuth button that keeps the signed-in browser account; {email} is the account",
  },
  "auth.oauthMobileCreateDifferentAccount": {
    message: "Criar uma conta diferente",
    description:
      "Mobile OAuth button that signs the browser out and opens registration",
  },
  "auth.oauthMobileAllowTitle": {
    message: "Permitir Beancount Mobile?",
    description: "Mobile OAuth approval title",
  },
  "auth.oauthMobileGrantDescription": {
    message: "Esta concessão para toda a conta permite que o aplicativo:",
    description: "Introduction to mobile OAuth permissions",
  },
  "auth.oauthSwitchAccountFailed": {
    message: "Não foi possível trocar de conta. Por favor, tente novamente.",
    description: "Error shown when OAuth account switching fails",
  },
  "auth.oauthUseAnotherAccount": {
    message: "Usar outra conta",
    description: "Button for switching OAuth accounts",
  },
  "auth.oauthMobileScopeIdentity": {
    message: "Identifique a conta que você aprova",
    description: "Description of the OpenID mobile permission",
  },
  "auth.oauthMobileScopeOfflineAccess": {
    message: "Permaneça conectado com segurança até revogar o acesso",
    description: "Description of the offline access mobile permission",
  },
  "auth.oauthMobileScopeRead": {
    message: "Leia seus livros contábeis",
    description: "Description of the ledger read mobile permission",
  },
  "auth.oauthMobileScopeWrite": {
    message: "Criar e atualizar dados contábeis",
    description: "Description of the ledger write mobile permission",
  },
  "auth.oauthMobileScopeAdmin": {
    message: "Gerenciar livros contábeis e colaboradores",
    description: "Description of the ledger admin mobile permission",
  },
  "auth.recoveryTitle": {
    message: "Verifique seu e-mail para entrar",
    description:
      "Title of the email ownership verification step for sign-in recovery",
  },
  "auth.recoveryDescription": {
    message:
      "Abra o link do e-mail de recuperação e informe o código recebido e sua senha atual.",
    description: "Instructions for continuing from the sign-in recovery email",
  },
  "auth.recoverySendEmail": {
    message: "Enviar e-mail de recuperação",
    description: "Button requesting a sign-in recovery email",
  },
  "auth.recoverySending": {
    message: "Enviando e-mail de recuperação...",
    description: "Pending state while requesting a sign-in recovery email",
  },
  "auth.recoverySent": {
    message:
      "Se houver uma conta com este endereço, um e-mail de recuperação chegará em breve. Abra o link para continuar. Um e-mail de recuperação recente continua válido.",
    description:
      "Uniform confirmation after requesting recovery; previous valid recovery emails remain usable",
  },
  "auth.recoveryResend": {
    message: "Enviar outro e-mail de recuperação",
    description: "Button requesting another sign-in recovery email",
  },
  "auth.recoveryRetryAt": {
    message: "Tente novamente às {time}.",
    description:
      "Absolute local retry time after throttling; {time} is formatted using the active locale",
  },
  "auth.recoveryCode": {
    message: "Código de verificação de seis dígitos",
    description: "Accessible label for the sign-in recovery email code",
  },
  "auth.recoveryCodeInvalid": {
    message: "Informe o código de seis dígitos do e-mail de recuperação.",
    description:
      "Validation error when the recovery code is not exactly six digits",
  },
  "auth.recoveryFailed": {
    message:
      "O e-mail, o código ou a senha está incorreto, ou o código expirou. Você pode solicitar um novo e-mail de recuperação.",
    description:
      "Uniform invalid-credentials or expired-code error during sign-in recovery",
  },
  "auth.recoveryRequestFailed": {
    message:
      "Não foi possível solicitar o e-mail de recuperação. Tente novamente.",
    description: "Error when requesting a sign-in recovery email fails",
  },
  "auth.recoveryUnavailable": {
    message: "O acesso está temporariamente indisponível. Tente novamente.",
    description: "Temporary service outage during sign-in recovery",
  },
  "auth.recoveryExpiry": {
    message:
      "O código expira após 10 minutos e permite uma única tentativa de senha.",
    description:
      "Explains the expiry and single password-attempt limit of a recovery code",
  },
  "auth.recoverySubmit": {
    message: "Verificar e entrar",
    description: "Button submitting the recovery code and current password",
  },
  "auth.recoveryVerifying": {
    message: "Verificando...",
    description: "Pending state while verifying the recovery code and password",
  },
};

export default ptAuth;
