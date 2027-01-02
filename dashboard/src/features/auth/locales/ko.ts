import type { TranslationEntry } from "@/i18n";

const koAuth: Record<string, TranslationEntry> = {
  "auth.alreadyHaveAccountQuestion": {
    message: "이미 계정이 있으신가요?",
    description: "Prompt asking if user has existing account",
  },
  "auth.authenticating": {
    message: "인증 중...",
    description: "Message shown during authentication process",
  },
  "auth.backToSignIn": {
    message: "로그인으로 돌아가기",
    description: "Link text to return to sign in page",
  },
  "auth.confirmNewPassword": {
    message: "새 비밀번호 확인",
    description: "Label for confirm password field",
  },
  "auth.confirmPassword": {
    message: "비밀번호 확인",
    description: "Label for password confirmation input field",
  },
  "auth.confirmPasswordRequired": {
    message: "비밀번호를 확인해 주세요",
    description: "Validation error when password confirmation is missing",
  },
  "auth.confirmYourNewPassword": {
    message: "새 비밀번호를 확인해 주세요",
    description: "Placeholder for confirm password input",
  },
  "auth.confirmYourPassword": {
    message: "비밀번호를 확인해 주세요",
    description: "Placeholder for password confirmation",
  },
  "auth.continueInNewTab": {
    message: "새 탭에서 계속하기",
    description: "Link on an embedded auth page that opens it in its own tab",
  },
  "auth.chooseYourPassword": {
    message: "비밀번호를 정하세요 (최소 8자)",
    description:
      "Placeholder for the password a new account chooses, with the minimum length",
  },
  "auth.createAccount": {
    message: "계정 만들기",
    description: "Button to submit registration",
  },
  "auth.createYourAccount": {
    message: "계정을 만드세요",
    description: "Registration page title",
  },
  "auth.creatingAccount": {
    message: "계정 생성 중...",
    description: "Button state while creating account",
  },
  "auth.dontHaveAccount": {
    message: "계정이 없으신가요?",
    description: "Prompt text asking if user doesn't have account",
  },
  "auth.email": {
    message: "이메일",
    description: "Label for email input field",
  },
  "auth.emailAddress": {
    message: "이메일 주소",
    description: "Email address field label",
  },
  "auth.emailInvalid": {
    message: "유효한 이메일 주소를 입력해 주세요",
    description: "Validation error when email format is invalid",
  },
  "auth.emailRequired": {
    message: "이메일은 필수입니다",
    description: "Validation error when email is not provided",
  },
  "auth.emailSent": {
    message: "이메일을 보냈습니다!",
    description: "Success title after email sent",
  },
  "auth.emailSentDescription": {
    message:
      "이메일 주소로 비밀번호 재설정 링크를 보냈습니다. 받은 편지함을 확인하고 안내에 따라 비밀번호를 재설정해 주세요.",
    description: "Detailed success message after reset email sent",
  },
  "auth.emailUnavailable": {
    message: "이 서버는 이메일을 보낼 수 없습니다",
    description:
      "Title on the forgot-password page when the server has no mail provider",
  },
  "auth.emailUnavailableDescription": {
    message:
      "이 서버에서는 비밀번호 재설정 이메일을 보낼 수 없습니다. 이 Beancount.io 서버를 운영하는 사람(운영자)에게 한 번만 사용할 수 있는 비밀번호 재설정 링크를 요청하세요.",
    description:
      "Forgot-password page text when the server cannot send email; tells the user to ask the server operator for a reset link",
  },
  "auth.enterDetailsToGetStarted": {
    message: "대시보드를 시작하기 위해 정보를 입력하세요",
    description: "Registration page description",
  },
  "auth.enterEmailForReset": {
    message: "이메일 주소를 입력하면 비밀번호 재설정 링크를 보내드립니다",
    description: "Instructions on forgot password page",
  },
  "auth.enterNewPasswordBelow": {
    message: "아래에 새 비밀번호를 입력하세요",
    description: "Instruction for reset password form",
  },
  "auth.enterUsername": {
    message: "사용자 이름을 입력하세요 (소문자, 최대 20자)",
    description: "Placeholder for username input with character limit",
  },
  "auth.enterYourEmail": {
    message: "이메일을 입력하세요",
    description: "Placeholder for email input",
  },
  "auth.enterYourNewPassword": {
    message: "새 비밀번호를 입력하세요",
    description: "Placeholder for new password input",
  },
  "auth.enterYourPassword": {
    message: "비밀번호를 입력하세요",
    description: "Placeholder for password input with requirement",
  },
  "auth.firstName": {
    message: "이름",
    description: "Label for first name input field",
  },
  "auth.lastName": {
    message: "성",
    description: "Label for last name input field",
  },
  "auth.enterFirstName": {
    message: "이름을 입력하세요",
    description: "Placeholder for first name input",
  },
  "auth.enterLastName": {
    message: "성을 입력하세요",
    description: "Placeholder for last name input",
  },
  "auth.firstNameMaxLength": {
    message: "이름은 최대 50자까지 입력할 수 있습니다",
    description: "Validation error when first name is too long",
  },
  "auth.lastNameMaxLength": {
    message: "성은 최대 50자까지 입력할 수 있습니다",
    description: "Validation error when last name is too long",
  },
  "auth.failedToResetPassword": {
    message: "비밀번호 재설정에 실패했습니다. 다시 시도해 주세요.",
    description: "Error message when password reset fails",
  },
  "auth.failedToSendResetEmail": {
    message: "비밀번호 재설정 이메일 전송에 실패했습니다. 다시 시도해 주세요.",
    description: "Error when reset email fails to send",
  },
  "auth.forgotPassword": {
    message: "비밀번호를 잊으셨나요?",
    description: "Link text for forgot password feature",
  },
  "auth.forgotYourPassword": {
    message: "비밀번호를 잊으셨나요?",
    description: "Forgot password page title",
  },
  "auth.loggingOut": {
    message: "로그아웃 중",
    description: "Title shown while logging out",
  },
  "auth.loggingOutMessage": {
    message: "로그아웃 중입니다. 잠시 기다려 주세요...",
    description: "Message shown while logging out",
  },
  "auth.login": {
    message: "로그인 / 회원가입",
    description: "Button label for login or signup",
  },
  "auth.loginFailed": {
    message: "이메일 주소 또는 비밀번호가 올바르지 않습니다.",
    description: "Error title when login fails",
  },
  "auth.loginBlocked": {
    message:
      "이 계정은 차단되었습니다. 잘못된 조치라고 생각되면 Beancount.io 지원팀에 문의하세요.",
    description:
      "Sign-in error for a blocked account on the managed service; a support link follows",
  },
  "auth.loginBlockedSelfHosted": {
    message:
      "이 계정은 차단되었습니다. 잘못된 조치라고 생각되면 이 서버를 운영하는 사람에게 문의하세요.",
    description: "Sign-in error for a blocked account on a self-hosted server",
  },
  "auth.contactSupport": {
    message: "지원팀에 문의",
    description: "Support link after the blocked-account sign-in error",
  },
  "auth.cookiesBlocked": {
    message:
      "브라우저가 {site}의 쿠키를 차단하고 있어 로그인 상태를 유지할 수 없습니다. 브라우저 설정에서 이 사이트의 쿠키를 허용한 후 다시 로그인하세요.",
    description:
      "Sign-in error when the browser refuses cookies; {site} is the host name",
  },
  "auth.loginRateLimited": {
    message:
      "로그인 시도가 너무 많습니다. 몇 분 후에 다시 시도하거나 비밀번호를 재설정하세요.",
    description:
      "Shown on any password sign-in form when sign-in is rate limited, by address or by too many wrong passwords for the account",
  },
  "auth.logout": {
    message: "로그아웃",
    description: "Button label to log out",
  },
  "auth.newPassword": {
    message: "새 비밀번호",
    description: "Label for new password field",
  },
  "auth.newPasswordMinLength": {
    message: "비밀번호는 최소 8자 이상이어야 합니다",
    description: "Validation error for password length",
  },
  "auth.newPasswordMaxLength": {
    message:
      "비밀번호가 너무 깁니다. 최대 72자까지 사용할 수 있으며, 악센트 문자, 한글 등 라틴 문자가 아닌 글자, 이모지는 각각 2~4자로 계산됩니다.",
    description:
      "Validation error when new password exceeds the maximum length",
  },
  "auth.newPasswordRequired": {
    message: "비밀번호는 필수입니다",
    description: "Validation error for missing new password",
  },
  "auth.password": {
    message: "비밀번호",
    description: "Label for password input field",
  },
  "auth.passwordMaxLength": {
    message: "비밀번호는 최대 128자 이하여야 합니다",
    description: "Validation error when password exceeds the maximum length",
  },
  "auth.passwordRequired": {
    message: "비밀번호는 필수입니다",
    description: "Validation error when password is not provided",
  },
  "auth.passwordBreached": {
    message:
      "이 비밀번호는 데이터 유출에서 발견되었습니다. 다른 곳에서 사용하지 않는 비밀번호를 선택하세요.",
    description:
      "Error when the server finds the new password in a known data breach (Have I Been Pwned)",
  },
  "auth.passwordTooSimilar": {
    message: "비밀번호가 이메일 또는 사용자 이름과 너무 비슷합니다.",
    description:
      "Error when the new password is too close to the account's email or username",
  },
  "auth.passwordResetSuccessMessage": {
    message:
      "비밀번호가 재설정되었으며 모든 기기와 연결된 앱에서 로그아웃되었습니다. 로그인 페이지로 이동 중...",
    description: "Success message description",
  },
  "auth.passwordResetSuccessful": {
    message: "비밀번호 재설정 완료!",
    description: "Success message title",
  },
  "auth.passwordsDoNotMatch": {
    message: "비밀번호가 일치하지 않습니다",
    description: "Validation error when passwords don't match",
  },
  "auth.redirectingToLogin": {
    message: "로그인 페이지로 이동 중...",
    description: "Message shown after successful logout",
  },
  "auth.registrationFailed": {
    message: "등록에 실패했습니다",
    description: "Error when registration fails",
  },
  "auth.resetPasswordButton": {
    message: "비밀번호 재설정",
    description: "Button text to reset password",
  },
  "auth.resetYourPassword": {
    message: "비밀번호를 재설정하세요",
    description: "Title for reset password page",
  },
  "auth.resettingPassword": {
    message: "비밀번호 재설정 중...",
    description: "Button text while resetting password",
  },
  "auth.requestNewResetLink": {
    message: "새 링크 요청",
    description:
      "Link to request a new password reset after an expired or invalid token",
  },
  "auth.sendResetLink": {
    message: "재설정 링크 보내기",
    description: "Button to send password reset link",
  },
  "auth.sending": {
    message: "전송 중...",
    description: "Button state while sending email",
  },
  "auth.scriptRequired": {
    message:
      "로그인하려면 JavaScript가 필요합니다. 활성화한 뒤 페이지를 새로 고쳐 주세요.",
    description:
      "Notice shown in place of the submit button when JavaScript is unavailable, explaining why sign-in and registration cannot be completed. Rendered inside <noscript>.",
  },
  "auth.signIn": {
    message: "로그인",
    description: "Button label for sign in action",
  },
  "auth.signInWith": {
    message: "{name}(으)로 로그인",
    description:
      "Button label to sign in with the identity provider set up by the operator; {name} is its name",
  },
  "auth.oidcErrorEmailInUse": {
    message:
      "이 이메일을 사용하는 계정이 이미 있습니다. 비밀번호로 로그인한 후 설정에서 연결하세요.",
    description:
      "Error after provider sign-in when the email already belongs to an account",
  },
  "auth.oidcErrorEmailUnverified": {
    message: "로그인 제공자가 이메일을 인증하지 않았습니다.",
    description:
      "Error after provider sign-in when the provider has not verified the email",
  },
  "auth.oidcErrorBlocked": {
    message: "이 계정은 차단되었습니다.",
    description: "Error after provider sign-in when the account is blocked",
  },
  "auth.oidcErrorAlreadyLinked": {
    message: "이 로그인은 이미 다른 계정에 연결되어 있습니다.",
    description:
      "Error when the provider identity is already linked to another account",
  },
  "auth.oidcErrorAccountLinked": {
    message: "이 계정은 이미 다른 로그인에 연결되어 있습니다.",
    description:
      "Error when the account is already linked to a different provider identity",
  },
  "auth.oidcErrorNotAllowed": {
    message: "이 이메일로는 여기에 로그인할 수 없습니다.",
    description:
      "Error when the operator has not allowed this email to sign in with the provider",
  },
  "auth.oidcErrorFailed": {
    message: "로그인에 실패했습니다. 다시 시도해 주세요.",
    description: "Generic error when provider sign-in fails",
  },
  "auth.oidcLinked": {
    message: "계정이 연결되었습니다. {name}(으)로 로그인할 수 있습니다.",
    description:
      "Settings text when the account is linked to the provider; {name} is its name",
  },
  "auth.oidcNotLinked": {
    message: "{name} 계정을 연결하면 그 계정으로 로그인할 수 있습니다.",
    description:
      "Settings text when the account is not linked to the provider; {name} is its name",
  },
  "auth.oidcLink": {
    message: "연결",
    description: "Settings button to link the provider",
  },
  "auth.oidcUnlink": {
    message: "연결 해제",
    description: "Settings button to unlink the provider",
  },
  "auth.oidcUnlinkNeedsPassword": {
    message:
      '계정에 비밀번호가 없습니다. 연결을 해제하기 전에 "비밀번호 찾기"로 비밀번호를 설정하세요.',
    description: "Error when unlinking an account that has no password",
  },
  "auth.signUp": {
    message: "회원가입",
    description: "Button label for sign up action",
  },
  "auth.tokenExpired": {
    message: "토큰 만료",
    description: "Title when reset token is expired",
  },
  "auth.tokenExpiredDescription": {
    message: "비밀번호 재설정 토큰이 만료되었거나 유효하지 않습니다",
    description: "Description when token is expired",
  },
  "auth.tokenValidationUnavailable": {
    message: "재설정 링크를 확인할 수 없습니다",
    description: "Title when the reset-token validation request itself fails",
  },
  "auth.tokenValidationUnavailableDescription": {
    message:
      "비밀번호 재설정 링크를 확인하기 위해 서버에 연결할 수 없습니다. 링크가 여전히 유효할 수 있습니다. 다시 시도해 주세요.",
    description: "Explanation shown when reset-token validation is unavailable",
  },
  "auth.tokenExpiredMessage": {
    message:
      "이 비밀번호 재설정 토큰이 만료되었습니다. 새 토큰을 요청해 주세요.",
    description: "Alert message for expired token",
  },
  "auth.username": {
    message: "사용자 이름",
    description: "Username field label",
  },
  "auth.usernameLowercaseAlphanumeric": {
    message: "사용자 이름은 소문자, 숫자, 밑줄만 포함할 수 있습니다",
    description:
      "Validation error when username contains invalid characters (must be lowercase)",
  },
  "auth.usernameMaxLength": {
    message: "사용자 이름은 최대 20자까지 입력할 수 있습니다",
    description: "Validation error when username too long",
  },
  "auth.usernameRequired": {
    message: "사용자 이름은 필수입니다",
    description: "Validation error when username is missing",
  },
  "auth.usernameReserved": {
    message:
      "이 사용자 이름은 예약되어 있어 사용할 수 없습니다. 다른 이름을 선택하세요.",
    description:
      "Error when the username someone chose is one the service keeps for itself",
  },
  "auth.usernameTaken": {
    message: "이 사용자 이름은 이미 사용 중입니다. 다른 이름을 선택하세요.",
    description:
      "Error when the username someone chose belongs to someone else",
  },
  "auth.emailTaken": {
    message: "이 이메일을 사용하는 계정이 이미 있습니다.",
    description:
      "Error on the sign-up email field when the email already has an account; a Sign In link follows it",
  },
  "auth.usernameUnderscores": {
    message: "사용자 이름에서 밑줄의 앞뒤에는 소문자나 숫자가 있어야 합니다",
    description:
      "Validation error when an underscore starts or ends a username, or follows another one",
  },
  "auth.usernamePublicHint": {
    message: "이 사용자 이름은 공개되어 다른 사람들에게 표시됩니다",
    description: "Hint text explaining that username is publicly visible",
  },
  "auth.welcomeBack": {
    message: "다시 오셨군요",
    description: "Login page welcome title",
  },
  "auth.signInToAccount": {
    message: "Beancount 계정에 로그인",
    description: "Login page subtitle",
  },
  "auth.secureAccess": {
    message: "안전한 접근",
    description: "Secure access feature title",
  },
  "auth.secureAccessDescription": {
    message: "귀하의 재무 데이터는 엔터프라이즈급 보안으로 보호됩니다",
    description: "Secure access feature description",
  },
  "auth.realTimeInsights": {
    message: "실시간 인사이트",
    description: "Real-time insights feature title",
  },
  "auth.realTimeInsightsDescription": {
    message: "재무 상황과 트렌드를 즉시 파악하세요",
    description: "Real-time insights feature description",
  },
  "auth.lovedByUsers": {
    message: "사용자들의 사랑을 받는",
    description: "Loved by users feature title",
  },
  "auth.lovedByUsersDescription": {
    message:
      "회계 요구에 Beancount를 신뢰하는 수천 명의 만족한 사용자들과 함께하세요",
    description: "Loved by users feature description",
  },
  "auth.selfHosted": {
    message: "셀프 호스팅",
    description:
      "Feature title beside the sign-in and sign-up forms of a self-hosted deployment, in place of the hosted service's security claim",
  },
  "auth.selfHostedDescription": {
    message:
      "이 Beancount.io는 Beancount.io 서비스가 아니라 소유자가 운영합니다. 원장은 이 서버에 보관됩니다.",
    description:
      "Feature description on a self-hosted deployment: who runs it, and where the books are stored",
  },
  "auth.plainTextBooks": {
    message: "일반 텍스트 원장",
    description:
      "Feature title beside the sign-in and sign-up forms of a self-hosted deployment, in place of the hosted service's user count",
  },
  "auth.plainTextBooksDescription": {
    message:
      "원장은 Git 저장소에 있는 일반 텍스트 Beancount 파일이므로 언제든지 복제하고, 백업하고, 옮길 수 있습니다.",
    description:
      "Feature description on a self-hosted deployment: the ledger is plain text in Git the user can take",
  },
  "auth.verifyYourEmail": {
    message: "이메일을 확인하세요",
    description: "OTP verification page title",
  },
  "auth.otpSentToYourEmail": {
    message: "이메일 주소로 4자리 코드를 보냈습니다",
    description: "Message showing OTP was sent to email",
  },
  "auth.enterOtpCode": {
    message: "코드를 입력하세요",
    description: "Label for OTP input field",
  },
  "auth.otpRequired": {
    message: "OTP 코드는 필수입니다",
    description: "Validation error when OTP is missing",
  },
  "auth.otpInvalidLength": {
    message: "OTP 코드는 4자리여야 합니다",
    description: "Validation error when OTP length is invalid",
  },
  "auth.otpVerificationFailed": {
    message: "OTP 인증에 실패했습니다",
    description: "Error message when OTP verification fails",
  },
  "auth.otpVerificationError": {
    message: "OTP 인증 중 오류가 발생했습니다",
    description: "Generic error message for OTP verification",
  },
  "auth.sessionExpired": {
    message: "세션 만료",
    description: "Title when signup session is expired",
  },
  "auth.sessionExpiredDescription": {
    message: "회원가입 세션이 만료되었거나 유효하지 않습니다",
    description: "Description when session is expired",
  },
  "auth.sessionExpiredMessage": {
    message:
      "이 회원가입 세션이 만료되었습니다. 등록 과정을 처음부터 다시 시작해 주세요.",
    description: "Alert message for expired session",
  },
  "auth.backToSignUp": {
    message: "회원가입으로 돌아가기",
    description: "Link text to return to sign up page",
  },
  "auth.didNotReceiveOtp": {
    message: "코드를 받지 못하셨나요?",
    description: "Prompt asking if user didn't receive OTP",
  },
  "auth.verifying": {
    message: "확인 중...",
    description: "Button text while verifying OTP",
  },
  "auth.verifyEmail": {
    message: "이메일 확인",
    description: "Button text to verify email with OTP",
  },
  "auth.termsAgreement": {
    message:
      "‘{button}’ 버튼을 클릭하면 beancount.io의 {terms} 및 {privacy}에 동의하게 됩니다.",
    description:
      "Sign-up consent with the actual button label and the two linked policy names",
  },
  "auth.termsOfUse": {
    message: "이용약관",
    description: "Link text for terms of use",
  },
  "auth.privacyPolicy": {
    message: "개인정보처리방침",
    description: "Link text for privacy policy",
  },
  "auth.oauthSignInToContinue": {
    message: "계속하려면 로그인하세요",
    description: "OAuth consent page login step title",
  },
  "auth.oauthAppWantsAccess": {
    message: "앱이 회원님의 Beancount 장부에 접근하려고 합니다.",
    description: "OAuth consent page login step description",
  },
  "auth.oauthRequesterHeading": {
    message: "요청하는 앱",
    description:
      "OAuth consent: label of the section naming the requesting app",
  },
  "auth.oauthRequesterRedirect": {
    message: "승인하면 {host}(으)로 돌아갑니다.",
    description:
      "OAuth consent: where the authorization code is sent ({host} is the redirect host)",
  },
  "auth.oauthRequesterName": {
    message:
      "이 앱은 자신을 “{name}”(이)라고 소개합니다. 앱 이름은 앱이 직접 정하므로 위 주소를 확인하세요.",
    description:
      "OAuth consent: the app's self-asserted name ({name}), labelled as its own claim",
  },
  "auth.oauthRequesterUnnamed": {
    message: "이 앱은 이름을 제공하지 않았습니다. 위 주소를 확인하세요.",
    description: "OAuth consent: shown when the app gave no name",
  },
  "auth.oauthRequesterVouchedBy": {
    message: "이 앱의 정보는 {host}에서 게시합니다.",
    description:
      "OAuth consent: the domain publishing a CIMD client's metadata ({host})",
  },
  "auth.oauthRequesterLoopbackWarning": {
    message:
      "이 앱은 사용자의 컴퓨터로만 돌아갑니다. 컴퓨터에서 실행 중인 어떤 프로그램이든 이 요청을 시작할 수 있으니, 방금 앱 연결을 시작한 경우에만 승인하세요.",
    description:
      "OAuth consent: warning when every redirect is the user's own computer (loopback)",
  },
  "auth.oauthRequesterUnavailable": {
    message:
      "이 승인 요청이 만료되었거나 완료되지 않았을 수 있습니다. 이 페이지로 이동시킨 앱 또는 서비스에서 다시 시작하세요.",
    description: "OAuth consent: recovery instructions when the request fails",
  },
  "auth.oauthPageTitle": {
    message: "{step} · {brand}",
    description:
      "OAuth consent document title with the translated step and product name",
  },
  "auth.oauthRequestFailedTitle": {
    message: "승인 요청을 사용할 수 없음",
    description: "OAuth consent: heading when the request cannot continue",
  },
  "auth.oauthAllLedgers": {
    message: "접근 가능한 모든 장부",
    description: "MCP account-wide consent option",
  },
  "auth.oauthAllLedgersDescription": {
    message:
      "현재 또는 향후 접근할 수 있는 장부에 대한 요청된 작업과 이 권한으로 허용되는 계정 작업을 허용합니다.",
    description: "MCP account-wide consent explanation",
  },
  "auth.oauthChooseLedger": {
    message: "장부 선택",
    description: "OAuth consent page ledger step title",
  },
  "auth.oauthSelectLedger": {
    message: "접근을 허용할 장부를 선택하세요.",
    description: "OAuth consent page ledger step description",
  },
  "auth.oauthApproveAccess": {
    message: "접근 허용",
    description: "OAuth consent page approve button",
  },
  "auth.oauthNoLedgersMessage": {
    message: "장부를 찾을 수 없습니다.",
    description: "OAuth consent page empty ledger state message",
  },
  "auth.oauthRegisterToContinue": {
    message: "계속하려면 계정을 만드세요",
    description: "OAuth consent page register step title",
  },
  "auth.oauthVerifyEmailToContinue": {
    message: "계속하려면 이메일을 인증하세요",
    description: "OAuth consent page OTP step title",
  },
  "auth.loginSessionExpiredMessage": {
    message: "세션이 만료되었습니다. 다시 로그인해 주세요.",
    description:
      "Banner shown on the login page when redirected here because the previous session's token expired or was revoked",
  },
  "auth.cliAuthTitle": {
    message: "CLI 액세스 승인",
    description: "Title of the CLI device authorization card",
  },
  "auth.cliAuthDescription": {
    message: "Beancount CLI가 계정에 대한 액세스를 요청하고 있습니다.",
    description: "Description under the CLI authorization title",
  },
  "auth.cliAuthPermissionsIntro": {
    message: "CLI에 다음 작업이 허용됩니다:",
    description: "Intro line above the list of CLI permissions",
  },
  "auth.cliAuthPermissionLedgers": {
    message: "장부 읽기 및 쓰기",
    description: "CLI permission list item for reading and writing ledgers",
  },
  "auth.cliAuthPermissionAccount": {
    message: "계정 정보 액세스",
    description: "CLI permission list item for accessing account information",
  },
  "auth.cliAuthAuthorize": {
    message: "승인",
    description: "Button to authorize the CLI session",
  },
  "auth.cliAuthAuthorizing": {
    message: "승인 중...",
    description: "Button text while the CLI session is being authorized",
  },
  "auth.cliAuthDeny": {
    message: "거부",
    description: "Button to deny the CLI session",
  },
  "auth.cliAuthDenying": {
    message: "거부 중...",
    description: "Button text while the CLI session is being denied",
  },
  "auth.cliAuthSessionExpired": {
    message: "세션이 만료되었거나 찾을 수 없습니다.",
    description: "Error shown when the CLI auth session is expired or missing",
  },
  "auth.cliAuthCodeUnknown": {
    message:
      "이 코드를 알 수 없거나 만료되었습니다. 터미널에서 `bea cloud login`을 다시 실행해 새 코드를 받으세요.",
    description:
      "Error when the entered CLI one-time code is unknown or expired; tells the user to rerun bea cloud login",
  },
  "auth.cliAuthSuccessTitle": {
    message: "승인이 완료되었습니다",
    description: "Title shown after the CLI session was authorized",
  },
  "auth.cliAuthSuccessDescription": {
    message: "이 탭을 닫고 CLI로 돌아갈 수 있습니다.",
    description: "Hint shown after successful CLI authorization",
  },
  "auth.cliAuthDeniedTitle": {
    message: "액세스가 거부되었습니다",
    description: "Title shown after the CLI session was denied",
  },
  "auth.cliAuthDeniedDescription": {
    message: "이 탭을 닫아도 됩니다.",
    description: "Hint shown after the CLI session was denied",
  },
  "auth.cliAuthCodeEntryTitle": {
    message: "기기 승인",
    description: "Title of the CLI device code entry card",
  },
  "auth.cliAuthCodeEntryDescription": {
    message: "터미널에 표시된 일회용 코드를 입력하세요.",
    description: "Description under the CLI device code entry title",
  },
  "auth.cliAuthCodeLabel": {
    message: "일회용 코드",
    description: "Label of the CLI one-time code input",
  },
  "auth.cliAuthCodeContinue": {
    message: "계속",
    description: "Button to submit the entered CLI one-time code",
  },
  "auth.cliAuthCodeInvalid": {
    message: "터미널에 표시된 8자리 코드를 입력하세요.",
    description: "Error shown when the entered CLI code is not the right shape",
  },
  "auth.cliAuthRequestedBy": {
    message: "요청한 기기",
    description: "Heading above the requesting device's reported details",
  },
  "auth.cliAuthClientLabel": {
    message: "클라이언트",
    description: "Label for the requesting client's name",
  },
  "auth.cliAuthDeviceLabel": {
    message: "기기",
    description: "Label for the requesting device's machine name",
  },
  "auth.cliAuthPlatformLabel": {
    message: "시스템",
    description: "Label for the requesting device's operating system",
  },
  "auth.cliAuthIpLabel": {
    message: "IP 주소",
    description: "Label for the requesting device's IP address",
  },
  "auth.cliAuthSelfReported": {
    message:
      "기기가 스스로 보고한 정보입니다. 방금 사용한 터미널인 경우에만 승인하세요.",
    description:
      "Warning that the requesting device's details are self-reported",
  },
  "auth.cliAuthUseAnotherCode": {
    message: "다른 코드 사용",
    description: "Button to enter a different CLI one-time code",
  },
  "auth.cliAuthPermissionExpiry": {
    message: "해당 기기에서 30일 동안 로그인 상태 유지",
    description:
      "CLI permission list item for how long the device stays signed in",
  },
  "auth.oauthIdentityWantsAccess": {
    message: "앱이 Beancount 계정으로 로그인하기를 요청합니다.",
    description: "Identity OAuth consent page login step description",
  },
  "auth.oauthIdentityApproveTitle": {
    message: "계속해서 로그인",
    description: "Identity OAuth consent page approve step title",
  },
  "auth.oauthIdentityApproveDescription": {
    message: "이름, 이메일, 사용자 이름이 앱과 공유됩니다.",
    description: "Identity OAuth consent page approve step description",
  },
  "auth.oauthIdentitySignedInAs": {
    message: "{email}(으)로 로그인됨",
    description:
      "Identity OAuth consent page approve step — shows which account is authorizing",
  },
  "auth.hidePassword": {
    message: "비밀번호 숨기기",
    description: "Accessible label for hiding a password",
  },
  "auth.showPassword": {
    message: "비밀번호 표시",
    description: "Accessible label for showing a password",
  },
  "auth.oauthLedgerRequired": {
    message: "원장을 선택해주세요.",
    description: "Validation shown when OAuth consent has no selected ledger",
  },
  "auth.oauthMobileSignInTitle": {
    message: "Beancount에 로그인",
    description:
      "Mobile OAuth login step title — first-party app, so it names the product rather than asking for access",
  },
  "auth.oauthMobileRegisterTitle": {
    message: "Beancount 계정 만들기",
    description: "Mobile OAuth register step title",
  },
  "auth.oauthMobileChooseAccountTitle": {
    message: "앱에서 사용할 계정을 선택하세요",
    description:
      "Mobile OAuth step shown when the browser is signed in but the app's Sign Up button started the flow",
  },
  "auth.oauthMobileContinueAs": {
    message: "{email}(으)로 계속",
    description:
      "Mobile OAuth button that keeps the signed-in browser account; {email} is the account",
  },
  "auth.oauthMobileCreateDifferentAccount": {
    message: "다른 계정 만들기",
    description:
      "Mobile OAuth button that signs the browser out and opens registration",
  },
  "auth.oauthMobileAllowTitle": {
    message: "빈카운트 모바일을 허용하시겠습니까?",
    description: "Mobile OAuth approval title",
  },
  "auth.oauthMobileGrantDescription": {
    message: "이 계정 전체 권한 부여를 통해 앱은 다음을 수행할 수 있습니다.",
    description: "Introduction to mobile OAuth permissions",
  },
  "auth.oauthSwitchAccountFailed": {
    message: "계정을 전환할 수 없습니다. 다시 시도해 주세요.",
    description: "Error shown when OAuth account switching fails",
  },
  "auth.oauthUseAnotherAccount": {
    message: "다른 계정 사용",
    description: "Button for switching OAuth accounts",
  },
  "auth.oauthMobileScopeIdentity": {
    message: "승인한 계정을 식별하세요.",
    description: "Description of the OpenID mobile permission",
  },
  "auth.oauthMobileScopeOfflineAccess": {
    message: "액세스를 취소할 때까지 안전하게 로그인 상태를 유지하세요",
    description: "Description of the offline access mobile permission",
  },
  "auth.oauthMobileScopeRead": {
    message: "장부를 읽으세요",
    description: "Description of the ledger read mobile permission",
  },
  "auth.oauthMobileScopeWrite": {
    message: "원장 데이터 생성 및 업데이트",
    description: "Description of the ledger write mobile permission",
  },
  "auth.oauthMobileScopeAdmin": {
    message: "원장 및 협력자 관리",
    description: "Description of the ledger admin mobile permission",
  },
  "auth.recoveryTitle": {
    message: "이메일을 확인하고 로그인하세요",
    description:
      "Title of the email ownership verification step for sign-in recovery",
  },
  "auth.recoveryDescription": {
    message:
      "로그인 복구 이메일의 링크를 연 다음, 이메일에 있는 코드와 현재 비밀번호를 입력하세요.",
    description: "Instructions for continuing from the sign-in recovery email",
  },
  "auth.recoverySendEmail": {
    message: "로그인 복구 이메일 보내기",
    description: "Button requesting a sign-in recovery email",
  },
  "auth.recoverySending": {
    message: "로그인 복구 이메일을 보내는 중...",
    description: "Pending state while requesting a sign-in recovery email",
  },
  "auth.recoverySent": {
    message:
      "이 주소로 등록된 계정이 있으면 곧 로그인 복구 이메일이 도착합니다. 이메일의 링크를 열어 계속하세요. 최근에 받은 복구 이메일도 계속 사용할 수 있습니다.",
    description:
      "Uniform confirmation after requesting recovery; previous valid recovery emails remain usable",
  },
  "auth.recoveryResend": {
    message: "로그인 복구 이메일 다시 보내기",
    description: "Button requesting another sign-in recovery email",
  },
  "auth.recoveryRetryAt": {
    message: "{time}에 다시 시도하세요.",
    description:
      "Absolute local retry time after throttling; {time} is formatted using the active locale",
  },
  "auth.recoveryCode": {
    message: "6자리 인증 코드",
    description: "Accessible label for the sign-in recovery email code",
  },
  "auth.recoveryCodeInvalid": {
    message: "로그인 복구 이메일에 있는 6자리 코드를 입력하세요.",
    description:
      "Validation error when the recovery code is not exactly six digits",
  },
  "auth.recoveryFailed": {
    message:
      "이메일, 코드 또는 비밀번호가 올바르지 않거나 코드가 만료되었습니다. 새 로그인 복구 이메일을 요청할 수 있습니다.",
    description:
      "Uniform invalid-credentials or expired-code error during sign-in recovery",
  },
  "auth.recoveryRequestFailed": {
    message: "로그인 복구 이메일을 요청하지 못했습니다. 다시 시도하세요.",
    description: "Error when requesting a sign-in recovery email fails",
  },
  "auth.recoveryUnavailable": {
    message: "일시적으로 로그인할 수 없습니다. 다시 시도하세요.",
    description: "Temporary service outage during sign-in recovery",
  },
  "auth.recoveryExpiry": {
    message:
      "코드는 10분 후 만료되며 비밀번호 확인에 한 번만 사용할 수 있습니다.",
    description:
      "Explains the expiry and single password-attempt limit of a recovery code",
  },
  "auth.recoverySubmit": {
    message: "확인하고 로그인",
    description: "Button submitting the recovery code and current password",
  },
  "auth.recoveryVerifying": {
    message: "확인 중...",
    description: "Pending state while verifying the recovery code and password",
  },
};

export default koAuth;
