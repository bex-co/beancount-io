export interface TranslationEntry {
  message: string;
  description: string;
}

const ukCommon: Record<string, TranslationEntry> = {
  "common.filteredTransactions_one": {
    message: "{shown} із {count} транзакції",
    description:
      "Polite filter feedback in Smart Import and Bank Sync. The noun agrees with the total {count}. The number of matches is {shown}.",
  },
  "common.filteredTransactions_few": {
    message: "{shown} із {count} транзакцій",
    description:
      "Polite filter feedback in Smart Import and Bank Sync. The noun agrees with the total {count}. The number of matches is {shown}.",
  },
  "common.filteredTransactions_many": {
    message: "{shown} із {count} транзакцій",
    description:
      "Polite filter feedback in Smart Import and Bank Sync. The noun agrees with the total {count}. The number of matches is {shown}.",
  },
  "common.filteredTransactions_other": {
    message: "{shown} із {count} транзакції",
    description:
      "Polite filter feedback in Smart Import and Bank Sync. The noun agrees with the total {count}. The number of matches is {shown}.",
  },
  "common.moreItemsLoaded_one": {
    message: "Завантажено ще {count} елемент",
    description: "Polite feedback with the number of newly loaded list items",
  },
  "common.moreItemsLoaded_few": {
    message: "Завантажено ще {count} елементи",
    description: "Polite feedback with the number of newly loaded list items",
  },
  "common.moreItemsLoaded_many": {
    message: "Завантажено ще {count} елементів",
    description: "Polite feedback with the number of newly loaded list items",
  },
  "common.moreItemsLoaded_other": {
    message: "Завантажено ще {count} елемента",
    description: "Polite feedback with the number of newly loaded list items",
  },
  "common.noMoreResults": {
    message: "Більше результатів немає",
    description: "Visible end-of-list feedback after all results have loaded",
  },
  "common.showingResultsRange": {
    message: "Показано {first}–{last} із {total}",
    description: "Current pagination range and total result count",
  },

  "common.writeAccess.signIn": {
    message: "Увійти",
    description: "Link to sign in from a write-only page",
  },
  "common.accountColumn": {
    message: "Рахунок",
    description: "Table column header for account names",
  },
  "common.actions": {
    message: "Дії",
    description: "Table header for actions column",
  },
  "common.back": {
    message: "Назад",
    description: "Button label to go back to previous page",
  },
  "common.bankAlsoConnected": {
    message:
      "Банк {institution} підключено й до {ledgers}. Там підключення теж може перерватися, і тоді знадобиться увійти знову. Там нічого не видаляється.",
    description:
      "Follows the question before a bank is disconnected or a ledger is deleted, which ends the user's connection to that bank. The same user has connected the same bank to other ledgers, and some banks then end those connections too; it is not known whether this one does - interpolation: {institution} is the bank's name, {ledgers} a list of one or more ledger names",
  },
  "common.beancountLogo": {
    message: "Логотип Beancount",
    description: "Alt text for Beancount logo",
  },
  "common.cancel": {
    message: "Скасувати",
    description: "Button label to cancel action",
  },
  "common.clearInput": {
    message: "Очистити",
    description: "Aria label for clear input button",
  },
  "common.closeDialog": {
    message: "Закрити",
    description: "Screen reader label for close dialog button",
  },
  "common.closeMessage": {
    message: "Закрити повідомлення",
    description:
      "Screen reader label for the button that closes a toast message",
  },
  "common.collaboratorsLimit": {
    message: "Ліміт співробітників",
    description: "Title for collaborator limit information",
  },
  "common.collaboratorsLimitReached": {
    message: "Ліміт співробітників досягнуто",
    description: "Title when collaborator limit is reached",
  },
  "common.collaboratorsUsage_few": {
    message: "{used} з {max} співробітників",
    description: "Collaborator quota usage, pluralized by the limit",
  },
  "common.collaboratorsUsage_many": {
    message: "{used} з {max} співробітників",
    description: "Collaborator quota usage, pluralized by the limit",
  },
  "common.collaboratorsUsage_one": {
    message: "{used} з {max} співробітника",
    description: "Collaborator quota usage, pluralized by the limit",
  },
  "common.collaboratorsUsage_other": {
    message: "{used} з {max} співробітників",
    description: "Collaborator quota usage, pluralized by the limit",
  },
  "common.copied": {
    message: "Скопійовано",
    description: "Status message indicating content was copied",
  },
  "common.copy": {
    message: "Копіювати",
    description: "Button label to copy content",
  },
  "common.delete": {
    message: "Видалити",
    description: "Button label to delete item",
  },
  "common.directives": {
    message: "директив",
    description:
      "Unit label for beancount directive count (e.g. '842 / 1000 directives')",
  },
  "common.directivesLimitApproaching": {
    message: "Ви наближаєтеся до ліміту безкоштовного плану",
    description:
      "Secondary text shown when a ledger's directive usage is between 90% and 100% of the free-tier limit",
  },
  "common.directivesLimitReached": {
    message: "Досягнуто ліміту безкоштовного плану",
    description:
      "Secondary text shown when a ledger's directive usage is at or over the free-tier limit",
  },
  "common.edit": {
    message: "Редагувати",
    description: "Button label to edit item",
  },
  "common.editorFailedToLoad": {
    message:
      "Не вдалося завантажити редактор. Перезавантажте сторінку, щоб спробувати ще раз.",
    description:
      "Message shown when editor initialization fails, with page reload as recovery",
  },
  "common.errorDescription": {
    message:
      "Ми зіткнулися з несподіваною помилкою. Будь ласка, спробуйте ще раз або поверніться на попередню сторінку.",
    description: "Error page description",
  },
  "common.errorDetails": {
    message: "Деталі помилки",
    description: "Label for expandable error details section",
  },
  "common.errorOccurred": {
    message: "Сталася помилка",
    description: "Generic error message for error pages",
  },
  "common.errorTitle": {
    message: "Щось пішло не так",
    description: "Error page title",
  },
  "common.failedToLoadData": {
    message: "Не вдалося завантажити дані",
    description: "Error title when data fails to load",
  },
  "common.failedToLoadLedger": {
    message: "Не вдалося завантажити книгу",
    description: "Error title when ledger fails to load",
  },
  "common.goBack": {
    message: "Повернутися",
    description: "Button text to go back to previous page",
  },
  "common.goHome": {
    message: "На головну",
    description: "Button text to return to home page",
  },
  "common.goToNextPage": {
    message: "Перейти на наступну сторінку",
    description: "Aria label for next page button",
  },
  "common.goToPreviousPage": {
    message: "Перейти на попередню сторінку",
    description: "Aria label for previous page button",
  },
  "common.import": {
    message: "Імпорт",
    description: "Label for import dropdown button",
  },
  "common.manualImport": {
    message: "Додати запис",
    description: "Label for add entry menu item (opens new entry dialog)",
  },
  "common.manualImportDesc": {
    message: "Транзакція, баланс або нотатка",
    description: "Description for add entry menu item",
  },
  "common.smartImport": {
    message: "Розумний імпорт",
    description: "Label for smart import menu item (navigates to import page)",
  },
  "common.smartImportDesc": {
    message: "Банківські виписки, CSV, PDF або скани",
    description: "Description for smart import menu item",
  },
  "common.linkImport": {
    message: "Підключити банк",
    description:
      "Label for link account menu item (navigates to Plaid bank linking page)",
  },
  "common.linkImportDesc": {
    message: "Автоматично синхронізувати транзакції",
    description:
      "Description for link account menu item, emphasizing automatic sync via Plaid vs. manual/file import",
  },
  "common.uploadReceipt": {
    message: "Завантажити чек",
    description:
      "Label for upload receipt menu item (navigates to receipt page)",
  },
  "common.uploadReceiptDesc": {
    message: "Сканувати чек за допомогою ШІ",
    description: "Description for upload receipt menu item",
  },
  "common.invalidParameters": {
    message: "Недійсні параметри URL",
    description: "Title for validation error page",
  },
  "common.invalidParametersDescription": {
    message:
      "Надані параметри URL недійсні. Будь ласка, перевірте посилання та спробуйте ще раз.",
    description: "Description for validation error page",
  },
  "common.ledgerNavigation": {
    message: "Книга",
    description: "Accessible name for the ledger sidebar navigation landmark",
  },
  "common.ledgerSettings": {
    message: "Налаштування книги",
    description:
      "Navigation label for ledger-specific settings page in sidebar",
  },
  "common.ledgersLimit": {
    message: "Ліміт книг",
    description: "Title for ledger limit information",
  },
  "common.ledgersLimitReached": {
    message: "Ліміт книг досягнуто",
    description: "Title when ledger limit is reached",
  },
  "common.ledgersUsage_few": {
    message: "{used} з {max} книг",
    description: "Ledger quota usage, pluralized by the limit",
  },
  "common.ledgersUsage_many": {
    message: "{used} з {max} книг",
    description: "Ledger quota usage, pluralized by the limit",
  },
  "common.ledgersUsage_one": {
    message: "{used} з {max} книги",
    description: "Ledger quota usage, pluralized by the limit",
  },
  "common.ledgersUsage_other": {
    message: "{used} з {max} книг",
    description: "Ledger quota usage, pluralized by the limit",
  },
  "common.loading": {
    message: "завантаження...",
    description: "Loading state message",
  },
  "common.loadingData": {
    message: "Завантаження даних...",
    description: "Generic loading state message",
  },
  "common.morePages": {
    message: "Більше сторінок",
    description: "Screen reader label for pagination ellipsis",
  },
  "common.nearLimit": {
    message: "близько до ліміту",
    description: "Indicator that user is close to their limit",
  },
  "common.networkConnectionFailed": {
    message: "Збій мережевого з'єднання",
    description: "Error title when network connection fails",
  },
  "common.networkErrorDescription": {
    message:
      "Не вдалося підключитися до сервера. Перевірте інтернет-з'єднання та спробуйте ще раз.",
    description: "Detailed description of network error",
  },
  "common.next": {
    message: "Далі",
    description: "Button label to proceed to next step",
  },
  "common.nextPage": {
    message: "Далі",
    description: "Text label for next page button",
  },
  "common.noDataFound": {
    message: "Дані не знайдено.",
    description: "Message when no data is available",
  },
  "common.notifications": {
    message: "Сповіщення",
    description:
      "Accessible name of the region every toast notification appears in; its keyboard shortcut (alt+T) is appended after it",
  },
  "common.noResultsFound": {
    message: "Результатів не знайдено.",
    description: "Message when search returns no results",
  },
  "common.otherColumn": {
    message: "Інше",
    description: "Table column header for other currencies/amounts",
  },
  "common.authorizationLinkInvalid": {
    message: "Посилання для входу неповне",
    description:
      "Title of the 404 page for a malformed or expired OAuth authorization link",
  },
  "common.authorizationLinkInvalidDescription": {
    message:
      "У цьому посиланні авторизації бракує даних, або його термін дії минув. Почніть знову з програми чи сервісу, що вас сюди надіслали.",
    description:
      "Explanation on the 404 page for a malformed or expired OAuth authorization link",
  },
  "common.attachmentUnavailable": {
    message: "Вкладення недоступне",
    description:
      "Title of the 404 page for a ledger attachment link that is missing or not accessible",
  },
  "common.attachmentUnavailableDescription": {
    message:
      "Цього файлу немає в книзі, або ви не маєте до нього доступу. Відкрийте книгу, щоб знайти її поточні вкладення.",
    description:
      "Explanation on the 404 page for a ledger attachment link that is missing or not accessible",
  },
  "common.pageNotFound": {
    message: "Сторінку не знайдено",
    description: "Title for 404 page",
  },
  "common.pageNotFoundDescription": {
    message:
      "Сторінка, яку ви шукаєте, не існує або була переміщена в інше місце.",
    description: "Description for 404 page",
  },
  "common.paginationNav": {
    message: "пагінація",
    description: "Aria label for pagination navigation",
  },
  "common.previous": {
    message: "Попередня",
    description: "Text label for previous page button",
  },
  "common.relatedPages": {
    message: "Пов'язані сторінки",
    description: "Aria label for related pages navigation",
  },
  "common.save": {
    message: "Зберегти",
    description: "Button label to save changes",
  },
  "common.saving": {
    message: "Збереження...",
    description: "Saving state message",
  },
  "common.seeAlso": {
    message: "Пов'язані сторінки",
    description: "Heading for related pages navigation section",
  },
  "common.selectAView": {
    message: "Виберіть вигляд",
    description: "Placeholder for responsive tab trigger",
  },
  "common.dashboardNavigation": {
    message: "Панель",
    description:
      "Accessible name for the dashboard sidebar navigation landmark",
  },
  "common.dateInputFormat": {
    message: "Введіть дату у форматі {pattern} або {iso}",
    description:
      "Tooltip on date inputs naming the accepted formats. {pattern} is the active language's date order and {iso} is the ISO fallback.",
  },
  "common.selectDate": {
    message: "Виберіть дату",
    description: "Screen reader label for date picker button",
  },
  "common.userMenu": {
    message: "Меню користувача",
    description: "Accessible name for the user account menu trigger",
  },
  "common.settings": {
    message: "Налаштування",
    description: "Navigation label for settings page",
  },
  "common.sidebar": {
    message: "Бічна панель",
    description: "Title for sidebar",
  },
  "common.sidebarDescription": {
    message: "Відображає мобільну бічну панель.",
    description: "Description of mobile sidebar for screen readers",
  },
  "common.skipToContent": {
    message: "Перейти до основного вмісту",
    description:
      "Skip link that moves keyboard focus past the primary sidebar into the main content region",
  },
  "common.stars": {
    message: "Зірки",
    description: "Navigation label for starred ledgers page",
  },
  "common.status": {
    message: "Статус",
    description: "Table column header for status",
  },
  "common.toggleAccountChildren": {
    message: "Розгорнути або згорнути дочірні рахунки {account}",
    description:
      "Accessible name for statement hierarchy expand/collapse buttons",
  },
  "common.toggleSidebar": {
    message: "Перемкнути бічну панель",
    description: "Tooltip for toggle sidebar button",
  },
  "common.tryAgain": {
    message: "Спробувати ще раз",
    description: "Button to retry failed action",
  },
  "common.unexpectedError": {
    message: "Сталася несподівана помилка під час завантаження книги.",
    description: "Generic unexpected error message",
  },
  "common.unknown": {
    message: "Невідомо",
    description: "Placeholder for unknown or missing values",
  },
  "common.updating": {
    message: "оновлення...",
    description: "Updating state message",
  },
  "common.upgradeToPro": {
    message: "Перейти на Pro",
    description:
      "Short CTA button shown in the sidebar directive-usage indicator once a ledger is approaching or over its free-tier directive limit",
  },
  "common.billedTwiceAppStore": {
    message:
      "Ви платите двічі: через Stripe і App Store. Скасуйте одну підписку в розділі «Оплата» або на iPhone чи iPad.",
    description:
      "Banner: an account billed by Stripe and the App Store at once",
  },
  "common.billedTwiceGooglePlay": {
    message:
      "Ви платите двічі: через Stripe і Google Play. Скасуйте одну підписку в розділі «Оплата» або в Google Play.",
    description: "Banner: an account billed by Stripe and Google Play at once",
  },
  "common.billedTwiceByStores": {
    message:
      "Ви платите двічі: поновлюються дві підписки в магазинах. Скасуйте одну там, де ви її купили.",
    description: "Banner: an account with two store subscriptions renewing",
  },
  "common.googlePlayPaymentProblem": {
    message:
      "Google Play не вдалося списати оплату за цей план. Оновіть спосіб оплати, щоб зберегти його.",
    description: "Banner: Google Play could not collect a renewal",
  },
  "common.upgradeInIosApp": {
    message: "Оновіть план у застосунку для iOS",
    description: "Where an App Store subscriber upgrades",
  },
  "common.upgradeInAndroidApp": {
    message: "Оновіть план у застосунку для Android",
    description: "Where a Google Play subscriber upgrades",
  },
  "common.ownerCanRaiseLimit": {
    message: "Збільшити цей ліміт може лише власник цієї книги.",
    description: "A collaborator at a limit only the ledger owner can raise",
  },
  "common.ledgerSize": {
    message: "Розмір книги",
    description:
      "Label in the sidebar usage card: the space the open ledger's files take, attached documents included",
  },
  "common.ledgerSizeUsage": {
    message: "{used} з {limit}",
    description:
      "The open ledger's size against the limit its owner's plan sets, in the sidebar usage card, e.g. '12.3 MB of 100 MB'. {used} and {limit} are sizes already written with their units",
  },
  "common.ledgerSizeLimitApproaching": {
    message: "Ви наближаєтеся до ліміту розміру цієї книги",
    description:
      "The ledger owner, in the sidebar usage card, when the ledger's size is between 90% and 100% of the plan's size limit",
  },
  "common.ledgerSizeLimitReached": {
    message:
      "Ця книга досягла ліміту розміру. Видалення файлів або записів звільняє місце.",
    description:
      "The ledger owner, in the sidebar usage card, when the ledger's size has reached the plan's size limit",
  },
  "common.upgradeForSpace": {
    message: "Отримати більше місця",
    description:
      "Short button in the sidebar usage card that opens Billing on the next plan, whose ledgers may be larger",
  },
  "common.ownerLedgerSizeLimit": {
    message:
      "Ця книга наближається до ліміту розміру власника ({limit}). Видалення файлів або записів звільняє місце; збільшити ліміт може лише власник.",
    description:
      "A collaborator, in the sidebar usage card, when the ledger is at 90% or more of the size limit its owner's plan sets. {limit} is a size such as '100 MB'",
  },
  "common.upgradeToUnlock": {
    message: "Оновіть, щоб розблокувати",
    description: "Button text to upgrade subscription",
  },
  "common.userEmailFallback": {
    message: "користувач@приклад.com",
    description: "Fallback email when user email is not available",
  },
  "common.userFallback": {
    message: "Користувач",
    description: "Fallback username when user data is not available",
  },
  "common.download": {
    message: "Завантажити",
    description: "Auto-generated from code usage",
  },
  "common.downloadFailed": {
    message: "Не вдалося завантажити файл. Спробуйте ще раз.",
    description:
      "Error shown when the browser could not generate a file download",
  },
  "common.moreActions": {
    message: "Більше дій",
    description: "Label for dropdown menu with additional actions",
  },
  "common.learnMore": {
    message: "Дізнатися більше",
    description: "Link text to learn more about a topic",
  },
  "common.pageDescription.account": {
    message:
      "Перегляд детальної інформації про рахунок для {ledgerName}. Аналізуйте транзакції, баланси та історію рахунку.",
    description: "Description for account page",
  },
  "common.pageDescription.ask": {
    message:
      "Перевіряйте баланси й транзакції або прикріплюйте чеки та виписки (PDF, CSV, зображення), щоб оновлювати {ledgerName}.",
    description: "Description for AI ask page",
  },
  "common.pageDescription.balanceSheet": {
    message:
      "Перегляд балансового звіту для {ledgerName}. Аналізуйте активи, зобов'язання та власний капітал у будь-який момент часу.",
    description: "Description for balance sheet page",
  },
  "common.pageDescription.cashFlow": {
    message:
      "Переглядайте звіт про рух грошових коштів для {ledgerName}. Відстежуйте операційні, інвестиційні та фінансові грошові потоки з часом.",
    description: "Description for cash flow page",
  },
  "common.pageDescription.commodities": {
    message:
      "Переглядайте пари котирувань, записані в {ledgerName}, та історію обмінного курсу кожної з них.",
    description: "Description for commodities page",
  },
  "common.pageDescription.documents": {
    message:
      "Переглядайте документи, прикріплені до транзакцій у {ledgerName}. Переглядайте квитанції, рахунки та підтверджуючу документацію.",
    description: "Description for documents page",
  },
  "common.pageDescription.errors": {
    message:
      "Перегляд помилок парсингу та валідації в {ledgerName}. Виправте проблеми, щоб забезпечити точні фінансові звіти.",
    description: "Description for errors page",
  },
  "common.pageDescription.events": {
    message:
      "Переглядайте директиви подій, записані в {ledgerName}. Кожен запис має дату, тип і опис — наприклад, зміну місця проживання або роботодавця.",
    description: "Description for events page",
  },
  "common.pageDescription.holdings": {
    message:
      "Аналізуйте свої поточні володіння та портфель у {ledgerName}. Переглядайте розподіл активів, ринкові вартості та нереалізований прибуток.",
    description: "Description for holdings page",
  },
  "common.pageDescription.import": {
    message:
      "Додайте транзакції до {ledgerName} з банківських виписок або чеків. Підтримує CSV, PDF, OFX та зображення до 10 МБ.",
    description: "Description for import page",
  },
  "common.pageDescription.incomeStatement": {
    message:
      "Перегляд доходів та витрат для {ledgerName}. Відстежуйте доходи, витрати та прибутковість з часом.",
    description: "Description for income statement page",
  },
  "common.pageDescription.overview": {
    message:
      "Фінансова панель для {ledgerName}. Переглядайте баланси рахунків, тренди чистої вартості та підсумки доходів/витрат.",
    description: "Description for overview page",
  },
  "common.pageDescription.query": {
    message:
      "Виконуйте запити BQL (Beancount Query Language) до {ledgerName}. Фільтруйте та аналізуйте фінансові дані з синтаксисом, схожим на SQL.",
    description: "Description for query page",
  },
  "common.pageDescription.settings": {
    message:
      "Налаштуйте параметри для {ledgerName}. Керуйте назвою, описом, видимістю та співробітниками книги.",
    description: "Description for settings page",
  },
  "common.pageDescription.statistics": {
    message:
      "Перегляд статистики книги для {ledgerName}. Аналізуйте кількість транзакцій, використання рахунків та метрики якості даних.",
    description: "Description for statistics page",
  },
  "common.pageDescription.trialBalance": {
    message:
      "Перегляд пробного балансу для {ledgerName}. Переконайтеся, що дебети дорівнюють кредитам по всіх рахунках.",
    description: "Description for trial balance page",
  },
  "common.postings": {
    message: "Проводки",
    description: "Auto-generated from code usage",
  },
  "common.relatedLinks.balanceSheet": {
    message: "Балансовий звіт",
    description: "Link label for balance sheet page",
  },
  "common.relatedLinks.cashFlow": {
    message: "Рух грошових коштів",
    description: "Link label for cash flow page",
  },
  "common.relatedLinks.commodities": {
    message: "Товари",
    description: "Link label for commodities page",
  },
  "common.relatedLinks.documents": {
    message: "Документи",
    description: "Link label for documents page",
  },
  "common.relatedLinks.errors": {
    message: "Помилки",
    description: "Link label for errors page",
  },
  "common.relatedLinks.events": {
    message: "Події",
    description: "Link label for events page",
  },
  "common.relatedLinks.files": {
    message: "Файли",
    description: "Link label for files page",
  },
  "common.relatedLinks.holdings": {
    message: "Холдинги",
    description: "Link label for holdings page",
  },
  "common.relatedLinks.import": {
    message: "Імпорт",
    description: "Link label for import page",
  },
  "common.relatedLinks.incomeStatement": {
    message: "Звіт про прибутки та збитки",
    description: "Link label for income statement page",
  },
  "common.relatedLinks.journal": {
    message: "Журнал",
    description: "Link label for journal page",
  },
  "common.relatedLinks.overview": {
    message: "Огляд",
    description: "Link label for overview page",
  },
  "common.relatedLinks.query": {
    message: "Запит",
    description: "Link label for query page",
  },
  "common.relatedLinks.statistics": {
    message: "Статистика",
    description: "Link label for statistics page",
  },
  "common.relatedLinks.trialBalance": {
    message: "Пробний баланс",
    description: "Link label for trial balance page",
  },
  "common.relatedLinks.versionHistory": {
    message: "Історія версій",
    description: "Link label for version history page",
  },
  "common.results": {
    message: "Результати",
    description: "Auto-generated from code usage",
  },
  "common.success": {
    message: "Успіх",
    description: "Auto-generated from code usage",
  },
  "common.assets": {
    message: "Активи",
    description: "Assets category in accounting",
  },
  "component.conversionSelect.atCost": {
    message: "За собівартістю",
    description: "Conversion option for cost-based display",
  },
  "component.conversionSelect.atMarketValue": {
    message: "За ринковою вартістю",
    description: "Conversion option for market value display",
  },
  "common.reports": {
    message: "Звіти",
    description: "Navigation group label for financial reports",
  },
  "common.advanced": {
    message: "Розширене",
    description: "Navigation group label for advanced ledger tools",
  },
  "common.helpAndSupport": {
    message: "Допомога та підтримка",
    description: "Accessible label for the help and support menu",
  },
  "common.helpCenter": {
    message: "Центр допомоги",
    description: "Menu item linking to product documentation",
  },
  "common.helpCenterDescription": {
    message: "Перегляньте посібники та документацію",
    description: "Description for the help center menu item",
  },
  "common.communitySupport": {
    message: "Підтримка спільноти",
    description: "Menu item linking to the community support channel",
  },
  "common.communitySupportDescription": {
    message: "Запитайте спільноту в Telegram",
    description: "Description for the community support menu item",
  },
  "common.requestFeature": {
    message: "Запропонувати функцію",
    description: "Menu item linking to the feature request page on GitHub",
  },
  "common.requestFeatureDescription": {
    message: "Поділіться ідеями або повідомте про помилки на GitHub",
    description: "Description for the request a feature menu item",
  },
  "common.balanceSheet": {
    message: "Балансовий звіт",
    description: "Navigation label for balance sheet financial report",
  },
  "component.searchControls.filters": {
    message: "Фільтри",
    description: "Button that opens reporting filters on narrow layouts",
  },
  "component.searchControls.done": {
    message: "Готово",
    description:
      "Button at the foot of the phone filter sheet: filters apply as they are chosen, so this returns to the results",
  },
  "component.searchControls.filtersTitle": {
    message: "Фільтри",
    description: "Title of the narrow reporting filters sheet",
  },
  "component.searchControls.filtersDescription": {
    message: "Змініть період, рахунок або payee/тег для цієї сторінки.",
    description: "Description under the narrow filters sheet title",
  },
  "component.searchControls.clearAll": {
    message: "Очистити все",
    description: "Button text to clear all filters",
  },
  "component.conversionSelect.convertedTo": {
    message: "Конвертовано в",
    description: "Prefix for currency conversion option",
  },
  "component.intervalSelect.daily": {
    message: "Щодня",
    description: "Daily interval option",
  },
  "common.equity": {
    message: "Власний капітал",
    description: "Equity category in accounting",
  },
  "component.errorState.title": {
    message: "Помилка завантаження даних",
    description: "Error message when data fails to load",
  },
  "common.expenses": {
    message: "Витрати",
    description: "Expenses category in accounting",
  },
  "component.searchControls.failedToLoad": {
    message: "Не вдалося завантажити параметри фільтрів",
    description: "Error message when filter options fail to load",
  },
  "component.searchControls.filterByTagPayee": {
    message: "Фільтрувати за тегом, отримувачем, ...",
    description: "Placeholder for filter input with tags and payees",
  },
  "component.markFilterLink.filterJournal": {
    message: "Фільтрувати журнал за {mark}",
    description:
      "Accessible name and tooltip of a #tag or ^link badge that opens the Journal filtered by it; {mark} is the tag or link, prefix included",
  },
  "component.markFilterLink.addToFilter": {
    message: "Фільтрувати за {mark}",
    description:
      "Accessible name and tooltip of a #tag or ^link on a Journal row that adds it to the filter of the list it is in; {mark} is the tag or link, prefix included",
  },
  "common.income": {
    message: "Доходи",
    description: "Income category in accounting",
  },
  "common.cashFlow": {
    message: "Рух грошових коштів",
    description: "Navigation label for cash flow financial report",
  },
  "common.incomeStatement": {
    message: "Звіт про прибутки та збитки",
    description: "Navigation label for income statement financial report",
  },
  "common.liabilities": {
    message: "Зобов'язання",
    description: "Liabilities category in accounting",
  },
  "common.netProfit": {
    message: "Чистий прибуток",
    description: "Label for net profit section",
  },
  "common.netWorth": {
    message: "Чиста вартість",
    description: "Label for net worth section",
  },
  "component.accountCombobox.noAccountsFound": {
    message: "Рахунків не знайдено",
    description: "Message when no accounts match search",
  },
  "component.suggestions.unavailable": {
    message:
      "Не вдалося завантажити підказки. Ви все одно можете ввести значення.",
    description:
      "Notice under a form field when its suggestions failed to load; the field still accepts typed text",
  },
  "component.sourceFileCombobox.placeholder": {
    message: "Пошук файлів...",
    description: "Placeholder for ledger file search",
  },
  "component.sourceFileCombobox.noFilesFound": {
    message: "Файлів не знайдено",
    description: "Message when no ledger files match search",
  },
  "component.emptyState.title": {
    message: "Дані недоступні",
    description: "Title when no data is available",
  },
  "component.emptyState.noDataForFilters": {
    message: "Немає даних для вибраних фільтрів",
    description: "Auto-generated from code usage",
  },
  "component.combobox.noMatchesFound": {
    message: "Збігів не знайдено",
    description: "Message when search returns no results in combobox",
  },
  "component.ledgerActivity.committed": {
    message: "Зміна в {ledger}",
    description:
      "Activity line for a commit to a ledger, on the dashboard home's Activity feed and a profile's Recent Activity; {ledger} is the ledger's name",
  },
  "component.ledgerActivity.created": {
    message: "Створено книгу {ledger}",
    description:
      "Activity line for a newly created ledger, on the dashboard home's Activity feed and a profile's Recent Activity; {ledger} is the ledger's name",
  },
  "common.overview": {
    message: "Огляд",
    description: "Navigation label for overview/dashboard page",
  },
  "component.errorState.retry": {
    message: "Спробуйте ще раз пізніше",
    description: "Generic retry message",
  },
  "component.intervalSelect.quarterly": {
    message: "Щокварталу",
    description: "Quarterly interval option",
  },
  "component.accountCombobox.placeholder": {
    message: "Пошук рахунків...",
    description: "Placeholder for account search",
  },
  "component.accountCombobox.accountList": {
    message: "Рахунки",
    description:
      "Accessible name of the list of accounts under the account search field",
  },
  "component.conversionSelect.placeholder": {
    message: "Виберіть конвертацію",
    description: "Placeholder for conversion select dropdown",
  },
  "component.intervalSelect.placeholder": {
    message: "Виберіть часовий період",
    description: "Placeholder for interval select dropdown",
  },
  "component.searchControls.time": {
    message: "Час",
    description: "Placeholder for time filter",
  },
  "common.trialBalance": {
    message: "Пробний баланс",
    description: "Navigation label for trial balance report",
  },
  "component.combobox.placeholder": {
    message: "Введіть для пошуку...",
    description: "Placeholder for search input in filter combobox",
  },
  "component.conversionSelect.units": {
    message: "Одиниці",
    description: "Conversion option for unit display",
  },
  "component.intervalSelect.yearly": {
    message: "Щороку",
    description: "Yearly interval option",
  },
  "component.intervalSelect.fiscalYear": {
    message: "За фінансовими роками",
    description:
      "Fiscal year interval option, shown when the ledger's fiscal year is not the calendar year",
  },
  "component.intervalSelect.fiscalQuarter": {
    message: "За фінансовими кварталами",
    description:
      "Fiscal quarter interval option, shown when the ledger's fiscal year starts on the first of a month",
  },
  "component.searchControls.account": {
    message: "Рахунок",
    description: "Placeholder for account filter",
  },
  "common.error": {
    message: "Помилка",
    description: "Generic error label",
  },
  "common.draftSessionSignedOut": {
    message:
      "Ви вийшли з облікового запису. Увійдіть знову в новій вкладці, а потім поверніться сюди, щоб зберегти введене.",
    description:
      "Notice next to an unsaved draft kept open when the user is signed out",
  },
  "common.signInRequired": {
    message: "Потрібен вхід",
    description:
      "Badge of a ledger's error page when the user must sign in to see it",
  },
  "common.errors.unauthenticated": {
    message: "Увійдіть, щоб продовжити.",
    description: "Error shown when the user must sign in (UNAUTHENTICATED)",
  },
  "common.errors.forbidden": {
    message: "У вас немає прав для виконання цієї дії.",
    description: "Error shown when the user lacks permission (FORBIDDEN)",
  },
  "common.errors.notFound": {
    message: "Запитаний ресурс не знайдено.",
    description: "Error shown when a resource does not exist (NOT_FOUND)",
  },
  "common.errors.badUserInput": {
    message: "Деякі введені дані недійсні. Перевірте їх і спробуйте ще раз.",
    description: "Error shown for invalid client input (BAD_USER_INPUT)",
  },
  "common.errors.fileContentTooLarge": {
    message:
      "Розмір файлу не має перевищувати 1 МіБ. Розділіть його на менші файли й повторіть спробу.",
    description:
      "Shown after a whole-file write is refused for its size. MiB is mebibyte.",
  },
  "common.discardDraftTitle": {
    message: "Скасувати введене?",
    description:
      "Title of the confirmation before a dialog with unsaved input closes",
  },
  "common.discardDraftDescription": {
    message: "Введені дані не збережено.",
    description:
      "Body of the confirmation before a dialog with unsaved input closes",
  },
  "common.keepEditing": {
    message: "Продовжити редагування",
    description: "Button that keeps the dialog and its unsaved input open",
  },
  "common.discardDraft": {
    message: "Скасувати",
    description: "Button that closes the dialog and discards its unsaved input",
  },
  "common.leaveReadingTitle": {
    message: "Вийти, поки ШІ працює?",
    description:
      "Title of the question before leaving a page while AI reads an uploaded receipt or statement, or suggests accounts (AI Fill)",
  },
  "common.leaveReadingDescription": {
    message:
      "Якщо ви вийдете зараз, результат буде втрачено, а нова спроба знову витратить ШІ-токени.",
    description:
      "Body of the question before leaving a page while AI reads an uploaded receipt or statement, or suggests accounts (AI Fill)",
  },
  "common.leaveReadingStay": {
    message: "Залишитися",
    description: "Button that stays on the page until AI is done",
  },
  "common.leaveReadingLeave": {
    message: "Вийти зі сторінки",
    description: "Button that leaves the page and gives up AI's result",
  },
  "common.amountRecordedAs": {
    message: "Буде записано як {value}",
    description:
      "Shown under an amount field when the booked ledger decimal differs from what was typed, such as 4,50 recorded as 4.50; {value} is that decimal",
  },
  "common.amountAmbiguous": {
    message: "Яку суму ви маєте на увазі під «{text}»?",
    description:
      "Question under an amount field when a lone separator before three digits could be a thousands group or a decimal, as in 4.500 in German; buttons with both readings follow it. {text} is what was typed",
  },
  "common.currencyFormat": {
    message: "Укажіть валюту великими латинськими літерами, наприклад USD.",
    description:
      "Form validation for a currency that is not in Beancount's commodity syntax, such as a lowercase usd",
  },
  "common.amountTooLong": {
    message: "Сума може містити не більше 28 цифр.",
    description: "Form validation for an amount past the ledger's 28 digits",
  },
  "common.errors.invalidCurrency": {
    message:
      "«{value}» — неприпустима валюта. Указуйте валюти великими латинськими літерами, наприклад USD.",
    description:
      "The ledger refused a write because a currency is not valid; {value} is the currency as typed",
  },
  "common.errors.invalidAmount": {
    message: "«{value}» — неприпустима сума. Введіть число не довше 28 цифр.",
    description:
      "The ledger refused a write because an amount is not a number it can read; {value} is the amount as sent",
  },
  "common.errors.amountTooLong": {
    message:
      "«{value}» містить понад 28 цифр. Сума може містити не більше 28 цифр.",
    description:
      "The ledger refused a write because an amount has more than 28 digits; {value} is the amount as sent",
  },
  "common.errors.invalidAccount": {
    message: "«{value}» — неприпустима назва рахунку.",
    description:
      "The ledger refused a write because an account name is not valid; {value} is the name as typed",
  },
  "common.errors.invalidTag": {
    message: "«{value}» — неприпустимий тег.",
    description:
      "The ledger refused a write because a tag is not valid; {value} is the tag as typed",
  },
  "common.errors.invalidLink": {
    message: "«{value}» — неприпустиме посилання.",
    description:
      "The ledger refused a write because a link is not valid; {value} is the link as typed",
  },
  "common.errors.invalidFlag": {
    message: "«{value}» — неприпустимий прапорець.",
    description:
      "The ledger refused a write because a flag is not valid; {value} is the flag as typed",
  },
  "common.errors.invalidTimeFilter": {
    message:
      "Фільтр часу — не дата й не період, зрозумілі цій книзі. Спробуйте 2026, 2026-08, 2026-Q3, month або діапазон на кшталт 2026-01 - 2026-06.",
    description:
      "Error when the header Time filter cannot be parsed; examples are literal filter syntax",
  },
  "common.errors.reversedTimeFilter": {
    message:
      "Кінець періоду передує його початку. Спочатку введіть ранішу дату, наприклад 2026-01 - 2026-06.",
    description:
      "Error when the header Time range ends before it begins. The example is literal filter syntax",
  },
  "common.errors.invalidFilterExpression": {
    message:
      'Не вдається прочитати вираз фільтра. Перевірте лапки та синтаксис, наприклад payee:"Coffee" або #trip.',
    description:
      "Error when the header payee/tag filter expression cannot be parsed; examples are literal filter syntax",
  },
  "common.errors.filterPatternTooLong": {
    message:
      "Шаблон у полі «Фільтр» задовгий. Використовуйте не більше 256 символів.",
    description:
      "Error when a regular expression in the header Filter field exceeds 256 characters",
  },
  "common.errors.filterPatternTooComplex": {
    message:
      "Шаблон у полі «Фільтр» надто складний. Повторювана частина може збігатися з тим самим текстом кількома способами. Приберіть зайве повторення, наприклад «.*».",
    description:
      "Error when a regular expression in the header Filter field contains ambiguous repeats. Keep .* as written.",
  },
  "common.errors.filterTooDeep": {
    message:
      "Вираз у полі «Фільтр» має понад 100 рівнів вкладеності. Приберіть зайві дужки або повторювані знаки мінуса.",
    description:
      "Error when the expression in the header Filter field exceeds 100 nested levels",
  },
  "common.errors.tooManyIntervals": {
    message:
      "Цей звіт розбився б на більшу кількість інтервалів, ніж може показати один звіт (щонайбільше десять років по днях). Виберіть довший інтервал або звузьте фільтр часу.",
    description:
      "Error when the ledger refuses a report because its interval splits the period into more intervals than one report holds (3,660, ten years of days); the reader can pick a longer interval or narrow the header Time filter",
  },
  "common.errors.unsupportedConversion": {
    message:
      "Цей звіт не можна конвертувати у вибрану валюту. Виберіть іншу конвертацію.",
    description:
      "Error when the server refuses a report's conversion (the Converted to <currency> choice in the report's conversion selector); the selector is shown below the message so the reader can pick another conversion, such as At Cost",
  },
  "common.errors.invalidAccountFilter": {
    message:
      "Фільтр рахунку — не назва рахунку й не шаблон, який ця книга може прочитати. Спробуйте Expenses:Food або шаблон на кшталт Assets:Bank:(Checking|Savings) чи .*Food.*.",
    description:
      "Error when the header Account filter is neither an account name nor a pattern the ledger can compile; examples are literal account syntax",
  },
  "common.errors.accountFilterTooLong": {
    message:
      "Фільтр за рахунком задовгий. Використовуйте не більше 256 символів.",
    description: "Error when the header Account filter exceeds 256 characters",
  },
  "common.errors.accountFilterTooComplex": {
    message:
      "Шаблон фільтра за рахунком надто складний. Повторювана частина може збігатися з тим самим текстом кількома способами. Приберіть зайве повторення, наприклад «.*».",
    description:
      "Error when the header Account filter contains ambiguous repeats. Keep .* as written.",
  },
  "common.errors.validationFailed": {
    message:
      "Перевірка даних не пройдена. Перевірте введені дані та спробуйте ще раз.",
    description: "Error shown when input validation fails (VALIDATION_FAILED)",
  },
  "common.errors.billedByAppStore": {
    message:
      "Цей план оплачується через App Store. Керуйте ним на iPhone або iPad: Параметри → ваше ім’я → Підписки.",
    description:
      "A Stripe action refused because the App Store bills this plan (BILLED_BY_STORE)",
  },
  "common.errors.billedByGooglePlay": {
    message:
      "Цей план оплачується через Google Play. Керуйте ним на сторінці підписок Google Play.",
    description:
      "A Stripe action refused because Google Play bills this plan (BILLED_BY_STORE)",
  },
  "common.errors.ownerLimitReached": {
    message:
      "Ця книга досягла ліміту плану власника. Власник може його збільшити.",
    description:
      "A limit set by the ledger owner's plan (RESOURCE_LIMIT_REACHED, LEDGER_OWNER)",
  },
  "common.errors.limitReached": {
    message: "Ви досягли ліміту, який не змінюється з оновленням плану.",
    description: "A limit no plan sets (RESOURCE_LIMIT_REACHED with no owner)",
  },
  "common.errors.ledgerSizeLimitReached": {
    message:
      "Ця зміна перевищила б ліміт розміру книги. Видалення файлів або записів звільняє місце, а збільшити ліміт може лише план власника книги.",
    description:
      "A write refused because the ledger would grow past the size limit its owner's plan sets (RESOURCE_LIMIT_REACHED, resource ledgerSizeKb), where the sizes are not known",
  },
  "common.errors.ledgerSizeOwnerUpgrade": {
    message:
      "Ця зміна збільшила б книгу до {size}, понад її ліміт розміру {limit}. Видаліть файли або записи, щоб звільнити місце, або оновіть план, щоб збільшити ліміт.",
    description:
      "The ledger's owner, where billing is shown: a write refused because the ledger would grow past its plan's size limit. {size} is the size the change would leave and {limit} the limit, both written with units, such as '100.4 MB' and '100 MB'",
  },
  "common.errors.ledgerSizeOwner": {
    message:
      "Ця зміна збільшила б книгу до {size}, понад її ліміт розміру {limit}. Видаліть файли або записи, щоб звільнити місце.",
    description:
      "The ledger's owner, where billing is hidden (inside the mobile app): a write refused because the ledger would grow past its plan's size limit. {size} is the size the change would leave and {limit} the limit, both written with units",
  },
  "common.errors.ledgerSizeOwnerPlan": {
    message:
      "Ця зміна збільшила б книгу до {size}, понад її ліміт розміру {limit}. Видалення файлів або записів звільняє місце; збільшити ліміт може лише власник книги.",
    description:
      "A collaborator (or a reader not known to be the owner): a write refused because the ledger would grow past the size limit its owner's plan sets; no purchase is offered. {size} is the size the change would leave and {limit} the limit, both written with units",
  },
  "common.errors.entryMaybeSaved": {
    message:
      "Цей запис ще зберігався, тож він, можливо, уже є у вашій книзі. Перевірте журнал, перш ніж зберігати його знову.",
    description:
      "Shown when an entry save was still in progress after every retry (w3-routine/m61)",
  },
  "common.errors.ledgerCreateUnconfirmed": {
    message:
      "Сервер не підтвердив створення книги. Виберіть «Створити книгу» ще раз; друга книга не з'явиться.",
    description:
      "Shown when no answer came back to a new ledger, which may exist: creating it again opens it. Names the button of page.dashboard.createLedger",
  },
  "common.errors.conflict": {
    message:
      "Ця зміна конфліктує з поточним станом. Оновіть сторінку та спробуйте ще раз.",
    description:
      "Error shown when a change conflicts with current state (CONFLICT)",
  },
  "common.errors.rateLimited": {
    message: "Забагато запитів. Зачекайте трохи та спробуйте ще раз.",
    description: "Error shown when the user is rate limited (RATE_LIMITED)",
  },
  "common.errors.internal": {
    message: "Сталася помилка з нашого боку. Спробуйте пізніше.",
    description:
      "Error shown for unexpected server errors (INTERNAL_SERVER_ERROR)",
  },
  "common.errors.serviceUnavailable": {
    message: "Сервіс тимчасово недоступний. Повторіть спробу незабаром.",
    description:
      "Error shown when a backing service is down (SERVICE_UNAVAILABLE)",
  },
  "common.errors.aiTokensUsed": {
    message: "На цю спробу пішла частина ШІ-токенів цього місяця.",
    description:
      "Follows the message of a failed AI request, such as a parse or a category suggestion, that the AI had answered, so it counts in the month's AI tokens",
  },
  "common.errors.resourceLimitReached": {
    message: "Ви досягли ліміту вашого тарифу. Оновіть тариф, щоб продовжити.",
    description:
      "Error shown when a plan resource limit is hit (RESOURCE_LIMIT_REACHED)",
  },
  "common.errors.operationNotAllowed": {
    message: "Ця дія заборонена.",
    description:
      "Error shown when business rules forbid the action (OPERATION_NOT_ALLOWED)",
  },
  "common.errors.premiumRequired": {
    message: "Ця функція потребує підписки Premium.",
    description:
      "Error shown when a feature needs a premium plan (PREMIUM_REQUIRED)",
  },
  "common.errors.unbalanced": {
    message: "Проводки не збалансовані. Змініть суму й спробуйте ще раз.",
    description:
      "Error shown when the ledger refuses a transaction whose postings do not balance (UNBALANCED)",
  },
  "common.errors.notConfigured": {
    message: "Ця функція не налаштована на цьому сервері.",
    description:
      "Lead-in shown before the server's own message and operator hint when the deployment has not configured a feature, such as the AI model or file storage (CONFIGURATION_ERROR)",
  },
  "common.writeLeftErrors": {
    message: "Збережено, але книга тепер повідомляє про помилку: {error}",
    description:
      "Warning after a write that succeeded but left the ledger with a new validation error; {error} is the first new error",
  },
  "common.viewErrors": {
    message: "Переглянути помилки",
    description: "Action that opens the ledger's Errors page",
  },
  "common.errors.wouldBreakLedger": {
    message: "Це додасть помилку до вашої книги: {detail}",
    description:
      "Error shown when the ledger refuses entries that would add bean-check errors; {detail} is the ledger’s own error text, e.g. Duplicate open directive for Assets:Cash (main.bean:74)",
  },
  "common.errors.network": {
    message:
      "Проблема зі з'єднанням. Перевірте інтернет-з'єднання та спробуйте ще раз.",
    description:
      "Error shown when the network request itself fails (offline, DNS)",
  },
  "common.errors.generic": {
    message: "Щось пішло не так. Спробуйте ще раз.",
    description: "Generic fallback error message for unrecognized errors",
  },
  "common.errorBoundary.title": {
    message: "Щось пішло не так",
    description: "Title of the error boundary fallback panel",
  },
  "common.errorBoundary.description": {
    message: "Не вдалося відобразити цей розділ. Решта сторінки має працювати.",
    description: "Body of the error boundary fallback panel",
  },
  "common.errorBoundary.updateTitle": {
    message: "Доступна нова версія",
    description:
      "Title of the error boundary fallback when the page predates a deploy",
  },
  "common.errorBoundary.updateDescription": {
    message:
      "Цю сторінку оновлено, поки вона була відкрита. Перезавантажте її, щоб продовжити.",
    description:
      "Body of the error boundary fallback when the page predates a deploy",
  },
  "common.reloadPage": {
    message: "Перезавантажити сторінку",
    description: "Button that reloads the whole page",
  },
  "common.copyCode": {
    message: "Копіювати код",
    description: "Aria label for the copy button on code blocks",
  },
  "common.copiedToClipboard": {
    message: "Скопійовано до буфера обміну",
    description: "Toast after content was copied to the clipboard",
  },
  "common.copyFailed": {
    message: "Не вдалося скопіювати",
    description: "Toast when copying to the clipboard failed",
  },
  "common.outOfDateRefresh": {
    message: "Застарілий — натисніть, щоб оновити",
    description: "Tooltip for refreshing a stale ledger",
  },
  "common.ledgerRefreshing": {
    message: "Оновлення облікової книги…",
    description:
      "Notification after the reader starts refreshing a stale ledger",
  },
  "common.printoutOutOfDate": {
    message:
      "Ця роздруківка може бути неактуальною: не вдалося оновити облікову книгу.",
    description:
      "Line at the top of a printed ledger page or statement whose last refresh failed",
  },
  "common.view": {
    message: "Переглянути",
    description: "Accessible label for a view selector",
  },
  "common.today": {
    message: "Сьогодні",
    description: "Button that selects today's date",
  },
  "common.author": {
    message: "Автор",
    description: "Label for an author",
  },
  "common.from": {
    message: "Від",
    description: "Label for a source branch or account",
  },
  "common.to": {
    message: "До",
    description: "Label for a destination branch or account",
  },
  "common.option": {
    message: "Варіант",
    description: "Table heading for an option name",
  },
  "common.value": {
    message: "Значення",
    description: "Table heading for an option value",
  },
  "common.otherBalancesLabel": {
    message: "Усі суми за {account}",
    description:
      "Accessible name for the control that reveals every non-primary commodity amount in a statement row. {account} is the account or summary row name.",
  },
  "common.showLess": {
    message: "Показати менше",
    description:
      "Label that collapses a revealed list back to its compact form",
  },
  "common.moreCount": {
    message: "+ ще {count}",
    description: "Count of additional hidden items",
  },
  "common.hideCharts": {
    message: "Сховати діаграми",
    description: "Accessible label for hiding report charts",
  },
  "common.showCharts": {
    message: "Показати діаграми",
    description: "Accessible label for showing report charts",
  },
  "component.combobox.useCustomValue": {
    message: 'Натисніть Enter, щоб використовувати "{value}"',
    description: "Hint for accepting a custom combobox value",
  },
  "common.whatsNew": {
    message: "Що нового",
    description:
      "Section heading and header control label for product releases",
  },
  "common.whatsNewUnread_one": {
    message: "{count} оновлення з вашого останнього візиту",
    description:
      "Count of releases published since the user's last visit (singular, contains {count})",
  },
  "common.whatsNewUnread_few": {
    message: "{count} оновлення з вашого останнього візиту",
    description: "Unread release count (few plural form)",
  },
  "common.whatsNewUnread_many": {
    message: "{count} оновлень з вашого останнього візиту",
    description: "Unread release count (many plural form)",
  },
  "common.whatsNewUnread_other": {
    message: "{count} оновлення з вашого останнього візиту",
    description:
      "Count of releases published since the user's last visit (plural, contains {count})",
  },
  "common.whatsNewMarkRead": {
    message: "Позначити все як прочитане",
    description: "Button that clears every unread release flag",
  },
  "common.whatsNewChangelog": {
    message: "Історія змін",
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
    message: "Показати останні релізи",
    description:
      "Aria label of the chevron that expands the collapsed What's new line",
  },
  "common.whatsNewCollapse": {
    message: "Сховати останні релізи",
    description:
      "Aria label of the chevron that collapses the expanded What's new block",
  },
  "common.whatsNewUnread": {
    message: "{count} оновлень з вашого останнього візиту",
    description:
      "Base key for plural selection; i18next picks the _one or _other variant",
  },
  "common.whatsNewUpToDate": {
    message: "Ви все переглянули",
    description:
      "Description under the What's new heading when every release has been read",
  },
  "common.failedRenewal": {
    message:
      "Не вдалося списати оплату за {plan} з {card}. Оновіть картку до {date}, щоб зберегти {plan}.",
    description:
      "Banner while a renewal payment is past due: the card, the plan and the next retry date",
  },
  "common.failedRenewalUpdate": {
    message: "Оновити спосіб оплати",
    description: "Button that opens the billing portal to fix a failed renewal",
  },
  "common.failedRenewalYourCard": {
    message: "вашої картки",
    description: "Stands in for the card name when it is unknown",
  },
  "common.failedRenewalDismiss": {
    message: "Сховати поки що",
    description:
      "Accessible name of the button that hides the failed-renewal banner for this session",
  },
  "common.collapseSidebar": {
    message: "Згорнути бічну панель",
    description:
      "Control at the bottom of the ledger sidebar that collapses it to its icon rail",
  },
  "common.expandSidebar": {
    message: "Розгорнути бічну панель",
    description:
      "Control at the bottom of the ledger sidebar's icon rail that expands it to show its labels",
  },
  "common.openAccount.currencies": {
    message: "Валюти",
    description:
      "Label of the optional Open Account field naming the only commodities a new account may hold",
  },
  "common.openAccount.currenciesHint": {
    message:
      "Необов’язково. Єдині валюти, які може містити рахунок, наприклад USD або EUR, через кому. Залиште порожнім, щоб дозволити будь-які.",
    description:
      "Help under the Open Account currencies field; left empty, the account is opened without a currency constraint",
  },
  "common.openAccount.booking": {
    message: "Метод списання лотів",
    description:
      "Label of the optional Open Account select choosing how sales reduce the account's lots (Beancount's booking method)",
  },
  "common.openAccount.bookingDefault": {
    message: "За замовчуванням для книги",
    description:
      "Booking method choice that writes no method, so the ledger's own default applies",
  },
  "common.openAccount.bookingHint": {
    message: "Необов’язково. Як продаж вибирає, які лоти зменшити.",
    description: "Help under the Open Account booking method select",
  },
  // Sidebar labels for pages whose own catalog loads with the page (w1/m51).
  "plaid.sidebar.label": {
    message: "Банківська синхронізація",
    description:
      "Main ledger sidebar nav label for the bank/Plaid page — a stable noun that covers both the not-yet-connected (connect a bank) and already-connected (review bank transactions) states, unlike an action phrase such as 'Connect Bank'",
  },
  "page.bql.query": {
    message: "Запит",
    description: "Sidebar navigation label for the BQL query page",
  },
  "page.budget.budget": {
    message: "Бюджет",
    description: "Page title and label for the budget feature",
  },
  // Shared ledger-page and billing copy; the rest of userSettings loads with
  // the settings pages (w1/m51).
  "userSettings.invite": {
    message: "Запросити",
    description: "Invite action button",
  },
  "userSettings.dangerZone": {
    message: "Небезпечна зона",
    description: "Section title for dangerous account actions",
  },
  "userSettings.themeLight": {
    message: "Світла",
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
    message: "Темна",
    description: "Dark theme option",
  },
  "userSettings.currentLanguage": {
    message: "Мова",
    description: "Label showing current language selection",
  },
  "userSettings.monthly": {
    message: "Щомісяця",
    description: "Monthly frequency option",
  },
  "userSettings.weekly": {
    message: "Щотижня",
    description: "Weekly frequency option",
  },
  "userSettings.manageOnGooglePlay": {
    message: "Керувати в Google Play",
    description: "Link to Google Play's subscriptions page",
  },
  "userSettings.billing": {
    message: "Оплата",
    description: "Section header for billing management",
  },
  "userSettings.freePlan": {
    message: "Безкоштовний план",
    description: "Display name for the free tier",
  },
  "userSettings.enterprisePlan": {
    message: "Корпоративний",
    description: "Display name for the enterprise tier",
  },
  "userSettings.featureAutomationIntegrations": {
    message: "Розширена автоматизація та інтеграції",
    description: "Plan feature from the pricing table",
  },
  "userSettings.featureMultiEntity": {
    message: "Консолідація кількох юросіб",
    description: "Plan feature from the pricing table",
  },
  "userSettings.featureOidcSso": {
    message: "Єдиний вхід (SSO) через OIDC",
    description:
      "Plan feature from the pricing table; OIDC and SSO stay as written",
  },
  "userSettings.featureAutomaticBackups": {
    message: "Автоматичне резервне копіювання",
    description: "Plan feature from the pricing table",
  },
  "userSettings.deferredStartAppStore": {
    message:
      "Ваш план App Store закінчується {date}. Цей план почнеться тоді ж.",
    description: "A Stripe plan that starts when an App Store plan ends",
  },
  "userSettings.overlapGooglePlay": {
    message:
      "Ваш план Google Play діє до {date}, а за цей план кошти спишуться сьогодні.",
    description:
      "A Stripe plan charged today beside a running Google Play plan",
  },
  "userSettings.deferredStartGooglePlay": {
    message:
      "Ваш план Google Play закінчується {date}. Цей план почнеться тоді ж.",
    description: "A Stripe plan that starts when a Google Play plan ends",
  },
  "userSettings.billedByAppStore": {
    message: "Оплата через App Store",
    description: "Billing source on the plan card: the App Store",
  },
  "userSettings.overlapAppStore": {
    message:
      "Ваш план App Store діє до {date}, а за цей план кошти спишуться сьогодні.",
    description: "A Stripe plan charged today beside a running App Store plan",
  },
  "userSettings.billedByGooglePlay": {
    message: "Оплата через Google Play",
    description: "Billing source on the plan card: Google Play",
  },
  // Sidebar, Overview and plan copy; the rest of aiAgent loads with Ask AI
  // (w31-routine/760).
  "aiAgent.title": {
    message: "Запитайте Beancount.io",
    description: "Title for AI chat feature",
  },
  "aiAgent.quickAskPlaceholder": {
    message: "Запитайте мене про що-небудь про цю книгу...",
    description: "Placeholder for quick ask input on overview page",
  },
  "aiAgent.ask": {
    message: "Запитати",
    description: "Button text to submit quick question",
  },
  "aiAgent.upgradeTitle": {
    message: "Токенів ШІ залишилося мало",
    description: "Title for upgrade panel when near AI usage cap",
  },
  "aiAgent.upgradeDescription": {
    message:
      "Використання токенів цього місяця ({used} із {max}). Перейдіть на вищий тариф, щоб отримати більше.",
    description: "Description for upgrade panel showing usage",
  },
  "aiAgent.upgradeCta": {
    message: "Оновити",
    description: "Button text to upgrade plan",
  },
  "aiAgent.premiumTier": {
    message: "Преміум",
    description: "Premium tier name",
  },
  "aiAgent.growthTier": {
    message: "Зростання",
    description: "Growth tier name",
  },
  "aiAgent.organizationTier": {
    message: "Організація",
    description: "Organization tier name",
  },
  "aiAgent.perMonth": {
    message: "/міс",
    description: "Per month pricing suffix",
  },
  "aiAgent.tokensPerMonth": {
    message: "{count} токенів / місяць",
    description: "Number of AI tokens included in a tier",
  },
  "aiAgent.popular": {
    message: "Популярний",
    description: "Badge label for the most popular tier",
  },
  // Named outside their own pages, which load the rest of their keys
  // (w31-routine/761).
  "journal.addNewJournalEntry": {
    message: "Додати новий запис журналу",
    description: "Aria label for add new journal entry button",
  },
  "journal.balance": {
    message: "Баланс",
    description: "Balance entry type",
  },
  "journal.close": {
    message: "Закрити",
    description: "Close account entry type filter",
  },
  "journal.custom": {
    message: "Власний",
    description: "Custom entry type filter",
  },
  "journal.commodity": {
    message: "Товар",
    description: "Name of the Commodity directive type",
  },
  "journal.event": {
    message: "Подія",
    description: "Name of the Event directive type",
  },
  "journal.query": {
    message: "Запит",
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
    message: "Запис не знайдено в книзі {ledgerName}",
    description: "Heading for a missing entry in the named ledger",
  },
  "journal.entryLinkChanged": {
    message:
      "Можливо, запис відредагували або видалили. Після редагування запису посилання на нього змінюється.",
    description: "Explains why a previously copied entry link may stop working",
  },
  "journal.journal": {
    message: "Журнал",
    description: "Navigation label for journal/transaction history page",
  },
  "journal.newEntry": {
    message: "Новий запис",
    description: "Dialog title for creating new journal entry",
  },
  "journal.noCurrenciesFound": {
    message: "Валют не знайдено",
    description: "Message when no currencies match search",
  },
  "journal.noJournalEntriesFound": {
    message: "Записів журналу для поточних фільтрів не знайдено.",
    description: "Message when journal has no entries matching filters",
  },
  "journal.noNarrationsFound": {
    message: "Описів не знайдено",
    description: "Message when no narrations match search",
  },
  "journal.noPayeesFound": {
    message: "Отримувачів не знайдено",
    description: "Message when no payees match search",
  },
  "journal.note": {
    message: "Примітка",
    description: "Note entry type",
  },
  "journal.open": {
    message: "Відкрити",
    description: "Open account entry type filter",
  },
  "journal.pad": {
    message: "Заповнення",
    description: "Pad entry type filter",
  },
  "journal.price": {
    message: "Ціна",
    description: "Price entry type filter",
  },
  "journal.selectAccount": {
    message: "Виберіть рахунок...",
    description: "Placeholder for account selection combobox",
  },
  "journal.selectCurrency": {
    message: "Виберіть валюту...",
    description: "Placeholder for currency selection combobox",
  },
  "journal.selectNarration": {
    message: "Виберіть опис...",
    description: "Placeholder for narration selection combobox",
  },
  "journal.selectPayee": {
    message: "Виберіть отримувача...",
    description: "Placeholder for payee selection combobox",
  },
  "journal.transaction": {
    message: "Транзакція",
    description: "Singular form of transaction",
  },
  "journal.accountNotOpen": {
    message: "Рахунок {account} не відкрито в цій книзі.",
    description:
      "Shown under a New Entry account field naming an account the ledger never opened; {account} is the name",
  },
  "journal.alsoOpenAccount": {
    message: "Також відкрити {account} {date}",
    description:
      "Checkbox label that adds an open directive for {account} dated {date} to the same New Entry write",
  },
  "journal.accountClosedBefore": {
    message: "Рахунок {account} закрито {date}, до цього запису.",
    description:
      "Shown under a New Entry account field naming an account closed before the entry; {date} is its close date",
  },
  "journal.accountOpensAfter": {
    message: "Рахунок {account} відкривається {date}, після цього запису.",
    description:
      "Shown under a New Entry account field naming an account opened after the entry; {date} is its open date",
  },
  "journal.currencyNotAllowed": {
    message:
      "Рахунок {account} відкрито лише для {currencies}, тому книга відхилить {currency}.",
    description:
      "Shown under a New Entry posting whose currency its account's open directive does not allow; {currencies} is the allowed list, e.g. VACHR or USD and EUR; {currency} is the posting's",
  },
  "page.accounts.account": {
    message: "Рахунок",
    description: "Table column header for account name",
  },
  "page.accounts.accountNeedsChild": {
    message: "Додайте назву після {root}, як у {example}.",
    description:
      "Validation error for a bare account root. {root} is the configured root and {example} is a valid full account name.",
  },
  "page.accounts.accountMustStartWith": {
    message: "Рахунок повинен починатися з одного з: {prefixes}",
    description: "Validation error when account prefix is invalid",
  },
  "page.accounts.accountAlreadyOpen": {
    message: "Рахунок {account} уже відкрито (з {date}).",
    description:
      "Validation error when the account to open is already open; {account} is the name, {date} its open date",
  },
  "page.accounts.accountAlreadyClosed": {
    message:
      "Рахунок {account} закрито {date}; Beancount не дозволяє відкрити його знову.",
    description:
      "Validation error when the account to open was opened and later closed; {account} is the name, {date} its close date",
  },
  "page.accounts.accountClosesLater": {
    message:
      "Рахунок {account} уже відкрито в цій книзі, його буде закрито {date}.",
    description:
      "Validation error for a duplicate account scheduled to close. {account} is the account name and {date} is its future close date.",
  },
  "page.accounts.accountNameRequired": {
    message: "Назва рахунку обов'язкова",
    description: "Validation error when account name field is empty",
  },
  "page.accounts.accountNameInvalid": {
    message:
      "Використовуйте компоненти рахунку через двокрапку без пробілів і порожніх частин",
    description:
      "Validation error when the account name is not a complete Beancount account token",
  },
  "page.accounts.accountNameWhitespace": {
    message: "Назви рахунків не можуть містити пробіли.",
    description: "Validation error when the account name contains whitespace",
  },
  "page.accounts.accountNameEmptyComponent": {
    message:
      "Приберіть порожню частину: без «::» і без «:» на початку чи в кінці.",
    description:
      "Validation error when the account name has an empty colon-separated part",
  },
  "page.accounts.accountNameComponentStart": {
    message:
      "Кожна частина має починатися з великої літери або цифри від 0 до 9 — «{component}» так не починається (наприклад, Assets:Bank).",
    description:
      "Validation error when a part does not start with an uppercase letter or digit; {component} is that part",
  },
  "page.accounts.accountNameFirstComponentStart": {
    message:
      "Частина одразу після {root} має починатися з великої літери або цифри від 0 до 9 — «{component}» так не починається. Частина нижче може починатися й з літери на кшталт 食, наприклад Expenses:Food:食物.",
    description:
      "Validation error when the part right after the root starts with a caseless or titlecase letter, which stock Beancount refuses there; {root} is the root and {component} that part",
  },
  "page.accounts.accountNameRoot": {
    message:
      "«{component}» не може починати назву рахунку: використовуйте велику літеру, після якої йдуть літери, цифри або дефіси, наприклад Assets.",
    description:
      "Validation error when the account's root is not a capital letter followed by letters, digits or hyphens; {component} is the root",
  },
  "page.accounts.accountNameInvalidCharacter": {
    message: "«{component}» може містити лише літери, цифри та дефіси.",
    description:
      "Validation error when a part contains a character other than letters, digits and hyphens; {component} is that part",
  },
  "page.accounts.accounts": {
    message: "Рахунки",
    description: "Page title for the accounts list page",
  },
  "page.accounts.allTypes": {
    message: "Всі типи",
    description: "Filter option to show all event types",
  },
  "page.accounts.closed": {
    message: "Закрито",
    description: "Badge text showing an account is closed",
  },
  "page.accounts.closes": {
    message: "Закриється",
    description: "Badge before an account's future close date",
  },
  "page.accounts.noAccountsFound": {
    message: "Рахунки не знайдено",
    description: "Empty state title when no accounts exist or match filters",
  },
  "page.accounts.searchAccounts": {
    message: "Пошук рахунків...",
    description: "Placeholder text for accounts search input",
  },
  "page.accounts.type": {
    message: "Тип",
    description: "Table column header for type",
  },
  "page.commodities.commodities": {
    message: "Товари",
    description: "Commodities/currencies view in ledger",
  },
  "page.documents.documents": {
    message: "Документи",
    description: "Documents attached to ledger entries",
  },
  "page.documents.filename": {
    message: "Назва файлу",
    description: "Table column header for filename",
  },
  "page.errors.errors": {
    message: "Помилки",
    description: "Errors in ledger file parsing",
  },
  "page.errors.line": {
    message: "Рядок",
    description: "Table column header for line number",
  },
  "page.events.events": {
    message: "Події",
    description: "Events in the ledger",
  },
  "page.holdings.holdings": {
    message: "Холдинги",
    description: "Holdings/investments view in ledger",
  },
  "page.statistics.statistics": {
    message: "Статистика",
    description: "Statistics about the ledger",
  },
  "page.settings.makePublicTitle": {
    message: "Зробити цю книгу публічною?",
    description:
      "Title of the confirmation before a private ledger becomes public",
  },
  "page.settings.makePublicDescription": {
    message:
      "Будь-хто з посиланням, а також пошукові системи зможуть бачити транзакції, залишки, файли й повну історію змін цієї книги, зокрема кожну попередню версію кожного файлу, а також ім'я та адресу електронної пошти автора кожної зміни.",
    description: "What becomes visible when a private ledger is made public",
  },
  "page.settings.makePublic": {
    message: "Зробити публічною",
    description: "Button that confirms making a private ledger public",
  },

  "common.earlierSaveTitle": {
    message:
      "Можливо, цей запис уже є у вашій книзі після попереднього збереження",
    description:
      "Title of the question in New Entry when the entry was not saved, because an earlier save of it, perhaps with other content, got no answer and may be in the ledger",
  },
  "common.earlierSaveDescription": {
    message:
      "Цього разу нічого не збережено. Якщо журнал показує цей запис, виправте його там. Якщо ні, збережіть ще раз за хвилину або збережіть його як інший запис.",
    description:
      "Follows common.earlierSaveTitle. The link common.earlierSaveJournal and the button common.saveAsAnother follow; the form's own button saves again",
  },
  "common.earlierSaveJournal": {
    message: "Переглянути журнал",
    description:
      "Link in the question of common.earlierSaveTitle that opens the Journal on the day of that earlier save, in a new tab",
  },
  "common.saveAsAnother": {
    message: "Зберегти як інший запис",
    description:
      "Button that saves the entry as one of its own, next to the earlier one",
  },
};

export default ukCommon;
