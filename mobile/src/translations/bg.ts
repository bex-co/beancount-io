import { en } from "./en";
import type { Translations } from "../common/translation-types";

export const bg: Translations = {
  ...en,
  guestTryExample: "Изпробвайте пример",
  guestChooseExample: "Изберете пример",
  guestReadOnly: "Пример само за четене",
  guestSignInHint: "Отваря вход",
  guestReadOnlyEditor:
    "Примерът е само за четене. Влезте, за да редактирате собствения си дневник.",
  guestExit: "Изход от примерите",
  guestIntroduction:
    "Разгледайте реални отчети без профил. Тези книги са само за четене.",
  guestExample0: "Ежедневни финанси",
  guestExample1: "Фирмени финанси",
  guestExample2: "Крипто портфейл",
  guestExampleDescription0: "Приходи, разходи, спестявания и инвестиции.",
  guestExampleDescription1: "Публичните финансови отчети на NVIDIA.",
  guestExampleDescription2: "Цифрови активи, цени и пазарни стойности.",
  guestConnectionError:
    "Примерът не се зареди. Проверете връзката и опитайте отново.",
  guestUnavailable:
    "Този пример вече не е публичен или достъпен. Изберете друг.",
  guestNoExamples:
    "На този сървър няма достъпни публични примери. Опитайте отново или изберете друг сървър от началния екран.",
  discoveryTitle: "Преглед на книги",
  discoveryTab_yours: "Вашите книги",
  discoveryTab_starred: "Любими",
  discoveryTab_explore: "Разглеждане",
  discoverySearch: "Търсене на книги",
  discoveryClear: "Изчистване на търсенето",
  clearSearch: "Изчистване на търсенето",
  discoveryOpen: "Отваряне на {{name}}",
  discoveryStar: "Добавяне на {{name}} в любими",
  discoveryUnstar: "Премахване на {{name}} от любими",
  discoveryPrivate: "Частна",
  discoveryPublic: "Публична",
  discoveryCurrent: "Текуща",
  discoveryLoading: "Зареждане на книги…",
  discoveryLoadMore: "Зареждане на още",
  discoveryRetry: "Повторен опит",
  discoveryNoMatches: "Няма книги, съответстващи на търсенето.",
  discoveryEmpty_yours:
    "Вашите книги ще се покажат тук. Разгледайте публичните книги, за да започнете.",
  discoveryEmpty_starred:
    "Добавете книга в любими, за да я намерите тук следващия път.",
  discoveryEmpty_explore: "Няма намерени публични книги.",
  discoveryLoadError: "Книгите не могат да бъдат заредени. Опитайте отново.",
  discoveryActionError:
    "Действието не е изпълнено. Проверете връзката и достъпа до книгата и опитайте отново.",
  ledgerReadOnly:
    "Тази книга е само за четене. Изберете книга, която можете да редактирате.",
  formLedgerNotSelected: "Този формуляр е за книга, която не е избрана.",
  ledgerGoneTitle: "Тази книга вече не е достъпна",
  ledgerGoneMessage:
    "Тя е изтрита, преименувана или вече не е споделена. Изберете друга книга, за да продължите.",
  ledgerEditorNotUtf8:
    "Този файл не е текст в UTF-8. Редактирането му тук би променило някои знаци, затова се отваря само за четене. Редактирайте го на компютър.",
  ledgerEditorTooLarge:
    "Този файл е твърде голям, за да се отвори на телефона, затова е само за четене. Редактирайте го на компютър.",
  ledgerEditorTooLargeToEdit:
    "Този файл е над 1 MiB – повече, отколкото може да се запази от телефона, затова е само за четене. Редактирайте го в мрежата или с CLI.",

  // bottom tab bar
  home: "Начало",
  ledger: "Книга",
  files: "Файлове",
  journal: "Журнал",
  settings: "Настройки",
  merchants: "Търговци",
  openInBrowser: "Отвори в браузър",
  shareLink: "Сподели връзка",
  copyLink: "Копирай връзка",
  drawerCurrentLedger: "Текуща счетоводна книга",
  drawerNew: "Нова",
  drawerLedgerActions: "Действия за {{name}}",
  drawerPrivateLinkHint:
    "Получателите се нуждаят от достъп, за да отворят тази връзка.",
  drawerPublicLinkHint: "Всеки с връзката може да преглежда тази книга.",
  merchantsSearchPlaceholder: {
    one: "Търсене в {{count}} търговец…",
    other: "Търсене в {{count}} търговци…",
  },
  merchantsTransactionCount: {
    one: "{{count}} транзакция",
    other: "{{count}} транзакции",
  },
  merchantsEmptyTitle: "Все още няма търговци",
  merchantsEmptyMessage:
    "Получателите от вашите транзакции ще се появят тук като директория за търсене.",
  merchantsNoSearchResults: "Няма търговци, които да съвпадат с търсенето.",
  merchantsLoadError: "Неуспешно зареждане на търговци",
  merchantsSortByCount: "Сортиране по брой транзакции",
  merchantsSortAlphabetical: "Сортиране по азбучен ред",
  merchantsRecurringSection: "Повтарящи се",
  merchantsAllSection: "Всички търговци",
  merchantsRecurringBadge: "Повтарящ се",
  merchantsCadenceWeekly: "Седмично",
  merchantsCadenceBiweekly: "На 2 седмици",
  merchantsCadenceSemimonthly: "Два пъти месечно",
  merchantsCadenceMonthly: "Месечно",
  merchantsCadenceBimonthly: "На 2 месеца",
  merchantsCadenceQuarterly: "На тримесечие",
  merchantsCadenceSemiannual: "На 6 месеца",
  merchantsCadenceYearly: "Годишно",
  merchantsCadenceIrregular: "Неравномерно",
  merchantsCadenceUnknown: "Недостатъчна история",
  merchantsCadenceInactive: "Няма скорошни плащания",
  merchantsNextExpected: "Следващо {{date}}",
  merchantsDueOn: "Дължимо на {{date}}",
  merchantsOverdue: "Просрочено",
  merchantsLastPaid: "Последно платено {{date}}",
  merchantsScheduled: "Планирано за {{date}}",
  merchantsTypicalApprox: "около {{amount}}",
  merchantsRecurringToggle: "Повтарящ се",
  merchantsRecurringToggleHelper:
    "Дали този търговец се счита за повтарящ се. Ръчният избор надделява над откриването и остава на това устройство.",
  merchantDetailDateRange: "{{first}} – {{last}}",
  merchantDetailLoadError: "Неуспешно зареждане на търговеца",
  merchantDetailEmptyTitle: "Няма транзакции",
  merchantDetailEmptyMessage:
    "Няма транзакции, които точно съвпадат с този търговец.",
  merchantDetailLoadingMore: "Зареждане…",
  // mine
  reviewApp: "Харесва ли ви? Оставете отзив :)",
  helpCenter: "Помощен център",
  currentLanguage: "Език",
  currentVersion: "Версия",
  theme: "Тема",
  themeLight: "Светла",
  themeDark: "Тъмна",
  themeSystem: "Системна",
  // layout direction — only a switch that crosses it costs a restart
  restartForLayoutTitle: "Рестарт за смяна на подредбата",
  restartForLayoutMessage:
    "{{language}} се чете в другата посока, затова Beancount трябва да се рестартира, за да подреди правилно интерфейса. Ако пропуснете, езикът се сменя веднага, а подредбата — при следващото отваряне на приложението.",
  restartNow: "Рестартирай сега",
  // logout alert
  logoutAlertMsg: "Сигурни ли сте, че искате да излезете?",
  logoutAlertCancel: "Отказ",
  logoutAlertConfirm: "Изход",
  logout: "Изход",
  // Offline / stale cache
  staleDataNotice: "Показват се кеширани данни — може да не са актуални",
  // delete account alert
  deleteAccountAlertMsg:
    "Сигурни ли сте, че искате да изтриете акаунта си? Това действие не може да бъде отменено и ще изтрие завинаги всички ваши данни.",
  deleteAccountAlertCancel: "Отказ",
  deleteAccountAlertConfirm: "Изтриване на акаунт",
  deleteAccount: "Изтриване на акаунт",
  deleteAccountDescription: "Перманентно премахване на акаунта и данните",
  ledgers: "Книги",
  deleteAccountConfirmTitle: "Потвърждаване на изтриване на акаунт",
  deleteAccountConfirmMessage:
    'За да потвърдите, моля въведете "sudo delete my account" по-долу:',
  deleteAccountConfirmPhrase: "sudo delete my account",
  deleteAccountConfirmMismatch: "Въведете фразата точно както е показана.",
  deleteAccountConfirmPlaceholder: "Въведете фразата тук",
  deleteAccountSuccess: "Акаунтът е изтрит",
  deleteAccountFailed: "Акаунтът не беше изтрит. Опитайте отново.",
  deleteAccountInProgress: "Изтриване на акаунта…",
  deleteAccountAppStoreTitle:
    "Абонаментът ви в App Store продължава да се таксува",
  deleteAccountAppStoreMessage:
    "Изтриването на акаунта не го отказва. Apple ще продължи да ви таксува, докато не откажете абонамента в настройките за абонаменти на вашия Apple Account.",
  deleteAccountAppStoreContinue: "Продължаване",
  // settings sections
  appSettings: "Настройки на приложението",
  accountSettings: "Акаунт",
  plan: "План",
  planFree: "Безплатен план",
  planPremium: "Премиум",
  planGrowth: "Растеж",
  planOrganization: "Организация",
  planEnterprise: "Корпоративен",
  planMonthly: "Месечно",
  planYearly: "Годишно",
  planRenewsOn: "Подновява се на {{date}}",
  planEndsOn: "Приключва на {{date}}",
  planChangesOn: "Променя се на {{date}}",
  planChangesToOn: "Променя се на {{plan}} на {{date}}",
  planPaymentFailed: "Плащането за подновяване не бе успешно",
  planStartsOn: "Започва на {{date}}",
  planDeferredStartAppStore:
    "Вашият план в App Store приключва на {{date}} и тогава започва този план.",
  planDeferredStartGooglePlay:
    "Вашият план в Google Play приключва на {{date}} и тогава започва този план.",
  planBilledByStripe: "Таксува се чрез Stripe",
  planBilledByAppStore: "Таксува се чрез App Store",
  planBilledByGooglePlay: "Таксува се чрез Google Play",
  planManagedOnIos: "Управлява се от iPhone или iPad",
  planManagedOnAndroid: "Управлява се от устройство с Android",
  planSheetHeading: "Изберете план",
  planRowLedgers: "Книги",
  planRowCollaborators: "Сътрудници на книга",
  planRowEntries: "Записи в книга",
  planRowLedgerSize: "Размер на книга",
  planRowAiTokens: "Токени за AI асистента на месец",
  planUnlimited: "Неограничено",
  planPricePerMonth: "{{price}} на месец",
  planPricePerYear: "{{price}} на година",
  planRenewalAppStore:
    "Плановете се подновяват автоматично на показаната цена всеки месец или всяка година, докато не ги откажете. Сумата се таксува от вашия Apple Account при потвърждаване на покупката и отново в рамките на 24 часа преди края на всеки период. За да спрете следващото подновяване, откажете абонамента поне 24 часа преди края на периода в настройките за абонаменти на вашия Apple Account.",
  planRenewalGooglePlay:
    "Плановете се подновяват автоматично на показаната цена всеки месец или всяка година, докато не ги откажете. Сумата се таксува от вашия профил в Google Play при потвърждаване на покупката и отново в началото на всеки период. Можете да откажете по всяко време в абонаментите на Google Play. Планът остава до края на платения период.",
  planTermsOfUse: "Условия за ползване",
  planPrivacyPolicy: "Политика за поверителност",
  planManageSubscription: "Управление на абонамента",
  planRequestRefund: "Заявка за възстановяване на сумата",
  planStoreActionFailed: "Магазинът не можа да бъде отворен. Опитайте отново.",
  planSubscribe: "Абониране",
  planChangeToThis: "Преминаване към този план",
  planSeePlans: "Преглед на плановете",
  planOverlapAppStore:
    "Текущият ви план остава до {{date}}, а App Store таксува днес.",
  planOverlapGooglePlay:
    "Текущият ви план остава до {{date}}, а Google Play таксува днес.",
  planPurchaseDone: "Планът ви е активен.",
  planChangeScheduled:
    "Промяната на плана е запазена. Тя влиза в сила, когато магазинът я приложи.",
  planChangeAtRenewal:
    "Промяната на плана е запазена. Тя влиза в сила при следващото подновяване.",
  planPurchaseWaiting:
    "Покупката очаква одобрение или плащане. Планът ви започва, щом магазинът я завърши.",
  planPurchaseOwnedElsewhere:
    "Тази покупка принадлежи на друг акаунт в Beancount, {{email}}. Влезте с този акаунт, за да я използвате, или пишете на support@beancount.io.",
  planPurchaseOwnedElsewhereUnnamed:
    "Тази покупка принадлежи на друг акаунт в Beancount. Влезте с този акаунт, за да я използвате, или пишете на support@beancount.io.",
  planPurchaseInvalid:
    "Покупката в магазина не можа да бъде потвърдена. Ако сте таксувани, пишете на support@beancount.io.",
  planPurchaseNotConfirmed:
    "Покупката ви още не е потвърдена. Приложението ще опита отново при следващото отваряне.",
  planPurchaseFailed: "Покупката не беше извършена. Опитайте отново.",
  planRestorePurchases: "Възстановяване на покупките",
  planRestoreNothing: "Няма абонамент за възстановяване.",
  planRestoreFailed:
    "Покупките ви не можаха да бъдат възстановени. Опитайте отново.",
  planBillingGraceAppStore:
    "App Store не успя да поднови плана ви. Той остава активен, докато плащането се опитва отново. Обновете начина на плащане, за да го запазите.",
  planBillingGraceGooglePlay:
    "Google Play не успя да поднови плана ви. Той остава активен, докато плащането се опитва отново. Обновете начина на плащане, за да го запазите.",
  planBillingHoldAppStore:
    "App Store не успя да вземе плащането ви, затова планът ви е спрян. Обновете начина на плащане, за да го възстановите.",
  planBillingHoldGooglePlay:
    "Google Play не успя да вземе плащането ви, затова планът ви е задържан. Обновете начина на плащане, за да го възстановите.",
  planPaysTwiceAppStore:
    "Плащате двойно: чрез Stripe и App Store. Можете да отмените плана в App Store оттук.",
  planPaysTwiceAppStoreOnAndroid:
    "Плащате двойно: чрез Stripe и App Store. Планът в App Store се управлява от iPhone или iPad.",
  planPaysTwiceGooglePlay:
    "Плащате двойно: чрез Stripe и Google Play. Можете да отмените плана в Google Play оттук.",
  planPaysTwiceGooglePlayOnIos:
    "Плащате двойно: чрез Stripe и Google Play. Планът в Google Play се управлява от устройство с Android.",
  planPaysTwiceStoresOnIos:
    "Плащате двойно: чрез App Store и Google Play. Можете да отмените плана в App Store оттук. Планът в Google Play се управлява от устройство с Android.",
  planPaysTwiceStoresOnAndroid:
    "Плащате двойно: чрез App Store и Google Play. Можете да отмените плана в Google Play оттук. Планът в App Store се управлява от iPhone или iPad.",
  planChangeOtherGoogleAccount:
    "Този план е закупен с друг акаунт в Google. Променете го от този акаунт в Google Play.",
  supportSettings: "Поддръжка",
  signIn: "Вход",
  sessionEndedNotice: "Сесията ви приключи. Влезте отново, за да продължите.",
  signUp: "Регистрация",
  serverSettings: "Сървър",
  serverSettingsDescription:
    "Свържете се със съвместим сървър на Beancount.io. Използвайте само сървър, на който имате доверие; той получава данните ви за вход.",
  serverUrl: "URL адрес на сървъра",
  serverUrlHelper:
    "Въведете основния URL адрес, например https://ledger.example.com/. HTTPS е задължителен извън локална разработка.",
  serverUrlEmpty: "Въведете URL адрес на сървър.",
  serverUrlInvalid: "Въведете пълен HTTP или HTTPS URL адрес.",
  serverUrlCredentials:
    "URL адресите на сървъри не могат да съдържат потребителско име или парола.",
  serverUrlQuery:
    "URL адресите на сървъри не могат да съдържат заявка или фрагмент.",
  serverUrlInsecure:
    "Използвайте HTTPS. HTTP е наличен само за localhost в разработки.",
  testConnection: "Тест на връзката",
  serverConnectionSuccess: "Свързано със съвместим сървър на Beancount.io.",
  serverConnectionTimeout: "Сървърът не отговори навреме.",
  serverConnectionUnreachable: "Неуспешно свързване със сървъра.",
  serverConnectionIncompatible:
    "Този сървър не предоставя необходимия API на Beancount.io.",
  serverConnectionOlder:
    "Този сървър е по-стар от приложението. Можете да се свържете, но някои функции може да не работят.",
  serverConnectionNotConfigured: "Този сървър все още не е настроен за вход.",
  serverConnectionMismatch:
    "Този адрес не съвпада с адреса, който сървърът съобщава. Отворете настройките на сървъра и тествайте връзката.",
  serverConnectionCanonical: "Този сървър се представя като {{url}}.",
  serverUseCanonical: "Използвай този адрес",
  serverConnectionAdvisory:
    "Все пак можете да запазите URL адреса и да влезете, когато сървърът е достъпен.",
  restoreDefaultServer: "Възстановяване на Beancount.io по подразбиране",
  backToSignIn: "Назад към входа",
  signInFailed: "Влизането не можа да бъде завършено. Опитайте отново.",
  signUpFailed:
    "Регистрацията не можа да бъде завършена. Моля, опитайте отново.",
  addTransaction: "Добавяне на транзакция",
  assets: "Активи",
  expenses: "Разходи",
  income: "Доходи",
  quickAdd: "Бързо добавяне",
  enterNewTransaction: "Въведете нова транзакция",
  multiPostingsTitle: "Нова транзакция",
  addPosting: "Добави ред",
  remainderLabel: "Остатък",
  autoLabel: "авто",
  postingAccount: "Изберете сметка",
  multiPostingsInvalidBalance: "Сборът на редовете трябва да е нула",
  multiPostingsMissingAccount: "Всеки ред се нуждае от сметка",
  multiPostingsZeroAmount: "Всеки ред се нуждае от сума, различна от нула",
  multiPostingsAmountFormat:
    "Използвайте цифри и една десетична точка, например 1234.56",
  amountAmbiguous: "Коя сума имате предвид с „{{text}}“?",
  amountRecordedAs: "Ще се запише като {{value}}",
  accountPicker: "Избор на сметка",
  accountPickerSearchPlaceholder: "Търсене на сметки",
  accountPickerRecent: "Скорошни",
  accountPickerAllTab: "Всички",
  accountPickerNoResults: "Няма съвпадащи сметки",
  accountPickerCreate: "Създай „%{name}“",
  accountPickerClosedOn: "{{name}} е закрита на {{date}}",
  accountPickerOpensOn:
    "За да използвате {{name}}, която се открива на {{date}}, променете датата.",
  accountPickerOpenLater:
    "За да използвате сметките си, които се откриват на {{date}}, променете датата.",
  accountPickerNoAccounts: "Тази книга все още няма сметки.",
  accountPickerNoBudgetAccounts:
    "Тази книга все още няма сметки за приходи или разходи.",
  accountPickerNoBudgetAccountOpen:
    "Към {{date}} няма открита сметка за приходи или разходи.",
  accountPickerBudgetOpensLater:
    "За да използвате следващата си сметка за приходи или разходи, която се открива на {{date}}, променете датата.",
  cancel: "Отказ",
  confirm: "Потвърждение",
  saving: "Запазване…",
  deleting: "Изтриване…",
  saveSuccess: "Транзакцията е запазена!",
  saveFailed: "Неуспешно запазване",
  profilePartialSave:
    "Потребителското име е запазено, но името ви не можа да се запази. Опитайте отново.",
  accounts: "Сметки",
  // Column header for the Accounts tab's account column. The balance column
  // reuses `balance`; each root row states its own valuation basis.
  account: "Сметка",
  atCost: "{{amount}} по себестойност",
  postingCost: "себестойност {{amount}}",
  postingPrice: "цена {{amount}}",
  notInTotal: "Не е включено в общата сума: {{amounts}}",
  spendingLastMonthNotInTotal: "Миналия месец, извън сбора: {{amounts}}",
  atMarket: "{{amount}} по пазарна стойност",
  atMarketValue: "По пазарна стойност",
  pricesNotUpdatedSince: {
    one: "{{count}} цена не е обновявана от {{date}}",
    other: "{{count}} цени не са обновявани от {{date}}",
  },
  atCostNoPriceCount: {
    one: "{{count}} по себестойност (без цена)",
    other: "{{count}} по себестойност (без цена)",
  },
  notInTotalCount: {
    one: "{{count}} не е в сумата",
    other: "{{count}} не са в сумата",
  },
  valuationDetailsTitle: "Активи и цени",
  valuationDetailsHint: "Показва активите зад тази сума",
  valuationNoPrice: "Без цена",
  valuationNotUpdated: "Не е обновена",
  valuationAtCostTag: "По себестойност",
  valuationNotInTotalTag: "Не е в сумата",
  valuationPriceDate: "Цена {{date}}",
  valuationLivePrice: "Цена на живо",
  updatePricesOnWeb: "Обновете цените в уеб",
  costBasisLine: "Себестойност {{cost}} · Нереализиран резултат {{gain}}",
  liabilities: "Пасиви",
  equity: "Собствен капитал",
  noDataCharts: "Бързо добавяне за показване на графики",
  notEnoughChartData: "Все още няма достатъчно данни за графика",
  chartSummary:
    "Начално салдо {{startValue}}. От {{start}} до {{end}}, крайно салдо {{endValue}}. Минимум {{low}}, максимум {{high}}.",
  chartPointValue: "{{period}}, {{value}}, {{change}} от началото",
  chartAdjustHint: "Плъзнете нагоре или надолу, за да преминете през месеците",
  chartAdjustHintAndroid:
    "Отворете менюто с действия, за да преминавате през месеците",
  done: "Готово",
  payee: "Получател",
  narration: "Описание",
  suggestions: "Предложения",
  from: "От",
  to: "До",
  date: "Дата",
  save: "Запазване",
  pleaseInput: "Моля въведете…",
  inviteFriends: "Поканете приятели",
  inviteSummary:
    "Споделете този професионален инструмент за финансово управление и помогнете на другите да изградят своето финансово бъдеще.",
  referral: "Препоръка",
  copy: "Копиране",
  copied: "Копирано",
  share: "Споделяне",
  rewardSummary: "Поканете приятели",
  rewardDetail:
    "Споделете този професионален инструмент за финансово управление и помогнете на другите да изградят своето финансово бъдеще.",
  recommend:
    "Бих искал да споделя този професионален инструмент за финансово управление, който ми помогна да организирам ефективно финансите си.",
  shareError: "Неуспешно споделяне",
  loading: "зареждане…",
  "01": "ЯНУ",
  "02": "ФЕВ",
  "03": "МАР",
  "04": "АПР",
  "05": "МАЙ",
  "06": "ЮНИ",
  "07": "ЮЛИ",
  "08": "АВГ",
  "09": "СЕП",
  "10": "ОКТ",
  "11": "НОЕ",
  "12": "ДЕК",
  // transactions screen
  transactionsWelcomeTitle: "Добре дошли във вашите транзакции! 🧾",
  transactionsWelcomeMessage: "Още не сте записали нито една транзакция.",
  transactionsWelcomeInstructions: "За да започнете:",
  transactionsWelcomeInstruction2:
    "Качете файлове beancount през уеб интерфейса",
  transactionsWelcomeInstruction3: "Импортирайте съществуващи счетоводни данни",
  transactionsWelcomeInstructionFinal:
    "Щом добавите транзакции, те ще се появят тук.",
  transactionsNoSearchResults:
    "Няма транзакции, отговарящи на търсенето или филтрите.",
  transactionsLoadError: "Транзакциите не бяха заредени",
  transactionsAccountFilterRefused:
    "Филтърът за сметка не може да се използва.",
  clearAccountFilter: "Изчисти филтъра за сметка",
  // transactions filter modal
  filters: "Филтри",
  filtersActive: "Активни: {{count}}",
  clearAccount: "Изчисти сметката",
  filterStatus: "Състояние",
  filterDateRange: "Период",
  filterDateRangeInvalid:
    "Крайната дата трябва да е на или след началната дата.",
  filterAccount: "Сметка",
  allAccounts: "Всички сметки",
  rangeCustom: "По избор",
  startDate: "От",
  endDate: "До",
  apply: "Приложи",
  reset: "Изчисти",
  // shared labels & the open-account flow
  transactions: "Транзакции", // TODO: needs native speaker review
  search: "Търсене",
  unknown: "Неизвестно",
  openAccount: "Отвори сметка",
  accountType: "Вид сметка",
  currency: "Валута",
  openDate: "Дата на откриване",
  chooseAccountType: "Изберете вид сметка",
  chooseCurrency: "Изберете валута",
  openAccountNamePlaceholder: "Bank:Checking",
  openAccountNoCurrency: "Няма валута",
  openAccountOtherCurrency: "Друга…",
  openAccountOtherCurrencyTitle: "Друга валута",
  openAccountOtherCurrencyMessage:
    "Въведете код на валута или актив, например EUR или VTI.",
  openAccountCurrencyInvalid:
    "Използвайте главни букви, цифри и ' . _ -, започващи с буква, например EUR или VTI.",
  openAccountSaving: "Открива се…",
  openAccountFailed: "Сметката не беше открита. Опитайте отново.",
  ledgerWouldBreak: "Това ще добави грешка в книгата ви: {{detail}}",
  ledgerRefusalLine: "ред {{line}}",
  ledgerRefusalNearEntry: "близо до този запис",
  ledgerRefusalUnbalanced: "редовете не са балансирани, остават {{residual}}",
  ledgerRefusalQuoteHint: 'За кавичка в текста я напишете като \\".',
  ledgerWriteOffline: "Няма връзка с мрежата. Нищо не е запазено.",
  ledgerWriteUnconfirmed:
    "Сървърът не потвърди запазването. Проверете, преди да опитате отново.",
  ledgerWriteEarlierSave:
    "Не е запазено. Този запис може вече да е в книгата ви от предишно запазване.",
  earlierSaveHint:
    "Ако намерите предишния запис, поправете го там. Ако не, запазете отново след минута или запазете този като друг запис.",
  earlierSaveCheck: "Проверка на книгата",
  earlierSaveAnother: "Запазване като друг запис",
  saveAnywayHint:
    "Ако записът е верен така, както е, можете да го запазите въпреки това.",
  saveAnyway: "Запази въпреки това",
  ledgerDeleteOffline: "Няма връзка с мрежата. Нищо не е изтрито.",
  ledgerDeleteUnconfirmed:
    "Сървърът не потвърди изтриването. Проверете, преди да опитате отново.",
  ledgerWriteRateLimited:
    "Твърде много промени наведнъж. Изчакайте малко и опитайте отново.",
  savedListUpdating: "Промяната е запазена. Списъкът още се обновява.",
  ledgerInvalidAccount: "{{value}} не е валидно име на сметка.",
  ledgerInvalidCurrency: "{{value}} не е валидна валута.",
  ledgerInvalidTag:
    "#{{value}} не може да се използва като етикет. Използвайте само буквите A–Z, цифри и - _ . /",
  ledgerInvalidLink:
    "^{{value}} не може да се използва като връзка. Използвайте само буквите A–Z, цифри и - _ . /",
  ledgerInvalidFlag: "{{value}} не може да се използва като флаг.",
  ledgerEntryOneAtATime: "Редактирайте по един запис наведнъж.",
  ledgerEntryIndent: "Отместете постингите навътре под реда с датата.",
  ledgerEntryDashedDate:
    "Запишете датата като {{date}}. Това е същата дата във вида, в който приложението я записва.",
  ledgerEntryDateIndented:
    "Датата трябва да е в началото на реда: премахнете интервала пред нея.",
  ledgerEntryNotAnEntry:
    "Опциите, плъгините и включванията не са записи. Променяйте ги в редактора на файла на книгата.",
  ledgerEntryControlCharacter:
    "Тази редакция добавя невидим управляващ символ ({{code}}). Премахнете го и запазете отново.",
  openAccountInvalidRoot: "Изберете валиден вид сметка.",
  openAccountNameRequired: "Въведете поне една част от името на сметката.",
  openAccountEmptyComponent:
    "Частите от името на сметката не може да са празни.",
  openAccountNamePreview: "Ще бъде създадена като {{account}}",
  openAccountAlreadyOpen: "{{account}} вече е отворена в тази книга.",
  openAccountClosesLater:
    "{{account}}, която се закрива на {{date}}, вече е отворена в тази книга.",
  openAccountOpensLater:
    "{{account}}, която се открива на {{date}}, вече е в тази книга.",
  openAccountClosed:
    "{{account}} е закрита на {{date}} и не може да бъде отворена отново.",
  openAccountFirstComponentStart:
    "Частта непосредствено след {{root}} трябва да започва с главна буква или цифра от 0 до 9 — „{{component}}“ не започва така. По-долна част може да започва и с буква като 食, например Expenses:Food:食物.",
  openAccountUppercaseComponent:
    "Всяка част от името на сметката трябва да започва с главна буква или цифра.",
  openAccountInvalidCharacters:
    "В имената на сметки използвайте само букви, цифри и тирета.",
  transaction: "Транзакция",
  transactionActions: "Действия за транзакцията",
  loadingMore: "Зарежда се още…",
  noMoreEntries: "Няма повече записи",
  loadMoreFailed: "Не успяхме да заредим още записи.",
  a11yTapToExpand: "Докоснете два пъти, за да разгънете",
  a11yTapToCollapse: "Докоснете два пъти, за да свиете",
  noEntries: "Няма записи",
  accountDetailUnavailable: "Тази сметка не е налична в избраната книга.",
  accountDetailUnknown: "В тази книга няма сметка с име {{account}}.",
  transactionDetailUnavailable:
    "Тази транзакция не е налична в избраната книга.",
  transactionDetailRemoved:
    "Тази транзакция е променена или премахната. Върнете се, за да видите актуалния списък.",
  entryDetailRemoved:
    "Този запис е променен или премахнат. Върнете се, за да видите актуалния списък.",
  transactionErrorOpenFile: "Отвори в редактора на файлове",
  pluginCopyNotice:
    "Този запис е създаден от плъгин от друг запис, затова не може да се редактира или изтрие тук.",
  pluginCopyOpenSource: "Отвори изходния запис",
  paddingNotice:
    "Beancount добави това изравняване за проверка на баланса, затова не може да се редактира или изтрива тук.",
  editEntry: "Редактиране на записа",
  merchantDetailUnavailable: "Този търговец не е наличен в избраната книга.",
  commitDetailUnavailable: "Тази промяна не е налична в избраната книга.",
  commitDetailGone: "Тази промяна вече не е налична.",
  fileEditorUnavailable: "Този файл не е наличен в избраната книга.",
  journalLoadError: "Неуспешно зареждане на журнала",
  // entry context (transactions screen)
  journalError: "Грешка",
  journalNoData: "Няма налични данни за контекст на запис",
  dateSectionHeaderTotal: "{{date}}, общо {{total}}",
  journalEntryContext: "Контекст на запис",
  journalBalancesBefore: "Салда преди запис",
  journalBalancesAfter: "Салда след запис",
  journalSource: "Изходен код",
  // directive types & entry filters
  open: "Откриване",
  close: "Закриване",
  balance: "Салдо",
  balanceOffBy: "Разлика {{amount}}",
  note: "Бележка",
  document: "Документ",
  pad: "Изравняване",
  price: "Цена",
  custom: "Собствена",
  event: "Събитие",
  query: "Заявка",
  commodity: "Валута или актив",
  cleared: "Потвърдени",
  pending: "Чакащи",
  entryUpcoming: "Предстоящо",
  entryForecast: "Прогноза",
  entryNotBooked: "Не е осчетоводена, не се брои",
  other: "Други",
  budget: "Бюджет",
  metadata: "Метаданни",
  accountOwnPostings: "{{name}} (собствени)",
  accountClosedOn: "Закрита · {{date}}",
  postings: "Редове",
  details: "Подробности",
  tags: "Етикети",
  links: "Връзки",
  showMarkedTransactions: "Показване на транзакциите с {{mark}}",
  // reports tab
  reports: "Справки",
  netProfit: "Нетна печалба",
  cashFlow: "Паричен поток",
  cashFlowRefunds: "Възстановявания",
  cashFlowClawbacks: "Удръжки",
  moneyFlow: "Движение на пари",
  cashFlowEmpty: "Няма паричен поток за този период",
  savings: "Спестявания",
  // feed
  latestUpdates: "Последни промени",
  // unmatched route fallback
  notFoundTitle: "Страницата не е намерена",
  notFoundBody: "Тази връзка не води доникъде в приложението.",
  notFoundGoHome: "Към началния екран",
  // home dashboard
  seeAll: "Виж всички",
  seeAllCard: "Виж всички: {{title}}",
  seeAllAccounts: "Виж всички сметки",
  netWorth: "Нетна стойност",
  noAccounts: "Няма сметки",
  reportsNoExpenses: "Няма разходи през този период",
  reportsNoIncome: "Няма приходи през този период",
  recentTransactions: "Последни транзакции",
  recentTransactionsEmpty: "Още няма транзакции",
  recentTransactionsUpcoming:
    "Досега няма нищо. Предстоящите записи са в «Транзакции».",
  recentTransactionsEmptyRange: "Няма транзакции за този период",
  spending: "Разходи",
  spendingSubtitle: "Този месец спрямо миналия",
  spendingChartSummary:
    "Разходи: миналия месец {{lastMonth}}, този месец {{thisMonth}}.",
  spendingEmpty: "Все още няма разходи",
  spendingEmptyRecent: "Няма разходи този и миналия месец",
  thisMonth: "Този месец",
  lastMonth: "Миналия месец",
  range1M: "1М",
  range3M: "3М",
  range6M: "6М",
  rangeYTD: "ОТ НАЧ.",
  range1Y: "1Г",
  rangeLastYear: "МГ",
  rangeAll: "ВСИЧКИ",
  rangeSpoken1M: "1 месец",
  rangeSpoken3M: "3 месеца",
  rangeSpoken6M: "6 месеца",
  rangeSpokenYTD: "От началото на годината",
  rangeSpoken1Y: "1 година",
  rangeSpokenLastYear: "Миналата година",
  rangeSpokenAll: "Цялото време",
  // edit / delete transaction
  editTransaction: "Редактиране на транзакция",
  deleteTransaction: "Изтрий",
  deleteTransactionTitle: "Изтриване на транзакция",
  deleteTransactionMessage:
    "Наистина ли искате да изтриете тази транзакция? Действието е необратимо.",
  deleteSuccess: "Транзакцията е изтрита",
  deleteFailed: "Транзакцията не беше изтрита",
  deleteTransactionChanged:
    "Тази транзакция е променена другаде. Върнете се и я отворете отново, за да я изтриете.",
  deleteAnywayHint:
    "Ако транзакцията трябва да бъде изтрита, можете да я изтриете въпреки това.",
  deleteAnyway: "Изтрий въпреки това",
  editSuccess: "Транзакцията е запазена",
  editFailed: "Транзакцията не беше запазена",
  editTransactionEmpty:
    "Празен запис не може да бъде запазен. За да премахнете транзакцията, използвайте „Изтриване“ в детайлите ѝ.",
  editTransactionLoadFailed: "Неуспешно зареждане на транзакцията",
  editTransactionSource:
    "Редактирайте изходния текст на beancount по-долу. Остаряла контролна сума или невалиден beancount ще бъдат отхвърлени с грешка.",
  editConflict:
    "Транзакцията е променена другаде. Презаредете и опитайте отново.",
  editEntrySuccess: "Записът е запазен",
  editEntryFailed: "Записът не беше запазен",
  editEntryEmpty:
    "Празен запис не може да бъде запазен. За да премахнете записа, изтрийте го в редактора на файла на книгата.",
  editEntryLoadFailed: "Неуспешно зареждане на записа",
  editEntryConflict:
    "Записът е променен другаде. Презаредете и опитайте отново.",
  // receipt capture
  scanReceipt: "Сканирай касова бележка",
  receiptTakePhoto: "Направи снимка",
  receiptChooseLibrary: "Избери от галерията",
  receiptFlash: "Светкавица",
  receiptFlashOff: "Изключена",
  receiptFlashOn: "Включена",
  receiptRetake: "Отново",
  receiptTryAgain: "Опитай отново",
  receiptUpload: "Качи",
  receiptOpenSettings: "Отвори настройките",
  receiptAllowCamera: "Разреши камерата",
  receiptCancel: "Отказ",
  receiptUploading: "Снимката се качва…",
  receiptUploadingProgress: "Снимката се качва… {{percent}}%",
  receiptParsing: "ИИ разчита бележката ви…",
  receiptRevealTitle: "Ето какво разчетохме",
  receiptRevealSpoken: "Разчетена разписка: {{summary}}",
  // Deliberately a proposal: nothing is written to the ledger until the user
  // saves on the next screen.
  receiptRevealHint:
    "Още нищо не е запазено — проверете подробностите на следващия екран.",
  total: "Общо",
  receiptParseFailed: "Бележката не можа да бъде разчетена. Опитайте отново.",
  receiptParseFailedCharged:
    "Бележката не можа да бъде разчетена. Този опит използва част от ИИ лимита за този месец.",
  receiptNotAvailable: "Сканирането на разписки не е настроено на този сървър.",
  receiptUploadFailed: "Качването е неуспешно. Опитайте отново.",
  receiptCameraPermission:
    "За снимка на бележката е необходим достъп до камерата. Разрешете го в Настройки.",
  receiptLibraryPermission:
    "За избор на бележка е необходим достъп до галерията. Разрешете го в Настройки.",
  receiptCameraNotReady:
    "Камерата не е готова. Опитайте отново или изберете от снимките.",
  receiptTooLarge:
    "Това изображение е твърде голямо за разчитане (над 5 MB или над 8000 пиксела по страна). Изберете по-малко.",
  receiptCurrencyFromLedger:
    "Валутата не можа да бъде разчетена от бележката. Сумите са в {{currency}}, валутата на вашата книга.",
  // notifications
  notificationsBell: "Известия",
  notificationsTitle: "Известия",
  notificationsErrorsSection: "Грешки в книгата",
  notificationsChangesSection: "Последни промени",
  notificationsShowMoreErrors: "Покажи още ({{count}})",
  notificationsLedgerHealthy: "Книгата е наред — няма грешки.",
  notificationsNoChanges: "Няма скорошни промени.",
  notificationsShowOlder: "Показване на по-стари промени",
  commitNoMessage: "(без съобщение)",
  // commit detail
  commitDetailAuthor: "Автор",
  commitDetailStats: "Статистика",
  commitDetailFiles: "Файлове",
  commitFileAdded: "Добавен",
  commitFileDeleted: "Изтрит",
  commitFileRenamedFrom: "Преименуван от {{name}}",
  commitDetailDiff: "Разлики",
  commitDetailShowMore: {
    one: "Покажи още {{count}} ред",
    other: "Покажи още {{count}} реда",
  },
  commitDetailNoDiff: "Няма налични разлики.",
  commitDetailAdditions: {
    one: "+{{count}} ред",
    other: "+{{count}} реда",
  },
  commitDetailDeletions: {
    one: "-{{count}} ред",
    other: "-{{count}} реда",
  },
  // ledger file browser
  ledgerLoadError: "Зареждането е неуспешно",
  ledgerEmpty: "Няма файлове",
  ledgerEmptyHint:
    "Създайте тук файл на книгата или дръпнете надолу за обновяване.",
  ledgerRefreshHint: "Дръпнете надолу, за да заредите тази папка отново.",
  ledgerCreateFile: "Създай файл",
  ledgerCreateFileTitle: "Нов файл на книгата",
  ledgerCreateFileMessage:
    "Въведете уникално име на файл .bean или .beancount. Без разширение се добавя .bean.",
  ledgerCreateFilePlaceholder: "investments.bean",
  ledgerCreateFileSuccess: "{{name}} е създаден",
  ledgerCreateFileSuccessIn: "{{name}} е създаден в {{ledger}}",
  ledgerCreateFileFailed: "Файлът не беше създаден",
  ledgerCreateFileInclude: "Добавяне към main.bean, за да се броят записите му",
  ledgerCreateFileIncludeFailed:
    "{{name}} е създаден, но не успя да бъде добавен към main.bean. Записите му няма да се броят, докато не бъде включен.",
  ledgerFileNameExists: "Файл с име {{name}} вече съществува",
  ledgerFolderNameExists: "Папка с име {{name}} вече съществува",
  ledgerFileNameExtension: "Използвайте име с .bean или .beancount",
  ledgerFileNamePath: "Използвайте име без \\, .. или празни имена на папки",
  ledgerFileNameGit: "Не могат да се създават файлове в .git",
  ledgerFileNamePortable:
    'Избягвайте < > : " | ? *, части, завършващи с точка или интервал, и имена като con или nul',
  ledgerDeleteFile: "Изтрий {{name}}",
  ledgerFilesFolderLabel: "{{name}}, папка",
  ledgerFilesFileLabel: "{{name}}, файл",
  ledgerFileNotText: "Не може да се отвори в приложението",
  ledgerDeleteFileTitle: "Изтриване на файл на книгата",
  ledgerDeleteFileMessage:
    'Да се изтрие ли "{{name}}"? Действието е необратимо.',
  ledgerDeleteFileConfirm: "Изтрий",
  ledgerDeleteFileIncludedMessage:
    "„{{name}}“ е включен от {{includers}}. Да се премахне включването и да се изтрие файлът? Действието не може да бъде отменено.",
  ledgerDeleteFileRemoveInclude: "Премахни включването и изтрий",
  ledgerDeleteFileSuccess: "{{name}} е изтрит",
  ledgerDeleteFileFailed: "Файлът не беше изтрит",
  ledgerDeleteFileChanged:
    "Този файл е променен другаде. Списъкът е опреснен; опитайте отново.",
  ledgerMainFileProtected: "main.bean не може да бъде изтрит",
  // ledger file editor
  ledgerEditorSave: "Запази",
  ledgerEditorSaving: "Запазва се…",
  ledgerEditorLoading: "Зарежда се…",
  ledgerEditorSaveSuccess: "Файлът е запазен",
  ledgerEditorSaveFailed: "Запазването е неуспешно",
  ledgerEditorSaveLeftErrorsTitle: "Запазено, с нова грешка в книгата",
  ledgerEditorSaveLeftErrors:
    "Файлът е запазен, но книгата ви вече има грешка, която нямаше преди: {{error}}",
  ledgerEditorViewErrors: "Виж грешките",
  ledgerEditorLoadFailed: "Файлът не беше зареден",
  ledgerEditorFileUnavailable: "Този файл вече не е в книгата.",
  ledgerEditorBackToFiles: "Назад към файловете",
  ledgerEditorUnsavedTitle: "Незапазени промени",
  ledgerEditorUnsavedMessage: "Да се отхвърлят ли промените?",
  ledgerEditorDiscardChanges: "Отхвърли",
  ledgerEditorConflictTitle: "Файлът е променен",
  ledgerEditorConflictMessage:
    "Този файл е променен отдалечено. Да запазите текста си върху него или да го копирате и да заредите новата версия?",
  ledgerEditorOverwrite: "Презапис",
  ledgerEditorCopyReload: "Копирай и презареди",
  ledgerEditorOverwriteTitle: "Да се презапишат ли отдалечените промени?",
  ledgerEditorOverwriteMessage:
    "Вашият текст замества версията, запазена другаде. Техните промени се губят.",
  ledgerEditorFileGoneTitle: "Файлът е изтрит",
  ledgerEditorFileGoneMessage:
    "Този файл е изтрит или преместен другаде и не може да бъде записан. Текстът ви все още е тук: копирайте го или го запишете като нов файл на същия път.",
  ledgerEditorRecreate: "Запиши като нов файл",
  ledgerEditorSaveFailedHint:
    "Текстът ви все още е тук. Опитайте отново след малко.",
  ledgerEditorAccessRemoved:
    "Вече нямате право да редактирате тази книга. Текстът ви все още е тук: копирайте го, за да го запазите.",
  ledgerEditorAccessUnread:
    "Не успяхме да проверим дали можете да редактирате тази книга.",
  ledgerEditorCopyFailed:
    "Текстът не можа да се копира, затова файлът не беше презареден.",
  ledgerEditorReload: "Презареди",
  ledgerEditorKeepEditing: "Продължи редактирането",
  keyboardAccessoryInsert: "Вмъкване на {{symbol}}",
  keyboardInsertDate: "Вмъкване на днешната дата",
  keyboardInsertCleared: "Вмъкване на флаг „потвърдено“",
  keyboardInsertPending: "Вмъкване на флаг „в очакване“",
  keyboardInsertQuotes: "Вмъкване на кавички",
  keyboardInsertColon: "Вмъкване на двоеточие",
  keyboardInsertTab: "Вмъкване на табулация",
  keyboardInsertMinus: "Вмъкване на минус",
  keyboardInsertTag: "Вмъкване на таг",
  keyboardInsertLink: "Вмъкване на връзка",
  keyboardAccessoryDismiss: "Скриване на клавиатурата",
  ledgerEditorErrorLine: "ред {{line}}",
  ledgerEditorJumpToLine: "Към ред {{line}}",
  ledgerEditorErrorCount: {
    one: "Грешка: {{count}}",
    other: "Грешки: {{count}}",
  },
  // budget — dated spending/income targets per account, stored as
  // `custom "budget"` directives. Copy mirrors the dashboard's page.budget.*
  // namespace so the two clients speak the same language.
  budgetActual: "Действително",
  budgetVariance: "Отклонение",
  budgetAboveTarget: "Над целта",
  budgetBelowTarget: "Под целта",
  budgetOnTarget: "На целта",
  budgetInProgress: "В ход",
  budgetHistoryCount: {
    one: "{{count}} запис",
    other: "{{count}} записа",
  },
  budgetNoBudgetsFound: "Не са намерени бюджети",
  budgetNoBudgetsFoundDescription:
    "Задайте цел за сметка за приходи или разходи, за да започнете проследяване.",
  budgetEmptyStateCta: "Добавете първия си бюджет",
  budgetPanelEmpty: "Задайте цел за приходи или разходи",
  budgetPanelEmptyGuest: "Влезте, за да зададете цели за разходите",
  budgetPanelEmptyReader: "Този регистър няма бюджети",
  budgetNoBudgetsFoundReader: "В този регистър не са зададени цели за разходи.",
  ledgerEmptyHintReader: "Дръпнете надолу за опресняване.",
  budgetPanelRowValue:
    "{{actual}} от {{budget}}, използвани {{percent}}%, {{status}}",
  budgetPanelRowValueIncome:
    "{{actual}} от целта {{budget}}, постигнати {{percent}}%, {{status}}",
  budgetPanelRowValueNoBudget: "{{actual}} от {{budget}}, {{status}}",
  budgetPercentUsed: "Използвани {{percent}}%",
  budgetPercentReached: "Постигнати {{percent}}%",
  budgetStartsOn: "Започва на {{date}}",
  budgetLoadFailed: "Неуспешно зареждане на бюджетите",
  budgetIntervalDaily: "Дневно",
  budgetIntervalWeekly: "Седмично",
  budgetIntervalMonthly: "Месечно",
  budgetIntervalQuarterly: "Тримесечно",
  budgetIntervalYearly: "Годишно",
  budgetIntervalFiscalYear: "По финансови години",
  budgetIntervalFiscalQuarter: "По финансови тримесечия",
  budgetIntervalAdjDaily: "дневният",
  budgetIntervalAdjWeekly: "седмичният",
  budgetIntervalAdjMonthly: "месечният",
  budgetIntervalAdjQuarterly: "тримесечният",
  budgetIntervalAdjYearly: "годишният",
  budgetIntervalAdjFiscalYear: "фискалният годишен",
  budgetIntervalAdjFiscalQuarter: "фискалният тримесечен",
  // add / update budget
  budgetAdd: "Добавяне на бюджет",
  budgetUpdate: "Актуализиране на бюджета",
  budgetAccountPlaceholder: "Expenses:Groceries",
  budgetAccountNotSelected: "Не е избрана сметка",
  budgetReplacesCurrent: "Заменя текущия бюджет на тази сметка.",
  budgetAccountsOnly: "Бюджетите важат само за сметки за приходи и разходи.",
  budgetAccountHelp:
    "Бюджетът важи за една сметка. По-нов запис за същата сметка и валута влиза в сила на своята дата.",
  budgetInterval: "Интервал",
  budgetIntervalNotWritable:
    "Приложението не може да запази бюджет по финансови години или тримесечия. Изберете друг интервал, за да обновите този бюджет.",
  budgetCurrencyNotAllowed:
    "{{name}} е открита само за {{currencies}}, затова книгата ще откаже {{currency}}.",
  budgetSelectInterval: "Изберете интервал",
  budgetAmount: "Сума",
  budgetAmountInvalid: "Въведете число, например 500 или 49.99.",
  budgetSaveFailed: "Неуспешно записване на бюджета",
  // delete
  budgetDelete: "Изтриване",
  budgetUpdateNamed: "Актуализиране на бюджета за {{account}}, {{currency}}",
  budgetDeleteNamed: "Изтриване на бюджетния запис от {{date}}, {{amount}}",
  budgetDeleteTitle: "Изтриване на бюджет",
  budgetDeleteMessage:
    "Да се изтрие ли {{interval}} бюджет от {{amount}} за {{account}}, в сила от {{date}}? Това премахва един запис и не може да бъде отменено.",
  budgetDeleteFailed: "Неуспешно изтриване на бюджета",
  budgetDeleteChanged:
    "Този бюджетен запис е променен другаде. Историята е опреснена; опитайте отново.",

  // The month's AI allowance is spent (receipt capture)
  agentQuotaBody:
    "Изчерпа ИИ лимита за този месец. Той се възстановява следващия месец.",

  createLedgerTitle: "Нова книга",
  createLedgerSubmit: "Създай",
  createLedgerName: "Име",
  createLedgerNamePlaceholder: "my-book",
  createLedgerNameRequired: "Въведете име на книгата.",
  createLedgerNameMaxLength: "Името трябва да е до 100 знака.",
  createLedgerDescriptionMaxLength:
    "Описанието може да е най-много 2048 знака.",
  createLedgerNameInvalid:
    "Използвайте поне една латинска буква (A–Z) или цифра (0–9): името става част от уеб адреса на книгата.",
  createLedgerNameConflict: "Вече съществува книга с това име.",
  createLedgerNameReserved:
    "Това име е принадлежало на преименувана книга и все още пренасочва към нея. Изберете друго име.",
  createLedgerCreated: "{{name}} е създаден",
  createLedgerSlugPreview: "Ще бъде създадена като {{slug}}",
  createLedgerDescription: "Описание",
  createLedgerDescriptionPlaceholder: "По избор",
  createLedgerPrivate: "Частна",
  createLedgerTemplate: "Шаблон",
  createLedgerTemplateStarter: "Начална",
  createLedgerTemplateStarterHint: "Празна книга със стандартен сметкоплан.",
  createLedgerTemplateSample: "Примерна",
  createLedgerTemplateSampleHint:
    "Примерни транзакции, за да разгледате приложението.",
  createLedgerCurrency: "Валута",
  createLedgerCurrencyHint:
    "Валутата, в която се отчитат книгите. Сметките могат да съдържат и други валути.",
  createLedgerCurrencyInvalid: "Изберете код на валута като USD или EUR.",
  createLedgerCurrencyUnsupported:
    "Този сървър все още не може да задава валута. Изберете USD или обновете сървъра.",
  ledgerOwnerLimitReached:
    "Тази книга достигна лимита на собственика от {{limit}} записа. Само собственикът може да го увеличи.",
  ledgerOwnLimitReached:
    "Тази книга достигна лимита на вашия план от {{limit}} записа.",
  ledgerOwnerSizeLimitReached:
    "Тази промяна ще увеличи книгата до {{size}}, над лимита за размер на собственика от {{limit}}. Изтриването на файлове или записи освобождава място. Само собственикът може да увеличи лимита.",
  ledgerOwnSizeLimitReached:
    "Тази промяна ще увеличи книгата до {{size}}, над лимита за размер на вашия план от {{limit}}. Изтриването на файлове или записи освобождава място.",
  createLedgerPlanLimit:
    "Достигнахте лимита на книгите за вашия план {{plan}} ({{limit}}).",
  createLedgerTierLimit:
    "Достигнат е лимитът за книги. Не може да се създаде друга книга.",
  createLedgerGenericError:
    "Книгата не можа да бъде създадена. Опитайте отново.",
  createLedgerUnconfirmed:
    "Сървърът не потвърди новата книга. Докоснете отново „Създай“; тя няма да бъде създадена два пъти.",
  createLedgerDrawerRow: "Нова книга",
  createLedgerEmptyTitle: "Все още няма книги",
  createLedgerEmptyBody: "Създайте книга или открийте публични примери.",
  createLedgerEmptyCreate: "Създай",
  createLedgerEmptyDiscover: "Открий",
  ledgerGuardTitle: "Няма избрана книга",
  ledgerGuardMessage: "Създайте книга или открийте такава, за да продължите.",
  removePosting: "Премахни запис",
  toggleAmountSign: "Превключи знака на сумата",
  postingSignToggle: "Знак за {{account}}",
  signPlus: "Плюс",
  signMinus: "Минус",
  incomeExpenseChartSummary: {
    one: "Приходи и разходи за {{count}} месец. Приходи {{income}}, разходи {{expense}}, нето {{net}}.",
    other:
      "Приходи и разходи за {{count}} месеца. Приходи {{income}}, разходи {{expense}}, нето {{net}}.",
  },
  cashFlowChartSummary:
    "Паричен поток от приходи към разходи. Приходи {{income}}, разходи {{expenses}}.",
  cashFlowChartSummaryWithSavings:
    "Паричен поток от приходи към разходи. Приходи {{income}}, разходи {{expenses}}, спестявания {{savings}}.",
  cashFlowChartSummaryWithShortfall:
    "Паричен поток от приходи към разходи. Приходи {{income}}, разходи {{expenses}}, от спестявания {{shortfall}}.",
  sankeyIncomeNodeLabel: "{{name}} (приходи)",
  sankeyExpensesNodeLabel: "{{name}} (разходи)",
  ledgerNavigateUp: "Нагоре една папка",
  ledgerNavigateUpTo: "Нагоре към {{folder}}",
  openLedgerDrawer: "Отвори менюто",
  back: "Назад",
  postingAmountLabel: "Сума за {{account}}",
  postingNumber: "Ред {{number}}",
  postingAmountHint:
    "Въведете сумата. Използвайте бутона за знак, за да смените между положителна и отрицателна.",
  expandAccount: "Разгъни {{account}}",
  collapseAccount: "Сгъни {{account}}",
  breakdownRowShareSpending: "{{amount}}, {{percent}}% от разходите",
  breakdownRowShareEarnings: "{{amount}}, {{percent}}% от доходите",
  budgetChartSummary: {
    one: "Бюджет спрямо действителни за {{span}}. Действителни {{actual}} от бюджет {{budget}} за {{count}} период, {{missed}}.",
    other:
      "Бюджет спрямо действителни за {{span}}. Действителни {{actual}} от бюджет {{budget}} за {{count}} периода, {{missed}}.",
  },
  budgetSummaryOverTarget: "{{count}} над целта",
  budgetSummaryBelowTarget: "{{count}} под целта",
  feedSourceLedger: "Счетоводна книга",
  feedSourceBlog: "Блог",
  feedSourceRelease: "Издание",
  reportsThroughLatestMonth:
    "Показано до {{month}}, последния месец със записи.",
  merchantTotalAtRates: "{{amount}} по записаните курсове",
  merchantScheduledTotal: "{{amount}} планирано",
  merchantTotalAsPaid: "{{amount}} както е платено",
  feedCommittedTo: "Промяна в {{ledger}}",
  feedCreatedLedger: "Създадена книга {{ledger}}",
  feedPushCommits: {
    one: "{{count}} промяна",
    other: "{{count}} промени",
  },
  profile: "Профил",
  signedInAs: "Влезли сте като {{name}}, {{email}}",
  openSettings: "Отваря настройките",
  profileFirstName: "Име",
  profileLastName: "Фамилия",
  profileUsername: "Потребителско име",
  profileUsernameHint:
    "Уеб адресите на книгите ви започват с потребителското ви име, затова промяната му променя и тях.",
  profileUsernameRequired: "Въведете потребителско име",
  profileNameTooLong: "Най-много 100 знака.",
  profileUsernameRule:
    "Използвайте 1–20 знака: малки букви a–z и цифри 0–9, с по една долна черта само между тях.",
  profileUsernameReserved: "Това потребителско име е запазено. Изберете друго.",
  profileUsernameTaken: "Това потребителско име вече е заето",
  profileEmail: "Имейл",
  profileEmailReadOnly: "Имейлът не може да се променя тук",
  profileNotSet: "Не е зададено",
  profilePhotoFromGravatar: "Снимка от Gravatar",
  profileAddGravatar: "Добавете снимка в Gravatar",
  profileUpdated: "Профилът е обновен",
  multiplePostings: "Няколко реда",
};
