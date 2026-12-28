export interface TranslationEntry {
  message: string;
  description: string;
}

const faJournal: Record<string, TranslationEntry> = {
  "journal.openEntryWithContext": {
    message: "باز کردن ثبت {entry} (ردیف {position})",
    description:
      "Accessible name for opening Entry Context, including the entry identity and row position",
  },
  "journal.showEntryPostings_one": {
    message: "نمایش {count} ردیف حسابداری برای {entry} (ردیف {position})",
    description:
      "Accessible name for revealing this row's postings, including their count and entry identity",
  },
  "journal.showEntryPostings_other": {
    message: "نمایش {count} ردیف حسابداری برای {entry} (ردیف {position})",
    description:
      "Accessible name for revealing this row's postings, including their count and entry identity",
  },
  "journal.hideEntryPostings_one": {
    message: "پنهان کردن {count} ردیف حسابداری برای {entry} (ردیف {position})",
    description:
      "Accessible name for hiding this row's postings, including their count and entry identity",
  },
  "journal.hideEntryPostings_other": {
    message: "پنهان کردن {count} ردیف حسابداری برای {entry} (ردیف {position})",
    description:
      "Accessible name for hiding this row's postings, including their count and entry identity",
  },
  "journal.visibleEntryPostings_one": {
    message:
      "{count} ردیف حسابداری برای {entry} نمایش داده شده است (ردیف {position})",
    description:
      "Accessible name for the static posting count when all rows are forced open",
  },
  "journal.visibleEntryPostings_other": {
    message:
      "{count} ردیف حسابداری برای {entry} نمایش داده شده است (ردیف {position})",
    description:
      "Accessible name for the static posting count when all rows are forced open",
  },
  "journal.entryCount_one": {
    message: "{shown} ثبت",
    description:
      "Beside the Journal heading: how many entries match the filters. {shown} is the count, formatted",
  },
  "journal.entryCount_other": {
    message: "{shown} ثبت",
    description:
      "Beside the Journal heading: how many entries match the filters. {shown} is the count, formatted",
  },
  "journal.multiplePostings": {
    message: "چند ثبت",
    description:
      "In a Journal row's amount column, for an entry no single amount sums up, such as a payroll",
  },
  "journal.entryHeader": {
    message: "ثبت",
    description:
      "Column header (for screen readers) over each Journal entry's name and details",
  },
  "journal.showLabel": {
    message: "نمایش",
    description:
      "Caption before the Journal's display toggles (Metadata, Postings): what each row shows",
  },
  "journal.otherStatus": {
    message: "سایر",
    description:
      "Beside the literal flag on the Journal's third flag filter: transactions with a flag other than cleared (*) or pending (!)",
  },
  "journal.entryTypes": {
    message: "نوع ثبت‌ها",
    description:
      "On narrow screens, the Journal's control that lists and opens the entry-type and display choices",
  },
  "journal.allEntryTypes": {
    message: "همه",
    description:
      "Shown in the Journal's entry-type control when no type is chosen, so every type is listed",
  },
  "journal.editSource": {
    message: "ویرایش منبع",
    description:
      "On a phone, the button in an entry's dialog that reveals the entry's source text for editing",
  },
  "journal.balanceMatches": {
    message: "مطابق است",
    description:
      "Beside a balance assertion in the Journal whose asserted amount matches the ledger's balance",
  },
  "journal.balanceNotChecked": {
    message: "چون حساب هنوز باز نشده بود، مانده بررسی نشد",
    description:
      "Journal warning for a balance assertion without an account Open directive on or before its date. Links to the ledger errors.",
  },
  "journal.balanceFailed": {
    message: "ناموفق",
    description:
      "Status on a Journal balance assertion whose expected and actual balances differ",
  },
  "journal.balanceTooMuch": {
    message: "{amount} بیشتر از مقدار مورد انتظار",
    description:
      "The actual balance exceeds the assertion by {amount}, including its unit",
  },
  "journal.balanceTooLittle": {
    message: "{amount} کمتر از مقدار مورد انتظار",
    description:
      "The actual balance is below the assertion by {amount}, including its unit",
  },
  "journal.balanceOffBy": {
    message: "اختلاف {amount}",
    description:
      "Beside a balance assertion in the Journal that does not match; {amount} is the difference with its currency",
  },
  "journal.layoutLabel": {
    message: "چیدمان",
    description:
      "Name of the Journal's choice between one line per entry and entries grouped by day",
  },
  "journal.densityCompact": {
    message: "فشرده",
    description:
      "Journal layout: one line per entry with date and status columns, for reconciling",
  },
  "journal.densityComfortable": {
    message: "باز",
    description:
      "Journal layout: entries grouped under their day, two lines each, for reading",
  },
  "journal.statusLabel": {
    message: "وضعیت",
    description:
      "Name of the Journal's group of transaction filters by flag: all, cleared (*), pending (!), other",
  },
  "journal.viewLabel": {
    message: "نما",
    description:
      "Button on the Journal's filter bar, on phones and tablets, that opens what each row shows and the layout",
  },
  "journal.openRegister": {
    message: "مشاهده {account} با مانده جاری",
    description:
      "Link above the Journal when it is filtered to one account, to that account's register, which shows the balance after every entry; {account} is the full account name",
  },
  "journal.readFailedLedgerUnchanged": {
    message:
      "در دفتر شما چیزی تغییر نکرده است. دوباره امتحان کنید یا یک دقیقه دیگر برگردید.",
    description:
      "Under the Journal's error heading when its entries could not be read because of a server error, beside a Try Again button",
  },
  "journal.account": {
    message: "حساب",
    description: "Singular form of account, used as tab label",
  },
  "journal.accountPlaceholder": {
    message: "حساب (مثلاً دارایی‌ها:بانک:جاری)",
    description: "Placeholder for account field",
  },
  "journal.accountRequired": {
    message: "حساب الزامی است",
    description: "Validation error when account is missing",
  },
  "journal.addNewJournalEntry": {
    message: "افزودن ثبت روزنامه جدید",
    description: "Aria label for add new journal entry button",
  },
  "journal.amountMustBeNumber": {
    message: "مبلغ باید یک عدد معتبر باشد",
    description: "Validation error when amount is not numeric",
  },
  "journal.amountPlaceholder": {
    message: "مبلغ (مثلاً 100.00)",
    description:
      "Placeholder for amount field. The example 100.00 denotes the amount field's input syntax; its digits and decimal point must stay invariant.",
  },
  "journal.amountRequired": {
    message: "مبلغ الزامی است",
    description: "Validation error when amount is missing",
  },
  "journal.amountBlankShared": {
    message:
      "ردیف سند {number} به مبلغ نیاز دارد: فقط یک ردیف را می‌توان خالی گذاشت.",
    description:
      "Shown under a new transaction's blank amount when another posting is blank too, so neither can be balanced automatically; {number} is the posting's position, 1 for the first",
  },
  "journal.amountNothingToBalance": {
    message:
      "ردیف سند {number} به مبلغ نیاز دارد: هیچ مانده‌ای به {currency} برای تراز کردن نیست.",
    description:
      "Shown under a new transaction's blank amount when the other postings leave nothing in its currency to balance automatically; {number} is the posting's position, {currency} a currency code such as USD",
  },
  "journal.atLeastTwoPostings": {
    message: "حداقل دو ثبت مورد نیاز است",
    description: "Validation error when less than two postings exist",
  },
  "journal.balance": {
    message: "مانده",
    description: "Balance entry type",
  },
  "journal.balanceHeader": {
    message: "مانده",
    description: "Table header for balance column",
  },
  "journal.balancesAfterEntry": {
    message: "مانده‌ها پس از ثبت",
    description: "Section header showing account balances after transaction",
  },
  "journal.balancesBeforeEntry": {
    message: "مانده‌ها قبل از ثبت",
    description: "Section header showing account balances before transaction",
  },
  "journal.budget": {
    message: "B",
    description: "Label for budget custom subtype filter",
  },
  "journal.budgetEntries": {
    message: "ثبت‌های بودجه",
    description: "Filter tooltip for budget entries",
  },
  "journal.cleared": {
    message: "*",
    description: "Label for cleared transaction subtype filter",
  },
  "journal.clearedTransactions": {
    message: "تراکنش‌های تأییدشده",
    description: "Filter tooltip for cleared transactions",
  },
  "journal.close": {
    message: "بستن",
    description: "Close account entry type filter",
  },
  "journal.createNewJournalEntry": {
    message: "ایجاد یک ثبت روزنامه جدید برای این دفتر",
    description: "Dialog description for new entry",
  },
  "journal.createAccountEntry": {
    message: "ایجاد ثبت حساب",
    description:
      "Button text to create an open account entry in the new directive dialog",
  },
  "journal.createBalanceEntry": {
    message: "ایجاد ثبت تراز",
    description: "Button text to create balance entry",
  },
  "journal.balanceCheckedAtStartOfDay": {
    message:
      "مانده در آغاز تاریخ خود بررسی می‌شود، پیش از تراکنش‌های همان روز. برای مانده پایانی یک صورت‌حساب، روز پس از پایان صورت‌حساب را به کار ببرید.",
    description:
      "Under the New Entry Balance form's fields: when the ledger checks a balance assertion, and which date to give a bank statement's closing balance",
  },
  "journal.balanceUseNextDay": {
    message: "استفاده از روز بعد، {date}",
    description:
      "Button beside the ledger's refusal of a balance entry; it changes only the Date field to the following day and sends nothing. {date} is that day as yyyy-MM-dd, e.g. 2026-08-21",
  },
  "journal.createNoteEntry": {
    message: "ایجاد ثبت یادداشت",
    description: "Button text to create note entry",
  },
  "journal.createTransactionEntry": {
    message: "ایجاد ثبت تراکنش",
    description: "Button text to create transaction entry",
  },
  "journal.currencyPlaceholder": {
    message: "ارز (مثلاً USD)",
    description: "Placeholder for currency field",
  },
  "journal.currencyRequired": {
    message: "ارز الزامی است",
    description: "Validation error when currency is missing",
  },
  "journal.custom": {
    message: "سفارشی",
    description: "Custom entry type filter",
  },
  "journal.commodity": {
    message: "کالا",
    description: "Name of the Commodity directive type",
  },
  "journal.event": {
    message: "رویداد",
    description: "Name of the Event directive type",
  },
  "journal.query": {
    message: "پرس‌وجو",
    description: "Name of the Query directive type",
  },
  "journal.date": {
    message: "تاریخ",
    description: "Label for date field",
  },
  "journal.discovered": {
    message: "D",
    description: "Label for discovered document subtype filter",
  },
  "journal.discoveredDocuments": {
    message: "اسناد کشف شده",
    description: "Filter tooltip for discovered documents",
  },
  "journal.copyLink": {
    message: "کپی پیوند",
    description: "Button that copies the URL of this ledger entry's page",
  },
  "journal.document": {
    message: "سند",
    description: "Document entry type filter",
  },
  "journal.downloadFilteredEntries": {
    message:
      "تراکنش\u200cهای منبع و اظهارات مانده را محدود به تاریخ، حساب و عبارت جستجوی انتخاب\u200cشده دانلود می\u200cکند. فیلترهای نوع سند و وضعیت تراکنش اعمال نمی\u200cشوند.",
    description: "Honest scope for the plaintext journal export dialog",
  },
  "journal.openEntryPage": {
    message: "باز کردن صفحهٔ ثبت",
    description: "Link to the standalone page for this ledger entry",
  },
  "journal.entryContext": {
    message: "متن ثبت",
    description: "Dialog title for entry context",
  },
  "journal.entryNotFound": {
    message: "ثبت در {ledgerName} پیدا نشد",
    description: "Heading for a missing entry in the named ledger",
  },
  "journal.entryLinkChanged": {
    message:
      "ممکن است ثبت ویرایش یا حذف شده باشد. ویرایش ثبت پیوند آن را تغییر می‌دهد.",
    description: "Explains why a previously copied entry link may stop working",
  },
  "journal.entryContextDescription": {
    message: "منبع و محل فایل برای {entry}.",
    description:
      "Screen-reader description of the entry context dialog; {entry} is the entry's date, payee and narration",
  },
  "journal.entryCreatedSuccess": {
    message: "ثبت با موفقیت ایجاد شد",
    description: "Success message after creating entry",
  },
  "journal.entryHiddenByFilters": {
    message: "این فیلترها ورودی جدید را پنهان می‌کنند. {filters}",
    description:
      "Success toast description naming the time or account filters hiding the new entry",
  },
  "journal.clearEntryFilters": {
    message: "پاک کردن این فیلترها",
    description:
      "Success toast action to clear the filters hiding the new entry",
  },
  "journal.entryLocation": {
    message: "موقعیت:",
    description: "Label for entry location in file",
  },
  "journal.entryLocationUnavailable": {
    message: "مکان منبع در دسترس نیست",
    description:
      "وقتی زمینه ورودی فایل/خط قابل پیمایش ندارد نمایش داده می\\u200cشود",
  },
  "journal.entrySource": {
    message: "متن منبع ثبت",
    description: "Accessible name of the journal entry's source editor",
  },
  "journal.openEntrySource": {
    message: "باز کردن منبع در {location}",
    description: "Accessible name for the entry source location control",
  },
  "journal.errorLoadingJournalEntries": {
    message: "خطا در بارگذاری ثبت‌های روزنامه",
    description: "Error message prefix for journal loading failures",
  },
  "journal.export": {
    message: "صدور",
    description: "Button label to export",
  },
  "journal.exportJournal": {
    message: "صدور دفتر روزنامه",
    description: "Dialog title for exporting journal",
  },
  "journal.exporting": {
    message: "در حال صدور...",
    description: "Button state while exporting",
  },
  "journal.failedToCreateBalance": {
    message: "ایجاد ثبت مانده ناموفق بود",
    description: "Error message when balance entry creation fails",
  },
  "journal.failedToCreateNote": {
    message: "ایجاد ثبت یادداشت ناموفق بود",
    description: "Error message when note entry creation fails",
  },
  "journal.failedToCreateTransaction": {
    message: "ایجاد تراکنش ناموفق بود",
    description: "Error message when transaction creation fails",
  },
  "journal.failedToExportJournal": {
    message: "صدور دفتر روزنامه ناموفق بود",
    description: "Error message when journal export fails",
  },
  "journal.flag": {
    message: "پرچم",
    description: "Accessible name for the journal flag column",
  },
  "journal.notBooked": {
    message: "ثبت نشده، محاسبه نمی‌شود",
    description:
      "Badge on a journal transaction the ledger could not book (for example a sale with no matching lot): it is listed so it can be fixed, but no balance counts it",
  },
  "journal.accountJournalTable": {
    message: "دفتر روزنامه حساب",
    description: "Accessible name for the account journal table",
  },
  "journal.journalTable": {
    message: "دفتر روزنامه",
    description: "Accessible name for the ledger journal table",
  },
  "journal.journal": {
    message: "دفتر روزنامه",
    description: "Navigation label for journal/transaction history page",
  },
  "journal.journalExportedSuccess": {
    message: "دفتر روزنامه با موفقیت صادر شد",
    description: "Success message after exporting journal",
  },
  "journal.linked": {
    message: "L",
    description: "Label for linked document subtype filter",
  },
  "journal.linkedDocuments": {
    message: "اسناد پیوند شده",
    description: "Filter tooltip for linked documents",
  },
  "journal.loadingEntryContext": {
    message: "در حال بارگذاری متن ثبت...",
    description: "Loading message while fetching entry context",
  },
  "journal.metadata": {
    message: "فراداده",
    description: "Label for metadata toggle filter",
  },
  "journal.narrationPlaceholder": {
    message: "شرح",
    description: "Placeholder for narration field",
  },
  "journal.narrationTagsAndLinksHint": {
    message:
      "در پایان، برچسب (⁦{tagExample}⁩) یا پیوند (⁦{linkExample}⁩) اضافه کنید.",
    description: "Hint for adding tags and links after transaction narration",
  },
  "journal.newEntry": {
    message: "ثبت جدید",
    description: "Dialog title for creating new journal entry",
  },
  "journal.noCurrenciesFound": {
    message: "ارزی یافت نشد",
    description: "Message when no currencies match search",
  },
  "journal.noJournalEntriesFound": {
    message: "هیچ ثبت روزنامه‌ای برای فیلترهای فعلی یافت نشد.",
    description: "Message when journal has no entries matching filters",
  },
  "journal.noJournalEntriesOfSelectedTypes": {
    message: "هنوز هیچ ثبت روزنامه‌ای از انواع انتخاب‌شده وجود ندارد.",
    description: "Empty journal message without a scope filter",
  },
  "journal.noNarrationsFound": {
    message: "شرحی یافت نشد",
    description: "Message when no narrations match search",
  },
  "journal.noPayeesFound": {
    message: "دریافت‌کننده‌ای یافت نشد",
    description: "Message when no payees match search",
  },
  "journal.note": {
    message: "یادداشت",
    description: "Note entry type",
  },
  "journal.noteContent": {
    message: "محتوای یادداشت",
    description: "Placeholder for note content field",
  },
  "journal.noteContentRequired": {
    message: "محتوای یادداشت الزامی است",
    description: "Validation error when note content is missing",
  },
  "journal.open": {
    message: "باز کردن",
    description: "Open account entry type filter",
  },
  "journal.other": {
    message: "x",
    description: "Label for other transaction subtype filter",
  },
  "journal.otherTransactions": {
    message: "سایر تراکنش‌ها",
    description: "Filter tooltip for other transactions",
  },
  "journal.pad": {
    message: "تراز",
    description: "Pad entry type filter",
  },
  "journal.payeePlaceholder": {
    message: "دریافت‌کننده",
    description: "Placeholder for payee field",
  },
  "journal.pending": {
    message: "!",
    description: "Label for pending transaction subtype filter",
  },
  "journal.pendingTransactions": {
    message: "تراکنش‌های در انتظار",
    description: "Filter tooltip for pending transactions",
  },
  "journal.postings": {
    message: "پست‌ها",
    description: "Label for postings toggle filter",
  },
  "journal.postingCost": {
    message: "بهای تمام‌شده",
    description:
      "Label for the unit lot cost in expanded journal posting details",
  },
  "journal.price": {
    message: "قیمت",
    description: "Price entry type filter",
  },
  "journal.selectAccount": {
    message: "انتخاب حساب...",
    description: "Placeholder for account selection combobox",
  },
  "journal.selectCurrency": {
    message: "انتخاب ارز...",
    description: "Placeholder for currency selection combobox",
  },
  "journal.selectNarration": {
    message: "انتخاب شرح...",
    description: "Placeholder for narration selection combobox",
  },
  "journal.selectPayee": {
    message: "انتخاب دریافت‌کننده...",
    description: "Placeholder for payee selection combobox",
  },
  "journal.toggleMetadata": {
    message: "تغییر وضعیت فراداده",
    description: "Filter tooltip to show/hide metadata",
  },
  "journal.togglePostings": {
    message: "تغییر وضعیت ثبت‌ها",
    description: "Filter tooltip to show/hide postings",
  },
  "journal.transaction": {
    message: "تراکنش",
    description: "Singular form of transaction",
  },
  "journal.unitsHeader": {
    message: "واحدها",
    description: "Table header for units column",
  },
  "journal.unknownDirectiveType": {
    message: "نوع دستورالعمل ناشناخته",
    description: "Message shown for unrecognized beancount directive types",
  },
  "journal.sourceModified": {
    message: "منبع اصلاح شده است",
    description: "Notice that entry source has unsaved changes",
  },
  "journal.sourceCarriageReturn": {
    message:
      "این ثبت درون یک خط نویسهٔ بازگشت به سر سطر دارد. ویرایشگر آن را به‌صورت شکست خط نشان می‌دهد و با ذخیره کردن، شکست خط جای آن را می‌گیرد.",
    description:
      "Warning under the entry source editor when a line of the entry holds a lone carriage return character, for example in an imported narration",
  },
  "journal.entrySavedSuccess": {
    message: "ورودی با موفقیت ذخیره شد",
    description: "Toast shown after saving an entry",
  },
  "journal.entryDeleteTitle": {
    message: "حذف ورودی",
    description: "Dialog title for the entry deletion confirmation",
  },
  "journal.entryDeleteDescription": {
    message:
      "ورودی موجود در {location} حذف شود؟ این ورودی از دفتر حذف می‌شود و نمی‌توان آن را از داخل برنامه بازگرداند.",
    description:
      "Confirmation message for deleting a journal entry. {location} is replaced with the entry's source location.",
  },
  "journal.entryDeleteConfirm": {
    message: "حذف ورودی",
    description: "Confirm button label in the entry deletion confirmation",
  },
  "journal.entryDeleteCancel": {
    message: "لغو",
    description: "Cancel button label in the entry deletion confirmation",
  },
  "journal.entryDeletedSuccess": {
    message: "ورودی با موفقیت حذف شد",
    description: "Toast shown after deleting an entry",
  },
  "journal.noEntryContext": {
    message: "هیچ داده زمینه ورودی موجود نیست",
    description: "Empty state for entry context",
  },
  "journal.accumulated": {
    message: "انباشته شده است",
    description:
      "Label before the account's actual balance on a failed assertion",
  },
  "journal.fromAccount": {
    message: "از",
    description: "Label before a pad source account",
  },
  "journal.clearedStatus": {
    message: "تأییدشده",
    description: "Cleared transaction status",
  },
  "journal.pendingStatus": {
    message: "در انتظار",
    description: "Pending transaction status",
  },
  "journal.addPosting": {
    message: "افزودن ردیف سند",
    description: "Accessible name for adding a transaction posting row",
  },
  "journal.removePosting": {
    message: "حذف ردیف سند {number}",
    description:
      "Accessible name for removing a numbered transaction posting row",
  },
  "journal.payee": {
    message: "دریافت‌کننده",
    description: "Label for the payee field",
  },
  "journal.accountLabel": {
    message: "حساب",
    description: "Label for the account field of a directive form",
  },
  "journal.amountLabel": {
    message: "مبلغ",
    description: "Label for the amount field of a directive form",
  },
  "journal.currencyLabel": {
    message: "ارز",
    description: "Label for the currency field of a directive form",
  },
  "journal.postingAccount": {
    message: "حساب ردیف سند {number}",
    description:
      "Accessible label for a numbered transaction posting's account field",
  },
  "journal.postingAmount": {
    message: "مبلغ ردیف سند {number}",
    description:
      "Accessible label for a numbered transaction posting's amount field",
  },
  "journal.postingCurrency": {
    message: "ارز ردیف سند {number}",
    description:
      "Accessible label for a numbered transaction posting's currency field",
  },
  "journal.postingsUnbalanced": {
    message:
      "ردیف‌های سند تراز نیستند: {residual} باقی مانده است. یک مبلغ را اصلاح کنید یا یکی را خالی بگذارید تا خودکار تراز شود.",
    description:
      "Shown when a new transaction's postings leave a residual; {residual} is the amount and currency, e.g. 1 USD",
  },
  "journal.accountNotOpen": {
    message: "{account} در این دفتر باز نیست.",
    description:
      "Shown under a New Entry account field naming an account the ledger never opened; {account} is the name",
  },
  "journal.alsoOpenAccount": {
    message: "{account} را هم در {date} باز کن",
    description:
      "Checkbox label that adds an open directive for {account} dated {date} to the same New Entry write",
  },
  "journal.accountClosedBefore": {
    message: "{account} در {date}، پیش از این ثبت، بسته شده است.",
    description:
      "Shown under a New Entry account field naming an account closed before the entry; {date} is its close date",
  },
  "journal.accountOpensAfter": {
    message: "{account} در {date}، پس از این ثبت، باز می‌شود.",
    description:
      "Shown under a New Entry account field naming an account opened after the entry; {date} is its open date",
  },
  "journal.currencyNotAllowed": {
    message:
      "{account} فقط برای {currencies} باز است، پس دفتر {currency} را نمی‌پذیرد.",
    description:
      "Shown under a New Entry posting whose currency its account's open directive does not allow; {currencies} is the allowed list, e.g. VACHR or USD and EUR; {currency} is the posting's",
  },
  "journal.discardEntryEditTitle": {
    message: "ویرایش کنار گذاشته شود؟",
    description:
      "Title of the confirmation shown when leaving Entry Context with unsaved source edits",
  },
  "journal.discardEntryEditDescription": {
    message: "تغییرات متن منبع این ثبت ذخیره نشده است.",
    description: "Body of the Entry Context discard confirmation",
  },
  "journal.keepEditing": {
    message: "ادامهٔ ویرایش",
    description:
      "Button that returns to the Entry Context editor with the edit intact",
  },
  "journal.discardEntryEdit": {
    message: "کنار گذاشتن",
    description: "Button that discards the Entry Context edit and leaves",
  },
  "journal.entryChangedElsewhere": {
    message:
      "این ثبت پس از باز کردن شما تغییر کرده یا حذف شده است، بنابراین ویرایش شما ذخیره نشد. ویرایش خود را کپی کنید و سپس برای دیدن آخرین نسخه دوباره بارگذاری کنید.",
    description:
      "Entry Context save refused because the entry changed elsewhere since it was opened",
  },
  "journal.entryChangedElsewhereNotDeleted": {
    message:
      "این ثبت پس از باز کردن شما تغییر کرده یا پیش‌تر حذف شده است، بنابراین حذف نشد. برای دیدن آخرین نسخه دوباره بارگذاری کنید.",
    description:
      "Entry Context delete refused because the entry changed or was removed elsewhere since it was opened",
  },
  "journal.entryRefusal.oneAtATime": {
    message:
      "این ویرایشگر هر بار فقط یک ثبت را تغییر می‌دهد. ثبت اضافه را حذف کنید یا به‌جای آن فایل را ویرایش کنید.",
    description:
      "Entry Context save refused because the edited source holds more than one entry",
  },
  "journal.entryRefusal.useDelete": {
    message: "برای حذف این ثبت از «{delete}» استفاده کنید.",
    description:
      "Entry Context save refused because the edited source is empty or holds no entry; {delete} is the Delete button's label",
  },
  "journal.entryRefusal.dateIndented": {
    message:
      "خط تاریخ باید از ابتدای خط شروع شود و پیش از تاریخ فاصله‌ای نباشد.",
    description:
      "Entry Context save refused because the entry's date line starts with a space",
  },
  "journal.entryRefusal.indentPostings": {
    message: "هر ردیف حسابداری را زیر خط تاریخ آن با تورفتگی بنویسید.",
    description:
      "Entry Context save refused because a posting line is not indented under the date line",
  },
  "journal.entryRefusal.dashedDate": {
    message:
      "تاریخ را به صورت {date} بنویسید. همان تاریخ است، به شکلی که این ویرایشگر ذخیره می‌کند.",
    description:
      "Entry Context save refused because the entry's date is written another way Beancount reads, such as 2026/08/25 or 2026-8-25; {date} is the same date as YYYY-MM-DD",
  },
  "journal.entryRefusal.notAnEntry": {
    message:
      "خط‌های «{keyword}» دفتر را پیکربندی می‌کنند و جای آن‌ها در فایل است، نه در یک ثبت.",
    description:
      "Entry Context save refused because the source holds a ledger configuration line; {keyword} is option, plugin or include",
  },
  "journal.entryRefusal.controlCharacter": {
    message:
      "این ویرایش یک نویسه کنترلی نامرئی ({code}) اضافه می‌کند. آن را حذف کنید و دوباره ذخیره کنید.",
    description:
      "Entry Context save refused because the edit adds a control character; {code} is its U+XXXX code point",
  },
  "journal.copyMyEdit": {
    message: "کپی ویرایش من",
    description: "Copies the unsaved Entry Context edit to the clipboard",
  },
  "journal.reloadEntries": {
    message: "بارگذاری دوباره",
    description:
      "Closes Entry Context and refreshes the journal to show the latest entries",
  },
  "journal.autoAmount": {
    message: "خودکار",
    description: "Label for an automatically balanced amount",
  },
  "journal.generatedEntryTitle": {
    message: "ورودی تولیدشده",
    description:
      "Heading for the read-only panel shown for a generated (padding) entry",
  },
  "journal.generatedConversionExplanation": {
    message:
      "این تبدیل برای صفر کردن مانده بهای تمام‌شده باقی‌مانده در دفتر روزنامه محدودشده به زمان ساخته شده است، بنابراین خط منبعی برای دیدن، ویرایش یا حذف ندارد.",
    description:
      "Explains that a generated conversion entry has no editable source directive",
  },
  "journal.generatedEntryExplanation": {
    message:
      "\u200FBeancount این تعدیل را برای بررسی تراز اضافه کرده است، بنابراین اینجا قابل ویرایش یا حذف نیست.",
    description: "Explains why a generated padding entry is read-only",
  },
  "journal.generatedOpeningExplanation": {
    message:
      "این مانده ابتدای دوره هنگام محدود کردن دفتر روزنامه به یک بازه زمانی ساخته شده است، بنابراین خط منبعی برای دیدن، ویرایش یا حذف ندارد.",
    description:
      "Explains that a generated opening-balance entry has no editable source directive",
  },
  "journal.narration": {
    message: "شرح",
    description: "Label for narration field",
  },

  "journal.backToJournal": {
    message: "بازگشت به دفتر روزنامه",
    description: "Link from the entry page back to the ledger journal",
  },
  "journal.entryPageTitle": {
    message: "سند",
    description: "Entry page heading for a shared ledger entry URL",
  },
  "journal.entryPageDescription": {
    message: "بافت منبع یک سند در {ledgerName}.",
    description:
      "Entry page description; {ledgerName} is the ledger display name",
  },
  "journal.managedPriceEntryExplanation": {
    message:
      "این قیمت از منبع مدیریت‌شده {source} می‌آید. به‌طور خودکار به‌روز می‌شود و اینجا قابل ویرایش یا حذف نیست؛ برای جایگزینی، ورودی قیمت خودتان را برای این تاریخ اضافه کنید.",
    description:
      "Shown on a price entry that comes from a managed price include. {source} is the feed URL.",
  },
  "journal.pluginCopyExplanation": {
    message:
      "یک افزونه این مورد را از مورد دیگری ساخته است، بنابراین اینجا قابل ویرایش یا حذف نیست. به‌جای آن مورد مبدأ را تغییر دهید.",
    description:
      "Shown on an entry a plugin generated as a copy of another one.",
  },
  "journal.openSourceEntry": {
    message: "باز کردن مورد مبدأ",
    description: "Link from a plugin copy to the entry it was made from.",
  },
  "journal.openPad": {
    message: "باز کردن دستور pad",
    description: "Link from a generated padding entry to its pad directive",
  },
  "journal.discoveredDocumentExplanation": {
    message:
      "این سند از پوشهٔ اسناد دفتر می‌آید. هیچ خطی در فایل‌های دفتر ندارد، بنابراین اینجا قابل ویرایش یا حذف نیست؛ تغییر نام، جابه‌جایی یا حذف فایل آن را تغییر می‌دهد.",
    description:
      'Shown in Entry Context on a document that Beancount\'s option "documents" found in a folder, instead of the source editor.',
  },
  "journal.discoveredDocumentFile": {
    message: "فایل",
    description:
      "Label for the repository path of a document found in the ledger's documents folder.",
  },
  "journal.openDocumentInFiles": {
    message: "باز کردن {file} در فایل‌ها",
    description:
      "Accessible name of the link that opens a discovered document's file in the Files page. {file} is the file's repository path.",
  },
};

export default faJournal;
