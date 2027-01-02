import type { TranslationEntry } from "@/i18n";

const jaAuth: Record<string, TranslationEntry> = {
  "auth.alreadyHaveAccountQuestion": {
    message: "すでにアカウントをお持ちですか？",
    description: "Prompt asking if user has existing account",
  },
  "auth.authenticating": {
    message: "認証中...",
    description: "Message shown during authentication process",
  },
  "auth.backToSignIn": {
    message: "サインインに戻る",
    description: "Link text to return to sign in page",
  },
  "auth.confirmNewPassword": {
    message: "新しいパスワードの確認",
    description: "Label for confirm password field",
  },
  "auth.confirmPassword": {
    message: "パスワードの確認",
    description: "Label for password confirmation input field",
  },
  "auth.confirmPasswordRequired": {
    message: "パスワードを確認してください",
    description: "Validation error when password confirmation is missing",
  },
  "auth.confirmYourNewPassword": {
    message: "新しいパスワードを確認してください",
    description: "Placeholder for confirm password input",
  },
  "auth.confirmYourPassword": {
    message: "パスワードを確認してください",
    description: "Placeholder for password confirmation",
  },
  "auth.continueInNewTab": {
    message: "新しいタブで続ける",
    description: "Link on an embedded auth page that opens it in its own tab",
  },
  "auth.chooseYourPassword": {
    message: "パスワードを設定してください（最低8文字）",
    description:
      "Placeholder for the password a new account chooses, with the minimum length",
  },
  "auth.createAccount": {
    message: "アカウントを作成",
    description: "Button to submit registration",
  },
  "auth.createYourAccount": {
    message: "アカウントを作成する",
    description: "Registration page title",
  },
  "auth.creatingAccount": {
    message: "アカウント作成中...",
    description: "Button state while creating account",
  },
  "auth.dontHaveAccount": {
    message: "アカウントをお持ちでないですか？",
    description: "Prompt text asking if user doesn't have account",
  },
  "auth.email": {
    message: "メールアドレス",
    description: "Label for email input field",
  },
  "auth.emailAddress": {
    message: "メールアドレス",
    description: "Email address field label",
  },
  "auth.emailInvalid": {
    message: "有効なメールアドレスを入力してください",
    description: "Validation error when email format is invalid",
  },
  "auth.emailRequired": {
    message: "メールアドレスは必須です",
    description: "Validation error when email is not provided",
  },
  "auth.emailSent": {
    message: "メールを送信しました！",
    description: "Success title after email sent",
  },
  "auth.emailSentDescription": {
    message:
      "パスワードリセットのリンクをメールアドレスに送信しました。受信トレイを確認し、手順に従ってパスワードをリセットしてください。",
    description: "Detailed success message after reset email sent",
  },
  "auth.emailUnavailable": {
    message: "このサーバーはメールを送信できません",
    description:
      "Title on the forgot-password page when the server has no mail provider",
  },
  "auth.emailUnavailableDescription": {
    message:
      "このサーバーからはパスワードリセットのメールを送信できません。この Beancount.io サーバーの運用者に、1 回限り有効なパスワードリセットのリンクを依頼してください。",
    description:
      "Forgot-password page text when the server cannot send email; tells the user to ask the server operator for a reset link",
  },
  "auth.enterDetailsToGetStarted": {
    message: "ダッシュボードを始めるために詳細を入力してください",
    description: "Registration page description",
  },
  "auth.enterEmailForReset": {
    message:
      "メールアドレスを入力すると、パスワードリセット用のリンクをお送りします",
    description: "Instructions on forgot password page",
  },
  "auth.enterNewPasswordBelow": {
    message: "以下に新しいパスワードを入力してください",
    description: "Instruction for reset password form",
  },
  "auth.enterUsername": {
    message: "ユーザー名を入力してください（小文字、最大20文字）",
    description: "Placeholder for username input with character limit",
  },
  "auth.enterYourEmail": {
    message: "メールアドレスを入力してください",
    description: "Placeholder for email input",
  },
  "auth.enterYourNewPassword": {
    message: "新しいパスワードを入力してください",
    description: "Placeholder for new password input",
  },
  "auth.enterYourPassword": {
    message: "パスワードを入力してください",
    description: "Placeholder for password input with requirement",
  },
  "auth.firstName": {
    message: "名",
    description: "Label for first name input field",
  },
  "auth.lastName": {
    message: "姓",
    description: "Label for last name input field",
  },
  "auth.enterFirstName": {
    message: "名を入力してください",
    description: "Placeholder for first name input",
  },
  "auth.enterLastName": {
    message: "姓を入力してください",
    description: "Placeholder for last name input",
  },
  "auth.firstNameMaxLength": {
    message: "名は50文字以内で入力してください",
    description: "Validation error when first name is too long",
  },
  "auth.lastNameMaxLength": {
    message: "姓は50文字以内で入力してください",
    description: "Validation error when last name is too long",
  },
  "auth.failedToResetPassword": {
    message: "パスワードのリセットに失敗しました。もう一度お試しください。",
    description: "Error message when password reset fails",
  },
  "auth.failedToSendResetEmail": {
    message:
      "パスワードリセットメールの送信に失敗しました。もう一度お試しください。",
    description: "Error when reset email fails to send",
  },
  "auth.forgotPassword": {
    message: "パスワードをお忘れですか？",
    description: "Link text for forgot password feature",
  },
  "auth.forgotYourPassword": {
    message: "パスワードをお忘れですか？",
    description: "Forgot password page title",
  },
  "auth.loggingOut": {
    message: "ログアウト中",
    description: "Title shown while logging out",
  },
  "auth.loggingOutMessage": {
    message: "サインアウト中です。しばらくお待ちください...",
    description: "Message shown while logging out",
  },
  "auth.login": {
    message: "ログイン / サインアップ",
    description: "Button label for login or signup",
  },
  "auth.loginFailed": {
    message: "メールアドレスまたはパスワードが正しくありません。",
    description: "Error title when login fails",
  },
  "auth.loginBlocked": {
    message:
      "このアカウントはブロックされています。誤りだと思われる場合は、Beancount.io のサポートにお問い合わせください。",
    description:
      "Sign-in error for a blocked account on the managed service; a support link follows",
  },
  "auth.loginBlockedSelfHosted": {
    message:
      "このアカウントはブロックされています。誤りだと思われる場合は、このサーバーの運用者にお問い合わせください。",
    description: "Sign-in error for a blocked account on a self-hosted server",
  },
  "auth.contactSupport": {
    message: "サポートに問い合わせる",
    description: "Support link after the blocked-account sign-in error",
  },
  "auth.cookiesBlocked": {
    message:
      "お使いのブラウザが {site} の Cookie をブロックしているため、ログイン状態を維持できません。ブラウザの設定でこのサイトの Cookie を許可してから、もう一度ログインしてください。",
    description:
      "Sign-in error when the browser refuses cookies; {site} is the host name",
  },
  "auth.loginRateLimited": {
    message:
      "ログインの試行回数が多すぎます。数分待ってから再度お試しいただくか、パスワードをリセットしてください。",
    description:
      "Shown on any password sign-in form when sign-in is rate limited, by address or by too many wrong passwords for the account",
  },
  "auth.logout": {
    message: "ログアウト",
    description: "Button label to log out",
  },
  "auth.newPassword": {
    message: "新しいパスワード",
    description: "Label for new password field",
  },
  "auth.newPasswordMinLength": {
    message: "パスワードは8文字以上で入力してください",
    description: "Validation error for password length",
  },
  "auth.newPasswordMaxLength": {
    message:
      "パスワードが長すぎます。72文字以内にしてください（アクセント付きの文字、日本語などラテン文字以外の文字、絵文字は1文字につき2〜4文字分と数えます）。",
    description:
      "Validation error when new password exceeds the maximum length",
  },
  "auth.newPasswordRequired": {
    message: "パスワードは必須です",
    description: "Validation error for missing new password",
  },
  "auth.password": {
    message: "パスワード",
    description: "Label for password input field",
  },
  "auth.passwordMaxLength": {
    message: "パスワードは128文字以下で入力してください",
    description: "Validation error when password exceeds the maximum length",
  },
  "auth.passwordRequired": {
    message: "パスワードは必須です",
    description: "Validation error when password is not provided",
  },
  "auth.passwordBreached": {
    message:
      "このパスワードは過去のデータ漏洩で流出しています。他で使用していないパスワードを選んでください。",
    description:
      "Error when the server finds the new password in a known data breach (Have I Been Pwned)",
  },
  "auth.passwordTooSimilar": {
    message: "パスワードがメールアドレスまたはユーザー名に似すぎています。",
    description:
      "Error when the new password is too close to the account's email or username",
  },
  "auth.passwordResetSuccessMessage": {
    message:
      "パスワードがリセットされ、すべてのデバイスと連携アプリからログアウトしました。ログインページにリダイレクト中...",
    description: "Success message description",
  },
  "auth.passwordResetSuccessful": {
    message: "パスワードのリセットが完了しました！",
    description: "Success message title",
  },
  "auth.passwordsDoNotMatch": {
    message: "パスワードが一致しません",
    description: "Validation error when passwords don't match",
  },
  "auth.redirectingToLogin": {
    message: "ログインページにリダイレクト中...",
    description: "Message shown after successful logout",
  },
  "auth.registrationFailed": {
    message: "登録に失敗しました",
    description: "Error when registration fails",
  },
  "auth.resetPasswordButton": {
    message: "パスワードをリセット",
    description: "Button text to reset password",
  },
  "auth.resetYourPassword": {
    message: "パスワードをリセットする",
    description: "Title for reset password page",
  },
  "auth.resettingPassword": {
    message: "パスワードをリセット中...",
    description: "Button text while resetting password",
  },
  "auth.requestNewResetLink": {
    message: "新しいリンクをリクエスト",
    description:
      "Link to request a new password reset after an expired or invalid token",
  },
  "auth.sendResetLink": {
    message: "リセットリンクを送信",
    description: "Button to send password reset link",
  },
  "auth.sending": {
    message: "送信中...",
    description: "Button state while sending email",
  },
  "auth.scriptRequired": {
    message:
      "サインインには JavaScript が必要です。有効にしてページを再読み込みしてください。",
    description:
      "Notice shown in place of the submit button when JavaScript is unavailable, explaining why sign-in and registration cannot be completed. Rendered inside <noscript>.",
  },
  "auth.signIn": {
    message: "サインイン",
    description: "Button label for sign in action",
  },
  "auth.signInWith": {
    message: "{name} でサインイン",
    description:
      "Button label to sign in with the identity provider set up by the operator; {name} is its name",
  },
  "auth.oidcErrorEmailInUse": {
    message:
      "このメールアドレスは既に別のアカウントで使われています。パスワードでサインインしてから、設定で連携してください。",
    description:
      "Error after provider sign-in when the email already belongs to an account",
  },
  "auth.oidcErrorEmailUnverified": {
    message: "サインインプロバイダーがメールアドレスを確認していません。",
    description:
      "Error after provider sign-in when the provider has not verified the email",
  },
  "auth.oidcErrorBlocked": {
    message: "このアカウントはブロックされています。",
    description: "Error after provider sign-in when the account is blocked",
  },
  "auth.oidcErrorAlreadyLinked": {
    message: "このサインインは既に別のアカウントに連携されています。",
    description:
      "Error when the provider identity is already linked to another account",
  },
  "auth.oidcErrorAccountLinked": {
    message: "このアカウントは別のサインインにすでにリンクされています。",
    description:
      "Error when the account is already linked to a different provider identity",
  },
  "auth.oidcErrorNotAllowed": {
    message: "このメールアドレスではここにサインインできません。",
    description:
      "Error when the operator has not allowed this email to sign in with the provider",
  },
  "auth.oidcErrorFailed": {
    message: "サインインに失敗しました。もう一度お試しください。",
    description: "Generic error when provider sign-in fails",
  },
  "auth.oidcLinked": {
    message: "アカウントは連携済みです。{name} でサインインできます。",
    description:
      "Settings text when the account is linked to the provider; {name} is its name",
  },
  "auth.oidcNotLinked": {
    message: "{name} アカウントを連携すると、それでサインインできます。",
    description:
      "Settings text when the account is not linked to the provider; {name} is its name",
  },
  "auth.oidcLink": {
    message: "連携",
    description: "Settings button to link the provider",
  },
  "auth.oidcUnlink": {
    message: "連携を解除",
    description: "Settings button to unlink the provider",
  },
  "auth.oidcUnlinkNeedsPassword": {
    message:
      "アカウントにパスワードがありません。連携を解除する前に「パスワードをお忘れの場合」から設定してください。",
    description: "Error when unlinking an account that has no password",
  },
  "auth.signUp": {
    message: "サインアップ",
    description: "Button label for sign up action",
  },
  "auth.tokenExpired": {
    message: "トークンの有効期限切れ",
    description: "Title when reset token is expired",
  },
  "auth.tokenExpiredDescription": {
    message: "パスワードリセットトークンの有効期限が切れているか無効です",
    description: "Description when token is expired",
  },
  "auth.tokenValidationUnavailable": {
    message: "リセットリンクを確認できませんでした",
    description: "Title when the reset-token validation request itself fails",
  },
  "auth.tokenValidationUnavailableDescription": {
    message:
      "パスワードリセットリンクを確認するためにサーバーへ接続できませんでした。リンクはまだ有効な可能性があります。もう一度お試しください。",
    description: "Explanation shown when reset-token validation is unavailable",
  },
  "auth.tokenExpiredMessage": {
    message:
      "このパスワードリセットトークンの有効期限が切れています。新しいトークンをリクエストしてください。",
    description: "Alert message for expired token",
  },
  "auth.username": {
    message: "ユーザー名",
    description: "Username field label",
  },
  "auth.usernameLowercaseAlphanumeric": {
    message: "ユーザー名には小文字、数字、アンダースコアのみ使用できます",
    description:
      "Validation error when username contains invalid characters (must be lowercase)",
  },
  "auth.usernameMaxLength": {
    message: "ユーザー名は20文字以内で入力してください",
    description: "Validation error when username too long",
  },
  "auth.usernameRequired": {
    message: "ユーザー名は必須です",
    description: "Validation error when username is missing",
  },
  "auth.usernameReserved": {
    message:
      "このユーザー名は予約されているため使用できません。別の名前を選んでください。",
    description:
      "Error when the username someone chose is one the service keeps for itself",
  },
  "auth.usernameTaken": {
    message: "このユーザー名はすでに使われています。別の名前を選んでください。",
    description:
      "Error when the username someone chose belongs to someone else",
  },
  "auth.emailTaken": {
    message: "このメールアドレスはすでに登録されています。",
    description:
      "Error on the sign-up email field when the email already has an account; a Sign In link follows it",
  },
  "auth.usernameUnderscores": {
    message: "ユーザー名では、アンダースコアの前後に小文字または数字が必要です",
    description:
      "Validation error when an underscore starts or ends a username, or follows another one",
  },
  "auth.usernamePublicHint": {
    message: "このユーザー名は公開され、他のユーザーに表示されます",
    description: "Hint text explaining that username is publicly visible",
  },
  "auth.welcomeBack": {
    message: "おかえりなさい",
    description: "Login page welcome title",
  },
  "auth.signInToAccount": {
    message: "Beancountアカウントにサインイン",
    description: "Login page subtitle",
  },
  "auth.secureAccess": {
    message: "セキュアアクセス",
    description: "Secure access feature title",
  },
  "auth.secureAccessDescription": {
    message:
      "あなたの財務データはエンタープライズグレードのセキュリティで保護されています",
    description: "Secure access feature description",
  },
  "auth.realTimeInsights": {
    message: "リアルタイムインサイト",
    description: "Real-time insights feature title",
  },
  "auth.realTimeInsightsDescription": {
    message: "財務状況とトレンドを即座に把握できます",
    description: "Real-time insights feature description",
  },
  "auth.lovedByUsers": {
    message: "ユーザーに愛されています",
    description: "Loved by users feature title",
  },
  "auth.lovedByUsersDescription": {
    message:
      "会計ニーズにBeancountを信頼する何千人もの満足ユーザーに加わりましょう",
    description: "Loved by users feature description",
  },
  "auth.selfHosted": {
    message: "セルフホスト",
    description:
      "Feature title beside the sign-in and sign-up forms of a self-hosted deployment, in place of the hosted service's security claim",
  },
  "auth.selfHostedDescription": {
    message:
      "この Beancount.io は Beancount.io のサービスではなく、所有者が運営しています。帳簿はこのサーバー上に保存されます。",
    description:
      "Feature description on a self-hosted deployment: who runs it, and where the books are stored",
  },
  "auth.plainTextBooks": {
    message: "プレーンテキストの帳簿",
    description:
      "Feature title beside the sign-in and sign-up forms of a self-hosted deployment, in place of the hosted service's user count",
  },
  "auth.plainTextBooksDescription": {
    message:
      "帳簿は Git リポジトリ内のプレーンテキストの Beancount ファイルなので、いつでもクローン、バックアップ、移行できます。",
    description:
      "Feature description on a self-hosted deployment: the ledger is plain text in Git the user can take",
  },
  "auth.verifyYourEmail": {
    message: "メールアドレスを確認する",
    description: "OTP verification page title",
  },
  "auth.otpSentToYourEmail": {
    message: "メールアドレスに4桁のコードを送信しました",
    description: "Message showing OTP was sent to email",
  },
  "auth.enterOtpCode": {
    message: "コードを入力してください",
    description: "Label for OTP input field",
  },
  "auth.otpRequired": {
    message: "OTPコードは必須です",
    description: "Validation error when OTP is missing",
  },
  "auth.otpInvalidLength": {
    message: "OTPコードは4桁でなければなりません",
    description: "Validation error when OTP length is invalid",
  },
  "auth.otpVerificationFailed": {
    message: "OTP検証に失敗しました",
    description: "Error message when OTP verification fails",
  },
  "auth.otpVerificationError": {
    message: "OTP検証中にエラーが発生しました",
    description: "Generic error message for OTP verification",
  },
  "auth.sessionExpired": {
    message: "セッションの有効期限切れ",
    description: "Title when signup session is expired",
  },
  "auth.sessionExpiredDescription": {
    message: "サインアップセッションの有効期限が切れているか無効です",
    description: "Description when session is expired",
  },
  "auth.sessionExpiredMessage": {
    message:
      "このサインアップセッションの有効期限が切れています。登録プロセスを最初からやり直してください。",
    description: "Alert message for expired session",
  },
  "auth.backToSignUp": {
    message: "サインアップに戻る",
    description: "Link text to return to sign up page",
  },
  "auth.didNotReceiveOtp": {
    message: "コードが届きませんでしたか？",
    description: "Prompt asking if user didn't receive OTP",
  },
  "auth.verifying": {
    message: "検証中...",
    description: "Button text while verifying OTP",
  },
  "auth.verifyEmail": {
    message: "メールを確認",
    description: "Button text to verify email with OTP",
  },
  "auth.termsAgreement": {
    message:
      "「{button}」をクリックすると、beancount.io の{terms}および{privacy}に同意したことになります。",
    description:
      "Sign-up consent with the actual button label and the two linked policy names",
  },
  "auth.termsOfUse": {
    message: "利用規約",
    description: "Link text for terms of use",
  },
  "auth.privacyPolicy": {
    message: "プライバシーポリシー",
    description: "Link text for privacy policy",
  },
  "auth.oauthSignInToContinue": {
    message: "続行するにはサインインしてください",
    description: "OAuth consent page login step title",
  },
  "auth.oauthAppWantsAccess": {
    message: "アプリがあなたの Beancount 台帳へのアクセスを求めています。",
    description: "OAuth consent page login step description",
  },
  "auth.oauthRequesterHeading": {
    message: "リクエスト元",
    description:
      "OAuth consent: label of the section naming the requesting app",
  },
  "auth.oauthRequesterRedirect": {
    message: "承認すると {host} に戻ります。",
    description:
      "OAuth consent: where the authorization code is sent ({host} is the redirect host)",
  },
  "auth.oauthRequesterName": {
    message:
      "このアプリは自身を「{name}」と名乗っています。名前はアプリが自由に付けるため、上のアドレスを確認してください。",
    description:
      "OAuth consent: the app's self-asserted name ({name}), labelled as its own claim",
  },
  "auth.oauthRequesterUnnamed": {
    message:
      "このアプリは名前を示していません。上のアドレスを確認してください。",
    description: "OAuth consent: shown when the app gave no name",
  },
  "auth.oauthRequesterVouchedBy": {
    message: "このアプリの情報は {host} が公開しています。",
    description:
      "OAuth consent: the domain publishing a CIMD client's metadata ({host})",
  },
  "auth.oauthRequesterLoopbackWarning": {
    message:
      "このアプリはお使いのコンピューターにのみ戻ります。コンピューター上のどのプログラムでもこのリクエストを開始できるため、アプリの接続を始めたばかりの場合のみ承認してください。",
    description:
      "OAuth consent: warning when every redirect is the user's own computer (loopback)",
  },
  "auth.oauthRequesterUnavailable": {
    message:
      "この認可リクエストは期限が切れたか、完了できなかった可能性があります。元のアプリまたはサービスからやり直してください。",
    description: "OAuth consent: recovery instructions when the request fails",
  },
  "auth.oauthPageTitle": {
    message: "{step} · {brand}",
    description:
      "OAuth consent document title with the translated step and product name",
  },
  "auth.oauthRequestFailedTitle": {
    message: "認可リクエストを利用できません",
    description: "OAuth consent: heading when the request cannot continue",
  },
  "auth.oauthAllLedgers": {
    message: "アクセス可能なすべての帳簿",
    description: "MCP account-wide consent option",
  },
  "auth.oauthAllLedgersDescription": {
    message:
      "現在または今後アクセスできる帳簿での要求された操作と、これらの権限で許可されるアカウント操作を許可します。",
    description: "MCP account-wide consent explanation",
  },
  "auth.oauthChooseLedger": {
    message: "台帳を選択",
    description: "OAuth consent page ledger step title",
  },
  "auth.oauthSelectLedger": {
    message: "アクセスを許可する台帳を選択してください。",
    description: "OAuth consent page ledger step description",
  },
  "auth.oauthApproveAccess": {
    message: "アクセスを許可",
    description: "OAuth consent page approve button",
  },
  "auth.oauthNoLedgersMessage": {
    message: "帳簿が見つかりません。",
    description: "OAuth consent page empty ledger state message",
  },
  "auth.oauthRegisterToContinue": {
    message: "続行するにはアカウントを作成してください",
    description: "OAuth consent page register step title",
  },
  "auth.oauthVerifyEmailToContinue": {
    message: "続行するにはメールアドレスを確認してください",
    description: "OAuth consent page OTP step title",
  },
  "auth.loginSessionExpiredMessage": {
    message: "セッションの有効期限が切れました。もう一度ログインしてください。",
    description:
      "Banner shown on the login page when redirected here because the previous session's token expired or was revoked",
  },
  "auth.cliAuthTitle": {
    message: "CLIアクセスを許可",
    description: "Title of the CLI device authorization card",
  },
  "auth.cliAuthDescription": {
    message: "Beancount CLIがアカウントへのアクセスを要求しています。",
    description: "Description under the CLI authorization title",
  },
  "auth.cliAuthPermissionsIntro": {
    message: "CLIに以下を許可します:",
    description: "Intro line above the list of CLI permissions",
  },
  "auth.cliAuthPermissionLedgers": {
    message: "台帳の読み取りと書き込み",
    description: "CLI permission list item for reading and writing ledgers",
  },
  "auth.cliAuthPermissionAccount": {
    message: "アカウント情報へのアクセス",
    description: "CLI permission list item for accessing account information",
  },
  "auth.cliAuthAuthorize": {
    message: "許可",
    description: "Button to authorize the CLI session",
  },
  "auth.cliAuthAuthorizing": {
    message: "許可中...",
    description: "Button text while the CLI session is being authorized",
  },
  "auth.cliAuthDeny": {
    message: "拒否",
    description: "Button to deny the CLI session",
  },
  "auth.cliAuthDenying": {
    message: "拒否中...",
    description: "Button text while the CLI session is being denied",
  },
  "auth.cliAuthSessionExpired": {
    message: "セッションの有効期限が切れているか、見つかりません。",
    description: "Error shown when the CLI auth session is expired or missing",
  },
  "auth.cliAuthCodeUnknown": {
    message:
      "このコードは不明か、有効期限が切れています。ターミナルで `bea cloud login` をもう一度実行して新しいコードを取得してください。",
    description:
      "Error when the entered CLI one-time code is unknown or expired; tells the user to rerun bea cloud login",
  },
  "auth.cliAuthSuccessTitle": {
    message: "許可が完了しました",
    description: "Title shown after the CLI session was authorized",
  },
  "auth.cliAuthSuccessDescription": {
    message: "このタブを閉じてCLIに戻ることができます。",
    description: "Hint shown after successful CLI authorization",
  },
  "auth.cliAuthDeniedTitle": {
    message: "アクセスが拒否されました",
    description: "Title shown after the CLI session was denied",
  },
  "auth.cliAuthDeniedDescription": {
    message: "このタブを閉じて構いません。",
    description: "Hint shown after the CLI session was denied",
  },
  "auth.cliAuthCodeEntryTitle": {
    message: "デバイスを承認",
    description: "Title of the CLI device code entry card",
  },
  "auth.cliAuthCodeEntryDescription": {
    message: "ターミナルに表示されたワンタイムコードを入力してください。",
    description: "Description under the CLI device code entry title",
  },
  "auth.cliAuthCodeLabel": {
    message: "ワンタイムコード",
    description: "Label of the CLI one-time code input",
  },
  "auth.cliAuthCodeContinue": {
    message: "続ける",
    description: "Button to submit the entered CLI one-time code",
  },
  "auth.cliAuthCodeInvalid": {
    message: "ターミナルに表示された8文字のコードを入力してください。",
    description: "Error shown when the entered CLI code is not the right shape",
  },
  "auth.cliAuthRequestedBy": {
    message: "リクエスト元",
    description: "Heading above the requesting device's reported details",
  },
  "auth.cliAuthClientLabel": {
    message: "クライアント",
    description: "Label for the requesting client's name",
  },
  "auth.cliAuthDeviceLabel": {
    message: "デバイス",
    description: "Label for the requesting device's machine name",
  },
  "auth.cliAuthPlatformLabel": {
    message: "システム",
    description: "Label for the requesting device's operating system",
  },
  "auth.cliAuthIpLabel": {
    message: "IPアドレス",
    description: "Label for the requesting device's IP address",
  },
  "auth.cliAuthSelfReported": {
    message:
      "これらの情報はデバイスの自己申告です。今使ったターミナルである場合のみ承認してください。",
    description:
      "Warning that the requesting device's details are self-reported",
  },
  "auth.cliAuthUseAnotherCode": {
    message: "別のコードを使う",
    description: "Button to enter a different CLI one-time code",
  },
  "auth.cliAuthPermissionExpiry": {
    message: "そのデバイスで30日間ログイン状態を維持する",
    description:
      "CLI permission list item for how long the device stays signed in",
  },
  "auth.oauthIdentityWantsAccess": {
    message:
      "アプリがあなたのBeancountアカウントでのサインインを求めています。",
    description: "Identity OAuth consent page login step description",
  },
  "auth.oauthIdentityApproveTitle": {
    message: "サインインを続ける",
    description: "Identity OAuth consent page approve step title",
  },
  "auth.oauthIdentityApproveDescription": {
    message:
      "これにより、あなたの名前、メールアドレス、ユーザー名がアプリと共有されます。",
    description: "Identity OAuth consent page approve step description",
  },
  "auth.oauthIdentitySignedInAs": {
    message: "{email} としてサインイン中",
    description:
      "Identity OAuth consent page approve step — shows which account is authorizing",
  },
  "auth.hidePassword": {
    message: "パスワードを隠す",
    description: "Accessible label for hiding a password",
  },
  "auth.showPassword": {
    message: "パスワードを表示",
    description: "Accessible label for showing a password",
  },
  "auth.oauthLedgerRequired": {
    message: "元帳を選択してください。",
    description: "Validation shown when OAuth consent has no selected ledger",
  },
  "auth.oauthMobileSignInTitle": {
    message: "Beancount にサインイン",
    description:
      "Mobile OAuth login step title — first-party app, so it names the product rather than asking for access",
  },
  "auth.oauthMobileRegisterTitle": {
    message: "Beancount アカウントを作成",
    description: "Mobile OAuth register step title",
  },
  "auth.oauthMobileChooseAccountTitle": {
    message: "アプリで使用するアカウントを選んでください",
    description:
      "Mobile OAuth step shown when the browser is signed in but the app's Sign Up button started the flow",
  },
  "auth.oauthMobileContinueAs": {
    message: "{email} として続行",
    description:
      "Mobile OAuth button that keeps the signed-in browser account; {email} is the account",
  },
  "auth.oauthMobileCreateDifferentAccount": {
    message: "別のアカウントを作成",
    description:
      "Mobile OAuth button that signs the browser out and opens registration",
  },
  "auth.oauthMobileAllowTitle": {
    message: "Beancount モバイルを許可しますか?",
    description: "Mobile OAuth approval title",
  },
  "auth.oauthMobileGrantDescription": {
    message:
      "このアカウント全体の許可により、アプリは次のことが可能になります。",
    description: "Introduction to mobile OAuth permissions",
  },
  "auth.oauthSwitchAccountFailed": {
    message:
      "アカウントを切り替えることができませんでした。もう一度試してください。",
    description: "Error shown when OAuth account switching fails",
  },
  "auth.oauthUseAnotherAccount": {
    message: "別のアカウントを使用する",
    description: "Button for switching OAuth accounts",
  },
  "auth.oauthMobileScopeIdentity": {
    message: "承認するアカウントを特定します",
    description: "Description of the OpenID mobile permission",
  },
  "auth.oauthMobileScopeOfflineAccess": {
    message: "アクセスを取り消すまで安全にサインインしたままにする",
    description: "Description of the offline access mobile permission",
  },
  "auth.oauthMobileScopeRead": {
    message: "台帳を読む",
    description: "Description of the ledger read mobile permission",
  },
  "auth.oauthMobileScopeWrite": {
    message: "台帳データの作成と更新",
    description: "Description of the ledger write mobile permission",
  },
  "auth.oauthMobileScopeAdmin": {
    message: "台帳と共同作業者を管理する",
    description: "Description of the ledger admin mobile permission",
  },
  "auth.recoveryTitle": {
    message: "メールアドレスを確認してログイン",
    description:
      "Title of the email ownership verification step for sign-in recovery",
  },
  "auth.recoveryDescription": {
    message:
      "ログイン復旧メールのリンクを開き、メールに記載されたコードと現在のパスワードを入力してください。",
    description: "Instructions for continuing from the sign-in recovery email",
  },
  "auth.recoverySendEmail": {
    message: "ログイン復旧メールを送信",
    description: "Button requesting a sign-in recovery email",
  },
  "auth.recoverySending": {
    message: "ログイン復旧メールを送信中...",
    description: "Pending state while requesting a sign-in recovery email",
  },
  "auth.recoverySent": {
    message:
      "このメールアドレスのアカウントがある場合は、まもなくログイン復旧メールが届きます。メールのリンクを開いて続けてください。最近届いた復旧メールも引き続き利用できます。",
    description:
      "Uniform confirmation after requesting recovery; previous valid recovery emails remain usable",
  },
  "auth.recoveryResend": {
    message: "ログイン復旧メールを再送信",
    description: "Button requesting another sign-in recovery email",
  },
  "auth.recoveryRetryAt": {
    message: "{time} にもう一度お試しください。",
    description:
      "Absolute local retry time after throttling; {time} is formatted using the active locale",
  },
  "auth.recoveryCode": {
    message: "6 桁の確認コード",
    description: "Accessible label for the sign-in recovery email code",
  },
  "auth.recoveryCodeInvalid": {
    message: "ログイン復旧メールに記載された 6 桁のコードを入力してください。",
    description:
      "Validation error when the recovery code is not exactly six digits",
  },
  "auth.recoveryFailed": {
    message:
      "メールアドレス、コード、パスワードのいずれかが正しくないか、コードの有効期限が切れています。新しいログイン復旧メールをリクエストできます。",
    description:
      "Uniform invalid-credentials or expired-code error during sign-in recovery",
  },
  "auth.recoveryRequestFailed": {
    message:
      "ログイン復旧メールをリクエストできませんでした。もう一度お試しください。",
    description: "Error when requesting a sign-in recovery email fails",
  },
  "auth.recoveryUnavailable": {
    message: "現在、一時的にログインできません。もう一度お試しください。",
    description: "Temporary service outage during sign-in recovery",
  },
  "auth.recoveryExpiry": {
    message:
      "コードは 10 分で有効期限が切れ、パスワードの確認に一度だけ使用できます。",
    description:
      "Explains the expiry and single password-attempt limit of a recovery code",
  },
  "auth.recoverySubmit": {
    message: "確認してログイン",
    description: "Button submitting the recovery code and current password",
  },
  "auth.recoveryVerifying": {
    message: "確認中...",
    description: "Pending state while verifying the recovery code and password",
  },
};

export default jaAuth;
