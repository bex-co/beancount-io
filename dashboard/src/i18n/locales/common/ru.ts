export interface TranslationEntry {
  message: string;
  description: string;
}

const ruCommon: Record<string, TranslationEntry> = {
  "common.filteredTransactions_one": {
    message: "{shown} из {count} транзакции",
    description:
      "Polite filter feedback in Smart Import and Bank Sync. The noun agrees with the total {count}. The number of matches is {shown}.",
  },
  "common.filteredTransactions_few": {
    message: "{shown} из {count} транзакций",
    description:
      "Polite filter feedback in Smart Import and Bank Sync. The noun agrees with the total {count}. The number of matches is {shown}.",
  },
  "common.filteredTransactions_many": {
    message: "{shown} из {count} транзакций",
    description:
      "Polite filter feedback in Smart Import and Bank Sync. The noun agrees with the total {count}. The number of matches is {shown}.",
  },
  "common.filteredTransactions_other": {
    message: "{shown} из {count} транзакции",
    description:
      "Polite filter feedback in Smart Import and Bank Sync. The noun agrees with the total {count}. The number of matches is {shown}.",
  },
  "common.moreItemsLoaded_one": {
    message: "Загружен ещё {count} элемент",
    description: "Polite feedback with the number of newly loaded list items",
  },
  "common.moreItemsLoaded_few": {
    message: "Загружено ещё {count} элемента",
    description: "Polite feedback with the number of newly loaded list items",
  },
  "common.moreItemsLoaded_many": {
    message: "Загружено ещё {count} элементов",
    description: "Polite feedback with the number of newly loaded list items",
  },
  "common.moreItemsLoaded_other": {
    message: "Загружено ещё {count} элемента",
    description: "Polite feedback with the number of newly loaded list items",
  },
  "common.noMoreResults": {
    message: "Больше результатов нет",
    description: "Visible end-of-list feedback after all results have loaded",
  },
  "common.showingResultsRange": {
    message: "Показаны {first}–{last} из {total}",
    description: "Current pagination range and total result count",
  },

  "common.writeAccess.signIn": {
    message: "Войти",
    description: "Link to sign in from a write-only page",
  },
  "common.accountColumn": {
    message: "Счёт",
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
      "Банк {institution} подключён и к {ledgers}. Там подключение тоже может прерваться, и тогда понадобится войти снова. Там ничего не удаляется.",
    description:
      "Follows the question before a bank is disconnected or a ledger is deleted, which ends the user's connection to that bank. The same user has connected the same bank to other ledgers, and some banks then end those connections too; it is not known whether this one does - interpolation: {institution} is the bank's name, {ledgers} a list of one or more ledger names",
  },
  "common.beancountLogo": {
    message: "Логотип Beancount",
    description: "Alt text for Beancount logo",
  },
  "common.cancel": {
    message: "Отмена",
    description: "Button label to cancel action",
  },
  "common.clearInput": {
    message: "Очистить",
    description: "Aria label for clear input button",
  },
  "common.closeDialog": {
    message: "Закрыть",
    description: "Screen reader label for close dialog button",
  },
  "common.closeMessage": {
    message: "Закрыть сообщение",
    description:
      "Screen reader label for the button that closes a toast message",
  },
  "common.collaboratorsLimit": {
    message: "Лимит сотрудников",
    description: "Title for collaborator limit information",
  },
  "common.collaboratorsLimitReached": {
    message: "Лимит сотрудников достигнут",
    description: "Title when collaborator limit is reached",
  },
  "common.collaboratorsUsage_few": {
    message: "{used} из {max} сотрудников",
    description: "Collaborator quota usage, pluralized by the limit",
  },
  "common.collaboratorsUsage_many": {
    message: "{used} из {max} сотрудников",
    description: "Collaborator quota usage, pluralized by the limit",
  },
  "common.collaboratorsUsage_one": {
    message: "{used} из {max} сотрудника",
    description: "Collaborator quota usage, pluralized by the limit",
  },
  "common.collaboratorsUsage_other": {
    message: "{used} из {max} сотрудников",
    description: "Collaborator quota usage, pluralized by the limit",
  },
  "common.copied": {
    message: "Скопировано",
    description: "Status message indicating content was copied",
  },
  "common.copy": {
    message: "Копировать",
    description: "Button label to copy content",
  },
  "common.delete": {
    message: "Удалить",
    description: "Button label to delete item",
  },
  "common.directives": {
    message: "директив",
    description:
      "Unit label for beancount directive count (e.g. '842 / 1000 directives')",
  },
  "common.directivesLimitApproaching": {
    message: "Вы приближаетесь к лимиту бесплатного тарифного плана",
    description:
      "Secondary text shown when a ledger's directive usage is between 90% and 100% of the free-tier limit",
  },
  "common.directivesLimitReached": {
    message: "Достигнут лимит бесплатного тарифного плана",
    description:
      "Secondary text shown when a ledger's directive usage is at or over the free-tier limit",
  },
  "common.edit": {
    message: "Редактировать",
    description: "Button label to edit item",
  },
  "common.editorFailedToLoad": {
    message:
      "Не удалось загрузить редактор. Перезагрузите страницу, чтобы повторить попытку.",
    description:
      "Message shown when editor initialization fails, with page reload as recovery",
  },
  "common.errorDescription": {
    message:
      "Мы столкнулись с неожиданной ошибкой. Пожалуйста, попробуйте снова или вернитесь на предыдущую страницу.",
    description: "Error page description",
  },
  "common.errorDetails": {
    message: "Детали ошибки",
    description: "Label for expandable error details section",
  },
  "common.errorOccurred": {
    message: "Произошла ошибка",
    description: "Generic error message for error pages",
  },
  "common.errorTitle": {
    message: "Что-то пошло не так",
    description: "Error page title",
  },
  "common.failedToLoadData": {
    message: "Не удалось загрузить данные",
    description: "Error title when data fails to load",
  },
  "common.failedToLoadLedger": {
    message: "Не удалось загрузить книгу",
    description: "Error title when ledger fails to load",
  },
  "common.goBack": {
    message: "Вернуться",
    description: "Button text to go back to previous page",
  },
  "common.goHome": {
    message: "На главную",
    description: "Button text to return to home page",
  },
  "common.goToNextPage": {
    message: "Перейти на следующую страницу",
    description: "Aria label for next page button",
  },
  "common.goToPreviousPage": {
    message: "Перейти на предыдущую страницу",
    description: "Aria label for previous page button",
  },
  "common.import": {
    message: "Импорт",
    description: "Label for import dropdown button",
  },
  "common.manualImport": {
    message: "Добавить запись",
    description: "Label for add entry menu item (opens new entry dialog)",
  },
  "common.manualImportDesc": {
    message: "Транзакция, баланс или заметка",
    description: "Description for add entry menu item",
  },
  "common.smartImport": {
    message: "Умный импорт",
    description: "Label for smart import menu item (navigates to import page)",
  },
  "common.smartImportDesc": {
    message: "Банковские выписки, CSV, PDF или сканы",
    description: "Description for smart import menu item",
  },
  "common.linkImport": {
    message: "Подключить банк",
    description:
      "Label for link account menu item (navigates to Plaid bank linking page)",
  },
  "common.linkImportDesc": {
    message: "Автоматически синхронизировать транзакции",
    description:
      "Description for link account menu item, emphasizing automatic sync via Plaid vs. manual/file import",
  },
  "common.uploadReceipt": {
    message: "Загрузить чек",
    description:
      "Label for upload receipt menu item (navigates to receipt page)",
  },
  "common.uploadReceiptDesc": {
    message: "Сканировать чек с помощью ИИ",
    description: "Description for upload receipt menu item",
  },
  "common.invalidParameters": {
    message: "Неверные параметры URL",
    description: "Title for validation error page",
  },
  "common.invalidParametersDescription": {
    message:
      "Предоставленные параметры URL недействительны. Пожалуйста, проверьте ссылку и попробуйте снова.",
    description: "Description for validation error page",
  },
  "common.ledgerNavigation": {
    message: "Книга",
    description: "Accessible name for the ledger sidebar navigation landmark",
  },
  "common.ledgerSettings": {
    message: "Настройки книги",
    description:
      "Navigation label for ledger-specific settings page in sidebar",
  },
  "common.ledgersLimit": {
    message: "Лимит книг",
    description: "Title for ledger limit information",
  },
  "common.ledgersLimitReached": {
    message: "Лимит книг достигнут",
    description: "Title when ledger limit is reached",
  },
  "common.ledgersUsage_few": {
    message: "{used} из {max} книг",
    description: "Ledger quota usage, pluralized by the limit",
  },
  "common.ledgersUsage_many": {
    message: "{used} из {max} книг",
    description: "Ledger quota usage, pluralized by the limit",
  },
  "common.ledgersUsage_one": {
    message: "{used} из {max} книги",
    description: "Ledger quota usage, pluralized by the limit",
  },
  "common.ledgersUsage_other": {
    message: "{used} из {max} книг",
    description: "Ledger quota usage, pluralized by the limit",
  },
  "common.loading": {
    message: "загрузка...",
    description: "Loading state message",
  },
  "common.loadingData": {
    message: "Загрузка данных...",
    description: "Generic loading state message",
  },
  "common.morePages": {
    message: "Больше страниц",
    description: "Screen reader label for pagination ellipsis",
  },
  "common.nearLimit": {
    message: "близко к лимиту",
    description: "Indicator that user is close to their limit",
  },
  "common.networkConnectionFailed": {
    message: "Сбой сетевого соединения",
    description: "Error title when network connection fails",
  },
  "common.networkErrorDescription": {
    message:
      "Не удалось подключиться к серверу. Проверьте интернет-соединение и попробуйте снова.",
    description: "Detailed description of network error",
  },
  "common.next": {
    message: "Далее",
    description: "Button label to proceed to next step",
  },
  "common.nextPage": {
    message: "Далее",
    description: "Text label for next page button",
  },
  "common.noDataFound": {
    message: "Данные не найдены.",
    description: "Message when no data is available",
  },
  "common.notifications": {
    message: "Уведомления",
    description:
      "Accessible name of the region every toast notification appears in; its keyboard shortcut (alt+T) is appended after it",
  },
  "common.noResultsFound": {
    message: "Результаты не найдены.",
    description: "Message when search returns no results",
  },
  "common.otherColumn": {
    message: "Прочее",
    description: "Table column header for other currencies/amounts",
  },
  "common.authorizationLinkInvalid": {
    message: "Ссылка для входа неполная",
    description:
      "Title of the 404 page for a malformed or expired OAuth authorization link",
  },
  "common.authorizationLinkInvalidDescription": {
    message:
      "В этой ссылке авторизации не хватает данных, или срок её действия истёк. Начните заново из приложения или сервиса, который вас сюда направил.",
    description:
      "Explanation on the 404 page for a malformed or expired OAuth authorization link",
  },
  "common.attachmentUnavailable": {
    message: "Вложение недоступно",
    description:
      "Title of the 404 page for a ledger attachment link that is missing or not accessible",
  },
  "common.attachmentUnavailableDescription": {
    message:
      "Этого файла нет в книге, или у вас нет к нему доступа. Откройте книгу, чтобы найти её текущие вложения.",
    description:
      "Explanation on the 404 page for a ledger attachment link that is missing or not accessible",
  },
  "common.pageNotFound": {
    message: "Страница не найдена",
    description: "Title for 404 page",
  },
  "common.pageNotFoundDescription": {
    message: "Страница, которую вы ищете, не существует или была перемещена.",
    description: "Description for 404 page",
  },
  "common.paginationNav": {
    message: "пагинация",
    description: "Aria label for pagination navigation",
  },
  "common.previous": {
    message: "Предыдущая",
    description: "Text label for previous page button",
  },
  "common.relatedPages": {
    message: "Связанные страницы",
    description: "Aria label for related pages navigation",
  },
  "common.save": {
    message: "Сохранить",
    description: "Button label to save changes",
  },
  "common.saving": {
    message: "Сохранение...",
    description: "Saving state message",
  },
  "common.seeAlso": {
    message: "Связанные страницы",
    description: "Heading for related pages navigation section",
  },
  "common.selectAView": {
    message: "Выберите вид",
    description: "Placeholder for responsive tab trigger",
  },
  "common.dashboardNavigation": {
    message: "Панель",
    description:
      "Accessible name for the dashboard sidebar navigation landmark",
  },
  "common.dateInputFormat": {
    message: "Введите дату в формате {pattern} или {iso}",
    description:
      "Tooltip on date inputs naming the accepted formats. {pattern} is the active language's date order and {iso} is the ISO fallback.",
  },
  "common.selectDate": {
    message: "Выберите дату",
    description: "Screen reader label for date picker button",
  },
  "common.userMenu": {
    message: "Меню пользователя",
    description: "Accessible name for the user account menu trigger",
  },
  "common.settings": {
    message: "Настройки",
    description: "Navigation label for settings page",
  },
  "common.sidebar": {
    message: "Боковая панель",
    description: "Title for sidebar",
  },
  "common.sidebarDescription": {
    message: "Отображает мобильную боковую панель.",
    description: "Description of mobile sidebar for screen readers",
  },
  "common.skipToContent": {
    message: "Перейти к основному содержимому",
    description:
      "Skip link that moves keyboard focus past the primary sidebar into the main content region",
  },
  "common.stars": {
    message: "Звёзды",
    description: "Navigation label for starred ledgers page",
  },
  "common.status": {
    message: "Статус",
    description: "Table column header for status",
  },
  "common.toggleAccountChildren": {
    message: "Развернуть или свернуть дочерние счета {account}",
    description:
      "Accessible name for statement hierarchy expand/collapse buttons",
  },
  "common.toggleSidebar": {
    message: "Переключить боковую панель",
    description: "Tooltip for toggle sidebar button",
  },
  "common.tryAgain": {
    message: "Попробовать снова",
    description: "Button to retry failed action",
  },
  "common.unexpectedError": {
    message: "Произошла непредвиденная ошибка при загрузке книги.",
    description: "Generic unexpected error message",
  },
  "common.unknown": {
    message: "Неизвестно",
    description: "Placeholder for unknown or missing values",
  },
  "common.updating": {
    message: "обновление...",
    description: "Updating state message",
  },
  "common.upgradeToPro": {
    message: "Перейти на Pro",
    description:
      "Short CTA button shown in the sidebar directive-usage indicator once a ledger is approaching or over its free-tier directive limit",
  },
  "common.billedTwiceAppStore": {
    message:
      "Вы платите дважды: через Stripe и App Store. Отмените одну подписку в разделе «Оплата» или на iPhone или iPad.",
    description:
      "Banner: an account billed by Stripe and the App Store at once",
  },
  "common.billedTwiceGooglePlay": {
    message:
      "Вы платите дважды: через Stripe и Google Play. Отмените одну подписку в разделе «Оплата» или в Google Play.",
    description: "Banner: an account billed by Stripe and Google Play at once",
  },
  "common.billedTwiceByStores": {
    message:
      "Вы платите дважды: продлеваются две подписки в магазинах. Отмените одну там, где вы её купили.",
    description: "Banner: an account with two store subscriptions renewing",
  },
  "common.googlePlayPaymentProblem": {
    message:
      "Google Play не удалось списать оплату за этот тарифный план. Обновите способ оплаты, чтобы сохранить его.",
    description: "Banner: Google Play could not collect a renewal",
  },
  "common.upgradeInIosApp": {
    message: "Обновите тариф в приложении для iOS",
    description: "Where an App Store subscriber upgrades",
  },
  "common.upgradeInAndroidApp": {
    message: "Обновите тариф в приложении для Android",
    description: "Where a Google Play subscriber upgrades",
  },
  "common.ownerCanRaiseLimit": {
    message: "Увеличить этот лимит может только владелец этой книги.",
    description: "A collaborator at a limit only the ledger owner can raise",
  },
  "common.ledgerSize": {
    message: "Размер книги",
    description:
      "Label in the sidebar usage card: the space the open ledger's files take, attached documents included",
  },
  "common.ledgerSizeUsage": {
    message: "{used} из {limit}",
    description:
      "The open ledger's size against the limit its owner's plan sets, in the sidebar usage card, e.g. '12.3 MB of 100 MB'. {used} and {limit} are sizes already written with their units",
  },
  "common.ledgerSizeLimitApproaching": {
    message: "Вы приближаетесь к лимиту размера этой книги",
    description:
      "The ledger owner, in the sidebar usage card, when the ledger's size is between 90% and 100% of the plan's size limit",
  },
  "common.ledgerSizeLimitReached": {
    message:
      "Эта книга достигла лимита размера. Удаление файлов или записей освобождает место.",
    description:
      "The ledger owner, in the sidebar usage card, when the ledger's size has reached the plan's size limit",
  },
  "common.upgradeForSpace": {
    message: "Получить больше места",
    description:
      "Short button in the sidebar usage card that opens Billing on the next plan, whose ledgers may be larger",
  },
  "common.ownerLedgerSizeLimit": {
    message:
      "Эта книга близка к лимиту размера владельца ({limit}). Удаление файлов или записей освобождает место; увеличить лимит может только владелец.",
    description:
      "A collaborator, in the sidebar usage card, when the ledger is at 90% or more of the size limit its owner's plan sets. {limit} is a size such as '100 MB'",
  },
  "common.upgradeToUnlock": {
    message: "Обновите, чтобы разблокировать",
    description: "Button text to upgrade subscription",
  },
  "common.userEmailFallback": {
    message: "пользователь@пример.com",
    description: "Fallback email when user email is not available",
  },
  "common.userFallback": {
    message: "Пользователь",
    description: "Fallback username when user data is not available",
  },
  "common.download": {
    message: "Скачать",
    description: "Auto-generated from code usage",
  },
  "common.downloadFailed": {
    message: "Не удалось скачать файл. Попробуйте ещё раз.",
    description:
      "Error shown when the browser could not generate a file download",
  },
  "common.moreActions": {
    message: "Ещё действия",
    description: "Label for dropdown menu with additional actions",
  },
  "common.learnMore": {
    message: "Подробнее",
    description: "Link text to learn more about a topic",
  },
  "common.pageDescription.account": {
    message:
      "Просмотр детальной информации о счете для {ledgerName}. Анализируйте транзакции, балансы и историю счета.",
    description: "Description for account page",
  },
  "common.pageDescription.ask": {
    message:
      "Проверяйте балансы и транзакции или прикрепляйте чеки и выписки (PDF, CSV, изображения), чтобы обновлять {ledgerName}.",
    description: "Description for AI ask page",
  },
  "common.pageDescription.balanceSheet": {
    message:
      "Просмотр бухгалтерского баланса для {ledgerName}. Анализируйте активы, обязательства и капитал в любой момент времени.",
    description: "Description for balance sheet page",
  },
  "common.pageDescription.cashFlow": {
    message:
      "Просмотр отчета о движении денежных средств для {ledgerName}. Отслеживайте операционные, инвестиционные и финансовые денежные потоки во времени.",
    description: "Description for cash flow page",
  },
  "common.pageDescription.commodities": {
    message:
      "Просматривайте пары котировок, записанные в {ledgerName}, и историю обменного курса каждой из них.",
    description: "Description for commodities page",
  },
  "common.pageDescription.documents": {
    message:
      "Просматривайте документы, прикрепленные к транзакциям в {ledgerName}. Просматривайте квитанции, счета и подтверждающую документацию.",
    description: "Description for documents page",
  },
  "common.pageDescription.errors": {
    message:
      "Просмотр ошибок парсинга и валидации в {ledgerName}. Исправьте проблемы, чтобы обеспечить точные финансовые отчеты.",
    description: "Description for errors page",
  },
  "common.pageDescription.events": {
    message:
      "Просматривайте директивы событий, записанные в {ledgerName}. У каждой записи есть дата, тип и описание — например, смена места жительства или работодателя.",
    description: "Description for events page",
  },
  "common.pageDescription.holdings": {
    message:
      "Анализируйте свои текущие владения и портфель в {ledgerName}. Просматривайте распределение активов, рыночные стоимости и нереализованную прибыль.",
    description: "Description for holdings page",
  },
  "common.pageDescription.import": {
    message:
      "Добавьте транзакции в {ledgerName} из банковских выписок или чеков. Поддерживает CSV, PDF, OFX и изображения до 10 МБ.",
    description: "Description for import page",
  },
  "common.pageDescription.incomeStatement": {
    message:
      "Просмотр доходов и расходов для {ledgerName}. Отслеживайте доходы, затраты и рентабельность с течением времени.",
    description: "Description for income statement page",
  },
  "common.pageDescription.overview": {
    message:
      "Финансовая панель для {ledgerName}. Просматривайте балансы счетов, тренды чистой стоимости и сводки доходов/расходов.",
    description: "Description for overview page",
  },
  "common.pageDescription.query": {
    message:
      "Выполняйте запросы BQL (Beancount Query Language) к {ledgerName}. Фильтруйте и анализируйте финансовые данные с синтаксисом, похожим на SQL.",
    description: "Description for query page",
  },
  "common.pageDescription.settings": {
    message:
      "Настройте параметры для {ledgerName}. Управляйте названием, описанием, видимостью и соавторами книги.",
    description: "Description for settings page",
  },
  "common.pageDescription.statistics": {
    message:
      "Просмотр статистики книги для {ledgerName}. Анализируйте количество транзакций, использование счетов и метрики качества данных.",
    description: "Description for statistics page",
  },
  "common.pageDescription.trialBalance": {
    message:
      "Просмотр оборотно-сальдовой ведомости для {ledgerName}. Убедитесь, что дебеты равны кредитам по всем счетам.",
    description: "Description for trial balance page",
  },
  "common.postings": {
    message: "Проводки",
    description: "Auto-generated from code usage",
  },
  "common.relatedLinks.balanceSheet": {
    message: "Бухгалтерский баланс",
    description: "Link label for balance sheet page",
  },
  "common.relatedLinks.cashFlow": {
    message: "Движение денежных средств",
    description: "Link label for cash flow page",
  },
  "common.relatedLinks.commodities": {
    message: "Товары",
    description: "Link label for commodities page",
  },
  "common.relatedLinks.documents": {
    message: "Документы",
    description: "Link label for documents page",
  },
  "common.relatedLinks.errors": {
    message: "Ошибки",
    description: "Link label for errors page",
  },
  "common.relatedLinks.events": {
    message: "События",
    description: "Link label for events page",
  },
  "common.relatedLinks.files": {
    message: "Файлы",
    description: "Link label for files page",
  },
  "common.relatedLinks.holdings": {
    message: "Владения",
    description: "Link label for holdings page",
  },
  "common.relatedLinks.import": {
    message: "Импорт",
    description: "Link label for import page",
  },
  "common.relatedLinks.incomeStatement": {
    message: "Отчёт о прибылях и убытках",
    description: "Link label for income statement page",
  },
  "common.relatedLinks.journal": {
    message: "Журнал",
    description: "Link label for journal page",
  },
  "common.relatedLinks.overview": {
    message: "Обзор",
    description: "Link label for overview page",
  },
  "common.relatedLinks.query": {
    message: "Запрос",
    description: "Link label for query page",
  },
  "common.relatedLinks.statistics": {
    message: "Статистика",
    description: "Link label for statistics page",
  },
  "common.relatedLinks.trialBalance": {
    message: "Оборотно-сальдовая ведомость",
    description: "Link label for trial balance page",
  },
  "common.relatedLinks.versionHistory": {
    message: "История версий",
    description: "Link label for version history page",
  },
  "common.results": {
    message: "Результаты",
    description: "Auto-generated from code usage",
  },
  "common.success": {
    message: "Успешно",
    description: "Auto-generated from code usage",
  },
  "common.assets": {
    message: "Активы",
    description: "Assets category in accounting",
  },
  "component.conversionSelect.atCost": {
    message: "По себестоимости",
    description: "Conversion option for cost-based display",
  },
  "component.conversionSelect.atMarketValue": {
    message: "По рыночной стоимости",
    description: "Conversion option for market value display",
  },
  "common.reports": {
    message: "Отчёты",
    description: "Navigation group label for financial reports",
  },
  "common.advanced": {
    message: "Дополнительно",
    description: "Navigation group label for advanced ledger tools",
  },
  "common.helpAndSupport": {
    message: "Помощь и поддержка",
    description: "Accessible label for the help and support menu",
  },
  "common.helpCenter": {
    message: "Справочный центр",
    description: "Menu item linking to product documentation",
  },
  "common.helpCenterDescription": {
    message: "Просмотрите руководства и документацию",
    description: "Description for the help center menu item",
  },
  "common.communitySupport": {
    message: "Поддержка сообщества",
    description: "Menu item linking to the community support channel",
  },
  "common.communitySupportDescription": {
    message: "Задайте вопрос сообществу в Telegram",
    description: "Description for the community support menu item",
  },
  "common.requestFeature": {
    message: "Предложить функцию",
    description: "Menu item linking to the feature request page on GitHub",
  },
  "common.requestFeatureDescription": {
    message: "Поделитесь идеями или сообщите об ошибках на GitHub",
    description: "Description for the request a feature menu item",
  },
  "common.balanceSheet": {
    message: "Бухгалтерский баланс",
    description: "Navigation label for balance sheet financial report",
  },
  "component.searchControls.filters": {
    message: "Фильтры",
    description: "Button that opens reporting filters on narrow layouts",
  },
  "component.searchControls.done": {
    message: "Готово",
    description:
      "Button at the foot of the phone filter sheet: filters apply as they are chosen, so this returns to the results",
  },
  "component.searchControls.filtersTitle": {
    message: "Фильтры",
    description: "Title of the narrow reporting filters sheet",
  },
  "component.searchControls.filtersDescription": {
    message: "Измените период, счёт или payee/тег для этой страницы.",
    description: "Description under the narrow filters sheet title",
  },
  "component.searchControls.clearAll": {
    message: "Очистить всё",
    description: "Button text to clear all filters",
  },
  "component.conversionSelect.convertedTo": {
    message: "Конвертировано в",
    description: "Prefix for currency conversion option",
  },
  "component.intervalSelect.daily": {
    message: "Ежедневно",
    description: "Daily interval option",
  },
  "common.equity": {
    message: "Собственный капитал",
    description: "Equity category in accounting",
  },
  "component.errorState.title": {
    message: "Ошибка загрузки данных",
    description: "Error message when data fails to load",
  },
  "common.expenses": {
    message: "Расходы",
    description: "Expenses category in accounting",
  },
  "component.searchControls.failedToLoad": {
    message: "Не удалось загрузить параметры фильтрации",
    description: "Error message when filter options fail to load",
  },
  "component.searchControls.filterByTagPayee": {
    message: "Фильтр по тегу, получателю платежа, ...",
    description: "Placeholder for filter input with tags and payees",
  },
  "component.markFilterLink.filterJournal": {
    message: "Фильтровать журнал по {mark}",
    description:
      "Accessible name and tooltip of a #tag or ^link badge that opens the Journal filtered by it; {mark} is the tag or link, prefix included",
  },
  "component.markFilterLink.addToFilter": {
    message: "Фильтровать по {mark}",
    description:
      "Accessible name and tooltip of a #tag or ^link on a Journal row that adds it to the filter of the list it is in; {mark} is the tag or link, prefix included",
  },
  "common.income": {
    message: "Доходы",
    description: "Income category in accounting",
  },
  "common.cashFlow": {
    message: "Движение денежных средств",
    description: "Navigation label for cash flow financial report",
  },
  "common.incomeStatement": {
    message: "Отчёт о прибылях и убытках",
    description: "Navigation label for income statement financial report",
  },
  "common.liabilities": {
    message: "Обязательства",
    description: "Liabilities category in accounting",
  },
  "common.netProfit": {
    message: "Чистая прибыль",
    description: "Label for net profit section",
  },
  "common.netWorth": {
    message: "Чистая стоимость",
    description: "Label for net worth section",
  },
  "component.accountCombobox.noAccountsFound": {
    message: "Счета не найдены",
    description: "Message when no accounts match search",
  },
  "component.suggestions.unavailable": {
    message:
      "Не удалось загрузить подсказки. Вы всё равно можете ввести значение.",
    description:
      "Notice under a form field when its suggestions failed to load; the field still accepts typed text",
  },
  "component.sourceFileCombobox.placeholder": {
    message: "Поиск файлов...",
    description: "Placeholder for ledger file search",
  },
  "component.sourceFileCombobox.noFilesFound": {
    message: "Файлы не найдены",
    description: "Message when no ledger files match search",
  },
  "component.emptyState.title": {
    message: "Данные недоступны",
    description: "Title when no data is available",
  },
  "component.emptyState.noDataForFilters": {
    message: "Нет данных для выбранных фильтров",
    description: "Auto-generated from code usage",
  },
  "component.combobox.noMatchesFound": {
    message: "Совпадения не найдены",
    description: "Message when search returns no results in combobox",
  },
  "component.ledgerActivity.committed": {
    message: "Изменение в {ledger}",
    description:
      "Activity line for a commit to a ledger, on the dashboard home's Activity feed and a profile's Recent Activity; {ledger} is the ledger's name",
  },
  "component.ledgerActivity.created": {
    message: "Создана книга {ledger}",
    description:
      "Activity line for a newly created ledger, on the dashboard home's Activity feed and a profile's Recent Activity; {ledger} is the ledger's name",
  },
  "common.overview": {
    message: "Обзор",
    description: "Navigation label for overview/dashboard page",
  },
  "component.errorState.retry": {
    message: "Пожалуйста, попробуйте позже",
    description: "Generic retry message",
  },
  "component.intervalSelect.quarterly": {
    message: "Ежеквартально",
    description: "Quarterly interval option",
  },
  "component.accountCombobox.placeholder": {
    message: "Поиск счетов...",
    description: "Placeholder for account search",
  },
  "component.accountCombobox.accountList": {
    message: "Счета",
    description:
      "Accessible name of the list of accounts under the account search field",
  },
  "component.conversionSelect.placeholder": {
    message: "Выберите конвертацию",
    description: "Placeholder for conversion select dropdown",
  },
  "component.intervalSelect.placeholder": {
    message: "Выберите временной период",
    description: "Placeholder for interval select dropdown",
  },
  "component.searchControls.time": {
    message: "Время",
    description: "Placeholder for time filter",
  },
  "common.trialBalance": {
    message: "Оборотно-сальдовая ведомость",
    description: "Navigation label for trial balance report",
  },
  "component.combobox.placeholder": {
    message: "Введите для поиска...",
    description: "Placeholder for search input in filter combobox",
  },
  "component.conversionSelect.units": {
    message: "Единицы",
    description: "Conversion option for unit display",
  },
  "component.intervalSelect.yearly": {
    message: "Ежегодно",
    description: "Yearly interval option",
  },
  "component.intervalSelect.fiscalYear": {
    message: "По финансовым годам",
    description:
      "Fiscal year interval option, shown when the ledger's fiscal year is not the calendar year",
  },
  "component.intervalSelect.fiscalQuarter": {
    message: "По финансовым кварталам",
    description:
      "Fiscal quarter interval option, shown when the ledger's fiscal year starts on the first of a month",
  },
  "component.searchControls.account": {
    message: "Счёт",
    description: "Placeholder for account filter",
  },
  "common.error": {
    message: "Ошибка",
    description: "Generic error label",
  },
  "common.draftSessionSignedOut": {
    message:
      "Вы вышли из аккаунта. Снова войдите в новой вкладке и вернитесь сюда, чтобы сохранить введённый текст.",
    description:
      "Notice next to an unsaved draft kept open when the user is signed out",
  },
  "common.signInRequired": {
    message: "Требуется вход",
    description:
      "Badge of a ledger's error page when the user must sign in to see it",
  },
  "common.errors.unauthenticated": {
    message: "Войдите, чтобы продолжить.",
    description: "Error shown when the user must sign in (UNAUTHENTICATED)",
  },
  "common.errors.forbidden": {
    message: "У вас нет прав для выполнения этого действия.",
    description: "Error shown when the user lacks permission (FORBIDDEN)",
  },
  "common.errors.notFound": {
    message: "Запрошенный ресурс не найден.",
    description: "Error shown when a resource does not exist (NOT_FOUND)",
  },
  "common.errors.badUserInput": {
    message:
      "Некоторые введённые данные недействительны. Проверьте их и попробуйте снова.",
    description: "Error shown for invalid client input (BAD_USER_INPUT)",
  },
  "common.errors.fileContentTooLarge": {
    message:
      "Размер файла не должен превышать 1 МиБ. Разделите его на более мелкие файлы и повторите попытку.",
    description:
      "Shown after a whole-file write is refused for its size. MiB is mebibyte.",
  },
  "common.discardDraftTitle": {
    message: "Отменить введённое?",
    description:
      "Title of the confirmation before a dialog with unsaved input closes",
  },
  "common.discardDraftDescription": {
    message: "Введённые данные не сохранены.",
    description:
      "Body of the confirmation before a dialog with unsaved input closes",
  },
  "common.keepEditing": {
    message: "Продолжить редактирование",
    description: "Button that keeps the dialog and its unsaved input open",
  },
  "common.discardDraft": {
    message: "Отменить",
    description: "Button that closes the dialog and discards its unsaved input",
  },
  "common.leaveReadingTitle": {
    message: "Уйти, пока ИИ работает?",
    description:
      "Title of the question before leaving a page while AI reads an uploaded receipt or statement, or suggests accounts (AI Fill)",
  },
  "common.leaveReadingDescription": {
    message:
      "Если вы уйдёте сейчас, результат будет потерян, а новая попытка снова израсходует ИИ-токены.",
    description:
      "Body of the question before leaving a page while AI reads an uploaded receipt or statement, or suggests accounts (AI Fill)",
  },
  "common.leaveReadingStay": {
    message: "Остаться",
    description: "Button that stays on the page until AI is done",
  },
  "common.leaveReadingLeave": {
    message: "Уйти со страницы",
    description: "Button that leaves the page and gives up AI's result",
  },
  "common.amountRecordedAs": {
    message: "Будет записано как {value}",
    description:
      "Shown under an amount field when the booked ledger decimal differs from what was typed, such as 4,50 recorded as 4.50; {value} is that decimal",
  },
  "common.amountAmbiguous": {
    message: "Какую сумму вы имеете в виду под «{text}»?",
    description:
      "Question under an amount field when a lone separator before three digits could be a thousands group or a decimal, as in 4.500 in German; buttons with both readings follow it. {text} is what was typed",
  },
  "common.currencyFormat": {
    message: "Укажите валюту заглавными латинскими буквами, например USD.",
    description:
      "Form validation for a currency that is not in Beancount's commodity syntax, such as a lowercase usd",
  },
  "common.amountTooLong": {
    message: "Сумма может содержать не более 28 цифр.",
    description: "Form validation for an amount past the ledger's 28 digits",
  },
  "common.errors.invalidCurrency": {
    message:
      "«{value}» — недопустимая валюта. Указывайте валюты заглавными латинскими буквами, например USD.",
    description:
      "The ledger refused a write because a currency is not valid; {value} is the currency as typed",
  },
  "common.errors.invalidAmount": {
    message:
      "«{value}» — недопустимая сумма. Введите число не длиннее 28 цифр.",
    description:
      "The ledger refused a write because an amount is not a number it can read; {value} is the amount as sent",
  },
  "common.errors.amountTooLong": {
    message:
      "«{value}» содержит больше 28 цифр. Сумма может содержать не более 28 цифр.",
    description:
      "The ledger refused a write because an amount has more than 28 digits; {value} is the amount as sent",
  },
  "common.errors.invalidAccount": {
    message: "«{value}» — недопустимое имя счёта.",
    description:
      "The ledger refused a write because an account name is not valid; {value} is the name as typed",
  },
  "common.errors.invalidTag": {
    message: "«{value}» — недопустимый тег.",
    description:
      "The ledger refused a write because a tag is not valid; {value} is the tag as typed",
  },
  "common.errors.invalidLink": {
    message: "«{value}» — недопустимая ссылка.",
    description:
      "The ledger refused a write because a link is not valid; {value} is the link as typed",
  },
  "common.errors.invalidFlag": {
    message: "«{value}» — недопустимый флаг.",
    description:
      "The ledger refused a write because a flag is not valid; {value} is the flag as typed",
  },
  "common.errors.invalidTimeFilter": {
    message:
      "Фильтр времени — не дата и не период, понятные этой книге. Попробуйте 2026, 2026-08, 2026-Q3, month или диапазон вроде 2026-01 - 2026-06.",
    description:
      "Error when the header Time filter cannot be parsed; examples are literal filter syntax",
  },
  "common.errors.reversedTimeFilter": {
    message:
      "Конец периода указан раньше его начала. Укажите сначала более раннюю дату, например 2026-01 - 2026-06.",
    description:
      "Error when the header Time range ends before it begins. The example is literal filter syntax",
  },
  "common.errors.invalidFilterExpression": {
    message:
      'Не удаётся прочитать выражение фильтра. Проверьте кавычки и синтаксис, например payee:"Coffee" или #trip.',
    description:
      "Error when the header payee/tag filter expression cannot be parsed; examples are literal filter syntax",
  },
  "common.errors.filterPatternTooLong": {
    message:
      "Шаблон в поле «Фильтр» слишком длинный. Используйте не более 256 символов.",
    description:
      "Error when a regular expression in the header Filter field exceeds 256 characters",
  },
  "common.errors.filterPatternTooComplex": {
    message:
      "Шаблон в поле «Фильтр» слишком сложный. Повторяющаяся часть может совпасть с одним и тем же текстом несколькими способами. Уберите лишний повтор, например «.*».",
    description:
      "Error when a regular expression in the header Filter field contains ambiguous repeats. Keep .* as written.",
  },
  "common.errors.filterTooDeep": {
    message:
      "Глубина вложенности выражения в поле «Фильтр» превышает 100 уровней. Уберите лишние скобки или повторяющиеся знаки минуса.",
    description:
      "Error when the expression in the header Filter field exceeds 100 nested levels",
  },
  "common.errors.tooManyIntervals": {
    message:
      "Этот отчёт разбился бы на большее число интервалов, чем может показать один отчёт (не больше десяти лет по дням). Выберите более длинный интервал или сузьте фильтр времени.",
    description:
      "Error when the ledger refuses a report because its interval splits the period into more intervals than one report holds (3,660, ten years of days); the reader can pick a longer interval or narrow the header Time filter",
  },
  "common.errors.unsupportedConversion": {
    message:
      "Этот отчёт нельзя конвертировать в выбранную валюту. Выберите другую конвертацию.",
    description:
      "Error when the server refuses a report's conversion (the Converted to <currency> choice in the report's conversion selector); the selector is shown below the message so the reader can pick another conversion, such as At Cost",
  },
  "common.errors.invalidAccountFilter": {
    message:
      "Фильтр счёта — не имя счёта и не шаблон, который эта книга может прочитать. Попробуйте Expenses:Food или шаблон вроде Assets:Bank:(Checking|Savings) или .*Food.*.",
    description:
      "Error when the header Account filter is neither an account name nor a pattern the ledger can compile; examples are literal account syntax",
  },
  "common.errors.accountFilterTooLong": {
    message:
      "Фильтр по счёту слишком длинный. Используйте не более 256 символов.",
    description: "Error when the header Account filter exceeds 256 characters",
  },
  "common.errors.accountFilterTooComplex": {
    message:
      "Шаблон фильтра по счёту слишком сложный. Повторяющаяся часть может совпасть с одним и тем же текстом несколькими способами. Уберите лишний повтор, например «.*».",
    description:
      "Error when the header Account filter contains ambiguous repeats. Keep .* as written.",
  },
  "common.errors.validationFailed": {
    message:
      "Проверка данных не пройдена. Проверьте введённые данные и попробуйте снова.",
    description: "Error shown when input validation fails (VALIDATION_FAILED)",
  },
  "common.errors.billedByAppStore": {
    message:
      "Этот тарифный план оплачивается через App Store. Управляйте им на iPhone или iPad: Настройки → ваше имя → Подписки.",
    description:
      "A Stripe action refused because the App Store bills this plan (BILLED_BY_STORE)",
  },
  "common.errors.billedByGooglePlay": {
    message:
      "Этот тарифный план оплачивается через Google Play. Управляйте им на странице подписок Google Play.",
    description:
      "A Stripe action refused because Google Play bills this plan (BILLED_BY_STORE)",
  },
  "common.errors.ownerLimitReached": {
    message:
      "Эта книга достигла лимита тарифного плана владельца. Владелец может его увеличить.",
    description:
      "A limit set by the ledger owner's plan (RESOURCE_LIMIT_REACHED, LEDGER_OWNER)",
  },
  "common.errors.limitReached": {
    message: "Вы достигли лимита, который не меняется при обновлении тарифа.",
    description: "A limit no plan sets (RESOURCE_LIMIT_REACHED with no owner)",
  },
  "common.errors.ledgerSizeLimitReached": {
    message:
      "Это изменение превысило бы лимит размера книги. Удаление файлов или записей освобождает место, а увеличить лимит может только тариф владельца книги.",
    description:
      "A write refused because the ledger would grow past the size limit its owner's plan sets (RESOURCE_LIMIT_REACHED, resource ledgerSizeKb), where the sizes are not known",
  },
  "common.errors.ledgerSizeOwnerUpgrade": {
    message:
      "После этого изменения размер книги составил бы {size}, больше её лимита в {limit}. Удалите файлы или записи, чтобы освободить место, или перейдите на более высокий тариф, чтобы увеличить лимит.",
    description:
      "The ledger's owner, where billing is shown: a write refused because the ledger would grow past its plan's size limit. {size} is the size the change would leave and {limit} the limit, both written with units, such as '100.4 MB' and '100 MB'",
  },
  "common.errors.ledgerSizeOwner": {
    message:
      "После этого изменения размер книги составил бы {size}, больше её лимита в {limit}. Удалите файлы или записи, чтобы освободить место.",
    description:
      "The ledger's owner, where billing is hidden (inside the mobile app): a write refused because the ledger would grow past its plan's size limit. {size} is the size the change would leave and {limit} the limit, both written with units",
  },
  "common.errors.ledgerSizeOwnerPlan": {
    message:
      "После этого изменения размер книги составил бы {size}, больше её лимита в {limit}. Удаление файлов или записей освобождает место; увеличить лимит может только владелец книги.",
    description:
      "A collaborator (or a reader not known to be the owner): a write refused because the ledger would grow past the size limit its owner's plan sets; no purchase is offered. {size} is the size the change would leave and {limit} the limit, both written with units",
  },
  "common.errors.entryMaybeSaved": {
    message:
      "Эта запись ещё сохранялась, поэтому она, возможно, уже есть в вашей книге. Проверьте журнал, прежде чем сохранять её снова.",
    description:
      "Shown when an entry save was still in progress after every retry (w3-routine/m61)",
  },
  "common.errors.ledgerCreateUnconfirmed": {
    message:
      "Сервер не подтвердил создание книги. Выберите «Создать книгу» ещё раз; вторая книга не появится.",
    description:
      "Shown when no answer came back to a new ledger, which may exist: creating it again opens it. Names the button of page.dashboard.createLedger",
  },
  "common.errors.conflict": {
    message:
      "Это изменение конфликтует с текущим состоянием. Обновите страницу и попробуйте снова.",
    description:
      "Error shown when a change conflicts with current state (CONFLICT)",
  },
  "common.errors.rateLimited": {
    message: "Слишком много запросов. Подождите немного и попробуйте снова.",
    description: "Error shown when the user is rate limited (RATE_LIMITED)",
  },
  "common.errors.internal": {
    message: "Произошла ошибка на нашей стороне. Попробуйте позже.",
    description:
      "Error shown for unexpected server errors (INTERNAL_SERVER_ERROR)",
  },
  "common.errors.serviceUnavailable": {
    message: "Сервис временно недоступен. Повторите попытку чуть позже.",
    description:
      "Error shown when a backing service is down (SERVICE_UNAVAILABLE)",
  },
  "common.errors.aiTokensUsed": {
    message: "На эту попытку ушла часть ИИ-токенов этого месяца.",
    description:
      "Follows the message of a failed AI request, such as a parse or a category suggestion, that the AI had answered, so it counts in the month's AI tokens",
  },
  "common.errors.resourceLimitReached": {
    message:
      "Вы достигли лимита вашего тарифа. Обновите тариф, чтобы продолжить.",
    description:
      "Error shown when a plan resource limit is hit (RESOURCE_LIMIT_REACHED)",
  },
  "common.errors.operationNotAllowed": {
    message: "Это действие запрещено.",
    description:
      "Error shown when business rules forbid the action (OPERATION_NOT_ALLOWED)",
  },
  "common.errors.premiumRequired": {
    message: "Эта функция требует подписки Premium.",
    description:
      "Error shown when a feature needs a premium plan (PREMIUM_REQUIRED)",
  },
  "common.errors.unbalanced": {
    message: "Проводки не сбалансированы. Измените сумму и попробуйте снова.",
    description:
      "Error shown when the ledger refuses a transaction whose postings do not balance (UNBALANCED)",
  },
  "common.errors.notConfigured": {
    message: "Эта функция не настроена на этом сервере.",
    description:
      "Lead-in shown before the server's own message and operator hint when the deployment has not configured a feature, such as the AI model or file storage (CONFIGURATION_ERROR)",
  },
  "common.writeLeftErrors": {
    message: "Сохранено, но в книге теперь есть ошибка: {error}",
    description:
      "Warning after a write that succeeded but left the ledger with a new validation error; {error} is the first new error",
  },
  "common.viewErrors": {
    message: "Показать ошибки",
    description: "Action that opens the ledger's Errors page",
  },
  "common.errors.wouldBreakLedger": {
    message: "Это добавит ошибку в вашу книгу: {detail}",
    description:
      "Error shown when the ledger refuses entries that would add bean-check errors; {detail} is the ledger’s own error text, e.g. Duplicate open directive for Assets:Cash (main.bean:74)",
  },
  "common.errors.network": {
    message:
      "Проблема с подключением. Проверьте интернет-соединение и попробуйте снова.",
    description:
      "Error shown when the network request itself fails (offline, DNS)",
  },
  "common.errors.generic": {
    message: "Что-то пошло не так. Попробуйте снова.",
    description: "Generic fallback error message for unrecognized errors",
  },
  "common.errorBoundary.title": {
    message: "Что-то пошло не так",
    description: "Title of the error boundary fallback panel",
  },
  "common.errorBoundary.description": {
    message:
      "Не удалось отобразить этот раздел. Остальная часть страницы должна работать.",
    description: "Body of the error boundary fallback panel",
  },
  "common.errorBoundary.updateTitle": {
    message: "Доступна новая версия",
    description:
      "Title of the error boundary fallback when the page predates a deploy",
  },
  "common.errorBoundary.updateDescription": {
    message:
      "Эта страница обновилась, пока была открыта. Перезагрузите её, чтобы продолжить.",
    description:
      "Body of the error boundary fallback when the page predates a deploy",
  },
  "common.reloadPage": {
    message: "Перезагрузить страницу",
    description: "Button that reloads the whole page",
  },
  "common.copyCode": {
    message: "Копировать код",
    description: "Aria label for the copy button on code blocks",
  },
  "common.copiedToClipboard": {
    message: "Скопировано в буфер обмена",
    description: "Toast after content was copied to the clipboard",
  },
  "common.copyFailed": {
    message: "Не удалось скопировать",
    description: "Toast when copying to the clipboard failed",
  },
  "common.outOfDateRefresh": {
    message: "Устарело — нажмите, чтобы обновить",
    description: "Tooltip for refreshing a stale ledger",
  },
  "common.ledgerRefreshing": {
    message: "Обновление книги учёта…",
    description:
      "Notification after the reader starts refreshing a stale ledger",
  },
  "common.printoutOutOfDate": {
    message:
      "Эта распечатка может быть неактуальной: не удалось обновить книгу учёта.",
    description:
      "Line at the top of a printed ledger page or statement whose last refresh failed",
  },
  "common.view": {
    message: "Посмотреть",
    description: "Accessible label for a view selector",
  },
  "common.today": {
    message: "Сегодня",
    description: "Button that selects today's date",
  },
  "common.author": {
    message: "Автор",
    description: "Label for an author",
  },
  "common.from": {
    message: "Откуда",
    description: "Label for a source branch or account",
  },
  "common.to": {
    message: "Кому",
    description: "Label for a destination branch or account",
  },
  "common.option": {
    message: "Вариант",
    description: "Table heading for an option name",
  },
  "common.value": {
    message: "Значение",
    description: "Table heading for an option value",
  },
  "common.otherBalancesLabel": {
    message: "Все суммы по {account}",
    description:
      "Accessible name for the control that reveals every non-primary commodity amount in a statement row. {account} is the account or summary row name.",
  },
  "common.showLess": {
    message: "Показать меньше",
    description:
      "Label that collapses a revealed list back to its compact form",
  },
  "common.moreCount": {
    message: "+{count} ещё",
    description: "Count of additional hidden items",
  },
  "common.hideCharts": {
    message: "Скрыть графики",
    description: "Accessible label for hiding report charts",
  },
  "common.showCharts": {
    message: "Показать графики",
    description: "Accessible label for showing report charts",
  },
  "component.combobox.useCustomValue": {
    message: "Нажмите Enter, чтобы использовать «{value}»",
    description: "Hint for accepting a custom combobox value",
  },
  "common.whatsNew": {
    message: "Что нового",
    description:
      "Section heading and header control label for product releases",
  },
  "common.whatsNewUnread_one": {
    message: "{count} обновление с вашего последнего визита",
    description:
      "Count of releases published since the user's last visit (singular, contains {count})",
  },
  "common.whatsNewUnread_few": {
    message: "{count} обновления с вашего последнего визита",
    description: "Unread release count (few plural form)",
  },
  "common.whatsNewUnread_many": {
    message: "{count} обновлений с вашего последнего визита",
    description: "Unread release count (many plural form)",
  },
  "common.whatsNewUnread_other": {
    message: "{count} обновления с вашего последнего визита",
    description:
      "Count of releases published since the user's last visit (plural, contains {count})",
  },
  "common.whatsNewMarkRead": {
    message: "Отметить все как прочитанные",
    description: "Button that clears every unread release flag",
  },
  "common.whatsNewChangelog": {
    message: "История изменений",
    description: "Link from the What's new block to the full changelog page",
  },
  "common.whatsNewUnreadFlag": {
    message: "Непрочитано",
    description:
      "Screen-reader label for the ! flag on a release the user has not seen",
  },
  "common.whatsNewReadFlag": {
    message: "Прочитано",
    description:
      "Screen-reader label for the * flag on a release the user has seen",
  },
  "common.whatsNewExpand": {
    message: "Показать последние релизы",
    description:
      "Aria label of the chevron that expands the collapsed What's new line",
  },
  "common.whatsNewCollapse": {
    message: "Скрыть последние релизы",
    description:
      "Aria label of the chevron that collapses the expanded What's new block",
  },
  "common.whatsNewUnread": {
    message: "{count} обновлений с вашего последнего визита",
    description:
      "Base key for plural selection; i18next picks the _one or _other variant",
  },
  "common.whatsNewUpToDate": {
    message: "Вы всё посмотрели",
    description:
      "Description under the What's new heading when every release has been read",
  },
  "common.failedRenewal": {
    message:
      "Не удалось списать оплату за {plan} с {card}. Обновите карту до {date}, чтобы сохранить {plan}.",
    description:
      "Banner while a renewal payment is past due: the card, the plan and the next retry date",
  },
  "common.failedRenewalUpdate": {
    message: "Обновить способ оплаты",
    description: "Button that opens the billing portal to fix a failed renewal",
  },
  "common.failedRenewalYourCard": {
    message: "вашей карты",
    description: "Stands in for the card name when it is unknown",
  },
  "common.failedRenewalDismiss": {
    message: "Скрыть пока",
    description:
      "Accessible name of the button that hides the failed-renewal banner for this session",
  },
  "common.collapseSidebar": {
    message: "Свернуть боковую панель",
    description:
      "Control at the bottom of the ledger sidebar that collapses it to its icon rail",
  },
  "common.expandSidebar": {
    message: "Развернуть боковую панель",
    description:
      "Control at the bottom of the ledger sidebar's icon rail that expands it to show its labels",
  },
  "common.openAccount.currencies": {
    message: "Валюты",
    description:
      "Label of the optional Open Account field naming the only commodities a new account may hold",
  },
  "common.openAccount.currenciesHint": {
    message:
      "Необязательно. Единственные валюты, которые может содержать счёт, например USD или EUR, через запятую. Оставьте пустым, чтобы разрешить любые.",
    description:
      "Help under the Open Account currencies field; left empty, the account is opened without a currency constraint",
  },
  "common.openAccount.booking": {
    message: "Метод списания лотов",
    description:
      "Label of the optional Open Account select choosing how sales reduce the account's lots (Beancount's booking method)",
  },
  "common.openAccount.bookingDefault": {
    message: "По умолчанию для книги",
    description:
      "Booking method choice that writes no method, so the ledger's own default applies",
  },
  "common.openAccount.bookingHint": {
    message: "Необязательно. Как продажа выбирает, какие лоты уменьшить.",
    description: "Help under the Open Account booking method select",
  },
  // Sidebar labels for pages whose own catalog loads with the page (w1/m51).
  "plaid.sidebar.label": {
    message: "Банковская синхронизация",
    description:
      "Main ledger sidebar nav label for the bank/Plaid page — a stable noun that covers both the not-yet-connected (connect a bank) and already-connected (review bank transactions) states, unlike an action phrase such as 'Connect Bank'",
  },
  "page.bql.query": {
    message: "Запрос",
    description: "Sidebar navigation label for the BQL query page",
  },
  "page.budget.budget": {
    message: "Бюджет",
    description: "Page title and label for the budget feature",
  },
  // Shared ledger-page and billing copy; the rest of userSettings loads with
  // the settings pages (w1/m51).
  "userSettings.invite": {
    message: "Пригласить",
    description: "Invite action button",
  },
  "userSettings.dangerZone": {
    message: "Опасная зона",
    description: "Section title for dangerous account actions",
  },
  "userSettings.themeLight": {
    message: "Светлая",
    description: "Light theme option",
  },
  "userSettings.themeSystem": {
    message: "Системная",
    description: "System theme option (follows OS preference)",
  },
  "userSettings.theme": {
    message: "Тема",
    description: "Label for theme selection",
  },
  "userSettings.themeDark": {
    message: "Тёмная",
    description: "Dark theme option",
  },
  "userSettings.currentLanguage": {
    message: "Язык",
    description: "Label showing current language selection",
  },
  "userSettings.monthly": {
    message: "Ежемесячно",
    description: "Monthly frequency option",
  },
  "userSettings.weekly": {
    message: "Еженедельно",
    description: "Weekly frequency option",
  },
  "userSettings.manageOnGooglePlay": {
    message: "Управлять в Google Play",
    description: "Link to Google Play's subscriptions page",
  },
  "userSettings.billing": {
    message: "Оплата",
    description: "Section header for billing management",
  },
  "userSettings.freePlan": {
    message: "Бесплатный тарифный план",
    description: "Display name for the free tier",
  },
  "userSettings.enterprisePlan": {
    message: "Корпоративный",
    description: "Display name for the enterprise tier",
  },
  "userSettings.featureAutomationIntegrations": {
    message: "Расширенная автоматизация и интеграции",
    description: "Plan feature from the pricing table",
  },
  "userSettings.featureMultiEntity": {
    message: "Консолидация нескольких юрлиц",
    description: "Plan feature from the pricing table",
  },
  "userSettings.featureOidcSso": {
    message: "Единый вход (SSO) через OIDC",
    description:
      "Plan feature from the pricing table; OIDC and SSO stay as written",
  },
  "userSettings.featureAutomaticBackups": {
    message: "Автоматическое резервное копирование",
    description: "Plan feature from the pricing table",
  },
  "userSettings.deferredStartAppStore": {
    message:
      "Ваш тарифный план App Store заканчивается {date}. Этот план начнётся тогда же.",
    description: "A Stripe plan that starts when an App Store plan ends",
  },
  "userSettings.overlapGooglePlay": {
    message:
      "Ваш тарифный план Google Play действует до {date}, а за этот план плата спишется сегодня.",
    description:
      "A Stripe plan charged today beside a running Google Play plan",
  },
  "userSettings.deferredStartGooglePlay": {
    message:
      "Ваш тарифный план Google Play заканчивается {date}. Этот план начнётся тогда же.",
    description: "A Stripe plan that starts when a Google Play plan ends",
  },
  "userSettings.billedByAppStore": {
    message: "Оплата через App Store",
    description: "Billing source on the plan card: the App Store",
  },
  "userSettings.overlapAppStore": {
    message:
      "Ваш тарифный план App Store действует до {date}, а за этот план плата спишется сегодня.",
    description: "A Stripe plan charged today beside a running App Store plan",
  },
  "userSettings.billedByGooglePlay": {
    message: "Оплата через Google Play",
    description: "Billing source on the plan card: Google Play",
  },
  // Sidebar, Overview and plan copy; the rest of aiAgent loads with Ask AI
  // (w31-routine/760).
  "aiAgent.title": {
    message: "Спросите Beancount.io",
    description: "Title for AI chat feature",
  },
  "aiAgent.quickAskPlaceholder": {
    message: "Спросите меня о чём-нибудь об этой книге...",
    description: "Placeholder for quick ask input on overview page",
  },
  "aiAgent.ask": {
    message: "Спросить",
    description: "Button text to submit quick question",
  },
  "aiAgent.upgradeTitle": {
    message: "Токенов ИИ осталось мало",
    description: "Title for upgrade panel when near AI usage cap",
  },
  "aiAgent.upgradeDescription": {
    message:
      "Использование токенов за месяц ({used} из {max}). Перейдите на более высокий тариф, чтобы получить больше.",
    description: "Description for upgrade panel showing usage",
  },
  "aiAgent.upgradeCta": {
    message: "Обновить",
    description: "Button text to upgrade plan",
  },
  "aiAgent.premiumTier": {
    message: "Премиум",
    description: "Premium tier name",
  },
  "aiAgent.growthTier": {
    message: "Рост",
    description: "Growth tier name",
  },
  "aiAgent.organizationTier": {
    message: "Организация",
    description: "Organization tier name",
  },
  "aiAgent.perMonth": {
    message: "/мес",
    description: "Per month pricing suffix",
  },
  "aiAgent.tokensPerMonth": {
    message: "{count} токенов / месяц",
    description: "Number of AI tokens included in a tier",
  },
  "aiAgent.popular": {
    message: "Популярный",
    description: "Badge label for the most popular tier",
  },
  // Named outside their own pages, which load the rest of their keys
  // (w31-routine/761).
  "journal.addNewJournalEntry": {
    message: "Добавить новую запись в журнал",
    description: "Aria label for add new journal entry button",
  },
  "journal.balance": {
    message: "Баланс",
    description: "Balance entry type",
  },
  "journal.close": {
    message: "Закрыть",
    description: "Close account entry type filter",
  },
  "journal.custom": {
    message: "Произвольный",
    description: "Custom entry type filter",
  },
  "journal.commodity": {
    message: "Товар",
    description: "Name of the Commodity directive type",
  },
  "journal.event": {
    message: "Событие",
    description: "Name of the Event directive type",
  },
  "journal.query": {
    message: "Запрос",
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
    message: "Запись не найдена в книге {ledgerName}",
    description: "Heading for a missing entry in the named ledger",
  },
  "journal.entryLinkChanged": {
    message:
      "Возможно, запись изменили или удалили. При редактировании записи ссылка на неё меняется.",
    description: "Explains why a previously copied entry link may stop working",
  },
  "journal.journal": {
    message: "Журнал",
    description: "Navigation label for journal/transaction history page",
  },
  "journal.newEntry": {
    message: "Новая запись",
    description: "Dialog title for creating new journal entry",
  },
  "journal.noCurrenciesFound": {
    message: "Валюты не найдены",
    description: "Message when no currencies match search",
  },
  "journal.noJournalEntriesFound": {
    message: "Записи журнала не найдены для текущих фильтров.",
    description: "Message when journal has no entries matching filters",
  },
  "journal.noNarrationsFound": {
    message: "Описания не найдены",
    description: "Message when no narrations match search",
  },
  "journal.noPayeesFound": {
    message: "Получатели платежей не найдены",
    description: "Message when no payees match search",
  },
  "journal.note": {
    message: "Заметка",
    description: "Note entry type",
  },
  "journal.open": {
    message: "Открыть",
    description: "Open account entry type filter",
  },
  "journal.pad": {
    message: "Заполнение",
    description: "Pad entry type filter",
  },
  "journal.price": {
    message: "Цена",
    description: "Price entry type filter",
  },
  "journal.selectAccount": {
    message: "Выберите счёт...",
    description: "Placeholder for account selection combobox",
  },
  "journal.selectCurrency": {
    message: "Выберите валюту...",
    description: "Placeholder for currency selection combobox",
  },
  "journal.selectNarration": {
    message: "Выберите описание...",
    description: "Placeholder for narration selection combobox",
  },
  "journal.selectPayee": {
    message: "Выберите получателя платежа...",
    description: "Placeholder for payee selection combobox",
  },
  "journal.transaction": {
    message: "Транзакция",
    description: "Singular form of transaction",
  },
  "journal.accountNotOpen": {
    message: "Счёт {account} не открыт в этой книге.",
    description:
      "Shown under a New Entry account field naming an account the ledger never opened; {account} is the name",
  },
  "journal.alsoOpenAccount": {
    message: "Также открыть {account} {date}",
    description:
      "Checkbox label that adds an open directive for {account} dated {date} to the same New Entry write",
  },
  "journal.accountClosedBefore": {
    message: "Счёт {account} закрыт {date}, до этой записи.",
    description:
      "Shown under a New Entry account field naming an account closed before the entry; {date} is its close date",
  },
  "journal.accountOpensAfter": {
    message: "Счёт {account} открывается {date}, после этой записи.",
    description:
      "Shown under a New Entry account field naming an account opened after the entry; {date} is its open date",
  },
  "journal.currencyNotAllowed": {
    message:
      "Счёт {account} открыт только для {currencies}, поэтому книга отклонит {currency}.",
    description:
      "Shown under a New Entry posting whose currency its account's open directive does not allow; {currencies} is the allowed list, e.g. VACHR or USD and EUR; {currency} is the posting's",
  },
  "page.accounts.account": {
    message: "Счёт",
    description: "Table column header for account name",
  },
  "page.accounts.accountNeedsChild": {
    message: "Добавьте имя после {root}, как в {example}.",
    description:
      "Validation error for a bare account root. {root} is the configured root and {example} is a valid full account name.",
  },
  "page.accounts.accountMustStartWith": {
    message: "Счёт должен начинаться с одного из: {prefixes}",
    description: "Validation error when account prefix is invalid",
  },
  "page.accounts.accountAlreadyOpen": {
    message: "Счёт {account} уже открыт (с {date}).",
    description:
      "Validation error when the account to open is already open; {account} is the name, {date} its open date",
  },
  "page.accounts.accountAlreadyClosed": {
    message:
      "Счёт {account} закрыт {date}; Beancount не позволяет открыть его снова.",
    description:
      "Validation error when the account to open was opened and later closed; {account} is the name, {date} its close date",
  },
  "page.accounts.accountClosesLater": {
    message: "Счёт {account} уже открыт в этой книге и закроется {date}.",
    description:
      "Validation error for a duplicate account scheduled to close. {account} is the account name and {date} is its future close date.",
  },
  "page.accounts.accountNameRequired": {
    message: "Название счёта обязательно",
    description: "Validation error when account name field is empty",
  },
  "page.accounts.accountNameInvalid": {
    message:
      "Используйте компоненты счёта через двоеточие без пробелов и пустых частей",
    description:
      "Validation error when the account name is not a complete Beancount account token",
  },
  "page.accounts.accountNameWhitespace": {
    message: "Имена счетов не могут содержать пробелы.",
    description: "Validation error when the account name contains whitespace",
  },
  "page.accounts.accountNameEmptyComponent": {
    message: "Уберите пустую часть: без «::» и без «:» в начале или конце.",
    description:
      "Validation error when the account name has an empty colon-separated part",
  },
  "page.accounts.accountNameComponentStart": {
    message:
      "Каждая часть должна начинаться с заглавной буквы или цифры от 0 до 9 — «{component}» так не начинается (например, Assets:Bank).",
    description:
      "Validation error when a part does not start with an uppercase letter or digit; {component} is that part",
  },
  "page.accounts.accountNameFirstComponentStart": {
    message:
      "Часть сразу после {root} должна начинаться с заглавной буквы или цифры от 0 до 9 — «{component}» так не начинается. Часть ниже может начинаться и с буквы вроде 食, например Expenses:Food:食物.",
    description:
      "Validation error when the part right after the root starts with a caseless or titlecase letter, which stock Beancount refuses there; {root} is the root and {component} that part",
  },
  "page.accounts.accountNameRoot": {
    message:
      "«{component}» не может начинать имя счёта: используйте заглавную букву, за которой идут буквы, цифры или дефисы, например Assets.",
    description:
      "Validation error when the account's root is not a capital letter followed by letters, digits or hyphens; {component} is the root",
  },
  "page.accounts.accountNameInvalidCharacter": {
    message: "«{component}» может содержать только буквы, цифры и дефисы.",
    description:
      "Validation error when a part contains a character other than letters, digits and hyphens; {component} is that part",
  },
  "page.accounts.accounts": {
    message: "Счета",
    description: "Page title for the accounts list page",
  },
  "page.accounts.allTypes": {
    message: "Все типы",
    description: "Filter option to show all event types",
  },
  "page.accounts.closed": {
    message: "Закрыт",
    description: "Badge text showing an account is closed",
  },
  "page.accounts.closes": {
    message: "Закроется",
    description: "Badge before an account's future close date",
  },
  "page.accounts.noAccountsFound": {
    message: "Счета не найдены",
    description: "Empty state title when no accounts exist or match filters",
  },
  "page.accounts.searchAccounts": {
    message: "Поиск счетов...",
    description: "Placeholder text for accounts search input",
  },
  "page.accounts.type": {
    message: "Тип",
    description: "Table column header for type",
  },
  "page.commodities.commodities": {
    message: "Товары",
    description: "Commodities/currencies view in ledger",
  },
  "page.documents.documents": {
    message: "Документы",
    description: "Documents attached to ledger entries",
  },
  "page.documents.filename": {
    message: "Имя файла",
    description: "Table column header for filename",
  },
  "page.errors.errors": {
    message: "Ошибки",
    description: "Errors in ledger file parsing",
  },
  "page.errors.line": {
    message: "Строка",
    description: "Table column header for line number",
  },
  "page.events.events": {
    message: "События",
    description: "Events in the ledger",
  },
  "page.holdings.holdings": {
    message: "Владения",
    description: "Holdings/investments view in ledger",
  },
  "page.statistics.statistics": {
    message: "Статистика",
    description: "Statistics about the ledger",
  },
  "page.settings.makePublicTitle": {
    message: "Сделать эту книгу публичной?",
    description:
      "Title of the confirmation before a private ledger becomes public",
  },
  "page.settings.makePublicDescription": {
    message:
      "Любой, у кого есть ссылка, а также поисковые системы смогут видеть транзакции, остатки, файлы и полную историю изменений этой книги, включая каждую прежнюю версию каждого файла, а также имя и адрес электронной почты автора каждого изменения.",
    description: "What becomes visible when a private ledger is made public",
  },
  "page.settings.makePublic": {
    message: "Сделать публичной",
    description: "Button that confirms making a private ledger public",
  },

  "common.earlierSaveTitle": {
    message:
      "Возможно, эта запись уже есть в вашей книге после предыдущего сохранения",
    description:
      "Title of the question in New Entry when the entry was not saved, because an earlier save of it, perhaps with other content, got no answer and may be in the ledger",
  },
  "common.earlierSaveDescription": {
    message:
      "На этот раз ничего не сохранено. Если журнал показывает эту запись, исправьте её там. Если нет, сохраните ещё раз через минуту или сохраните её как другую запись.",
    description:
      "Follows common.earlierSaveTitle. The link common.earlierSaveJournal and the button common.saveAsAnother follow; the form's own button saves again",
  },
  "common.earlierSaveJournal": {
    message: "Открыть журнал",
    description:
      "Link in the question of common.earlierSaveTitle that opens the Journal on the day of that earlier save, in a new tab",
  },
  "common.saveAsAnother": {
    message: "Сохранить как другую запись",
    description:
      "Button that saves the entry as one of its own, next to the earlier one",
  },
};

export default ruCommon;
