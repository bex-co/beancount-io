export interface TranslationEntry {
  message: string;
  description: string;
}

const zhAuth: Record<string, TranslationEntry> = {
  "auth.alreadyHaveAccountQuestion": {
    message: "已有账户？",
    description: "Prompt asking if user has existing account",
  },
  "auth.authenticating": {
    message: "验证中...",
    description: "Message shown during authentication process",
  },
  "auth.backToSignIn": {
    message: "返回登录",
    description: "Link text to return to sign in page",
  },
  "auth.backToSignUp": {
    message: "返回注册",
    description: "Link text to return to sign up page",
  },
  "auth.confirmNewPassword": {
    message: "确认新密码",
    description: "Label for confirm password field",
  },
  "auth.confirmPassword": {
    message: "确认密码",
    description: "Label for password confirmation input field",
  },
  "auth.confirmPasswordRequired": {
    message: "请确认你的密码",
    description: "Validation error when password confirmation is missing",
  },
  "auth.confirmYourNewPassword": {
    message: "确认你的新密码",
    description: "Placeholder for confirm password input",
  },
  "auth.confirmYourPassword": {
    message: "确认你的密码",
    description: "Placeholder for password confirmation",
  },
  "auth.continueInNewTab": {
    message: "在新标签页中继续",
    description: "Link on an embedded auth page that opens it in its own tab",
  },
  "auth.chooseYourPassword": {
    message: "设置你的密码（至少8个字符）",
    description:
      "Placeholder for the password a new account chooses, with the minimum length",
  },
  "auth.createAccount": {
    message: "创建账户",
    description: "Button to submit registration",
  },
  "auth.createYourAccount": {
    message: "创建你的账户",
    description: "Registration page title",
  },
  "auth.creatingAccount": {
    message: "创建账户中...",
    description: "Button state while creating account",
  },
  "auth.didNotReceiveOtp": {
    message: "没有收到验证码？",
    description: "Prompt asking if user didn't receive OTP",
  },
  "auth.dontHaveAccount": {
    message: "没有账号？",
    description: "Prompt text asking if user doesn't have account",
  },
  "auth.email": {
    message: "邮箱",
    description: "Label for email input field",
  },
  "auth.emailAddress": {
    message: "邮箱地址",
    description: "Email address field label",
  },
  "auth.emailInvalid": {
    message: "请输入有效的邮箱地址",
    description: "Validation error when email format is invalid",
  },
  "auth.emailRequired": {
    message: "需要输入邮箱",
    description: "Validation error when email is not provided",
  },
  "auth.emailSent": {
    message: "邮件已发送！",
    description: "Success title after email sent",
  },
  "auth.emailSentDescription": {
    message:
      "我们已向你的邮箱发送了密码重置链接。请检查你的收件箱并按照说明重置密码。",
    description: "Detailed success message after reset email sent",
  },
  "auth.emailUnavailable": {
    message: "此服务器无法发送邮件",
    description:
      "Title on the forgot-password page when the server has no mail provider",
  },
  "auth.emailUnavailableDescription": {
    message:
      "此服务器无法发送密码重置邮件。请联系运行这台 Beancount.io 服务器的人（其运维者），索取一次性的密码重置链接。",
    description:
      "Forgot-password page text when the server cannot send email; tells the user to ask the server operator for a reset link",
  },
  "auth.enterDetailsToGetStarted": {
    message: "输入你的详细信息以开始使用仪表板",
    description: "Registration page description",
  },
  "auth.enterEmailForReset": {
    message: "输入你的邮箱地址，我们会向你发送重置密码的链接",
    description: "Instructions on forgot password page",
  },
  "auth.enterFirstName": {
    message: "输入你的名字",
    description: "Placeholder for first name input",
  },
  "auth.enterLastName": {
    message: "输入你的姓氏",
    description: "Placeholder for last name input",
  },
  "auth.enterNewPasswordBelow": {
    message: "在下方输入你的新密码",
    description: "Instruction for reset password form",
  },
  "auth.enterOtpCode": {
    message: "输入验证码",
    description: "Label for OTP input field",
  },
  "auth.enterUsername": {
    message: "输入你的用户名（最多20个字符）",
    description: "Placeholder for username input with character limit",
  },
  "auth.enterYourEmail": {
    message: "输入你的邮箱",
    description: "Placeholder for email input",
  },
  "auth.enterYourNewPassword": {
    message: "输入你的新密码",
    description: "Placeholder for new password input",
  },
  "auth.enterYourPassword": {
    message: "输入你的密码",
    description: "Placeholder for password input with requirement",
  },
  "auth.failedToResetPassword": {
    message: "重置密码失败。请重试。",
    description: "Error message when password reset fails",
  },
  "auth.failedToSendResetEmail": {
    message: "发送密码重置邮件失败。请重试。",
    description: "Error when reset email fails to send",
  },
  "auth.firstName": {
    message: "名",
    description: "Label for first name input field",
  },
  "auth.firstNameMaxLength": {
    message: "名字最多50个字符",
    description: "Validation error when first name is too long",
  },
  "auth.forgotPassword": {
    message: "忘记密码？",
    description: "Link text for forgot password feature",
  },
  "auth.forgotYourPassword": {
    message: "忘记密码？",
    description: "Forgot password page title",
  },
  "auth.lastName": {
    message: "姓",
    description: "Label for last name input field",
  },
  "auth.lastNameMaxLength": {
    message: "姓氏最多50个字符",
    description: "Validation error when last name is too long",
  },
  "auth.loggingOut": {
    message: "登出中",
    description: "Title shown while logging out",
  },
  "auth.loggingOutMessage": {
    message: "请稍候，正在退出登录...",
    description: "Message shown while logging out",
  },
  "auth.login": {
    message: "登录 / 注册",
    description: "Button label for login or signup",
  },
  "auth.loginFailed": {
    message: "电子邮件地址或密码不正确。",
    description: "Error title when login fails",
  },
  "auth.loginBlocked": {
    message: "此账户已被封禁。如果你认为这是误判，请联系 Beancount.io 支持。",
    description:
      "Sign-in error for a blocked account on the managed service; a support link follows",
  },
  "auth.loginBlockedSelfHosted": {
    message: "此账户已被封禁。如果你认为这是误判，请联系运行这台服务器的人。",
    description: "Sign-in error for a blocked account on a self-hosted server",
  },
  "auth.contactSupport": {
    message: "联系支持",
    description: "Support link after the blocked-account sign-in error",
  },
  "auth.cookiesBlocked": {
    message:
      "你的浏览器阻止了 {site} 的 Cookie，因此无法保持登录状态。请在浏览器设置中允许此网站的 Cookie，然后重新登录。",
    description:
      "Sign-in error when the browser refuses cookies; {site} is the host name",
  },
  "auth.loginRateLimited": {
    message: "登录尝试次数过多。请等待几分钟后重试，或重置密码。",
    description:
      "Shown on any password sign-in form when sign-in is rate limited, by address or by too many wrong passwords for the account",
  },
  "auth.logout": {
    message: "登出",
    description: "Button label to log out",
  },
  "auth.lovedByUsers": {
    message: "深受用户喜爱",
    description: "Loved by users feature title",
  },
  "auth.lovedByUsersDescription": {
    message: "加入数千名信任 Beancount 满足其会计需求的满意用户",
    description: "Loved by users feature description",
  },
  "auth.selfHosted": {
    message: "自托管",
    description:
      "Feature title beside the sign-in and sign-up forms of a self-hosted deployment, in place of the hosted service's security claim",
  },
  "auth.selfHostedDescription": {
    message:
      "这个 Beancount.io 由它的所有者运行，而不是由 Beancount.io 服务运行。你的账本保存在它自己的服务器上。",
    description:
      "Feature description on a self-hosted deployment: who runs it, and where the books are stored",
  },
  "auth.plainTextBooks": {
    message: "纯文本账本",
    description:
      "Feature title beside the sign-in and sign-up forms of a self-hosted deployment, in place of the hosted service's user count",
  },
  "auth.plainTextBooksDescription": {
    message:
      "你的账本是 Git 仓库里的纯文本 Beancount 文件，可以随时克隆、备份或迁移。",
    description:
      "Feature description on a self-hosted deployment: the ledger is plain text in Git the user can take",
  },
  "auth.newPassword": {
    message: "新密码",
    description: "Label for new password field",
  },
  "auth.newPasswordMinLength": {
    message: "密码至少需要8个字符",
    description: "Validation error for password length",
  },
  "auth.newPasswordMaxLength": {
    message:
      "密码过长。最多72个字符；带重音符号的字母、中文等非拉丁文字以及表情符号，每个按2到4个字符计算。",
    description:
      "Validation error when new password exceeds the maximum length",
  },
  "auth.newPasswordRequired": {
    message: "密码为必填项",
    description: "Validation error for missing new password",
  },
  "auth.otpInvalidLength": {
    message: "验证码必须是4位数字",
    description: "Validation error when OTP length is invalid",
  },
  "auth.otpRequired": {
    message: "需要输入验证码",
    description: "Validation error when OTP is missing",
  },
  "auth.otpSentToYourEmail": {
    message: "我们已向你的邮箱地址发送了4位验证码",
    description: "Message showing OTP was sent to email",
  },
  "auth.otpVerificationError": {
    message: "验证码验证过程中发生错误",
    description: "Generic error message for OTP verification",
  },
  "auth.otpVerificationFailed": {
    message: "验证码验证失败",
    description: "Error message when OTP verification fails",
  },
  "auth.password": {
    message: "密码",
    description: "Label for password input field",
  },
  "auth.passwordMaxLength": {
    message: "密码最多不能超过128个字符",
    description: "Validation error when password exceeds the maximum length",
  },
  "auth.passwordRequired": {
    message: "需要输入密码",
    description: "Validation error when password is not provided",
  },
  "auth.passwordBreached": {
    message:
      "该密码曾出现在数据泄露中。请选择一个你没有在其他地方使用过的密码。",
    description:
      "Error when the server finds the new password in a known data breach (Have I Been Pwned)",
  },
  "auth.passwordTooSimilar": {
    message: "密码与你的邮箱或用户名过于相似。",
    description:
      "Error when the new password is too close to the account's email or username",
  },
  "auth.passwordResetSuccessMessage": {
    message:
      "你的密码已重置，所有设备和已连接的应用均已登出。正在跳转到登录页面...",
    description: "Success message description",
  },
  "auth.passwordResetSuccessful": {
    message: "密码重置成功！",
    description: "Success message title",
  },
  "auth.passwordsDoNotMatch": {
    message: "密码不匹配",
    description: "Validation error when passwords don't match",
  },
  "auth.privacyPolicy": {
    message: "隐私政策",
    description: "Link text for privacy policy",
  },
  "auth.realTimeInsights": {
    message: "实时洞察",
    description: "Real-time insights feature title",
  },
  "auth.realTimeInsightsDescription": {
    message: "即时了解你的财务状况和趋势",
    description: "Real-time insights feature description",
  },
  "auth.redirectingToLogin": {
    message: "正在跳转到登录页面...",
    description: "Message shown after successful logout",
  },
  "auth.registrationFailed": {
    message: "注册失败",
    description: "Error when registration fails",
  },
  "auth.resetPasswordButton": {
    message: "重置密码",
    description: "Button text to reset password",
  },
  "auth.resetYourPassword": {
    message: "重置你的密码",
    description: "Title for reset password page",
  },
  "auth.resettingPassword": {
    message: "重置密码中...",
    description: "Button text while resetting password",
  },
  "auth.secureAccess": {
    message: "安全访问",
    description: "Secure access feature title",
  },
  "auth.secureAccessDescription": {
    message: "你的财务数据受到企业级安全保护",
    description: "Secure access feature description",
  },
  "auth.requestNewResetLink": {
    message: "请求新链接",
    description:
      "Link to request a new password reset after an expired or invalid token",
  },
  "auth.sendResetLink": {
    message: "发送重置链接",
    description: "Button to send password reset link",
  },
  "auth.sending": {
    message: "发送中...",
    description: "Button state while sending email",
  },
  "auth.sessionExpired": {
    message: "会话已过期",
    description: "Title when signup session is expired",
  },
  "auth.sessionExpiredDescription": {
    message: "注册会话已过期或无效",
    description: "Description when session is expired",
  },
  "auth.sessionExpiredMessage": {
    message: "此注册会话已过期。请重新开始注册流程。",
    description: "Alert message for expired session",
  },
  "auth.scriptRequired": {
    message: "登录需要 JavaScript。请启用后重新加载此页面。",
    description:
      "Notice shown in place of the submit button when JavaScript is unavailable, explaining why sign-in and registration cannot be completed. Rendered inside <noscript>.",
  },
  "auth.signIn": {
    message: "登录",
    description: "Button label for sign in action",
  },
  "auth.signInWith": {
    message: "使用 {name} 登录",
    description:
      "Button label to sign in with the identity provider set up by the operator; {name} is its name",
  },
  "auth.oidcErrorEmailInUse": {
    message: "此邮箱已被一个账户使用。请用密码登录，然后在设置中关联。",
    description:
      "Error after provider sign-in when the email already belongs to an account",
  },
  "auth.oidcErrorEmailUnverified": {
    message: "你的登录提供方尚未验证你的邮箱。",
    description:
      "Error after provider sign-in when the provider has not verified the email",
  },
  "auth.oidcErrorBlocked": {
    message: "此账户已被封禁。",
    description: "Error after provider sign-in when the account is blocked",
  },
  "auth.oidcErrorAlreadyLinked": {
    message: "此登录已关联到另一个账户。",
    description:
      "Error when the provider identity is already linked to another account",
  },
  "auth.oidcErrorAccountLinked": {
    message: "此账户已关联到另一个登录方式。",
    description:
      "Error when the account is already linked to a different provider identity",
  },
  "auth.oidcErrorNotAllowed": {
    message: "此邮箱不能在这里登录。",
    description:
      "Error when the operator has not allowed this email to sign in with the provider",
  },
  "auth.oidcErrorFailed": {
    message: "登录失败，请重试。",
    description: "Generic error when provider sign-in fails",
  },
  "auth.oidcLinked": {
    message: "你的账户已关联，可以使用 {name} 登录。",
    description:
      "Settings text when the account is linked to the provider; {name} is its name",
  },
  "auth.oidcNotLinked": {
    message: "关联你的 {name} 账户即可用它登录。",
    description:
      "Settings text when the account is not linked to the provider; {name} is its name",
  },
  "auth.oidcLink": {
    message: "关联",
    description: "Settings button to link the provider",
  },
  "auth.oidcUnlink": {
    message: "取消关联",
    description: "Settings button to unlink the provider",
  },
  "auth.oidcUnlinkNeedsPassword": {
    message: "你的账户没有密码。取消关联前，请通过“忘记密码”设置一个。",
    description: "Error when unlinking an account that has no password",
  },
  "auth.signInToAccount": {
    message: "登录你的 Beancount 账户",
    description: "Login page subtitle",
  },
  "auth.signUp": {
    message: "注册",
    description: "Button label for sign up action",
  },
  "auth.termsOfUse": {
    message: "使用条款",
    description: "Link text for terms of use",
  },
  "auth.tokenExpired": {
    message: "令牌已过期",
    description: "Title when reset token is expired",
  },
  "auth.tokenExpiredDescription": {
    message: "密码重置令牌已过期或无效",
    description: "Description when token is expired",
  },
  "auth.tokenValidationUnavailable": {
    message: "无法验证你的重置链接",
    description: "Title when the reset-token validation request itself fails",
  },
  "auth.tokenValidationUnavailableDescription": {
    message:
      "我们无法连接服务器来验证你的密码重置链接。该链接可能仍然有效，请重试。",
    description: "Explanation shown when reset-token validation is unavailable",
  },
  "auth.tokenExpiredMessage": {
    message: "此密码重置令牌已过期。请请求新的令牌。",
    description: "Alert message for expired token",
  },
  "auth.username": {
    message: "用户名",
    description: "Username field label",
  },
  "auth.usernameLowercaseAlphanumeric": {
    message: "用户名只能包含小写字母、数字和下划线",
    description:
      "Validation error when username contains invalid characters (must be lowercase)",
  },
  "auth.usernameMaxLength": {
    message: "用户名最多20个字符",
    description: "Validation error when username too long",
  },
  "auth.usernamePublicHint": {
    message: "此用户名是公开的，对其他人可见",
    description: "Hint text explaining that username is publicly visible",
  },
  "auth.usernameRequired": {
    message: "用户名为必填项",
    description: "Validation error when username is missing",
  },
  "auth.usernameReserved": {
    message: "此用户名为系统保留名称，请选择其他用户名。",
    description:
      "Error when the username someone chose is one the service keeps for itself",
  },
  "auth.usernameTaken": {
    message: "此用户名已被占用，请选择其他用户名。",
    description:
      "Error when the username someone chose belongs to someone else",
  },
  "auth.emailTaken": {
    message: "此邮箱已有账户。",
    description:
      "Error on the sign-up email field when the email already has an account; a Sign In link follows it",
  },
  "auth.usernameUnderscores": {
    message: "用户名中每个下划线的前后都必须是字母或数字",
    description:
      "Validation error when an underscore starts or ends a username, or follows another one",
  },
  "auth.verifyEmail": {
    message: "验证邮箱",
    description: "Button text to verify email with OTP",
  },
  "auth.termsAgreement": {
    message: "点击“{button}”即表示你同意 beancount.io 的{terms}和{privacy}。",
    description:
      "Sign-up consent with the actual button label and the two linked policy names",
  },
  "auth.verifyYourEmail": {
    message: "验证你的邮箱",
    description: "OTP verification page title",
  },
  "auth.verifying": {
    message: "验证中...",
    description: "Button text while verifying OTP",
  },
  "auth.welcomeBack": {
    message: "欢迎回来",
    description: "Login page welcome title",
  },
  "auth.oauthSignInToContinue": {
    message: "登录以继续",
    description: "OAuth consent page login step title",
  },
  "auth.oauthAppWantsAccess": {
    message: "某个应用想要访问你的 Beancount 账本。",
    description: "OAuth consent page login step description",
  },
  "auth.oauthRequesterHeading": {
    message: "谁在请求",
    description:
      "OAuth consent: label of the section naming the requesting app",
  },
  "auth.oauthRequesterRedirect": {
    message: "批准后，你将返回到 {host}。",
    description:
      "OAuth consent: where the authorization code is sent ({host} is the redirect host)",
  },
  "auth.oauthRequesterName": {
    message: "它自称“{name}”。应用名称由应用自行填写，请核对上面的地址。",
    description:
      "OAuth consent: the app's self-asserted name ({name}), labelled as its own claim",
  },
  "auth.oauthRequesterUnnamed": {
    message: "它没有提供名称。请核对上面的地址。",
    description: "OAuth consent: shown when the app gave no name",
  },
  "auth.oauthRequesterVouchedBy": {
    message: "它的信息由 {host} 发布。",
    description:
      "OAuth consent: the domain publishing a CIMD client's metadata ({host})",
  },
  "auth.oauthRequesterLoopbackWarning": {
    message:
      "此应用只会返回到你自己的电脑。电脑上运行的任何程序都可能发起此请求——仅当你刚刚开始连接某个应用时才批准。",
    description:
      "OAuth consent: warning when every redirect is the user's own computer (loopback)",
  },
  "auth.oauthRequesterUnavailable": {
    message:
      "此授权请求可能已过期或无法完成。请返回将你带到此页面的应用或服务重新开始。",
    description: "OAuth consent: recovery instructions when the request fails",
  },
  "auth.oauthPageTitle": {
    message: "{step} · {brand}",
    description:
      "OAuth consent document title with the translated step and product name",
  },
  "auth.oauthRequestFailedTitle": {
    message: "授权请求不可用",
    description: "OAuth consent: heading when the request cannot continue",
  },
  "auth.oauthAllLedgers": {
    message: "所有可访问的账本",
    description: "MCP account-wide consent option",
  },
  "auth.oauthAllLedgersDescription": {
    message:
      "允许在你现在或将来可访问的账本中执行所请求的操作，以及这些权限允许的账户操作。",
    description: "MCP account-wide consent explanation",
  },
  "auth.oauthChooseLedger": {
    message: "选择账本",
    description: "OAuth consent page ledger step title",
  },
  "auth.oauthSelectLedger": {
    message: "选择要授予访问权限的账本。",
    description: "OAuth consent page ledger step description",
  },
  "auth.oauthApproveAccess": {
    message: "批准访问",
    description: "OAuth consent page approve button",
  },
  "auth.oauthNoLedgersMessage": {
    message: "未找到账本。",
    description: "OAuth consent page empty ledger state message",
  },
  "auth.oauthRegisterToContinue": {
    message: "创建账户以继续",
    description: "OAuth consent page register step title",
  },
  "auth.oauthVerifyEmailToContinue": {
    message: "验证邮箱以继续",
    description: "OAuth consent page OTP step title",
  },
  "auth.loginSessionExpiredMessage": {
    message: "登录会话已过期，请重新登录。",
    description:
      "Banner shown on the login page when redirected here because the previous session's token expired or was revoked",
  },
  "auth.cliAuthTitle": {
    message: "授权 CLI 访问",
    description: "Title of the CLI device authorization card",
  },
  "auth.cliAuthDescription": {
    message: "Beancount CLI 正在请求访问你的账户。",
    description: "Description under the CLI authorization title",
  },
  "auth.cliAuthPermissionsIntro": {
    message: "这将允许 CLI:",
    description: "Intro line above the list of CLI permissions",
  },
  "auth.cliAuthPermissionLedgers": {
    message: "读取和写入你的账本",
    description: "CLI permission list item for reading and writing ledgers",
  },
  "auth.cliAuthPermissionAccount": {
    message: "访问你的账户信息",
    description: "CLI permission list item for accessing account information",
  },
  "auth.cliAuthAuthorize": {
    message: "授权",
    description: "Button to authorize the CLI session",
  },
  "auth.cliAuthAuthorizing": {
    message: "授权中...",
    description: "Button text while the CLI session is being authorized",
  },
  "auth.cliAuthDeny": {
    message: "拒绝",
    description: "Button to deny the CLI session",
  },
  "auth.cliAuthDenying": {
    message: "拒绝中...",
    description: "Button text while the CLI session is being denied",
  },
  "auth.cliAuthSessionExpired": {
    message: "会话已过期或不存在。",
    description: "Error shown when the CLI auth session is expired or missing",
  },
  "auth.cliAuthCodeUnknown": {
    message:
      "此代码未知或已过期。请在终端中重新运行 `bea cloud login` 获取新代码。",
    description:
      "Error when the entered CLI one-time code is unknown or expired; tells the user to rerun bea cloud login",
  },
  "auth.cliAuthSuccessTitle": {
    message: "授权成功",
    description: "Title shown after the CLI session was authorized",
  },
  "auth.cliAuthSuccessDescription": {
    message: "你可以关闭此标签页并返回 CLI。",
    description: "Hint shown after successful CLI authorization",
  },
  "auth.cliAuthDeniedTitle": {
    message: "访问被拒绝",
    description: "Title shown after the CLI session was denied",
  },
  "auth.cliAuthDeniedDescription": {
    message: "你可以关闭此标签页。",
    description: "Hint shown after the CLI session was denied",
  },
  "auth.cliAuthCodeEntryTitle": {
    message: "授权设备",
    description: "Title of the CLI device code entry card",
  },
  "auth.cliAuthCodeEntryDescription": {
    message: "输入终端中显示的一次性代码。",
    description: "Description under the CLI device code entry title",
  },
  "auth.cliAuthCodeLabel": {
    message: "一次性代码",
    description: "Label of the CLI one-time code input",
  },
  "auth.cliAuthCodeContinue": {
    message: "继续",
    description: "Button to submit the entered CLI one-time code",
  },
  "auth.cliAuthCodeInvalid": {
    message: "请输入终端中显示的 8 位代码。",
    description: "Error shown when the entered CLI code is not the right shape",
  },
  "auth.cliAuthRequestedBy": {
    message: "请求来自",
    description: "Heading above the requesting device's reported details",
  },
  "auth.cliAuthClientLabel": {
    message: "客户端",
    description: "Label for the requesting client's name",
  },
  "auth.cliAuthDeviceLabel": {
    message: "设备",
    description: "Label for the requesting device's machine name",
  },
  "auth.cliAuthPlatformLabel": {
    message: "系统",
    description: "Label for the requesting device's operating system",
  },
  "auth.cliAuthIpLabel": {
    message: "IP 地址",
    description: "Label for the requesting device's IP address",
  },
  "auth.cliAuthSelfReported": {
    message: "以上信息由设备自行提供。只有当这是你刚才使用的终端时才批准。",
    description:
      "Warning that the requesting device's details are self-reported",
  },
  "auth.cliAuthUseAnotherCode": {
    message: "换一个代码",
    description: "Button to enter a different CLI one-time code",
  },
  "auth.cliAuthPermissionExpiry": {
    message: "在该设备上保持登录 30 天",
    description:
      "CLI permission list item for how long the device stays signed in",
  },
  "auth.oauthIdentityWantsAccess": {
    message: "一个应用想要你使用 Beancount 账号登录。",
    description: "Identity OAuth consent page login step description",
  },
  "auth.oauthIdentityApproveTitle": {
    message: "继续登录",
    description: "Identity OAuth consent page approve step title",
  },
  "auth.oauthIdentityApproveDescription": {
    message: "这将与该应用共享你的姓名、邮箱和用户名。",
    description: "Identity OAuth consent page approve step description",
  },
  "auth.oauthIdentitySignedInAs": {
    message: "已登录为 {email}",
    description:
      "Identity OAuth consent page approve step — shows which account is authorizing",
  },
  "auth.hidePassword": {
    message: "隐藏密码",
    description: "Accessible label for hiding a password",
  },
  "auth.showPassword": {
    message: "显示密码",
    description: "Accessible label for showing a password",
  },
  "auth.oauthLedgerRequired": {
    message: "请选择一个分类帐。",
    description: "Validation shown when OAuth consent has no selected ledger",
  },
  "auth.oauthMobileSignInTitle": {
    message: "登录 Beancount",
    description:
      "Mobile OAuth login step title — first-party app, so it names the product rather than asking for access",
  },
  "auth.oauthMobileRegisterTitle": {
    message: "创建你的 Beancount 帐户",
    description: "Mobile OAuth register step title",
  },
  "auth.oauthMobileChooseAccountTitle": {
    message: "应用应使用哪个帐户？",
    description:
      "Mobile OAuth step shown when the browser is signed in but the app's Sign Up button started the flow",
  },
  "auth.oauthMobileContinueAs": {
    message: "以 {email} 继续",
    description:
      "Mobile OAuth button that keeps the signed-in browser account; {email} is the account",
  },
  "auth.oauthMobileCreateDifferentAccount": {
    message: "创建另一个帐户",
    description:
      "Mobile OAuth button that signs the browser out and opens registration",
  },
  "auth.oauthMobileAllowTitle": {
    message: "允许 Beancount 移动版吗？",
    description: "Mobile OAuth approval title",
  },
  "auth.oauthMobileGrantDescription": {
    message: "这项帐户范围的资助允许应用程序：",
    description: "Introduction to mobile OAuth permissions",
  },
  "auth.oauthSwitchAccountFailed": {
    message: "无法切换帐户。请再试一次。",
    description: "Error shown when OAuth account switching fails",
  },
  "auth.oauthUseAnotherAccount": {
    message: "使用另一个帐户",
    description: "Button for switching OAuth accounts",
  },
  "auth.oauthMobileScopeIdentity": {
    message: "标识你批准的帐户",
    description: "Description of the OpenID mobile permission",
  },
  "auth.oauthMobileScopeOfflineAccess": {
    message: "保持安全登录状态，直到你撤销访问权限",
    description: "Description of the offline access mobile permission",
  },
  "auth.oauthMobileScopeRead": {
    message: "阅读你的账本",
    description: "Description of the ledger read mobile permission",
  },
  "auth.oauthMobileScopeWrite": {
    message: "创建和更新账本数据",
    description: "Description of the ledger write mobile permission",
  },
  "auth.oauthMobileScopeAdmin": {
    message: "管理账本和协作者",
    description: "Description of the ledger admin mobile permission",
  },
  "auth.recoveryTitle": {
    message: "验证邮箱以登录",
    description:
      "Title of the email ownership verification step for sign-in recovery",
  },
  "auth.recoveryDescription": {
    message: "打开登录恢复邮件中的链接，然后输入邮件中的验证码和当前密码。",
    description: "Instructions for continuing from the sign-in recovery email",
  },
  "auth.recoverySendEmail": {
    message: "发送登录恢复邮件",
    description: "Button requesting a sign-in recovery email",
  },
  "auth.recoverySending": {
    message: "正在发送登录恢复邮件...",
    description: "Pending state while requesting a sign-in recovery email",
  },
  "auth.recoverySent": {
    message:
      "如果此邮箱已注册账户，你将很快收到登录恢复邮件。请打开邮件中的链接继续。最近收到的恢复邮件仍然有效。",
    description:
      "Uniform confirmation after requesting recovery; previous valid recovery emails remain usable",
  },
  "auth.recoveryResend": {
    message: "重新发送登录恢复邮件",
    description: "Button requesting another sign-in recovery email",
  },
  "auth.recoveryRetryAt": {
    message: "请在 {time} 重试。",
    description:
      "Absolute local retry time after throttling; {time} is formatted using the active locale",
  },
  "auth.recoveryCode": {
    message: "六位验证码",
    description: "Accessible label for the sign-in recovery email code",
  },
  "auth.recoveryCodeInvalid": {
    message: "请输入登录恢复邮件中的六位验证码。",
    description:
      "Validation error when the recovery code is not exactly six digits",
  },
  "auth.recoveryFailed": {
    message:
      "邮箱、验证码或密码不正确，或验证码已过期。你可以重新请求登录恢复邮件。",
    description:
      "Uniform invalid-credentials or expired-code error during sign-in recovery",
  },
  "auth.recoveryRequestFailed": {
    message: "无法请求登录恢复邮件，请重试。",
    description: "Error when requesting a sign-in recovery email fails",
  },
  "auth.recoveryUnavailable": {
    message: "登录服务暂时不可用，请重试。",
    description: "Temporary service outage during sign-in recovery",
  },
  "auth.recoveryExpiry": {
    message: "验证码将在 10 分钟后过期，且仅可用于一次密码验证。",
    description:
      "Explains the expiry and single password-attempt limit of a recovery code",
  },
  "auth.recoverySubmit": {
    message: "验证并登录",
    description: "Button submitting the recovery code and current password",
  },
  "auth.recoveryVerifying": {
    message: "正在验证...",
    description: "Pending state while verifying the recovery code and password",
  },
};

export default zhAuth;
