export interface TranslationEntry {
  message: string;
  description: string;
}

const ukAuth: Record<string, TranslationEntry> = {
  "auth.alreadyHaveAccountQuestion": {
    message: "Вже маєте обліковий запис?",
    description: "Prompt asking if user has existing account",
  },
  "auth.authenticating": {
    message: "Автентифікація...",
    description: "Message shown during authentication process",
  },
  "auth.backToSignIn": {
    message: "Назад до входу",
    description: "Link text to return to sign in page",
  },
  "auth.backToSignUp": {
    message: "Повернутися до реєстрації",
    description: "Link text to return to sign up page",
  },
  "auth.confirmNewPassword": {
    message: "Підтвердіть новий пароль",
    description: "Label for confirm password field",
  },
  "auth.confirmPassword": {
    message: "Підтвердіть пароль",
    description: "Label for password confirmation input field",
  },
  "auth.confirmPasswordRequired": {
    message: "Будь ласка, підтвердіть свій пароль",
    description: "Validation error when password confirmation is missing",
  },
  "auth.confirmYourNewPassword": {
    message: "Підтвердіть ваш новий пароль",
    description: "Placeholder for confirm password input",
  },
  "auth.confirmYourPassword": {
    message: "Підтвердіть ваш пароль",
    description: "Placeholder for password confirmation",
  },
  "auth.continueInNewTab": {
    message: "Продовжити в новій вкладці",
    description: "Link on an embedded auth page that opens it in its own tab",
  },
  "auth.chooseYourPassword": {
    message: "Придумайте пароль (мінімум 8 символів)",
    description:
      "Placeholder for the password a new account chooses, with the minimum length",
  },
  "auth.createAccount": {
    message: "Створити обліковий запис",
    description: "Button to submit registration",
  },
  "auth.createYourAccount": {
    message: "Створіть свій обліковий запис",
    description: "Registration page title",
  },
  "auth.creatingAccount": {
    message: "Створення облікового запису...",
    description: "Button state while creating account",
  },
  "auth.didNotReceiveOtp": {
    message: "Не отримали код?",
    description: "Prompt asking if user didn't receive OTP",
  },
  "auth.dontHaveAccount": {
    message: "Немає облікового запису?",
    description: "Prompt text asking if user doesn't have account",
  },
  "auth.email": {
    message: "Електронна пошта",
    description: "Label for email input field",
  },
  "auth.emailAddress": {
    message: "Адреса електронної пошти",
    description: "Email address field label",
  },
  "auth.emailInvalid": {
    message: "Будь ласка, введіть дійсну адресу електронної пошти",
    description: "Validation error when email format is invalid",
  },
  "auth.emailRequired": {
    message: "Електронна пошта обов'язкова",
    description: "Validation error when email is not provided",
  },
  "auth.emailSent": {
    message: "Лист надіслано!",
    description: "Success title after email sent",
  },
  "auth.emailSentDescription": {
    message:
      "Ми надіслали посилання для скидання пароля на вашу електронну адресу. Перевірте свою поштову скриньку та дотримуйтесь інструкцій для скидання пароля.",
    description: "Detailed success message after reset email sent",
  },
  "auth.emailUnavailable": {
    message: "Цей сервер не може надсилати листи",
    description:
      "Title on the forgot-password page when the server has no mail provider",
  },
  "auth.emailUnavailableDescription": {
    message:
      "З цього сервера неможливо надіслати лист для скидання пароля. Попросіть людину, яка обслуговує цей сервер Beancount.io (його оператора), надати одноразове посилання для скидання пароля.",
    description:
      "Forgot-password page text when the server cannot send email; tells the user to ask the server operator for a reset link",
  },
  "auth.enterDetailsToGetStarted": {
    message: "Введіть свої дані, щоб почати роботу з панеллю",
    description: "Registration page description",
  },
  "auth.enterEmailForReset": {
    message:
      "Введіть адресу своєї електронної пошти, і ми надішлемо вам посилання для скидання пароля",
    description: "Instructions on forgot password page",
  },
  "auth.enterFirstName": {
    message: "Введіть своє ім'я",
    description: "Placeholder for first name input",
  },
  "auth.enterLastName": {
    message: "Введіть своє прізвище",
    description: "Placeholder for last name input",
  },
  "auth.enterNewPasswordBelow": {
    message: "Введіть новий пароль нижче",
    description: "Instruction for reset password form",
  },
  "auth.enterOtpCode": {
    message: "Введіть код",
    description: "Label for OTP input field",
  },
  "auth.enterUsername": {
    message: "Введіть ім'я користувача (максимум 20 символів)",
    description: "Placeholder for username input with character limit",
  },
  "auth.enterYourEmail": {
    message: "Введіть свою електронну пошту",
    description: "Placeholder for email input",
  },
  "auth.enterYourNewPassword": {
    message: "Введіть новий пароль",
    description: "Placeholder for new password input",
  },
  "auth.enterYourPassword": {
    message: "Введіть пароль",
    description: "Placeholder for password input with requirement",
  },
  "auth.failedToResetPassword": {
    message: "Не вдалося скинути пароль. Спробуйте ще раз.",
    description: "Error message when password reset fails",
  },
  "auth.failedToSendResetEmail": {
    message: "Не вдалося надіслати лист для скидання пароля. Спробуйте ще раз.",
    description: "Error when reset email fails to send",
  },
  "auth.firstName": {
    message: "Ім'я",
    description: "Label for first name input field",
  },
  "auth.firstNameMaxLength": {
    message: "Ім'я має містити не більше 50 символів",
    description: "Validation error when first name is too long",
  },
  "auth.forgotPassword": {
    message: "Забули пароль?",
    description: "Link text for forgot password feature",
  },
  "auth.forgotYourPassword": {
    message: "Забули свій пароль?",
    description: "Forgot password page title",
  },
  "auth.lastName": {
    message: "Прізвище",
    description: "Label for last name input field",
  },
  "auth.lastNameMaxLength": {
    message: "Прізвище має містити не більше 50 символів",
    description: "Validation error when last name is too long",
  },
  "auth.loggingOut": {
    message: "Вихід",
    description: "Title shown while logging out",
  },
  "auth.loggingOutMessage": {
    message:
      "Будь ласка, зачекайте, поки ми виходимо з вашого облікового запису...",
    description: "Message shown while logging out",
  },
  "auth.login": {
    message: "Увійти / Реєстрація",
    description: "Button label for login or signup",
  },
  "auth.loginFailed": {
    message: "Неправильна електронна адреса або пароль.",
    description: "Error title when login fails",
  },
  "auth.loginBlocked": {
    message:
      "Цей обліковий запис заблоковано. Якщо ви вважаєте, що це помилка, зверніться до підтримки Beancount.io.",
    description:
      "Sign-in error for a blocked account on the managed service; a support link follows",
  },
  "auth.loginBlockedSelfHosted": {
    message:
      "Цей обліковий запис заблоковано. Якщо ви вважаєте, що це помилка, зверніться до людини, яка обслуговує цей сервер.",
    description: "Sign-in error for a blocked account on a self-hosted server",
  },
  "auth.contactSupport": {
    message: "Звернутися до підтримки",
    description: "Support link after the blocked-account sign-in error",
  },
  "auth.cookiesBlocked": {
    message:
      "Ваш браузер блокує файли cookie для {site}, тому сеанс не може зберегтися. Дозвольте файли cookie для цього сайту в налаштуваннях браузера й увійдіть знову.",
    description:
      "Sign-in error when the browser refuses cookies; {site} is the host name",
  },
  "auth.loginRateLimited": {
    message:
      "Забагато спроб входу. Зачекайте кілька хвилин і спробуйте ще раз або скиньте пароль.",
    description:
      "Shown on any password sign-in form when sign-in is rate limited, by address or by too many wrong passwords for the account",
  },
  "auth.logout": {
    message: "Вихід",
    description: "Button label to log out",
  },
  "auth.lovedByUsers": {
    message: "Улюблений користувачами",
    description: "Loved by users feature title",
  },
  "auth.lovedByUsersDescription": {
    message:
      "Приєднуйтесь до тисяч задоволених користувачів, які довіряють Beancount для своїх облікових потреб",
    description: "Loved by users feature description",
  },
  "auth.selfHosted": {
    message: "Власний хостинг",
    description:
      "Feature title beside the sign-in and sign-up forms of a self-hosted deployment, in place of the hosted service's security claim",
  },
  "auth.selfHostedDescription": {
    message:
      "Цей Beancount.io обслуговує його власник, а не сервіс Beancount.io. Ваш облік зберігається на його власному сервері.",
    description:
      "Feature description on a self-hosted deployment: who runs it, and where the books are stored",
  },
  "auth.plainTextBooks": {
    message: "Облік у простому тексті",
    description:
      "Feature title beside the sign-in and sign-up forms of a self-hosted deployment, in place of the hosted service's user count",
  },
  "auth.plainTextBooksDescription": {
    message:
      "Ваш журнал — це простий текст Beancount у Git-репозиторії, тож його можна будь-коли клонувати, зберегти в резервну копію або перенести.",
    description:
      "Feature description on a self-hosted deployment: the ledger is plain text in Git the user can take",
  },
  "auth.newPassword": {
    message: "Новий пароль",
    description: "Label for new password field",
  },
  "auth.newPasswordMinLength": {
    message: "Пароль має містити щонайменше 8 символів",
    description: "Validation error for password length",
  },
  "auth.newPasswordMaxLength": {
    message:
      "Пароль задовгий: не більше 72 символів, причому літери з діакритикою, нелатинські літери (зокрема кирилиця) та емодзі рахуються за 2–4 символи.",
    description:
      "Validation error when new password exceeds the maximum length",
  },
  "auth.newPasswordRequired": {
    message: "Пароль обов'язковий",
    description: "Validation error for missing new password",
  },
  "auth.otpInvalidLength": {
    message: "Код OTP повинен містити 4 цифри",
    description: "Validation error when OTP length is invalid",
  },
  "auth.otpRequired": {
    message: "Потрібен код OTP",
    description: "Validation error when OTP is missing",
  },
  "auth.otpSentToYourEmail": {
    message: "Ми надіслали 4-значний код на вашу електронну адресу",
    description: "Message showing OTP was sent to email",
  },
  "auth.otpVerificationError": {
    message: "Сталася помилка під час перевірки OTP",
    description: "Generic error message for OTP verification",
  },
  "auth.otpVerificationFailed": {
    message: "Перевірка OTP не вдалася",
    description: "Error message when OTP verification fails",
  },
  "auth.password": {
    message: "Пароль",
    description: "Label for password input field",
  },
  "auth.passwordMaxLength": {
    message: "Пароль має містити не більше 128 символів",
    description: "Validation error when password exceeds the maximum length",
  },
  "auth.passwordRequired": {
    message: "Пароль обов'язковий",
    description: "Validation error when password is not provided",
  },
  "auth.passwordBreached": {
    message:
      "Цей пароль виявлено у витоку даних. Виберіть пароль, який ви ніде більше не використовуєте.",
    description:
      "Error when the server finds the new password in a known data breach (Have I Been Pwned)",
  },
  "auth.passwordTooSimilar": {
    message:
      "Пароль занадто схожий на вашу електронну пошту або ім'я користувача.",
    description:
      "Error when the new password is too close to the account's email or username",
  },
  "auth.passwordResetSuccessMessage": {
    message:
      "Ваш пароль скинуто, і ви вийшли з облікового запису на всіх пристроях і в підключених застосунках. Перенаправлення на сторінку входу...",
    description: "Success message description",
  },
  "auth.passwordResetSuccessful": {
    message: "Пароль успішно скинуто!",
    description: "Success message title",
  },
  "auth.passwordsDoNotMatch": {
    message: "Паролі не збігаються",
    description: "Validation error when passwords don't match",
  },
  "auth.privacyPolicy": {
    message: "Політика конфіденційності",
    description: "Link text for privacy policy",
  },
  "auth.realTimeInsights": {
    message: "Аналітика в реальному часі",
    description: "Real-time insights feature title",
  },
  "auth.realTimeInsightsDescription": {
    message: "Отримайте миттєвий огляд вашого фінансового стану та тенденцій",
    description: "Real-time insights feature description",
  },
  "auth.redirectingToLogin": {
    message: "Перенаправлення на сторінку входу...",
    description: "Message shown after successful logout",
  },
  "auth.registrationFailed": {
    message: "Реєстрація не вдалася",
    description: "Error when registration fails",
  },
  "auth.resetPasswordButton": {
    message: "Скинути пароль",
    description: "Button text to reset password",
  },
  "auth.resetYourPassword": {
    message: "Скиньте свій пароль",
    description: "Title for reset password page",
  },
  "auth.resettingPassword": {
    message: "Скидання пароля...",
    description: "Button text while resetting password",
  },
  "auth.secureAccess": {
    message: "Безпечний доступ",
    description: "Secure access feature title",
  },
  "auth.secureAccessDescription": {
    message: "Ваші фінансові дані захищені безпекою корпоративного рівня",
    description: "Secure access feature description",
  },
  "auth.requestNewResetLink": {
    message: "Запросити нове посилання",
    description:
      "Link to request a new password reset after an expired or invalid token",
  },
  "auth.sendResetLink": {
    message: "Надіслати посилання для скидання",
    description: "Button to send password reset link",
  },
  "auth.sending": {
    message: "Надсилання...",
    description: "Button state while sending email",
  },
  "auth.sessionExpired": {
    message: "Сесія закінчилася",
    description: "Title when signup session is expired",
  },
  "auth.sessionExpiredDescription": {
    message: "Сесія реєстрації закінчилася або недійсна",
    description: "Description when session is expired",
  },
  "auth.sessionExpiredMessage": {
    message:
      "Ця сесія реєстрації закінчилася. Будь ласка, почніть процес реєстрації знову.",
    description: "Alert message for expired session",
  },
  "auth.scriptRequired": {
    message:
      "Для входу потрібен JavaScript. Увімкніть його та перезавантажте сторінку.",
    description:
      "Notice shown in place of the submit button when JavaScript is unavailable, explaining why sign-in and registration cannot be completed. Rendered inside <noscript>.",
  },
  "auth.signIn": {
    message: "Увійти",
    description: "Button label for sign in action",
  },
  "auth.signInWith": {
    message: "Увійти через {name}",
    description:
      "Button label to sign in with the identity provider set up by the operator; {name} is its name",
  },
  "auth.oidcErrorEmailInUse": {
    message:
      "Обліковий запис із цією адресою вже існує. Увійдіть за паролем, а потім прив'яжіть його в налаштуваннях.",
    description:
      "Error after provider sign-in when the email already belongs to an account",
  },
  "auth.oidcErrorEmailUnverified": {
    message: "Ваш провайдер входу не підтвердив адресу пошти.",
    description:
      "Error after provider sign-in when the provider has not verified the email",
  },
  "auth.oidcErrorBlocked": {
    message: "Цей обліковий запис заблоковано.",
    description: "Error after provider sign-in when the account is blocked",
  },
  "auth.oidcErrorAlreadyLinked": {
    message: "Цей вхід уже прив'язано до іншого облікового запису.",
    description:
      "Error when the provider identity is already linked to another account",
  },
  "auth.oidcErrorAccountLinked": {
    message: "Цей обліковий запис уже пов’язано з іншим входом.",
    description:
      "Error when the account is already linked to a different provider identity",
  },
  "auth.oidcErrorNotAllowed": {
    message: "З цією адресою тут не можна увійти.",
    description:
      "Error when the operator has not allowed this email to sign in with the provider",
  },
  "auth.oidcErrorFailed": {
    message: "Не вдалося увійти. Спробуйте ще раз.",
    description: "Generic error when provider sign-in fails",
  },
  "auth.oidcLinked": {
    message: "Обліковий запис прив'язано. Ви можете входити через {name}.",
    description:
      "Settings text when the account is linked to the provider; {name} is its name",
  },
  "auth.oidcNotLinked": {
    message: "Прив'яжіть обліковий запис {name}, щоб входити через нього.",
    description:
      "Settings text when the account is not linked to the provider; {name} is its name",
  },
  "auth.oidcLink": {
    message: "Прив'язати",
    description: "Settings button to link the provider",
  },
  "auth.oidcUnlink": {
    message: "Відв'язати",
    description: "Settings button to unlink the provider",
  },
  "auth.oidcUnlinkNeedsPassword": {
    message:
      "Обліковий запис не має пароля. Задайте його через «Забули пароль», перш ніж відв'язувати.",
    description: "Error when unlinking an account that has no password",
  },
  "auth.signInToAccount": {
    message: "Увійдіть у свій обліковий запис Beancount",
    description: "Login page subtitle",
  },
  "auth.signUp": {
    message: "Реєстрація",
    description: "Button label for sign up action",
  },
  "auth.termsOfUse": {
    message: "Умови використання",
    description: "Link text for terms of use",
  },
  "auth.tokenExpired": {
    message: "Термін дії токена минув",
    description: "Title when reset token is expired",
  },
  "auth.tokenExpiredDescription": {
    message: "Токен скидання пароля прострочений або недійсний",
    description: "Description when token is expired",
  },
  "auth.tokenValidationUnavailable": {
    message: "Не вдалося перевірити посилання для скидання",
    description: "Title when the reset-token validation request itself fails",
  },
  "auth.tokenValidationUnavailableDescription": {
    message:
      "Не вдалося зв'язатися із сервером, щоб перевірити посилання для скидання пароля. Можливо, посилання ще дійсне — спробуйте ще раз.",
    description: "Explanation shown when reset-token validation is unavailable",
  },
  "auth.tokenExpiredMessage": {
    message:
      "Цей токен скидання пароля прострочений. Будь ласка, запросіть новий.",
    description: "Alert message for expired token",
  },
  "auth.username": {
    message: "Ім'я користувача",
    description: "Username field label",
  },
  "auth.usernameLowercaseAlphanumeric": {
    message:
      "Ім'я користувача може містити лише малі літери, цифри та підкреслення",
    description:
      "Validation error when username contains invalid characters (must be lowercase)",
  },
  "auth.usernameMaxLength": {
    message: "Ім'я користувача має містити щонайбільше 20 символів",
    description: "Validation error when username too long",
  },
  "auth.usernamePublicHint": {
    message: "Це ім'я користувача є публічним і видимим для інших",
    description: "Hint text explaining that username is publicly visible",
  },
  "auth.usernameRequired": {
    message: "Ім'я користувача обов'язкове",
    description: "Validation error when username is missing",
  },
  "auth.usernameReserved": {
    message: "Це ім'я користувача зарезервоване. Виберіть інше.",
    description:
      "Error when the username someone chose is one the service keeps for itself",
  },
  "auth.usernameTaken": {
    message: "Це ім'я користувача вже зайняте. Виберіть інше.",
    description:
      "Error when the username someone chose belongs to someone else",
  },
  "auth.emailTaken": {
    message: "Обліковий запис із цією адресою вже існує.",
    description:
      "Error on the sign-up email field when the email already has an account; a Sign In link follows it",
  },
  "auth.usernameUnderscores": {
    message:
      "В імені користувача до і після кожного підкреслення має стояти літера або цифра",
    description:
      "Validation error when an underscore starts or ends a username, or follows another one",
  },
  "auth.verifyEmail": {
    message: "Підтвердити електронну пошту",
    description: "Button text to verify email with OTP",
  },
  "auth.termsAgreement": {
    message:
      "Натискаючи «{button}», я погоджуюся з документами beancount.io «{terms}» і «{privacy}».",
    description:
      "Sign-up consent with the actual button label and the two linked policy names",
  },
  "auth.verifyYourEmail": {
    message: "Підтвердіть вашу електронну пошту",
    description: "OTP verification page title",
  },
  "auth.verifying": {
    message: "Перевірка...",
    description: "Button text while verifying OTP",
  },
  "auth.welcomeBack": {
    message: "Ласкаво просимо назад",
    description: "Login page welcome title",
  },
  "auth.oauthSignInToContinue": {
    message: "Увійдіть, щоб продовжити",
    description: "OAuth consent page login step title",
  },
  "auth.oauthAppWantsAccess": {
    message: "Застосунок запитує доступ до вашої книги Beancount.",
    description: "OAuth consent page login step description",
  },
  "auth.oauthRequesterHeading": {
    message: "Хто запитує доступ",
    description:
      "OAuth consent: label of the section naming the requesting app",
  },
  "auth.oauthRequesterRedirect": {
    message: "Після підтвердження ви повернетеся на {host}.",
    description:
      "OAuth consent: where the authorization code is sent ({host} is the redirect host)",
  },
  "auth.oauthRequesterName": {
    message:
      "Застосунок називає себе «{name}». Застосунки самі обирають собі назву, тож перевірте адресу вище.",
    description:
      "OAuth consent: the app's self-asserted name ({name}), labelled as its own claim",
  },
  "auth.oauthRequesterUnnamed": {
    message: "Застосунок не вказав назву. Перевірте адресу вище.",
    description: "OAuth consent: shown when the app gave no name",
  },
  "auth.oauthRequesterVouchedBy": {
    message: "Його дані опубліковано {host}.",
    description:
      "OAuth consent: the domain publishing a CIMD client's metadata ({host})",
  },
  "auth.oauthRequesterLoopbackWarning": {
    message:
      "Цей застосунок повертає лише на ваш власний комп’ютер. Цей запит міг запустити будь-яка програма на ньому — підтверджуйте, лише якщо ви щойно почали підключати застосунок.",
    description:
      "OAuth consent: warning when every redirect is the user's own computer (loopback)",
  },
  "auth.oauthRequesterUnavailable": {
    message:
      "Можливо, термін дії цього запиту на авторизацію минув або його не вдалося завершити. Почніть знову в застосунку чи сервісі, який спрямував вас сюди.",
    description: "OAuth consent: recovery instructions when the request fails",
  },
  "auth.oauthPageTitle": {
    message: "{step} · {brand}",
    description:
      "OAuth consent document title with the translated step and product name",
  },
  "auth.oauthRequestFailedTitle": {
    message: "Запит на авторизацію недоступний",
    description: "OAuth consent: heading when the request cannot continue",
  },
  "auth.oauthAllLedgers": {
    message: "Усі доступні книги",
    description: "MCP account-wide consent option",
  },
  "auth.oauthAllLedgersDescription": {
    message:
      "Дозволити запитані дії з книгами, доступними зараз або в майбутньому, та операції облікового запису, дозволені цими правами.",
    description: "MCP account-wide consent explanation",
  },
  "auth.oauthChooseLedger": {
    message: "Виберіть книгу",
    description: "OAuth consent page ledger step title",
  },
  "auth.oauthSelectLedger": {
    message: "Виберіть, до якої книги надати доступ.",
    description: "OAuth consent page ledger step description",
  },
  "auth.oauthApproveAccess": {
    message: "Дозволити доступ",
    description: "OAuth consent page approve button",
  },
  "auth.oauthNoLedgersMessage": {
    message: "Книг не знайдено.",
    description: "OAuth consent page empty ledger state message",
  },
  "auth.oauthRegisterToContinue": {
    message: "Створіть обліковий запис, щоб продовжити",
    description: "OAuth consent page register step title",
  },
  "auth.oauthVerifyEmailToContinue": {
    message: "Підтвердьте електронну пошту, щоб продовжити",
    description: "OAuth consent page OTP step title",
  },
  "auth.loginSessionExpiredMessage": {
    message: "Термін дії вашої сесії закінчився. Будь ласка, увійдіть знову.",
    description:
      "Banner shown on the login page when redirected here because the previous session's token expired or was revoked",
  },
  "auth.cliAuthTitle": {
    message: "Дозволити доступ CLI",
    description: "Title of the CLI device authorization card",
  },
  "auth.cliAuthDescription": {
    message: "Beancount CLI запитує доступ до вашого облікового запису.",
    description: "Description under the CLI authorization title",
  },
  "auth.cliAuthPermissionsIntro": {
    message: "Це дозволить CLI:",
    description: "Intro line above the list of CLI permissions",
  },
  "auth.cliAuthPermissionLedgers": {
    message: "Читати та записувати ваші книги",
    description: "CLI permission list item for reading and writing ledgers",
  },
  "auth.cliAuthPermissionAccount": {
    message: "Отримувати доступ до даних вашого облікового запису",
    description: "CLI permission list item for accessing account information",
  },
  "auth.cliAuthAuthorize": {
    message: "Дозволити",
    description: "Button to authorize the CLI session",
  },
  "auth.cliAuthAuthorizing": {
    message: "Надання дозволу...",
    description: "Button text while the CLI session is being authorized",
  },
  "auth.cliAuthDeny": {
    message: "Відхилити",
    description: "Button to deny the CLI session",
  },
  "auth.cliAuthDenying": {
    message: "Відхилення...",
    description: "Button text while the CLI session is being denied",
  },
  "auth.cliAuthSessionExpired": {
    message: "Сеанс завершився або не знайдений.",
    description: "Error shown when the CLI auth session is expired or missing",
  },
  "auth.cliAuthCodeUnknown": {
    message:
      "Цей код невідомий або його термін дії минув. Знову запустіть `bea cloud login` у терміналі, щоб отримати новий код.",
    description:
      "Error when the entered CLI one-time code is unknown or expired; tells the user to rerun bea cloud login",
  },
  "auth.cliAuthSuccessTitle": {
    message: "Авторизація успішна",
    description: "Title shown after the CLI session was authorized",
  },
  "auth.cliAuthSuccessDescription": {
    message: "Можете закрити цю вкладку та повернутися до CLI.",
    description: "Hint shown after successful CLI authorization",
  },
  "auth.cliAuthDeniedTitle": {
    message: "Доступ відхилено",
    description: "Title shown after the CLI session was denied",
  },
  "auth.cliAuthDeniedDescription": {
    message: "Можете закрити цю вкладку.",
    description: "Hint shown after the CLI session was denied",
  },
  "auth.cliAuthCodeEntryTitle": {
    message: "Авторизація пристрою",
    description: "Title of the CLI device code entry card",
  },
  "auth.cliAuthCodeEntryDescription": {
    message: "Введіть одноразовий код, показаний у вашому терміналі.",
    description: "Description under the CLI device code entry title",
  },
  "auth.cliAuthCodeLabel": {
    message: "Одноразовий код",
    description: "Label of the CLI one-time code input",
  },
  "auth.cliAuthCodeContinue": {
    message: "Продовжити",
    description: "Button to submit the entered CLI one-time code",
  },
  "auth.cliAuthCodeInvalid": {
    message: "Введіть 8-символьний код із вашого термінала.",
    description: "Error shown when the entered CLI code is not the right shape",
  },
  "auth.cliAuthRequestedBy": {
    message: "Запит від",
    description: "Heading above the requesting device's reported details",
  },
  "auth.cliAuthClientLabel": {
    message: "Клієнт",
    description: "Label for the requesting client's name",
  },
  "auth.cliAuthDeviceLabel": {
    message: "Пристрій",
    description: "Label for the requesting device's machine name",
  },
  "auth.cliAuthPlatformLabel": {
    message: "Система",
    description: "Label for the requesting device's operating system",
  },
  "auth.cliAuthIpLabel": {
    message: "IP-адреса",
    description: "Label for the requesting device's IP address",
  },
  "auth.cliAuthSelfReported": {
    message:
      "Ці дані повідомив сам пристрій. Підтверджуйте, лише якщо це той термінал, яким ви щойно користувалися.",
    description:
      "Warning that the requesting device's details are self-reported",
  },
  "auth.cliAuthUseAnotherCode": {
    message: "Використати інший код",
    description: "Button to enter a different CLI one-time code",
  },
  "auth.cliAuthPermissionExpiry": {
    message: "Залишатися в системі на цьому пристрої 30 днів",
    description:
      "CLI permission list item for how long the device stays signed in",
  },
  "auth.oauthIdentityWantsAccess": {
    message:
      "Застосунок хоче, щоб ви увійшли за допомогою облікового запису Beancount.",
    description: "Identity OAuth consent page login step description",
  },
  "auth.oauthIdentityApproveTitle": {
    message: "Продовжити вхід",
    description: "Identity OAuth consent page approve step title",
  },
  "auth.oauthIdentityApproveDescription": {
    message:
      "Це надасть застосунку доступ до вашого імені, електронної пошти та імені користувача.",
    description: "Identity OAuth consent page approve step description",
  },
  "auth.oauthIdentitySignedInAs": {
    message: "Ви увійшли як {email}",
    description:
      "Identity OAuth consent page approve step — shows which account is authorizing",
  },
  "auth.hidePassword": {
    message: "Приховати пароль",
    description: "Accessible label for hiding a password",
  },
  "auth.showPassword": {
    message: "Показати пароль",
    description: "Accessible label for showing a password",
  },
  "auth.oauthLedgerRequired": {
    message: "Виберіть книгу.",
    description: "Validation shown when OAuth consent has no selected ledger",
  },
  "auth.oauthMobileSignInTitle": {
    message: "Увійти до Beancount",
    description:
      "Mobile OAuth login step title — first-party app, so it names the product rather than asking for access",
  },
  "auth.oauthMobileRegisterTitle": {
    message: "Створіть свій обліковий запис Beancount",
    description: "Mobile OAuth register step title",
  },
  "auth.oauthMobileChooseAccountTitle": {
    message: "Який обліковий запис має використовувати застосунок?",
    description:
      "Mobile OAuth step shown when the browser is signed in but the app's Sign Up button started the flow",
  },
  "auth.oauthMobileContinueAs": {
    message: "Продовжити як {email}",
    description:
      "Mobile OAuth button that keeps the signed-in browser account; {email} is the account",
  },
  "auth.oauthMobileCreateDifferentAccount": {
    message: "Створити інший обліковий запис",
    description:
      "Mobile OAuth button that signs the browser out and opens registration",
  },
  "auth.oauthMobileAllowTitle": {
    message: "Дозволити Beancount Mobile?",
    description: "Mobile OAuth approval title",
  },
  "auth.oauthMobileGrantDescription": {
    message: "Цей грант для всього облікового запису дозволяє програмі:",
    description: "Introduction to mobile OAuth permissions",
  },
  "auth.oauthSwitchAccountFailed": {
    message: "Не вдалося змінити обліковий запис. Спробуйте ще раз.",
    description: "Error shown when OAuth account switching fails",
  },
  "auth.oauthUseAnotherAccount": {
    message: "Використовуйте інший обліковий запис",
    description: "Button for switching OAuth accounts",
  },
  "auth.oauthMobileScopeIdentity": {
    message: "Визначте обліковий запис, який ви схвалюєте",
    description: "Description of the OpenID mobile permission",
  },
  "auth.oauthMobileScopeOfflineAccess": {
    message:
      "Залишайтеся в безпечному обліковому записі, доки ви не скасуєте доступ",
    description: "Description of the offline access mobile permission",
  },
  "auth.oauthMobileScopeRead": {
    message: "Читайте свої книги",
    description: "Description of the ledger read mobile permission",
  },
  "auth.oauthMobileScopeWrite": {
    message: "Створення та оновлення даних книги",
    description: "Description of the ledger write mobile permission",
  },
  "auth.oauthMobileScopeAdmin": {
    message: "Керуйте бухгалтерськими книгами та співавторами",
    description: "Description of the ledger admin mobile permission",
  },
  "auth.recoveryTitle": {
    message: "Підтвердьте пошту для входу",
    description:
      "Title of the email ownership verification step for sign-in recovery",
  },
  "auth.recoveryDescription": {
    message:
      "Відкрийте посилання в листі для відновлення входу, а потім введіть код із листа та поточний пароль.",
    description: "Instructions for continuing from the sign-in recovery email",
  },
  "auth.recoverySendEmail": {
    message: "Надіслати лист для відновлення входу",
    description: "Button requesting a sign-in recovery email",
  },
  "auth.recoverySending": {
    message: "Надсилання листа для відновлення входу...",
    description: "Pending state while requesting a sign-in recovery email",
  },
  "auth.recoverySent": {
    message:
      "Якщо з цією адресою пов’язаний обліковий запис, незабаром надійде лист для відновлення входу. Відкрийте посилання в ньому, щоб продовжити. Нещодавно отриманий лист усе ще дійсний.",
    description:
      "Uniform confirmation after requesting recovery; previous valid recovery emails remain usable",
  },
  "auth.recoveryResend": {
    message: "Надіслати ще один лист для відновлення входу",
    description: "Button requesting another sign-in recovery email",
  },
  "auth.recoveryRetryAt": {
    message: "Спробуйте знову о {time}.",
    description:
      "Absolute local retry time after throttling; {time} is formatted using the active locale",
  },
  "auth.recoveryCode": {
    message: "Шестизначний код підтвердження",
    description: "Accessible label for the sign-in recovery email code",
  },
  "auth.recoveryCodeInvalid": {
    message: "Введіть шестизначний код із листа для відновлення входу.",
    description:
      "Validation error when the recovery code is not exactly six digits",
  },
  "auth.recoveryFailed": {
    message:
      "Неправильна адреса пошти, код або пароль, або термін дії коду минув. Ви можете запросити новий лист для відновлення входу.",
    description:
      "Uniform invalid-credentials or expired-code error during sign-in recovery",
  },
  "auth.recoveryRequestFailed": {
    message:
      "Не вдалося запросити лист для відновлення входу. Спробуйте ще раз.",
    description: "Error when requesting a sign-in recovery email fails",
  },
  "auth.recoveryUnavailable": {
    message: "Вхід тимчасово недоступний. Спробуйте ще раз.",
    description: "Temporary service outage during sign-in recovery",
  },
  "auth.recoveryExpiry": {
    message: "Код діє 10 хвилин і дозволяє одну спробу введення пароля.",
    description:
      "Explains the expiry and single password-attempt limit of a recovery code",
  },
  "auth.recoverySubmit": {
    message: "Підтвердити й увійти",
    description: "Button submitting the recovery code and current password",
  },
  "auth.recoveryVerifying": {
    message: "Перевірка...",
    description: "Pending state while verifying the recovery code and password",
  },
};

export default ukAuth;
