export interface TranslationEntry {
  message: string;
  description: string;
}

const bgCommon: Record<string, TranslationEntry> = {
  "common.filteredTransactions_one": {
    message: "{shown} от {count} транзакция",
    description:
      "Polite filter feedback in Smart Import and Bank Sync. The noun agrees with the total {count}. The number of matches is {shown}.",
  },
  "common.filteredTransactions_other": {
    message: "{shown} от {count} транзакции",
    description:
      "Polite filter feedback in Smart Import and Bank Sync. The noun agrees with the total {count}. The number of matches is {shown}.",
  },
  "common.moreItemsLoaded_one": {
    message: "Зареден е още {count} елемент",
    description: "Polite feedback with the number of newly loaded list items",
  },
  "common.moreItemsLoaded_other": {
    message: "Заредени са още {count} елемента",
    description: "Polite feedback with the number of newly loaded list items",
  },
  "common.noMoreResults": {
    message: "Няма повече резултати",
    description: "Visible end-of-list feedback after all results have loaded",
  },
  "common.showingResultsRange": {
    message: "Показани {first}–{last} от {total}",
    description: "Current pagination range and total result count",
  },

  "common.writeAccess.signIn": {
    message: "Вход",
    description: "Link to sign in from a write-only page",
  },
  "common.accountColumn": {
    message: "Сметка",
    description: "Table column header for account names",
  },
  "common.actions": {
    message: "Действия",
    description: "Table header for actions column",
  },
  "common.back": {
    message: "Назад",
    description: "Button label to go back to previous page",
  },
  "common.bankAlsoConnected": {
    message:
      "{institution} е свързана и с {ledgers}. Връзката може да спре и там и тогава да е нужно ново влизане. Там нищо не се изтрива.",
    description:
      "Follows the question before a bank is disconnected or a ledger is deleted, which ends the user's connection to that bank. The same user has connected the same bank to other ledgers, and some banks then end those connections too; it is not known whether this one does - interpolation: {institution} is the bank's name, {ledgers} a list of one or more ledger names",
  },
  "common.beancountLogo": {
    message: "Лого на Beancount",
    description: "Alt text for Beancount logo",
  },
  "common.cancel": {
    message: "Отказ",
    description: "Button label to cancel action",
  },
  "common.clearInput": {
    message: "Изчистване",
    description: "Aria label for clear input button",
  },
  "common.closeDialog": {
    message: "Затваряне",
    description: "Screen reader label for close dialog button",
  },
  "common.closeMessage": {
    message: "Затвори съобщението",
    description:
      "Screen reader label for the button that closes a toast message",
  },
  "common.collaboratorsLimit": {
    message: "Лимит на сътрудници",
    description: "Title for collaborator limit information",
  },
  "common.collaboratorsLimitReached": {
    message: "Лимитът на сътрудници е достигнат",
    description: "Title when collaborator limit is reached",
  },
  "common.collaboratorsUsage_one": {
    message: "{used} от {max} сътрудник",
    description: "Collaborator quota usage, pluralized by the limit",
  },
  "common.collaboratorsUsage_other": {
    message: "{used} от {max} сътрудници",
    description: "Collaborator quota usage, pluralized by the limit",
  },
  "common.copied": {
    message: "Копирано",
    description: "Status message indicating content was copied",
  },
  "common.copy": {
    message: "Копиране",
    description: "Button label to copy content",
  },
  "common.delete": {
    message: "Изтриване",
    description: "Button label to delete item",
  },
  "common.directives": {
    message: "директиви",
    description:
      "Unit label for beancount directive count (e.g. '842 / 1000 directives')",
  },
  "common.directivesLimitApproaching": {
    message: "Наближавате лимита на безплатния план",
    description:
      "Secondary text shown when a ledger's directive usage is between 90% and 100% of the free-tier limit",
  },
  "common.directivesLimitReached": {
    message: "Достигнат е лимитът на безплатния план",
    description:
      "Secondary text shown when a ledger's directive usage is at or over the free-tier limit",
  },
  "common.edit": {
    message: "Редактиране",
    description: "Button label to edit item",
  },
  "common.editorFailedToLoad": {
    message:
      "Редакторът не можа да се зареди. Презаредете страницата, за да опитате отново.",
    description:
      "Message shown when editor initialization fails, with page reload as recovery",
  },
  "common.errorDescription": {
    message:
      "Срещнахме неочаквана грешка. Моля, опитайте отново или се върнете на предишната страница.",
    description: "Error page description",
  },
  "common.errorDetails": {
    message: "Детайли за грешката",
    description: "Label for expandable error details section",
  },
  "common.errorOccurred": {
    message: "Възникна грешка",
    description: "Generic error message for error pages",
  },
  "common.errorTitle": {
    message: "Нещо се обърка",
    description: "Error page title",
  },
  "common.failedToLoadData": {
    message: "Неуспешно зареждане на данни",
    description: "Error title when data fails to load",
  },
  "common.failedToLoadLedger": {
    message: "Неуспешно зареждане на книгата",
    description: "Error title when ledger fails to load",
  },
  "common.goBack": {
    message: "Назад",
    description: "Button text to go back to previous page",
  },
  "common.goHome": {
    message: "Към начало",
    description: "Button text to return to home page",
  },
  "common.goToNextPage": {
    message: "Към следващата страница",
    description: "Aria label for next page button",
  },
  "common.goToPreviousPage": {
    message: "Към предишната страница",
    description: "Aria label for previous page button",
  },
  "common.import": {
    message: "Импорт",
    description: "Label for import dropdown button",
  },
  "common.manualImport": {
    message: "Добавяне на запис",
    description: "Label for add entry menu item (opens new entry dialog)",
  },
  "common.manualImportDesc": {
    message: "Транзакция, баланс или бележка",
    description: "Description for add entry menu item",
  },
  "common.smartImport": {
    message: "Умен импорт",
    description: "Label for smart import menu item (navigates to import page)",
  },
  "common.smartImportDesc": {
    message: "Банкови извлечения, CSV, PDF или сканирания",
    description: "Description for smart import menu item",
  },
  "common.linkImport": {
    message: "Свържи банка",
    description:
      "Label for link account menu item (navigates to Plaid bank linking page)",
  },
  "common.linkImportDesc": {
    message: "Автоматично синхронизиране на транзакции",
    description:
      "Description for link account menu item, emphasizing automatic sync via Plaid vs. manual/file import",
  },
  "common.uploadReceipt": {
    message: "Качи разписка",
    description:
      "Label for upload receipt menu item (navigates to receipt page)",
  },
  "common.uploadReceiptDesc": {
    message: "Сканирайте разписка с ИИ",
    description: "Description for upload receipt menu item",
  },
  "common.invalidParameters": {
    message: "Невалидни URL параметри",
    description: "Title for validation error page",
  },
  "common.invalidParametersDescription": {
    message:
      "Предоставените URL параметри не са валидни. Моля, проверете връзката и опитайте отново.",
    description: "Description for validation error page",
  },
  "common.ledgerNavigation": {
    message: "Книга",
    description: "Accessible name for the ledger sidebar navigation landmark",
  },
  "common.ledgerSettings": {
    message: "Настройки на книга",
    description:
      "Navigation label for ledger-specific settings page in sidebar",
  },
  "common.ledgersLimit": {
    message: "Лимит на регистри",
    description: "Title for ledger limit information",
  },
  "common.ledgersLimitReached": {
    message: "Лимитът на регистри е достигнат",
    description: "Title when ledger limit is reached",
  },
  "common.ledgersUsage_one": {
    message: "{used} от {max} регистър",
    description: "Ledger quota usage, pluralized by the limit",
  },
  "common.ledgersUsage_other": {
    message: "{used} от {max} регистъра",
    description: "Ledger quota usage, pluralized by the limit",
  },
  "common.loading": {
    message: "зареждане...",
    description: "Loading state message",
  },
  "common.loadingData": {
    message: "Зареждане на данни...",
    description: "Generic loading state message",
  },
  "common.morePages": {
    message: "Още страници",
    description: "Screen reader label for pagination ellipsis",
  },
  "common.nearLimit": {
    message: "близо до лимита",
    description: "Indicator that user is close to their limit",
  },
  "common.networkConnectionFailed": {
    message: "Грешка при мрежова връзка",
    description: "Error title when network connection fails",
  },
  "common.networkErrorDescription": {
    message:
      "Не може да се свърже със сървъра. Моля, проверете интернет връзката си и опитайте отново.",
    description: "Detailed description of network error",
  },
  "common.next": {
    message: "Напред",
    description: "Button label to proceed to next step",
  },
  "common.nextPage": {
    message: "Следваща",
    description: "Text label for next page button",
  },
  "common.noDataFound": {
    message: "Няма намерени данни.",
    description: "Message when no data is available",
  },
  "common.notifications": {
    message: "Известия",
    description:
      "Accessible name of the region every toast notification appears in; its keyboard shortcut (alt+T) is appended after it",
  },
  "common.noResultsFound": {
    message: "Няма намерени резултати.",
    description: "Message when search returns no results",
  },
  "common.otherColumn": {
    message: "Други",
    description: "Table column header for other currencies/amounts",
  },
  "common.authorizationLinkInvalid": {
    message: "Непълна връзка за вход",
    description:
      "Title of the 404 page for a malformed or expired OAuth authorization link",
  },
  "common.authorizationLinkInvalidDescription": {
    message:
      "Тази връзка за упълномощаване е непълна или е изтекла. Започнете отново от приложението или услугата, която ви изпрати тук.",
    description:
      "Explanation on the 404 page for a malformed or expired OAuth authorization link",
  },
  "common.attachmentUnavailable": {
    message: "Прикаченият файл не е наличен",
    description:
      "Title of the 404 page for a ledger attachment link that is missing or not accessible",
  },
  "common.attachmentUnavailableDescription": {
    message:
      "Този файл не е в книгата или нямате достъп до него. Отворете книгата, за да намерите текущите ѝ прикачени файлове.",
    description:
      "Explanation on the 404 page for a ledger attachment link that is missing or not accessible",
  },
  "common.pageNotFound": {
    message: "Страницата не е намерена",
    description: "Title for 404 page",
  },
  "common.pageNotFoundDescription": {
    message:
      "Страницата, която търсите, не съществува или е била преместена на друго място.",
    description: "Description for 404 page",
  },
  "common.paginationNav": {
    message: "страниране",
    description: "Aria label for pagination navigation",
  },
  "common.previous": {
    message: "Предишна",
    description: "Text label for previous page button",
  },
  "common.relatedPages": {
    message: "Свързани страници",
    description: "Aria label for related pages navigation",
  },
  "common.save": {
    message: "Запазване",
    description: "Button label to save changes",
  },
  "common.saving": {
    message: "Запазване...",
    description: "Saving state message",
  },
  "common.seeAlso": {
    message: "Свързани страници",
    description: "Heading for related pages navigation section",
  },
  "common.selectAView": {
    message: "Изберете изглед",
    description: "Placeholder for responsive tab trigger",
  },
  "common.dashboardNavigation": {
    message: "Табло",
    description:
      "Accessible name for the dashboard sidebar navigation landmark",
  },
  "common.dateInputFormat": {
    message: "Въведете дата като {pattern} или {iso}",
    description:
      "Tooltip on date inputs naming the accepted formats. {pattern} is the active language's date order and {iso} is the ISO fallback.",
  },
  "common.selectDate": {
    message: "Изберете дата",
    description: "Screen reader label for date picker button",
  },
  "common.userMenu": {
    message: "Потребителско меню",
    description: "Accessible name for the user account menu trigger",
  },
  "common.settings": {
    message: "Настройки",
    description: "Navigation label for settings page",
  },
  "common.sidebar": {
    message: "Странична лента",
    description: "Title for sidebar",
  },
  "common.sidebarDescription": {
    message: "Показва мобилната странична лента.",
    description: "Description of mobile sidebar for screen readers",
  },
  "common.skipToContent": {
    message: "Към основното съдържание",
    description:
      "Skip link that moves keyboard focus past the primary sidebar into the main content region",
  },
  "common.stars": {
    message: "Звезди",
    description: "Navigation label for starred ledgers page",
  },
  "common.status": {
    message: "Състояние",
    description: "Table column header for status",
  },
  "common.toggleAccountChildren": {
    message: "Превключване на дъщерните елементи на {account}",
    description:
      "Accessible name for statement hierarchy expand/collapse buttons",
  },
  "common.toggleSidebar": {
    message: "Превключване на страничната лента",
    description: "Tooltip for toggle sidebar button",
  },
  "common.tryAgain": {
    message: "Опитай отново",
    description: "Button to retry failed action",
  },
  "common.unexpectedError": {
    message: "Възникна неочаквана грешка при зареждане на книгата.",
    description: "Generic unexpected error message",
  },
  "common.unknown": {
    message: "Неизвестно",
    description: "Placeholder for unknown or missing values",
  },
  "common.updating": {
    message: "актуализиране...",
    description: "Updating state message",
  },
  "common.upgradeToPro": {
    message: "Надстройте до Pro",
    description:
      "Short CTA button shown in the sidebar directive-usage indicator once a ledger is approaching or over its free-tier directive limit",
  },
  "common.billedTwiceAppStore": {
    message:
      "Плащате двойно: чрез Stripe и App Store. Отменете едното в „Плащания“ или на вашия iPhone или iPad.",
    description:
      "Banner: an account billed by Stripe and the App Store at once",
  },
  "common.billedTwiceGooglePlay": {
    message:
      "Плащате двойно: чрез Stripe и Google Play. Отменете едното в „Плащания“ или в Google Play.",
    description: "Banner: an account billed by Stripe and Google Play at once",
  },
  "common.billedTwiceByStores": {
    message:
      "Плащате двойно: два абонамента в магазини се подновяват. Отменете единия там, където сте го купили.",
    description: "Banner: an account with two store subscriptions renewing",
  },
  "common.googlePlayPaymentProblem": {
    message:
      "Google Play не успя да ви таксува за този план. Обновете начина на плащане, за да го запазите.",
    description: "Banner: Google Play could not collect a renewal",
  },
  "common.upgradeInIosApp": {
    message: "Надградете в приложението за iOS",
    description: "Where an App Store subscriber upgrades",
  },
  "common.upgradeInAndroidApp": {
    message: "Надградете в приложението за Android",
    description: "Where a Google Play subscriber upgrades",
  },
  "common.ownerCanRaiseLimit": {
    message: "Само собственикът на тази книга може да увеличи този лимит.",
    description: "A collaborator at a limit only the ledger owner can raise",
  },
  "common.ledgerSize": {
    message: "Размер на книгата",
    description:
      "Label in the sidebar usage card: the space the open ledger's files take, attached documents included",
  },
  "common.ledgerSizeUsage": {
    message: "{used} от {limit}",
    description:
      "The open ledger's size against the limit its owner's plan sets, in the sidebar usage card, e.g. '12.3 MB of 100 MB'. {used} and {limit} are sizes already written with their units",
  },
  "common.ledgerSizeLimitApproaching": {
    message: "Наближавате лимита за размер на тази книга",
    description:
      "The ledger owner, in the sidebar usage card, when the ledger's size is between 90% and 100% of the plan's size limit",
  },
  "common.ledgerSizeLimitReached": {
    message:
      "Тази книга достигна лимита си за размер. Изтриването на файлове или записи освобождава място.",
    description:
      "The ledger owner, in the sidebar usage card, when the ledger's size has reached the plan's size limit",
  },
  "common.upgradeForSpace": {
    message: "Надстройте за повече място",
    description:
      "Short button in the sidebar usage card that opens Billing on the next plan, whose ledgers may be larger",
  },
  "common.ownerLedgerSizeLimit": {
    message:
      "Тази книга е близо до лимита за размер на собственика ({limit}). Изтриването на файлове или записи освобождава място; само собственикът може да увеличи лимита.",
    description:
      "A collaborator, in the sidebar usage card, when the ledger is at 90% or more of the size limit its owner's plan sets. {limit} is a size such as '100 MB'",
  },
  "common.upgradeToUnlock": {
    message: "Надградете, за да отключите",
    description: "Button text to upgrade subscription",
  },
  "common.userEmailFallback": {
    message: "потребител@example.com",
    description: "Fallback email when user email is not available",
  },
  "common.userFallback": {
    message: "Потребител",
    description: "Fallback username when user data is not available",
  },
  "common.download": {
    message: "Изтегляне",
    description: "Auto-generated from code usage",
  },
  "common.downloadFailed": {
    message: "Файлът не можа да бъде изтеглен. Моля, опитайте отново.",
    description:
      "Error shown when the browser could not generate a file download",
  },
  "common.moreActions": {
    message: "Още действия",
    description: "Label for dropdown menu with additional actions",
  },
  "common.learnMore": {
    message: "Научете повече",
    description: "Link text to learn more about a topic",
  },
  "common.pageDescription.account": {
    message:
      "Преглед на подробна информация за сметка за {ledgerName}. Анализирайте транзакции, салда и история на сметката.",
    description: "Description for account page",
  },
  "common.pageDescription.ask": {
    message:
      "Проверявайте салда и транзакции или прикачвайте касови бележки и извлечения (PDF, CSV, изображения), за да актуализирате {ledgerName}.",
    description: "Description for AI ask page",
  },
  "common.pageDescription.balanceSheet": {
    message:
      "Преглед на баланса за {ledgerName}. Анализирайте активи, пасиви и капитал за всеки момент.",
    description: "Description for balance sheet page",
  },
  "common.pageDescription.cashFlow": {
    message:
      "Прегледайте отчета за паричния поток за {ledgerName}. Проследявайте оперативни, инвестиционни и финансови парични движения във времето.",
    description: "Description for cash flow page",
  },
  "common.pageDescription.commodities": {
    message:
      "Вижте валутните двойки, записани в {ledgerName}, и историята на обменния курс за всяка от тях.",
    description: "Description for commodities page",
  },
  "common.pageDescription.documents": {
    message:
      "Преглеждайте документи, прикачени към транзакции в {ledgerName}. Прегледайте квитанции, фактури и подкрепяща документация.",
    description: "Description for documents page",
  },
  "common.pageDescription.errors": {
    message:
      "Преглед на грешки при парсване и валидация в {ledgerName}. Поправете проблеми, за да осигурите точни финансови отчети.",
    description: "Description for errors page",
  },
  "common.pageDescription.events": {
    message:
      "Преглеждайте директивите за събития, записани в {ledgerName}. Всеки запис има дата, тип и описание — например смяна на местоположение или работодател.",
    description: "Description for events page",
  },
  "common.pageDescription.holdings": {
    message:
      "Анализирайте текущите си притежания и портфолио в {ledgerName}. Преглеждайте разпределение на активи, пазарни стойности и нереализирани печалби.",
    description: "Description for holdings page",
  },
  "common.pageDescription.import": {
    message:
      "Добавете транзакции към {ledgerName} от банкови извлечения или разписки. Поддържа CSV, PDF, OFX и изображения до 10 MB.",
    description: "Description for import page",
  },
  "common.pageDescription.incomeStatement": {
    message:
      "Преглед на приходи и разходи за {ledgerName}. Проследявайте приходи, разходи и рентабилност във времето.",
    description: "Description for income statement page",
  },
  "common.pageDescription.overview": {
    message:
      "Финансово табло за {ledgerName}. Преглед на салда по сметки, тенденции в нетната стойност и обобщения на приходи/разходи.",
    description: "Description for overview page",
  },
  "common.pageDescription.query": {
    message:
      "Изпълнявайте BQL (Beancount Query Language) заявки към {ledgerName}. Филтрирайте и анализирайте финансовите си данни със SQL-подобен синтаксис.",
    description: "Description for query page",
  },
  "common.pageDescription.settings": {
    message:
      "Конфигурирайте настройки за {ledgerName}. Управлявайте името, описанието, видимостта и сътрудниците на книгата.",
    description: "Description for settings page",
  },
  "common.pageDescription.statistics": {
    message:
      "Преглед на статистиката на книгата за {ledgerName}. Анализирайте брой транзакции, използване на сметки и метрики за качество на данните.",
    description: "Description for statistics page",
  },
  "common.pageDescription.trialBalance": {
    message:
      "Преглед на оборотната ведомост за {ledgerName}. Проверете дебити и кредити във всички сметки.",
    description: "Description for trial balance page",
  },
  "common.postings": {
    message: "Проводки",
    description: "Auto-generated from code usage",
  },
  "common.relatedLinks.balanceSheet": {
    message: "Баланс",
    description: "Link label for balance sheet page",
  },
  "common.relatedLinks.cashFlow": {
    message: "Паричен поток",
    description: "Link label for cash flow page",
  },
  "common.relatedLinks.commodities": {
    message: "Стоки",
    description: "Link label for commodities page",
  },
  "common.relatedLinks.documents": {
    message: "Документи",
    description: "Link label for documents page",
  },
  "common.relatedLinks.errors": {
    message: "Грешки",
    description: "Link label for errors page",
  },
  "common.relatedLinks.events": {
    message: "Събития",
    description: "Link label for events page",
  },
  "common.relatedLinks.files": {
    message: "Файлове",
    description: "Link label for files page",
  },
  "common.relatedLinks.holdings": {
    message: "Притежания",
    description: "Link label for holdings page",
  },
  "common.relatedLinks.import": {
    message: "Импортиране",
    description: "Link label for import page",
  },
  "common.relatedLinks.incomeStatement": {
    message: "Отчет за доходите",
    description: "Link label for income statement page",
  },
  "common.relatedLinks.journal": {
    message: "Журнал",
    description: "Link label for journal page",
  },
  "common.relatedLinks.overview": {
    message: "Преглед",
    description: "Link label for overview page",
  },
  "common.relatedLinks.query": {
    message: "Заявка",
    description: "Link label for query page",
  },
  "common.relatedLinks.statistics": {
    message: "Статистика",
    description: "Link label for statistics page",
  },
  "common.relatedLinks.trialBalance": {
    message: "Оборотна ведомост",
    description: "Link label for trial balance page",
  },
  "common.relatedLinks.versionHistory": {
    message: "История на версиите",
    description: "Link label for version history page",
  },
  "common.results": {
    message: "Резултати",
    description: "Auto-generated from code usage",
  },
  "common.success": {
    message: "Успех",
    description: "Auto-generated from code usage",
  },
  "common.assets": {
    message: "Активи",
    description: "Assets category in accounting",
  },
  "component.conversionSelect.atCost": {
    message: "По цена",
    description: "Conversion option for cost-based display",
  },
  "component.conversionSelect.atMarketValue": {
    message: "По пазарна стойност",
    description: "Conversion option for market value display",
  },
  "common.reports": {
    message: "Отчети",
    description: "Navigation group label for financial reports",
  },
  "common.advanced": {
    message: "Разширени",
    description: "Navigation group label for advanced ledger tools",
  },
  "common.helpAndSupport": {
    message: "Помощ и поддръжка",
    description: "Accessible label for the help and support menu",
  },
  "common.helpCenter": {
    message: "Център за помощ",
    description: "Menu item linking to product documentation",
  },
  "common.helpCenterDescription": {
    message: "Разгледайте ръководства и документация",
    description: "Description for the help center menu item",
  },
  "common.communitySupport": {
    message: "Поддръжка от общността",
    description: "Menu item linking to the community support channel",
  },
  "common.communitySupportDescription": {
    message: "Попитайте общността в Telegram",
    description: "Description for the community support menu item",
  },
  "common.requestFeature": {
    message: "Предложете функция",
    description: "Menu item linking to the feature request page on GitHub",
  },
  "common.requestFeatureDescription": {
    message: "Споделете идеи или докладвайте за грешки в GitHub",
    description: "Description for the request a feature menu item",
  },
  "common.balanceSheet": {
    message: "Баланс",
    description: "Navigation label for balance sheet financial report",
  },
  "component.searchControls.filters": {
    message: "Филтри",
    description: "Button that opens reporting filters on narrow layouts",
  },
  "component.searchControls.done": {
    message: "Готово",
    description:
      "Button at the foot of the phone filter sheet: filters apply as they are chosen, so this returns to the results",
  },
  "component.searchControls.filtersTitle": {
    message: "Филтри",
    description: "Title of the narrow reporting filters sheet",
  },
  "component.searchControls.filtersDescription": {
    message: "Променете периода, сметката или payee/етикета за тази страница.",
    description: "Description under the narrow filters sheet title",
  },
  "component.searchControls.clearAll": {
    message: "Изчистване на всички",
    description: "Button text to clear all filters",
  },
  "component.conversionSelect.convertedTo": {
    message: "Преобразувано в",
    description: "Prefix for currency conversion option",
  },
  "component.intervalSelect.daily": {
    message: "Дневно",
    description: "Daily interval option",
  },
  "common.equity": {
    message: "Собствен капитал",
    description: "Equity category in accounting",
  },
  "component.errorState.title": {
    message: "Грешка при зареждане на данни",
    description: "Error message when data fails to load",
  },
  "common.expenses": {
    message: "Разходи",
    description: "Expenses category in accounting",
  },
  "component.searchControls.failedToLoad": {
    message: "Неуспешно зареждане на опциите за филтриране",
    description: "Error message when filter options fail to load",
  },
  "component.searchControls.filterByTagPayee": {
    message: "Филтриране по етикет, получател, ...",
    description: "Placeholder for filter input with tags and payees",
  },
  "component.markFilterLink.filterJournal": {
    message: "Филтриране на журнала по {mark}",
    description:
      "Accessible name and tooltip of a #tag or ^link badge that opens the Journal filtered by it; {mark} is the tag or link, prefix included",
  },
  "component.markFilterLink.addToFilter": {
    message: "Филтриране по {mark}",
    description:
      "Accessible name and tooltip of a #tag or ^link on a Journal row that adds it to the filter of the list it is in; {mark} is the tag or link, prefix included",
  },
  "common.income": {
    message: "Доходи",
    description: "Income category in accounting",
  },
  "common.cashFlow": {
    message: "Паричен поток",
    description: "Navigation label for cash flow financial report",
  },
  "common.incomeStatement": {
    message: "Отчет за доходите",
    description: "Navigation label for income statement financial report",
  },
  "common.liabilities": {
    message: "Пасиви",
    description: "Liabilities category in accounting",
  },
  "common.netProfit": {
    message: "Нетна печалба",
    description: "Label for net profit section",
  },
  "common.netWorth": {
    message: "Нетна стойност",
    description: "Label for net worth section",
  },
  "component.accountCombobox.noAccountsFound": {
    message: "Няма намерени сметки",
    description: "Message when no accounts match search",
  },
  "component.suggestions.unavailable": {
    message:
      "Предложенията не можаха да се заредят. Все пак можете да въведете стойност.",
    description:
      "Notice under a form field when its suggestions failed to load; the field still accepts typed text",
  },
  "component.sourceFileCombobox.placeholder": {
    message: "Търсене на файлове...",
    description: "Placeholder for ledger file search",
  },
  "component.sourceFileCombobox.noFilesFound": {
    message: "Няма намерени файлове",
    description: "Message when no ledger files match search",
  },
  "component.emptyState.title": {
    message: "Няма налични данни",
    description: "Title when no data is available",
  },
  "component.emptyState.noDataForFilters": {
    message: "Няма данни за избраните филтри",
    description: "Auto-generated from code usage",
  },
  "component.combobox.noMatchesFound": {
    message: "Няма намерени съвпадения",
    description: "Message when search returns no results in combobox",
  },
  "component.ledgerActivity.committed": {
    message: "Промяна в {ledger}",
    description:
      "Activity line for a commit to a ledger, on the dashboard home's Activity feed and a profile's Recent Activity; {ledger} is the ledger's name",
  },
  "component.ledgerActivity.created": {
    message: "Създадена книга {ledger}",
    description:
      "Activity line for a newly created ledger, on the dashboard home's Activity feed and a profile's Recent Activity; {ledger} is the ledger's name",
  },
  "common.overview": {
    message: "Преглед",
    description: "Navigation label for overview/dashboard page",
  },
  "component.errorState.retry": {
    message: "Моля, опитайте отново по-късно",
    description: "Generic retry message",
  },
  "component.intervalSelect.quarterly": {
    message: "Тримесечно",
    description: "Quarterly interval option",
  },
  "component.accountCombobox.placeholder": {
    message: "Търсене на сметки...",
    description: "Placeholder for account search",
  },
  "component.accountCombobox.accountList": {
    message: "Сметки",
    description:
      "Accessible name of the list of accounts under the account search field",
  },
  "component.conversionSelect.placeholder": {
    message: "Изберете преобразуване",
    description: "Placeholder for conversion select dropdown",
  },
  "component.intervalSelect.placeholder": {
    message: "Изберете времеви период",
    description: "Placeholder for interval select dropdown",
  },
  "component.searchControls.time": {
    message: "Време",
    description: "Placeholder for time filter",
  },
  "common.trialBalance": {
    message: "Оборотна ведомост",
    description: "Navigation label for trial balance report",
  },
  "component.combobox.placeholder": {
    message: "Въведете за търсене...",
    description: "Placeholder for search input in filter combobox",
  },
  "component.conversionSelect.units": {
    message: "Единици",
    description: "Conversion option for unit display",
  },
  "component.intervalSelect.yearly": {
    message: "Годишно",
    description: "Yearly interval option",
  },
  "component.intervalSelect.fiscalYear": {
    message: "По финансови години",
    description:
      "Fiscal year interval option, shown when the ledger's fiscal year is not the calendar year",
  },
  "component.intervalSelect.fiscalQuarter": {
    message: "По финансови тримесечия",
    description:
      "Fiscal quarter interval option, shown when the ledger's fiscal year starts on the first of a month",
  },
  "component.searchControls.account": {
    message: "Сметка",
    description: "Placeholder for account filter",
  },
  "common.error": {
    message: "Грешка",
    description: "Generic error label",
  },
  "common.draftSessionSignedOut": {
    message:
      "Излязохте от профила си. Влезте отново в нов раздел, след което се върнете тук, за да запазите въведеното.",
    description:
      "Notice next to an unsaved draft kept open when the user is signed out",
  },
  "common.signInRequired": {
    message: "Изисква се вход",
    description:
      "Badge of a ledger's error page when the user must sign in to see it",
  },
  "common.errors.unauthenticated": {
    message: "Влезте, за да продължите.",
    description: "Error shown when the user must sign in (UNAUTHENTICATED)",
  },
  "common.errors.forbidden": {
    message: "Нямате права да извършите това действие.",
    description: "Error shown when the user lacks permission (FORBIDDEN)",
  },
  "common.errors.notFound": {
    message: "Заявеният ресурс не е намерен.",
    description: "Error shown when a resource does not exist (NOT_FOUND)",
  },
  "common.errors.badUserInput": {
    message:
      "Част от въведените данни са невалидни. Проверете ги и опитайте отново.",
    description: "Error shown for invalid client input (BAD_USER_INPUT)",
  },
  "common.errors.fileContentTooLarge": {
    message:
      "Размерът на файла трябва да е най-много 1 мебибайт. Разделете го на по-малки файлове и опитайте отново.",
    description:
      "Shown after a whole-file write is refused for its size. MiB is mebibyte.",
  },
  "common.discardDraftTitle": {
    message: "Да се отхвърли ли въведеното?",
    description:
      "Title of the confirmation before a dialog with unsaved input closes",
  },
  "common.discardDraftDescription": {
    message: "Въведеното не е запазено.",
    description:
      "Body of the confirmation before a dialog with unsaved input closes",
  },
  "common.keepEditing": {
    message: "Продължете редакцията",
    description: "Button that keeps the dialog and its unsaved input open",
  },
  "common.discardDraft": {
    message: "Отхвърли",
    description: "Button that closes the dialog and discards its unsaved input",
  },
  "common.leaveReadingTitle": {
    message: "Да напуснете ли, докато ИИ работи?",
    description:
      "Title of the question before leaving a page while AI reads an uploaded receipt or statement, or suggests accounts (AI Fill)",
  },
  "common.leaveReadingDescription": {
    message:
      "Ако напуснете сега, резултатът ще бъде загубен, а нов опит отново ще използва ИИ токени.",
    description:
      "Body of the question before leaving a page while AI reads an uploaded receipt or statement, or suggests accounts (AI Fill)",
  },
  "common.leaveReadingStay": {
    message: "Остани",
    description: "Button that stays on the page until AI is done",
  },
  "common.leaveReadingLeave": {
    message: "Напусни страницата",
    description: "Button that leaves the page and gives up AI's result",
  },
  "common.amountRecordedAs": {
    message: "Ще се запише като {value}",
    description:
      "Shown under an amount field when the booked ledger decimal differs from what was typed, such as 4,50 recorded as 4.50; {value} is that decimal",
  },
  "common.amountAmbiguous": {
    message: "Коя сума имате предвид с „{text}“?",
    description:
      "Question under an amount field when a lone separator before three digits could be a thousands group or a decimal, as in 4.500 in German; buttons with both readings follow it. {text} is what was typed",
  },
  "common.currencyFormat": {
    message: "Напишете валутата с главни букви, например USD.",
    description:
      "Form validation for a currency that is not in Beancount's commodity syntax, such as a lowercase usd",
  },
  "common.amountTooLong": {
    message: "Сумите могат да имат най-много 28 цифри.",
    description: "Form validation for an amount past the ledger's 28 digits",
  },
  "common.errors.invalidCurrency": {
    message:
      "„{value}“ не е валидна валута. Пишете валутите с главни букви, например USD.",
    description:
      "The ledger refused a write because a currency is not valid; {value} is the currency as typed",
  },
  "common.errors.invalidAmount": {
    message:
      "„{value}“ не е сума, която може да бъде прочетена. Въведете число с най-много 28 цифри.",
    description:
      "The ledger refused a write because an amount is not a number it can read; {value} is the amount as sent",
  },
  "common.errors.amountTooLong": {
    message:
      "„{value}“ има повече от 28 цифри. Сумите могат да имат най-много 28 цифри.",
    description:
      "The ledger refused a write because an amount has more than 28 digits; {value} is the amount as sent",
  },
  "common.errors.invalidAccount": {
    message: "„{value}“ не е валидно име на сметка.",
    description:
      "The ledger refused a write because an account name is not valid; {value} is the name as typed",
  },
  "common.errors.invalidTag": {
    message: "„{value}“ не е валиден етикет.",
    description:
      "The ledger refused a write because a tag is not valid; {value} is the tag as typed",
  },
  "common.errors.invalidLink": {
    message: "„{value}“ не е валидна връзка.",
    description:
      "The ledger refused a write because a link is not valid; {value} is the link as typed",
  },
  "common.errors.invalidFlag": {
    message: "„{value}“ не е валиден флаг.",
    description:
      "The ledger refused a write because a flag is not valid; {value} is the flag as typed",
  },
  "common.errors.invalidTimeFilter": {
    message:
      "Филтърът за време не е дата или период, който тази книга разбира. Опитайте 2026, 2026-08, 2026-Q3, month или диапазон като 2026-01 - 2026-06.",
    description:
      "Error when the header Time filter cannot be parsed; examples are literal filter syntax",
  },
  "common.errors.reversedTimeFilter": {
    message:
      "Краят на времевия диапазон е преди началото му. Въведете първо по-ранната дата, например 2026-01 - 2026-06.",
    description:
      "Error when the header Time range ends before it begins. The example is literal filter syntax",
  },
  "common.errors.invalidFilterExpression": {
    message:
      'Изразът на филтъра не може да бъде прочетен. Проверете кавичките и синтаксиса, например payee:"Coffee" или #trip.',
    description:
      "Error when the header payee/tag filter expression cannot be parsed; examples are literal filter syntax",
  },
  "common.errors.filterPatternTooLong": {
    message:
      "Шаблон в полето „Филтър“ е прекалено дълъг. Използвайте най-много 256 знака.",
    description:
      "Error when a regular expression in the header Filter field exceeds 256 characters",
  },
  "common.errors.filterPatternTooComplex": {
    message:
      "Шаблон в полето „Филтър“ е прекалено сложен. Повтаряща се част може да съвпадне с един и същ текст по няколко начина. Премахнете ненужно повторение като „.*“.",
    description:
      "Error when a regular expression in the header Filter field contains ambiguous repeats. Keep .* as written.",
  },
  "common.errors.filterTooDeep": {
    message:
      "Изразът в полето „Филтър“ е вложен на повече от 100 нива. Премахнете излишните скоби или повтарящите се знаци минус.",
    description:
      "Error when the expression in the header Filter field exceeds 100 nested levels",
  },
  "common.errors.tooManyIntervals": {
    message:
      "Този отчет би се разделил на повече интервали, отколкото може да покаже един отчет (най-много десет години по дни). Изберете по-дълъг интервал или стеснете филтъра за време.",
    description:
      "Error when the ledger refuses a report because its interval splits the period into more intervals than one report holds (3,660, ten years of days); the reader can pick a longer interval or narrow the header Time filter",
  },
  "common.errors.unsupportedConversion": {
    message:
      "Този отчет не може да бъде преобразуван в избраната валута. Изберете друго преобразуване.",
    description:
      "Error when the server refuses a report's conversion (the Converted to <currency> choice in the report's conversion selector); the selector is shown below the message so the reader can pick another conversion, such as At Cost",
  },
  "common.errors.invalidAccountFilter": {
    message:
      "Филтърът за сметка не е име на сметка или шаблон, който тази книга може да прочете. Опитайте Expenses:Food или шаблон като Assets:Bank:(Checking|Savings) или .*Food.*.",
    description:
      "Error when the header Account filter is neither an account name nor a pattern the ledger can compile; examples are literal account syntax",
  },
  "common.errors.accountFilterTooLong": {
    message:
      "Филтърът за сметки е прекалено дълъг. Използвайте най-много 256 знака.",
    description: "Error when the header Account filter exceeds 256 characters",
  },
  "common.errors.accountFilterTooComplex": {
    message:
      "Шаблонът във филтъра за сметки е прекалено сложен. Повтаряща се част може да съвпадне с един и същ текст по няколко начина. Премахнете ненужно повторение като „.*“.",
    description:
      "Error when the header Account filter contains ambiguous repeats. Keep .* as written.",
  },
  "common.errors.validationFailed": {
    message:
      "Валидацията е неуспешна. Проверете въведените данни и опитайте отново.",
    description: "Error shown when input validation fails (VALIDATION_FAILED)",
  },
  "common.errors.billedByAppStore": {
    message:
      "Този план се таксува чрез App Store. Управлявайте го от вашия iPhone или iPad: Настройки → вашето име → Абонаменти.",
    description:
      "A Stripe action refused because the App Store bills this plan (BILLED_BY_STORE)",
  },
  "common.errors.billedByGooglePlay": {
    message:
      "Този план се таксува чрез Google Play. Управлявайте го от страницата с абонаменти в Google Play.",
    description:
      "A Stripe action refused because Google Play bills this plan (BILLED_BY_STORE)",
  },
  "common.errors.ownerLimitReached": {
    message:
      "Тази книга достигна лимита на плана на собственика. Собственикът може да го увеличи.",
    description:
      "A limit set by the ledger owner's plan (RESOURCE_LIMIT_REACHED, LEDGER_OWNER)",
  },
  "common.errors.limitReached": {
    message: "Достигнахте лимит, който не се променя с надграждане.",
    description: "A limit no plan sets (RESOURCE_LIMIT_REACHED with no owner)",
  },
  "common.errors.ledgerSizeLimitReached": {
    message:
      "Тази промяна би надхвърлила лимита за размер на книгата. Изтриването на файлове или записи освобождава място, а само планът на собственика на книгата може да увеличи лимита.",
    description:
      "A write refused because the ledger would grow past the size limit its owner's plan sets (RESOURCE_LIMIT_REACHED, resource ledgerSizeKb), where the sizes are not known",
  },
  "common.errors.ledgerSizeOwnerUpgrade": {
    message:
      "Тази промяна би увеличила книгата до {size}, над лимита ѝ за размер от {limit}. Изтрийте файлове или записи, за да освободите място, или надградете плана си, за да увеличите лимита.",
    description:
      "The ledger's owner, where billing is shown: a write refused because the ledger would grow past its plan's size limit. {size} is the size the change would leave and {limit} the limit, both written with units, such as '100.4 MB' and '100 MB'",
  },
  "common.errors.ledgerSizeOwner": {
    message:
      "Тази промяна би увеличила книгата до {size}, над лимита ѝ за размер от {limit}. Изтрийте файлове или записи, за да освободите място.",
    description:
      "The ledger's owner, where billing is hidden (inside the mobile app): a write refused because the ledger would grow past its plan's size limit. {size} is the size the change would leave and {limit} the limit, both written with units",
  },
  "common.errors.ledgerSizeOwnerPlan": {
    message:
      "Тази промяна би увеличила книгата до {size}, над лимита ѝ за размер от {limit}. Изтриването на файлове или записи освобождава място; само собственикът на книгата може да увеличи лимита.",
    description:
      "A collaborator (or a reader not known to be the owner): a write refused because the ledger would grow past the size limit its owner's plan sets; no purchase is offered. {size} is the size the change would leave and {limit} the limit, both written with units",
  },
  "common.errors.entryMaybeSaved": {
    message:
      "Този запис все още се запазваше, така че може вече да е в книгата ви. Проверете журнала, преди да го запазите отново.",
    description:
      "Shown when an entry save was still in progress after every retry (w3-routine/m61)",
  },
  "common.errors.ledgerCreateUnconfirmed": {
    message:
      "Сървърът не потвърди новата книга. Изберете отново „Създаване на книга“; тя няма да бъде създадена два пъти.",
    description:
      "Shown when no answer came back to a new ledger, which may exist: creating it again opens it. Names the button of page.dashboard.createLedger",
  },
  "common.errors.conflict": {
    message:
      "Тази промяна е в конфликт с текущото състояние. Опреснете страницата и опитайте отново.",
    description:
      "Error shown when a change conflicts with current state (CONFLICT)",
  },
  "common.errors.rateLimited": {
    message: "Твърде много заявки. Изчакайте малко и опитайте отново.",
    description: "Error shown when the user is rate limited (RATE_LIMITED)",
  },
  "common.errors.internal": {
    message: "Възникна грешка от наша страна. Опитайте отново по-късно.",
    description:
      "Error shown for unexpected server errors (INTERNAL_SERVER_ERROR)",
  },
  "common.errors.serviceUnavailable": {
    message: "Услугата временно не е достъпна. Опитайте отново след малко.",
    description:
      "Error shown when a backing service is down (SERVICE_UNAVAILABLE)",
  },
  "common.errors.aiTokensUsed": {
    message: "Този опит използва част от ИИ токените ви за този месец.",
    description:
      "Follows the message of a failed AI request, such as a parse or a category suggestion, that the AI had answered, so it counts in the month's AI tokens",
  },
  "common.errors.resourceLimitReached": {
    message: "Достигнахте лимита на вашия план. Надградете, за да продължите.",
    description:
      "Error shown when a plan resource limit is hit (RESOURCE_LIMIT_REACHED)",
  },
  "common.errors.operationNotAllowed": {
    message: "Това действие не е разрешено.",
    description:
      "Error shown when business rules forbid the action (OPERATION_NOT_ALLOWED)",
  },
  "common.errors.premiumRequired": {
    message: "Тази функция изисква Premium абонамент.",
    description:
      "Error shown when a feature needs a premium plan (PREMIUM_REQUIRED)",
  },
  "common.errors.unbalanced": {
    message: "Записите не са балансирани. Коригирайте сума и опитайте отново.",
    description:
      "Error shown when the ledger refuses a transaction whose postings do not balance (UNBALANCED)",
  },
  "common.errors.notConfigured": {
    message: "Тази функция не е настроена на този сървър.",
    description:
      "Lead-in shown before the server's own message and operator hint when the deployment has not configured a feature, such as the AI model or file storage (CONFIGURATION_ERROR)",
  },
  "common.writeLeftErrors": {
    message: "Записано, но книгата вече отчита грешка: {error}",
    description:
      "Warning after a write that succeeded but left the ledger with a new validation error; {error} is the first new error",
  },
  "common.viewErrors": {
    message: "Виж грешките",
    description: "Action that opens the ledger's Errors page",
  },
  "common.errors.wouldBreakLedger": {
    message: "Това ще добави грешка в книгата ви: {detail}",
    description:
      "Error shown when the ledger refuses entries that would add bean-check errors; {detail} is the ledger’s own error text, e.g. Duplicate open directive for Assets:Cash (main.bean:74)",
  },
  "common.errors.network": {
    message:
      "Проблем с връзката. Проверете интернет връзката си и опитайте отново.",
    description:
      "Error shown when the network request itself fails (offline, DNS)",
  },
  "common.errors.generic": {
    message: "Нещо се обърка. Опитайте отново.",
    description: "Generic fallback error message for unrecognized errors",
  },
  "common.errorBoundary.title": {
    message: "Нещо се обърка",
    description: "Title of the error boundary fallback panel",
  },
  "common.errorBoundary.description": {
    message:
      "Тази секция не можа да бъде показана. Останалата част от страницата би трябвало да работи.",
    description: "Body of the error boundary fallback panel",
  },
  "common.errorBoundary.updateTitle": {
    message: "Налична е нова версия",
    description:
      "Title of the error boundary fallback when the page predates a deploy",
  },
  "common.errorBoundary.updateDescription": {
    message:
      "Страницата беше обновена, докато я държахте отворена. Презаредете, за да продължите.",
    description:
      "Body of the error boundary fallback when the page predates a deploy",
  },
  "common.reloadPage": {
    message: "Презареждане на страницата",
    description: "Button that reloads the whole page",
  },
  "common.copyCode": {
    message: "Копиране на кода",
    description: "Aria label for the copy button on code blocks",
  },
  "common.copiedToClipboard": {
    message: "Копирано в клипборда",
    description: "Toast after content was copied to the clipboard",
  },
  "common.copyFailed": {
    message: "Неуспешно копиране",
    description: "Toast when copying to the clipboard failed",
  },
  "common.outOfDateRefresh": {
    message: "Изтекъл — щракнете, за да опресните",
    description: "Tooltip for refreshing a stale ledger",
  },
  "common.ledgerRefreshing": {
    message: "Опресняване на счетоводната книга…",
    description:
      "Notification after the reader starts refreshing a stale ledger",
  },
  "common.printoutOutOfDate": {
    message:
      "Тази разпечатка може да не е актуална: счетоводната книга не можа да бъде опреснена.",
    description:
      "Line at the top of a printed ledger page or statement whose last refresh failed",
  },
  "common.view": {
    message: "Преглед",
    description: "Accessible label for a view selector",
  },
  "common.today": {
    message: "Днес",
    description: "Button that selects today's date",
  },
  "common.author": {
    message: "Автор",
    description: "Label for an author",
  },
  "common.from": {
    message: "От",
    description: "Label for a source branch or account",
  },
  "common.to": {
    message: "До",
    description: "Label for a destination branch or account",
  },
  "common.option": {
    message: "Вариант",
    description: "Table heading for an option name",
  },
  "common.value": {
    message: "Стойност",
    description: "Table heading for an option value",
  },
  "common.otherBalancesLabel": {
    message: "Всички суми за {account}",
    description:
      "Accessible name for the control that reveals every non-primary commodity amount in a statement row. {account} is the account or summary row name.",
  },
  "common.showLess": {
    message: "Показване на по-малко",
    description:
      "Label that collapses a revealed list back to its compact form",
  },
  "common.moreCount": {
    message: "+ още {count}",
    description: "Count of additional hidden items",
  },
  "common.hideCharts": {
    message: "Скриване на диаграмите",
    description: "Accessible label for hiding report charts",
  },
  "common.showCharts": {
    message: "Показване на диаграми",
    description: "Accessible label for showing report charts",
  },
  "component.combobox.useCustomValue": {
    message: "Натиснете Enter, за да използвате „{value}“",
    description: "Hint for accepting a custom combobox value",
  },
  "common.whatsNew": {
    message: "Какво ново",
    description:
      "Section heading and header control label for product releases",
  },
  "common.whatsNewUnread_one": {
    message: "{count} актуализация от последното ви посещение",
    description:
      "Count of releases published since the user's last visit (singular, contains {count})",
  },
  "common.whatsNewUnread_other": {
    message: "{count} актуализации от последното ви посещение",
    description:
      "Count of releases published since the user's last visit (plural, contains {count})",
  },
  "common.whatsNewMarkRead": {
    message: "Маркирай всички като прочетени",
    description: "Button that clears every unread release flag",
  },
  "common.whatsNewChangelog": {
    message: "Дневник на промените",
    description: "Link from the What's new block to the full changelog page",
  },
  "common.whatsNewUnreadFlag": {
    message: "Непрочетено",
    description:
      "Screen-reader label for the ! flag on a release the user has not seen",
  },
  "common.whatsNewReadFlag": {
    message: "Прочетено",
    description:
      "Screen-reader label for the * flag on a release the user has seen",
  },
  "common.whatsNewExpand": {
    message: "Покажи последните издания",
    description:
      "Aria label of the chevron that expands the collapsed What's new line",
  },
  "common.whatsNewCollapse": {
    message: "Скрий последните издания",
    description:
      "Aria label of the chevron that collapses the expanded What's new block",
  },
  "common.whatsNewUnread": {
    message: "{count} актуализации от последното ви посещение",
    description:
      "Base key for plural selection; i18next picks the _one or _other variant",
  },
  "common.whatsNewUpToDate": {
    message: "Всичко е прегледано",
    description:
      "Description under the What's new heading when every release has been read",
  },
  "common.failedRenewal": {
    message:
      "Не успяхме да таксуваме {card} за {plan}. Обновете я до {date}, за да запазите {plan}.",
    description:
      "Banner while a renewal payment is past due: the card, the plan and the next retry date",
  },
  "common.failedRenewalUpdate": {
    message: "Обнови метода на плащане",
    description: "Button that opens the billing portal to fix a failed renewal",
  },
  "common.failedRenewalYourCard": {
    message: "картата ви",
    description: "Stands in for the card name when it is unknown",
  },
  "common.failedRenewalDismiss": {
    message: "Скрий засега",
    description:
      "Accessible name of the button that hides the failed-renewal banner for this session",
  },
  "common.collapseSidebar": {
    message: "Свиване на страничната лента",
    description:
      "Control at the bottom of the ledger sidebar that collapses it to its icon rail",
  },
  "common.expandSidebar": {
    message: "Разгъване на страничната лента",
    description:
      "Control at the bottom of the ledger sidebar's icon rail that expands it to show its labels",
  },
  "common.openAccount.currencies": {
    message: "Валути",
    description:
      "Label of the optional Open Account field naming the only commodities a new account may hold",
  },
  "common.openAccount.currenciesHint": {
    message:
      "По избор. Единствените валути, които сметката може да съдържа, например USD или EUR, разделени със запетаи. Оставете празно, за да са позволени всички.",
    description:
      "Help under the Open Account currencies field; left empty, the account is opened without a currency constraint",
  },
  "common.openAccount.booking": {
    message: "Метод на осчетоводяване",
    description:
      "Label of the optional Open Account select choosing how sales reduce the account's lots (Beancount's booking method)",
  },
  "common.openAccount.bookingDefault": {
    message: "По подразбиране за книгата",
    description:
      "Booking method choice that writes no method, so the ledger's own default applies",
  },
  "common.openAccount.bookingHint": {
    message: "По избор. Как продажбата избира кои партиди да намали.",
    description: "Help under the Open Account booking method select",
  },
  // Sidebar labels for pages whose own catalog loads with the page (w1/m51).
  "plaid.sidebar.label": {
    message: "Банкова синхронизация",
    description:
      "Main ledger sidebar nav label for the bank/Plaid page — a stable noun that covers both the not-yet-connected (connect a bank) and already-connected (review bank transactions) states, unlike an action phrase such as 'Connect Bank'",
  },
  "page.bql.query": {
    message: "Заявка",
    description: "Sidebar navigation label for the BQL query page",
  },
  "page.budget.budget": {
    message: "Бюджет",
    description: "Page title and label for the budget feature",
  },
  // Shared ledger-page and billing copy; the rest of userSettings loads with
  // the settings pages (w1/m51).
  "userSettings.invite": {
    message: "Покани",
    description: "Invite action button",
  },
  "userSettings.dangerZone": {
    message: "Опасна зона",
    description: "Section title for dangerous account actions",
  },
  "userSettings.themeLight": {
    message: "Светла",
    description: "Light theme option",
  },
  "userSettings.themeSystem": {
    message: "Системна",
    description: "System theme option (follows OS preference)",
  },
  "userSettings.theme": {
    message: "Тема",
    description: "Label for theme selection",
  },
  "userSettings.themeDark": {
    message: "Тъмна",
    description: "Dark theme option",
  },
  "userSettings.currentLanguage": {
    message: "Език",
    description: "Label showing current language selection",
  },
  "userSettings.monthly": {
    message: "Месечно",
    description: "Monthly frequency option",
  },
  "userSettings.weekly": {
    message: "Седмично",
    description: "Weekly frequency option",
  },
  "userSettings.manageOnGooglePlay": {
    message: "Управление в Google Play",
    description: "Link to Google Play's subscriptions page",
  },
  "userSettings.billing": {
    message: "Фактуриране",
    description: "Section header for billing management",
  },
  "userSettings.freePlan": {
    message: "Безплатен план",
    description: "Display name for the free tier",
  },
  "userSettings.enterprisePlan": {
    message: "Корпоративен",
    description: "Display name for the enterprise tier",
  },
  "userSettings.featureAutomationIntegrations": {
    message: "Разширена автоматизация и интеграции",
    description: "Plan feature from the pricing table",
  },
  "userSettings.featureMultiEntity": {
    message: "Консолидация на няколко юридически лица",
    description: "Plan feature from the pricing table",
  },
  "userSettings.featureOidcSso": {
    message: "Единен вход (SSO) чрез OIDC",
    description:
      "Plan feature from the pricing table; OIDC and SSO stay as written",
  },
  "userSettings.featureAutomaticBackups": {
    message: "Автоматични резервни копия",
    description: "Plan feature from the pricing table",
  },
  "userSettings.deferredStartAppStore": {
    message:
      "Вашият план в App Store приключва на {date}. Този план започва тогава.",
    description: "A Stripe plan that starts when an App Store plan ends",
  },
  "userSettings.overlapGooglePlay": {
    message:
      "Вашият план в Google Play е активен до {date}, а този план се таксува днес.",
    description:
      "A Stripe plan charged today beside a running Google Play plan",
  },
  "userSettings.deferredStartGooglePlay": {
    message:
      "Вашият план в Google Play приключва на {date}. Този план започва тогава.",
    description: "A Stripe plan that starts when a Google Play plan ends",
  },
  "userSettings.billedByAppStore": {
    message: "Таксува се чрез App Store",
    description: "Billing source on the plan card: the App Store",
  },
  "userSettings.overlapAppStore": {
    message:
      "Вашият план в App Store е активен до {date}, а този план се таксува днес.",
    description: "A Stripe plan charged today beside a running App Store plan",
  },
  "userSettings.billedByGooglePlay": {
    message: "Таксува се чрез Google Play",
    description: "Billing source on the plan card: Google Play",
  },
  // Sidebar, Overview and plan copy; the rest of aiAgent loads with Ask AI
  // (w31-routine/760).
  "aiAgent.title": {
    message: "Питай Beancount.io",
    description: "Title for AI chat feature",
  },
  "aiAgent.quickAskPlaceholder": {
    message: "Попитайте мене нещо за тази главна книга...",
    description: "Placeholder for quick ask input on overview page",
  },
  "aiAgent.ask": {
    message: "Попитай",
    description: "Button text to submit quick question",
  },
  "aiAgent.upgradeTitle": {
    message: "Остават малко токени за ИИ",
    description: "Title for upgrade panel when near AI usage cap",
  },
  "aiAgent.upgradeDescription": {
    message:
      "Използвани токени този месец ({used} от {max}). Преминете към по-висок план за повече токени.",
    description: "Description for upgrade panel showing usage",
  },
  "aiAgent.upgradeCta": {
    message: "Надградете",
    description: "Button text to upgrade plan",
  },
  "aiAgent.premiumTier": {
    message: "Премиум",
    description: "Premium tier name",
  },
  "aiAgent.growthTier": {
    message: "Растеж",
    description: "Growth tier name",
  },
  "aiAgent.organizationTier": {
    message: "Организация",
    description: "Organization tier name",
  },
  "aiAgent.perMonth": {
    message: "/мес.",
    description: "Per month pricing suffix",
  },
  "aiAgent.tokensPerMonth": {
    message: "{count} токена / месец",
    description: "Number of AI tokens included in a tier",
  },
  "aiAgent.popular": {
    message: "Популярен",
    description: "Badge label for the most popular tier",
  },
  // Named outside their own pages, which load the rest of their keys
  // (w31-routine/761).
  "journal.addNewJournalEntry": {
    message: "Добавяне на нов запис в журнала",
    description: "Aria label for add new journal entry button",
  },
  "journal.balance": {
    message: "Баланс",
    description: "Balance entry type",
  },
  "journal.close": {
    message: "Затваряне",
    description: "Close account entry type filter",
  },
  "journal.custom": {
    message: "Потребителски",
    description: "Custom entry type filter",
  },
  "journal.commodity": {
    message: "Стока",
    description: "Name of the Commodity directive type",
  },
  "journal.event": {
    message: "Събитие",
    description: "Name of the Event directive type",
  },
  "journal.query": {
    message: "Търсене",
    description: "Name of the Query directive type",
  },
  "journal.date": {
    message: "Дата",
    description: "Label for date field",
  },
  "journal.document": {
    message: "Документ",
    description: "Document entry type filter",
  },
  "journal.entryNotFound": {
    message: "Записът не е намерен в {ledgerName}",
    description: "Heading for a missing entry in the named ledger",
  },
  "journal.entryLinkChanged": {
    message:
      "Записът може да е бил редактиран или изтрит. При редактиране на запис връзката към него се променя.",
    description: "Explains why a previously copied entry link may stop working",
  },
  "journal.journal": {
    message: "Журнал",
    description: "Navigation label for journal/transaction history page",
  },
  "journal.newEntry": {
    message: "Нов запис",
    description: "Dialog title for creating new journal entry",
  },
  "journal.noCurrenciesFound": {
    message: "Няма намерени валути",
    description: "Message when no currencies match search",
  },
  "journal.noJournalEntriesFound": {
    message: "Няма намерени записи в журнала за текущите филтри.",
    description: "Message when journal has no entries matching filters",
  },
  "journal.noNarrationsFound": {
    message: "Няма намерени описания",
    description: "Message when no narrations match search",
  },
  "journal.noPayeesFound": {
    message: "Няма намерени получатели",
    description: "Message when no payees match search",
  },
  "journal.note": {
    message: "Бележка",
    description: "Note entry type",
  },
  "journal.open": {
    message: "Отваряне",
    description: "Open account entry type filter",
  },
  "journal.pad": {
    message: "Попълване",
    description: "Pad entry type filter",
  },
  "journal.price": {
    message: "Цена",
    description: "Price entry type filter",
  },
  "journal.selectAccount": {
    message: "Изберете сметка...",
    description: "Placeholder for account selection combobox",
  },
  "journal.selectCurrency": {
    message: "Изберете валута...",
    description: "Placeholder for currency selection combobox",
  },
  "journal.selectNarration": {
    message: "Изберете описание...",
    description: "Placeholder for narration selection combobox",
  },
  "journal.selectPayee": {
    message: "Изберете получател...",
    description: "Placeholder for payee selection combobox",
  },
  "journal.transaction": {
    message: "Транзакция",
    description: "Singular form of transaction",
  },
  "journal.accountNotOpen": {
    message: "{account} не е открита в тази книга.",
    description:
      "Shown under a New Entry account field naming an account the ledger never opened; {account} is the name",
  },
  "journal.alsoOpenAccount": {
    message: "Открий и {account} на {date}",
    description:
      "Checkbox label that adds an open directive for {account} dated {date} to the same New Entry write",
  },
  "journal.accountClosedBefore": {
    message: "{account} е закрита на {date}, преди този запис.",
    description:
      "Shown under a New Entry account field naming an account closed before the entry; {date} is its close date",
  },
  "journal.accountOpensAfter": {
    message: "{account} се открива на {date}, след този запис.",
    description:
      "Shown under a New Entry account field naming an account opened after the entry; {date} is its open date",
  },
  "journal.currencyNotAllowed": {
    message:
      "{account} е открита само за {currencies}, затова книгата ще откаже {currency}.",
    description:
      "Shown under a New Entry posting whose currency its account's open directive does not allow; {currencies} is the allowed list, e.g. VACHR or USD and EUR; {currency} is the posting's",
  },
  "page.accounts.account": {
    message: "Сметка",
    description: "Table column header for account name",
  },
  "page.accounts.accountNeedsChild": {
    message: "Добавете име след {root}, например {example}.",
    description:
      "Validation error for a bare account root. {root} is the configured root and {example} is a valid full account name.",
  },
  "page.accounts.accountMustStartWith": {
    message: "Сметката трябва да започва с един от: {prefixes}",
    description: "Validation error when account prefix is invalid",
  },
  "page.accounts.accountAlreadyOpen": {
    message: "{account} вече е открита (от {date}).",
    description:
      "Validation error when the account to open is already open; {account} is the name, {date} its open date",
  },
  "page.accounts.accountAlreadyClosed": {
    message:
      "{account} е закрита на {date}; Beancount не позволява повторното ѝ откриване.",
    description:
      "Validation error when the account to open was opened and later closed; {account} is the name, {date} its close date",
  },
  "page.accounts.accountClosesLater": {
    message: "{account} вече е отворена в тази книга и се закрива на {date}.",
    description:
      "Validation error for a duplicate account scheduled to close. {account} is the account name and {date} is its future close date.",
  },
  "page.accounts.accountNameRequired": {
    message: "Наименованието на сметката е задължително",
    description: "Validation error when account name field is empty",
  },
  "page.accounts.accountNameInvalid": {
    message:
      "Използвайте компоненти на сметка, разделени с двоеточие, без интервали или празни части",
    description:
      "Validation error when the account name is not a complete Beancount account token",
  },
  "page.accounts.accountNameWhitespace": {
    message: "Имената на сметки не може да съдържат интервали.",
    description: "Validation error when the account name contains whitespace",
  },
  "page.accounts.accountNameEmptyComponent": {
    message:
      "Премахнете празната част: без „::“ и без „:“ в началото или края.",
    description:
      "Validation error when the account name has an empty colon-separated part",
  },
  "page.accounts.accountNameComponentStart": {
    message:
      "Всяка част трябва да започва с главна буква или цифра от 0 до 9 — „{component}“ не започва така (например Assets:Bank).",
    description:
      "Validation error when a part does not start with an uppercase letter or digit; {component} is that part",
  },
  "page.accounts.accountNameFirstComponentStart": {
    message:
      "Частта непосредствено след {root} трябва да започва с главна буква или цифра от 0 до 9 — „{component}“ не започва така. По-долна част може да започва и с буква като 食, например Expenses:Food:食物.",
    description:
      "Validation error when the part right after the root starts with a caseless or titlecase letter, which stock Beancount refuses there; {root} is the root and {component} that part",
  },
  "page.accounts.accountNameRoot": {
    message:
      "„{component}“ не може да е началото на име на сметка: използвайте главна буква, следвана от букви, цифри или тирета, например Assets.",
    description:
      "Validation error when the account's root is not a capital letter followed by letters, digits or hyphens; {component} is the root",
  },
  "page.accounts.accountNameInvalidCharacter": {
    message: "„{component}“ може да съдържа само букви, цифри и тирета.",
    description:
      "Validation error when a part contains a character other than letters, digits and hyphens; {component} is that part",
  },
  "page.accounts.accounts": {
    message: "Сметки",
    description: "Page title for the accounts list page",
  },
  "page.accounts.allTypes": {
    message: "Всички типове",
    description: "Filter option to show all event types",
  },
  "page.accounts.closed": {
    message: "Затворена",
    description: "Badge text showing an account is closed",
  },
  "page.accounts.closes": {
    message: "Закрива се на",
    description: "Badge before an account's future close date",
  },
  "page.accounts.noAccountsFound": {
    message: "Не са намерени сметки",
    description: "Empty state title when no accounts exist or match filters",
  },
  "page.accounts.searchAccounts": {
    message: "Търси сметки...",
    description: "Placeholder text for accounts search input",
  },
  "page.accounts.type": {
    message: "Тип",
    description: "Table column header for type",
  },
  "page.commodities.commodities": {
    message: "Стоки",
    description: "Commodities/currencies view in ledger",
  },
  "page.documents.documents": {
    message: "Документи",
    description: "Documents attached to ledger entries",
  },
  "page.documents.filename": {
    message: "Име на файл",
    description: "Table column header for filename",
  },
  "page.errors.errors": {
    message: "Грешки",
    description: "Errors in ledger file parsing",
  },
  "page.errors.line": {
    message: "Ред",
    description: "Table column header for line number",
  },
  "page.events.events": {
    message: "Събития",
    description: "Events in the ledger",
  },
  "page.holdings.holdings": {
    message: "Притежания",
    description: "Holdings/investments view in ledger",
  },
  "page.statistics.statistics": {
    message: "Статистика",
    description: "Statistics about the ledger",
  },
  "page.settings.makePublicTitle": {
    message: "Да стане ли тази книга публична?",
    description:
      "Title of the confirmation before a private ledger becomes public",
  },
  "page.settings.makePublicDescription": {
    message:
      "Всеки с връзката, както и търсачките, ще може да вижда транзакциите, салдата, файловете и цялата история на промените в тази книга, включително всяка предишна версия на всеки файл и името и имейла на автора на всяка промяна.",
    description: "What becomes visible when a private ledger is made public",
  },
  "page.settings.makePublic": {
    message: "Направи публична",
    description: "Button that confirms making a private ledger public",
  },

  "common.earlierSaveTitle": {
    message: "Този запис може вече да е в книгата ви от предишно запазване",
    description:
      "Title of the question in New Entry when the entry was not saved, because an earlier save of it, perhaps with other content, got no answer and may be in the ledger",
  },
  "common.earlierSaveDescription": {
    message:
      "Този път нищо не беше запазено. Ако журналът показва записа, поправете го там. Ако не го показва, запазете отново след минута или го запазете като друг запис.",
    description:
      "Follows common.earlierSaveTitle. The link common.earlierSaveJournal and the button common.saveAsAnother follow; the form's own button saves again",
  },
  "common.earlierSaveJournal": {
    message: "Към журнала",
    description:
      "Link in the question of common.earlierSaveTitle that opens the Journal on the day of that earlier save, in a new tab",
  },
  "common.saveAsAnother": {
    message: "Запази като друг запис",
    description:
      "Button that saves the entry as one of its own, next to the earlier one",
  },
};

export default bgCommon;
