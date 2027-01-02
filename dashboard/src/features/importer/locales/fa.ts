export interface TranslationEntry {
  message: string;
  description: string;
}

const faImporter: Record<string, TranslationEntry> = {
  "importer.access.signedOut": {
    message: "برای وارد کردن تراکنش‌ها به این دفتر وارد حساب شوید.",
    description: "Explanation when a signed-out visitor opens the importer",
  },
  "importer.access.title": {
    message: "درون‌ریزی در دسترس نیست",
    description: "Title when the importer cannot be used",
  },
  "importer.access.readOnly": {
    message:
      "این دفتر برای شما فقط خواندنی است. درون‌ریزی تراکنش‌ها به دسترسی نوشتن نیاز دارد. همچنان می‌توانید دفتر روزنامه، فایل‌ها و پرس‌وجوها را بررسی کنید.",
    description: "Explanation when the user cannot write to the ledger",
  },
  "importer.access.unresolved": {
    message:
      "دسترسی نوشتن تأیید نشد. تا زمانی که مجوزهای دفتر شما مشخص نشود، درون‌ریزی در دسترس نیست.",
    description: "Explanation when ledger write permissions are unavailable",
  },
  // Premium Banner

  // File Upload
  "importer.upload.fileSizeError": {
    message:
      "این فایل از حد مجاز 10 مگابایت بیشتر است. لطفاً فایل کوچک‌تری امتحان کنید.",
    description: "Error message when file size exceeds limit",
  },
  "importer.upload.unsupportedFormatError": {
    message:
      "این نوع فایل پشتیبانی نمی‌شود. لطفاً از فایل CSV، PDF، OFX یا تصویر (JPEG، PNG، GIF، WebP) استفاده کنید.",
    description: "Error message for unsupported file format",
  },
  "importer.upload.unsupportedImageError": {
    message:
      "تصویرهای {format} خوانده نمی‌شوند. تصویر را با قالب JPEG یا PNG ذخیره یا صادر کنید و همان فایل را بارگذاری کنید.",
    description:
      "Refusal of an image the AI parser cannot read, such as an iPhone photo; {format} is its format such as HEIC, TIFF or SVG",
  },
  "importer.upload.spreadsheetFormatError": {
    message:
      "فایل‌های صفحه‌گسترده ({extension}) هنوز پشتیبانی نمی‌شوند. در برنامهٔ صفحه‌گسترده، برگه را با قالب CSV UTF-8 ذخیره یا صادر کنید و همان فایل را بارگذاری کنید.",
    description:
      "Refusal of a spreadsheet upload, with how to save it as CSV; {extension} is the file's extension such as .xlsx",
  },
  "importer.upload.parsingFile": {
    message: "در حال خواندن فایل شما\u2026",
    description: "Loading message while parsing file",
  },
  "importer.upload.chooseDifferentFile": {
    message: "انتخاب فایل دیگر",
    description: "Button to select a different file",
  },
  "importer.upload.dragAndDrop": {
    message: "فایل خود را اینجا رها کنید",
    description: "Instructions for drag and drop upload",
  },
  "importer.upload.supportedFormats": {
    message: "پشتیبانی از CSV، PDF، OFX و تصاویر تا 10 مگابایت",
    description: "Supported file formats hint",
  },
  "importer.upload.csvRowLimit_one": {
    message: "فایل‌های CSV می‌توانند حداکثر {count} ردیف داشته باشند",
    description:
      "Upload hint: the most rows one CSV import takes, plural form one",
  },
  "importer.upload.csvRowLimit_other": {
    message: "فایل‌های CSV می‌توانند حداکثر {count} ردیف داشته باشند",
    description:
      "Upload hint: the most rows one CSV import takes, plural form other",
  },
  "importer.upload.chooseFile": {
    message: "مرور فایل‌ها",
    description: "Button to open file picker",
  },
  "importer.upload.csvFormatExample": {
    message: "مرجع فرمت CSV",
    description: "Label for CSV format example section",
  },
  "importer.upload.csvFormatHint": {
    message:
      "از ستون‌های تاریخ، شرح و مبلغ استفاده کنید و اگر فایل شما ستون دریافت‌کننده دارد، از آن هم؛ ستون‌های دیگر، مانند مانده، نادیده گرفته می‌شوند. سطرهای بالای سطر سرستون، مانند نام حساب یا دورهٔ صورت‌حساب، نادیده گرفته می‌شوند. عنوان ستون تاریخ می‌تواند Transaction Date، Posting Date، Post Date یا Booking Date هم باشد. تاریخ‌ها می‌توانند به شکل 2026-08-25، 08/25/2026، 25/08/2026 یا 25.08.2026 نوشته شوند و اینکه روز اول می‌آید یا ماه، از خود فایل خوانده می‌شود. مقادیر منفی نشان‌دهنده هزینه‌ها هستند. مبلغ‌ها باید دقیق وارد شوند — مقادیری که رقمی از دست می‌دهند علامت‌گذاری می‌شوند تا پیش از ادامه کوتاهشان کنید.",
    description: "Instructions for CSV file format",
  },
  "importer.upload.aiProcessingHint": {
    message:
      "فایل‌های PDF، OFX و تصاویر به‌طور خودکار با هوش مصنوعی تجزیه می‌شوند — بدون نیاز به قالب‌بندی دستی.",
    description: "Hint about AI processing for non-CSV files",
  },

  // Parsing Progress
  "importer.parsing.detectingFormat": {
    message: "در حال تشخیص فرمت فایل...",
    description: "Message while detecting file format",
  },
  "importer.parsing.clientParsing": {
    message: "در حال تجزیه CSV روی دستگاه شما...",
    description: "Message during client-side CSV parsing",
  },
  "importer.parsing.serverParsing": {
    message: "پردازش با هوش مصنوعی (این ممکن است 5 تا 15 ثانیه طول بکشد)...",
    description: "Message during server-side AI parsing",
  },
  "importer.parsing.processing": {
    message: "در حال پردازش...",
    description: "Generic processing message",
  },
  "importer.parsing.serverParsingDescription": {
    message: "استفاده از هوش مصنوعی برای استخراج داده‌های تراکنش از فایل شما",
    description: "Description of AI parsing process",
  },
  "importer.parsing.clientParsingDescription": {
    message: "پردازش سریع محلی برای فرمت CSV استاندارد",
    description: "Description of local CSV parsing",
  },

  // Parse Errors
  "importer.error.uploadDifferentFile": {
    message: "بارگذاری فایل دیگر",
    description: "Button to upload a different file after error",
  },
  "importer.aiOffer.title": {
    message: "نتوانستیم ستون‌های این CSV را بخوانیم",
    description:
      "Title when a CSV's columns could not be read by the free client parser",
  },
  "importer.aiOffer.description": {
    message:
      "ورود هوشمند فایل‌های CSV با ستون‌های تاریخ، شرح و مبلغ، و در صورت وجود دریافت‌کننده، را رایگان می‌خواند. این فایل را می‌توان با هوش مصنوعی خواند که توکن‌های هوش مصنوعی شما را مصرف می‌کند.",
    description:
      "Explains the free CSV format and that AI parsing spends AI tokens",
  },
  "importer.aiOffer.reason.malformed": {
    message:
      "رکورد {record} یک CSV معتبر نیست: یک گیومه باز مانده است یا پس از گیومهٔ بسته متنی آمده است.",
    description:
      "Why the free reading refused a CSV: a record breaks CSV quoting; {record} is the record's number in the file",
  },
  "importer.aiOffer.reason.columns": {
    message:
      "سطر سرستون هر یک از ستون‌های تاریخ، شرح و مبلغ را دقیقاً یک بار نام نمی‌برد، یا بیش از یک ستون دریافت‌کننده دارد.",
    description:
      "Why the free reading refused a CSV: its header lacks a date, description or amount column, names one twice, or names more than one payee column",
  },
  "importer.aiOffer.reason.columnsOnLine": {
    message:
      "سطر سرستون (سطر {line}) هر یک از ستون‌های تاریخ، شرح و مبلغ را دقیقاً یک بار نام نمی‌برد، یا بیش از یک ستون دریافت‌کننده دارد.",
    description:
      "Why the free reading refused a CSV: its header row, found below lines it skipped, lacks a date, description or amount column, names one twice, or names more than one payee column; {line} is the header's line number in the file",
  },
  "importer.aiOffer.reason.unknownHeader": {
    message:
      "سطر {line} شبیه سطر سرستون است، اما ورود هوشمند این نام‌های ستون را نمی‌شناسد: {columns}.",
    description:
      "Why the free reading refused a CSV: the line above its transactions names columns, but in words Smart Import does not read; {line} is that line's number in the file and {columns} its cells as a list",
  },
  "importer.aiOffer.reason.currencyColumn": {
    message:
      "ستون {column} برای هر ردیف ارز جداگانه‌ای تعیین می‌کند، اما ورود رایگان همهٔ ردیف‌ها را با همان یک ارزی که انتخاب می‌کنید ثبت می‌کند.",
    description:
      "Why the free reading refused a CSV: it has a currency column; {column} is the column's name as the file writes it",
  },
  "importer.aiOffer.reason.directionColumn": {
    message:
      "ستون {column} مشخص می‌کند هر ردیف بدهکار است یا بستانکار، اما ورود رایگان این را از علامت مبلغ می‌گیرد.",
    description:
      "Why the free reading refused a CSV: a column of DEBIT/CREDIT words beside unsigned amounts; {column} is the column's name",
  },
  "importer.aiOffer.reason.unnamedDirectionColumn": {
    message:
      "ستون {position} که نامی ندارد، مشخص می‌کند هر ردیف بدهکار است یا بستانکار، اما ورود رایگان این را از علامت مبلغ می‌گیرد.",
    description:
      "Why the free reading refused a CSV: a column with a blank header holding debit/credit words (such as S/H) beside unsigned amounts; {position} is the column's place in the header, counting from 1",
  },
  "importer.aiOffer.reason.amountColumn": {
    message:
      "ستون {column} مبلغ دیگری دارد، اما ورود رایگان مبلغ هر ردیف را فقط از ستون مبلغ می‌گیرد.",
    description:
      "Why the free reading refused a CSV: a second amount column such as Debit, Credit or Withdrawals; {column} is the column's name",
  },
  "importer.aiOffer.parseWithAi": {
    message: "تجزیه با هوش مصنوعی (توکن مصرف می‌کند)",
    description:
      "Button that parses the unreadable CSV with AI, spending AI tokens",
  },
  "importer.error.aiQuotaReached": {
    message: "توکن‌های هوش مصنوعی این ماه را مصرف کرده‌اید",
    description:
      "Title when AI parsing of a CSV is refused because the month's AI tokens are used up",
  },
  "importer.error.aiQuotaReachedCsv": {
    message:
      "تجزیه با هوش مصنوعی ماه آینده یا با Premium دوباره در دسترس است. یک CSV با ستون‌های تاریخ، دریافت‌کننده، شرح و مبلغ همچنان رایگان وارد می‌شود.",
    description:
      "Explains when AI parsing returns and that a well-formed CSV still imports for free",
  },
  "importer.error.premiumRequired": {
    message: "ویژگی ممتاز مورد نیاز است",
    description: "Title for premium required error",
  },
  "importer.error.premiumRequiredDescription": {
    message: "نوع فایل فعلی نیاز به تجزیه با هوش مصنوعی دارد",
    description: "Description of why premium is required",
  },
  "importer.error.upgradeToPlan": {
    message: "ارتقا به {plan}",
    description:
      "Heading over the paywall's upgrade button; {plan} is the plan the button recommends (the next tier up).",
  },
  "importer.error.upgradePlan": {
    message: "ارتقای طرح",
    description:
      "Heading over the paywall's upgrade button when no higher self-serve plan exists.",
  },
  "importer.error.upgradeDescription": {
    message:
      "فایل‌های PDF، OFX و تصاویر را به‌طور خودکار با هوش مصنوعی تجزیه کنید",
    description: "Description of premium parsing features",
  },
  "importer.error.upgradeNow": {
    message: "اکنون ارتقا دهید",
    description: "Button text to start upgrade process",
  },
  "importer.error.or": {
    message: "یا",
    description: "Separator between upgrade and CSV options",
  },
  "importer.error.useCsvFormat": {
    message: "استفاده از فرمت CSV",
    description: "Label for CSV alternative option",
  },
  "importer.error.csvFreeAccess": {
    message:
      "فایل‌های CSV را می‌توان به‌صورت رایگان بدون دسترسی ممتاز تجزیه کرد",
    description: "Description of free CSV parsing",
  },
  "importer.error.downloadCsvExample": {
    message: "دانلود نمونه CSV",
    description: "Button text to download CSV example file",
  },
  "importer.error.failedToParse": {
    message: "تجزیه فایل ناموفق بود",
    description: "Title for parse failure error",
  },
  "importer.error.notUtf8": {
    message: "فایل متن UTF-8 نیست",
    description: "Title when an uploaded CSV is not UTF-8 text",
  },
  "importer.error.notUtf8Description": {
    message:
      "این CSV نویسه‌هایی دارد که UTF-8 معتبر نیستند، بنابراین وارد کردن آن متن دریافت‌کننده‌ها و توضیحات را تغییر می‌دهد. آن را دوباره از بانک یا برنامهٔ صفحه‌گسترده با قالب CSV UTF-8 ذخیره کنید و همان فایل را بارگذاری کنید.",
    description: "How to re-save a CSV that is not UTF-8 text",
  },
  "importer.error.emptyFile": {
    message: "این فایل خالی است",
    description: "Title when an uploaded CSV is empty",
  },
  "importer.error.emptyFileDescription": {
    message:
      "این CSV چیزی برای وارد کردن ندارد. صورت‌حساب را دوباره از بانک خود صادر کنید و فایل تازه را بارگذاری کنید.",
    description: "What to do when an uploaded CSV has nothing in it",
  },
  "importer.error.tooManyRows": {
    message: "این فایل ردیف‌های بیش از حدی دارد",
    description: "Title when a CSV has more rows than one import takes",
  },
  "importer.error.tooManyRowsDescription_one": {
    message:
      "ورود هوشمند حداکثر {count} ردیف را از یک فایل CSV می‌خواند. صورت‌حساب را به فایل‌های کوچک‌تر، مثلاً یکی برای هر فصل، تقسیم کنید و آن‌ها را یکی‌یکی بارگذاری کنید.",
    description:
      "How to import a CSV past the row limit {count}, plural form one",
  },
  "importer.error.tooManyRowsDescription_other": {
    message:
      "ورود هوشمند حداکثر {count} ردیف را از یک فایل CSV می‌خواند. صورت‌حساب را به فایل‌های کوچک‌تر، مثلاً یکی برای هر فصل، تقسیم کنید و آن‌ها را یکی‌یکی بارگذاری کنید.",
    description:
      "How to import a CSV past the row limit {count}, plural form other",
  },
  "importer.error.tooManyRowsForAi": {
    message:
      "هوش مصنوعی نمی‌تواند همهٔ ردیف‌های این فایل را در یک ورود فهرست کند. صورت‌حساب را به فایل‌های کوچک‌تر، مثلاً یکی برای هر ماه، تقسیم کنید و آن‌ها را یکی‌یکی بارگذاری کنید.",
    description:
      "How to import a PDF, OFX or image statement with more rows than AI parsing can return at once; the title is importer.error.tooManyRows",
  },
  "importer.error.unreadableFile": {
    message: "این فایل خوانده نمی‌شود",
    description:
      "Title when the server refuses the uploaded file itself, such as an image format the AI cannot read",
  },
  "importer.error.unreadableFileDescription": {
    message:
      "ورود هوشمند نمی‌تواند این فایل را به‌عنوان صورت‌حساب بخواند. یک خروجی CSV، PDF یا OFX از بانک خود بارگذاری کنید، یا عکس صورت‌حساب را با قالب JPEG یا PNG ذخیره و بارگذاری کنید.",
    description:
      "What to upload instead when the server refuses the file itself; trying again would not help",
  },
  "importer.error.serverError": {
    message:
      "هنگام پردازش فایل شما خطای سرور رخ داد. لطفاً چند ثانیه دیگر دوباره امتحان کنید.",
    description: "Description of server error",
  },
  // Preview Table
  "importer.preview.title": {
    message: "پیش‌نمایش داده‌های وارد شده",
    description: "Title for preview table",
  },
  "importer.preview.description": {
    message: "تراکنش‌های تجزیه‌شده را قبل از پیکربندی حساب‌ها بررسی کنید",
    description: "Description for preview table",
  },
  "importer.preview.validCount": {
    message: "{count} معتبر",
    description: "Badge label for valid transaction count ({count} rows)",
  },
  "importer.preview.validCount_one": {
    message: "{count} معتبر",
    description:
      "Badge label for valid transaction count, plural form for count category one",
  },
  "importer.preview.validCount_other": {
    message: "{count} معتبر",
    description:
      "Badge label for valid transaction count, plural form for count category other",
  },
  "importer.preview.errorsCount": {
    message: "{count} خطاها",
    description: "Badge label for error transaction count ({count} rows)",
  },
  "importer.preview.errorsCount_one": {
    message: "{count} خطا",
    description:
      "Badge label for error transaction count, plural form for count category one",
  },
  "importer.preview.errorsCount_other": {
    message: "{count} خطاها",
    description:
      "Badge label for error transaction count, plural form for count category other",
  },
  "importer.preview.errorsListedFirst": {
    message: "ردیف‌های دارای خطا اول نمایش داده می‌شوند.",
    description: "Note above a Preview of several pages",
  },
  "importer.preview.row": {
    message: "ردیف",
    description: "Table header for row number column",
  },
  "importer.preview.fieldError": {
    message: "{field}: {message}",
    description:
      "Invalid preview row diagnostic: the localized column label, then its validation message",
  },
  "importer.configure.alreadyInLedger": {
    message: "از قبل در {date} در دفتر هست",
    description:
      "Shown under an import row that matches an existing transaction on the same day, source account, amount and currency; {date} is the row's date",
  },
  "importer.configure.duplicatesFound_one": {
    message:
      "{count} ردیف با ثبتی که از قبل در دفتر هست مطابقت دارد و انتخاب نشد. برای وارد کردن آن در هر صورت، انتخابش کنید.",
    description:
      "Status above the import table counting rows that match existing entries and were left unselected",
  },
  "importer.configure.duplicatesFound_other": {
    message:
      "{count} ردیف با ثبت‌هایی که از قبل در دفتر هستند مطابقت دارند و انتخاب نشدند. برای وارد کردن آن‌ها در هر صورت، انتخابشان کنید.",
    description:
      "Status above the import table counting rows that match existing entries and were left unselected",
  },
  "importer.configure.maybeInLedger_one": {
    message: "{count} تراکنش انتخاب‌شده شاید از پیش در دفتر کل شما باشد",
    description:
      "Title of the question beside Import about selected rows of which the ledger did not say whether it has them - interpolation: {count} is how many",
  },
  "importer.configure.maybeInLedger_other": {
    message: "{count} تراکنش انتخاب‌شده شاید از پیش در دفتر کل شما باشد",
    description:
      "Title of the question beside Import about selected rows of which the ledger did not say whether it has them - interpolation: {count} is how many",
  },
  "importer.configure.notCheckedDescription": {
    message:
      "بررسی دفتر کل شما ممکن نبود. کمی بعد دوباره تلاش کنید. اگر در هر صورت وارد کنید، آنچه از پیش در دفتر کل شما هست دو بار حساب می‌شود.",
    description:
      "What the question beside Import says when the ledger did not answer whether it has the selected rows. The buttons common.tryAgain, which checks again, and importer.configure.importAnyway follow",
  },
  "importer.configure.stillOpenDescription": {
    message:
      "واردات پیشین بی‌پاسخ ماند و ممکن است تراکنش‌های آن هنوز افزوده شوند. کمی بعد دوباره تلاش کنید. اگر در هر صورت وارد کنید، آنچه افزوده شود دو بار حساب می‌شود.",
    description:
      "What the question beside Import (importer.configure.maybeInLedger) says when an earlier import of some of the selected rows got no answer and the ledger does not show them yet. The buttons common.tryAgain, which checks again, and importer.configure.importAnyway follow",
  },
  "importer.configure.importAnyway": {
    message: "وارد کردن در هر صورت",
    description:
      "Button that imports all selected rows, also those that were not checked against the ledger",
  },
  "importer.configure.importAnywayHint": {
    message:
      "اگر تراکنش‌ها به همین شکل درست هستند، می‌توانید در هر صورت آن‌ها را وارد کنید.",
    description:
      "Follows common.errors.wouldBreakLedger beside Import, where the ledger refused the transactions for errors they would add. The button importer.configure.importAnyway follows",
  },
  "importer.configure.notChecked": {
    message: "با دفتر کل شما بررسی نشد",
    description:
      "Mark on an import row (a transaction) of which the ledger did not say whether it has it, in place of importer.configure.alreadyInLedger",
  },
  "importer.configure.sourceOpensAfterRow": {
    message: "{account} در {openedAt}، پس از ردیف {row} ({date})، باز می‌شود.",
    description:
      "Shown under Source Account when the ledger opens it after a selected row's date; {openedAt} is its open date, {row} the row number and {date} that row's date",
  },
  "importer.configure.sourceClosedBeforeRow": {
    message:
      "{account} در {closedAt}، پیش از ردیف {row} ({date})، بسته شده است.",
    description:
      "Shown under Source Account when the ledger closed it before a selected row's date; {closedAt} is its close date, {row} the row number and {date} that row's date",
  },
  "importer.preview.date": {
    message: "تاریخ",
    description: "Table header for date column",
  },
  "importer.preview.payee": {
    message: "دریافت‌کننده",
    description: "Table header for payee column",
  },
  "importer.preview.description_column": {
    message: "توضیحات",
    description: "Table header for description column",
  },
  "importer.preview.amount": {
    message: "مبلغ",
    description: "Table header for amount column",
  },
  "importer.preview.noData": {
    message: "داده‌ای برای نمایش وجود ندارد",
    description: "Empty state message when no transactions",
  },
  "importer.preview.validationErrorsTitle": {
    message: "خطاهای اعتبارسنجی یافت شد",
    description: "Alert title for validation errors",
  },
  "importer.preview.skippedLines": {
    message: "{count} سطر بالای سطر سرستون نادیده گرفته شد.",
    description:
      "Preview notice: the file's header row was below its first line, and this many lines of text above it (an account name, a statement period, Excel's sep= line) were left out of the rows ({count} lines)",
  },
  "importer.preview.skippedLines_one": {
    message: "{count} سطر بالای سطر سرستون نادیده گرفته شد.",
    description:
      "Preview notice that lines of text above the header row were skipped, plural form for count category one",
  },
  "importer.preview.skippedLines_other": {
    message: "{count} سطر بالای سطر سرستون نادیده گرفته شد.",
    description:
      "Preview notice that lines of text above the header row were skipped, plural form for count category other",
  },
  "importer.preview.recordWidthError": {
    message:
      "تعداد فیلدهای این رکورد با ستون‌های فایل یکی نیست. ردیف را حذف کنید یا فایل را اصلاح و دوباره بارگذاری کنید.",
    description:
      "Shown on a preview row whose CSV record has more or fewer fields than the file's header (four without one); editing its cells cannot fix it",
  },
  "importer.preview.dateOrder.dayFirst": {
    message:
      "روزِ هیچ تاریخی در این فایل بیشتر از 12 نیست، پس تاریخ‌ها با روزِ اول خوانده شدند: {example} یعنی {date}.",
    description:
      "When no date decides day or month first, the order used; {example} is a date as the file writes it, {date} that date written out",
  },
  "importer.preview.dateOrder.monthFirst": {
    message:
      "روزِ هیچ تاریخی در این فایل بیشتر از 12 نیست، پس تاریخ‌ها با ماهِ اول خوانده شدند: {example} یعنی {date}.",
    description:
      "When no date decides day or month first, the order used; {example} is a date as the file writes it, {date} that date written out",
  },
  "importer.preview.dateOrder.readDayFirst": {
    message: "خواندن با روزِ اول",
    description: "Button that re-reads the file's dates with the day first",
  },
  "importer.preview.dateOrder.readMonthFirst": {
    message: "خواندن با ماهِ اول",
    description: "Button that re-reads the file's dates with the month first",
  },
  "importer.preview.validationErrorsMessage": {
    message:
      "برخی ردیف‌ها دارای خطاهای اعتبارسنجی هستند. لطفاً قبل از ادامه آنها را اصلاح کنید یا در هنگام واردات نادیده گرفته می‌شوند.",
    description: "Alert message explaining validation errors",
  },
  "importer.preview.uploadDifferentFile": {
    message: "بارگذاری فایل دیگر",
    description: "Button to go back to upload step",
  },
  "importer.preview.continueToConfig": {
    message: "ادامه به پیکربندی",
    description: "Button to proceed to configuration step",
  },
  "importer.preview.dateFormat": {
    message: "YYYY-MM-DD",
    description: "Placeholder for date input format",
  },
  "importer.preview.payeePlaceholder": {
    message: "نام دریافت‌کننده",
    description: "Placeholder for payee input",
  },
  "importer.preview.descriptionPlaceholder": {
    message: "توضیحات",
    description: "Placeholder for description input",
  },
  "importer.preview.amountPlaceholder": {
    message: "0.00",
    description: "Placeholder for amount input",
  },
  "importer.preview.clickToEdit": {
    message: "برای ویرایش کلیک کنید",
    description: "Placeholder text for editable cells",
  },
  "importer.preview.multilineHint": {
    message: "Enter ذخیره می‌کند. Shift+Enter یک خط اضافه می‌کند.",
    description:
      "Hint under a multiline editable cell explaining the commit shortcut",
  },
  "importer.preview.actions": {
    message: "اقدامات",
    description: "Table header for actions column",
  },
  "importer.preview.deleteRow": {
    message: "حذف ردیف {row}",
    description: "Aria label for delete row button",
  },
  "importer.preview.emptyFileTitle": {
    message: "هیچ تراکنشی یافت نشد",
    description: "Title when file is parsed but contains no data",
  },
  "importer.preview.emptyFileDescription": {
    message:
      "فایل با موفقیت تجزیه شد، اما هیچ داده تراکنشی یافت نشد. لطفاً فایل خود را بررسی کنید و دوباره امتحان کنید.",
    description: "Description when file is parsed but contains no data",
  },
  "importer.preview.retryUpload": {
    message: "فایل دیگری را امتحان کنید",
    description: "Button text to retry file upload",
  },

  // Configure Step
  "importer.configure.title": {
    message: "پیکربندی تنظیمات واردات",
    description: "Title for configuration step",
  },
  "importer.configure.description": {
    message:
      "حساب منبع و ارز را برای همه تراکنش‌ها تنظیم کنید، سپس حساب‌های مقصد را برای هر ردیف اختصاص دهید",
    description: "Description for configuration step",
  },
  "importer.configure.sourceAccount": {
    message: "حساب منبع",
    description: "Label for source account field",
  },
  "importer.configure.sourceAccountPlaceholder": {
    message: "انتخاب حساب منبع...",
    description: "Placeholder for source account selector",
  },
  "importer.configure.sourceAccountHint": {
    message: "حساب بانکی که این تراکنش‌ها از آن آمده‌اند",
    description: "Hint text for source account field",
  },
  "importer.configure.purchasesPositive": {
    message: "این فایل خریدها را با مبلغ مثبت نشان می‌دهد",
    description:
      "Label of a switch under Source Account, shown for a credit card or other liability account: the uploaded file writes a purchase as 40.00 instead of -40.00",
  },
  "importer.configure.purchasesPositiveHint": {
    message:
      "با روشن کردن این گزینه علامت همهٔ مبلغ‌ها برعکس می‌شود تا هر خرید به بدهی شما اضافه شود.",
    description:
      "Hint under the switch 'This file lists purchases as positive amounts'",
  },
  "importer.configure.looksReversed": {
    message:
      "به نظر می‌رسد علامت‌ها برعکس هستند. آیا در زیر خریدها مثبت یا پرداخت‌ها منفی هستند؟ اگر چنین است، این گزینه را روشن کنید.",
    description:
      "Question under the switch 'This file lists purchases as positive amounts' when the rows look signed the other way round; 'below' is the table of rows",
  },
  "importer.configure.currency": {
    message: "ارز",
    description: "Label for currency field",
  },
  "importer.configure.currencyHint": {
    message: "ارز برای همه تراکنش‌ها",
    description: "Hint text for currency field",
  },
  "importer.configure.currencyConflict_one": {
    message:
      "{count} ردیف ({rows}) به {symbol} ({currencies}) نوشته شده است، اما این واردسازی آن را به {currency} ثبت می‌کند.",
    description:
      "Import refusal: a selected row's amount carries a currency symbol that is not the chosen import currency. {count} is 1, {rows} the row number, {symbol} the symbol from the bank file (€, £…), {currencies} the currencies it can mean, {currency} the selected currency code",
  },
  "importer.configure.currencyConflict_other": {
    message:
      "{count} ردیف ({rows}) به {symbol} ({currencies}) نوشته شده‌اند، اما این واردسازی آن‌ها را به {currency} ثبت می‌کند.",
    description:
      "Import refusal for several selected rows whose amounts carry a currency symbol other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.currencyCodeConflict_one": {
    message:
      "{count} ردیف ({rows}) به {code} نوشته شده است، اما این واردسازی آن را به {currency} ثبت می‌کند.",
    description:
      "Import refusal: a selected row's amount carries an ISO currency code beside the number, as mBank's -1 234,56 PLN does, and it is not the chosen import currency. {count} is 1, {rows} the row number, {code} the code from the bank file (EUR, PLN…), {currency} the selected currency code",
  },
  "importer.configure.currencyCodeConflict_other": {
    message:
      "{count} ردیف ({rows}) به {code} نوشته شده‌اند، اما این واردسازی آن‌ها را به {currency} ثبت می‌کند.",
    description:
      "Import refusal for several selected rows whose amounts carry an ISO currency code other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.headerCurrencyConflict": {
    message:
      "سرستون {column} می‌گوید مبلغ‌های آن به {headerCurrency} است، اما این واردسازی آن‌ها را به {currency} ثبت می‌کند.",
    description:
      "Import refusal: the bank file's amount column names its currency in its header, as N26's Amount (EUR) does, and the chosen import currency is another. {column} is the column's name as the file writes it, {headerCurrency} the currency its code names, or the currencies its symbol (€, £…) can mean as a localized or-list, {currency} the selected currency code",
  },
  "importer.configure.currencyConflictRemedy": {
    message:
      "هر واردسازی فقط یک ارز را ثبت می‌کند. ارزی را که این ردیف‌ها به آن نوشته شده‌اند انتخاب کنید، یا انتخاب آن‌ها را بردارید و جداگانه واردشان کنید. چیزی وارد نشده است.",
    description:
      "How to resolve a currency conflict before importing: no conversion happens, so the user picks the matching currency or splits the file",
  },
  "importer.configure.assignTargetAccounts": {
    message: "اختصاص حساب‌های مقصد",
    description: "Heading for account mapping section",
  },
  "importer.configure.back": {
    message: "بازگشت",
    description: "Button to go back to previous step",
  },
  "importer.configure.importing": {
    message: "در حال واردات...",
    description: "Button text while importing",
  },
  "importer.configure.importButton": {
    message: "وارد کردن {count} تراکنش",
    description:
      "Button text to import transactions with count (base key for pluralization)",
  },
  "importer.configure.importButton_one": {
    message: "وارد کردن {count} تراکنش",
    description: "Button text to import single transaction with count",
  },
  "importer.configure.importButton_other": {
    message: "وارد کردن {count} تراکنش",
    description: "Button text to import multiple transactions with count",
  },
  "importer.configure.partiallyImported_one": {
    message:
      "{count} تراکنش نخست وارد شد و دیگر انتخاب نشده است. بقیه وارد نشدند: {message}",
    description:
      "A later import batch was refused after {count} rows landed, plural form one",
  },
  "importer.configure.partiallyImported_other": {
    message:
      "{count} تراکنش نخست وارد شدند و دیگر انتخاب نشده‌اند. بقیه وارد نشدند: {message}",
    description:
      "A later import batch was refused after {count} rows landed, plural form other",
  },
  "importer.configure.partiallyUnconfirmed_one": {
    message:
      "{count} تراکنش نخست وارد شد و دیگر انتخاب نشده است. بقیه تأیید نشدند: {message}",
    description:
      "An import got no answer after {count} rows landed; {message} is the reason and importer.configure.importUnconfirmed, plural form one",
  },
  "importer.configure.partiallyUnconfirmed_other": {
    message:
      "{count} تراکنش نخست وارد شدند و دیگر انتخاب نشده‌اند. بقیه تأیید نشدند: {message}",
    description:
      "An import got no answer after {count} rows landed; {message} is the reason and importer.configure.importUnconfirmed, plural form other",
  },
  "importer.configure.unconfirmedTitle": {
    message: "واردات تأیید نشد",
    description:
      "Title of the message beside Import when no answer came back, so that the transactions may or may not be in the ledger",
  },
  "importer.configure.importUnconfirmed": {
    message:
      "ممکن است تراکنش‌ها با این حال افزوده شده باشند؛ پیش از وارد کردن دوبارهٔ آن‌ها، دفتر روزنامه را بررسی کنید.",
    description:
      "Follows the reason an import failed when no answer came back from the ledger, so that the transactions may have been added. Shown beside Import, also alone",
  },
  "importer.configure.landedAfterAll": {
    message:
      "واردات بی‌پاسخ ماند، اما ردیف‌های علامت‌خورده در دفتر کل شما هستند.",
    description:
      "Takes the place of importer.configure.unconfirmedTitle and its text once the ledger shows the transactions of that import. The marks on the rows are importer.configure.alreadyInLedger, and the rows are no longer selected: avoid a word that also means selected",
  },
  "importer.configure.sourceAccountRequired": {
    message: "حساب منبع الزامی است",
    description: "Validation error for missing source account",
  },
  "importer.configure.currencyRequired": {
    message: "ارز الزامی است",
    description: "Validation error for missing currency",
  },
  "importer.configure.atLeastOneTransaction": {
    message: "حداقل یک تراکنش مورد نیاز است",
    description: "Validation error when no transactions",
  },
  "importer.configure.allSelectedNeedAccount": {
    message: "همه تراکنش‌های انتخاب‌شده باید حساب مقصد داشته باشند",
    description: "Validation error for selected transactions without account",
  },
  "importer.configure.atLeastOneSelected": {
    message: "حداقل یک تراکنش باید انتخاب شود",
    description: "Validation error when no transactions selected",
  },

  // Account Mapping Table
  "importer.accountMapping.searchPlaceholder": {
    message: "جستجو بر اساس توضیحات...",
    description: "Placeholder for search input",
  },
  "importer.accountMapping.filterByAmount": {
    message: "فیلتر بر اساس مبلغ",
    description: "Placeholder for amount filter",
  },
  "importer.accountMapping.allAmounts": {
    message: "همه مبالغ",
    description: "Filter option for all amounts",
  },
  "importer.accountMapping.positiveOnly": {
    message: "صفر یا مثبت",
    description:
      "Filter option for amounts of zero or more: zero amounts are included, negative ones are not",
  },
  "importer.accountMapping.negativeOnly": {
    message: "فقط منفی",
    description: "Filter option for negative amounts",
  },
  "importer.accountMapping.selectAll": {
    message: "انتخاب همه ردیف‌های قابل مشاهده",
    description: "Aria label for select all checkbox",
  },
  "importer.accountMapping.targetAccount": {
    message: "حساب مقصد",
    description: "Table header for target account column",
  },
  "importer.accountMapping.categorizing": {
    message: "در حال دسته‌بندی...",
    description: "Button text while AI is categorizing",
  },
  "importer.accountMapping.aiFill": {
    message: "پر کردن با هوش مصنوعی",
    description: "Button text for AI categorization",
  },
  "importer.accountMapping.noMatch": {
    message: "هیچ تراکنشی با فیلترهای شما مطابقت ندارد",
    description: "Empty state when filters return no results",
  },
  "importer.accountMapping.noConfigure": {
    message: "تراکنشی برای پیکربندی وجود ندارد",
    description: "Empty state when no transactions available",
  },
  "importer.accountMapping.selectTransaction": {
    message: "انتخاب تراکنش",
    description:
      "Aria label for transaction checkbox (number will be appended)",
  },
  "importer.accountMapping.selectAccountPlaceholder": {
    message: "انتخاب حساب...",
    description: "Placeholder for account selector",
  },
  "importer.accountMapping.requiredForSelected": {
    message: "برای ردیف‌های انتخاب‌شده الزامی است",
    description: "Validation error for missing target account",
  },
  "importer.accountMapping.missingAccountAlert": {
    message:
      "{count} تراکنش فاقد حساب‌های مقصد هستند. لطفاً قبل از واردات، حساب‌های مقصد را برای همه ردیف‌های انتخاب‌شده اختصاص دهید.",
    description:
      "Alert message for transactions missing target accounts (base key for pluralization)",
  },
  "importer.accountMapping.missingAccountAlert_one": {
    message:
      "{count} تراکنش فاقد حساب مقصد است. لطفاً قبل از واردات، حساب‌های مقصد را برای همه ردیف‌های انتخاب‌شده اختصاص دهید.",
    description: "Alert message for single transaction missing target account",
  },
  "importer.accountMapping.missingAccountAlert_other": {
    message:
      "{count} تراکنش فاقد حساب‌های مقصد هستند. لطفاً قبل از واردات، حساب‌های مقصد را برای همه ردیف‌های انتخاب‌شده اختصاص دهید.",
    description:
      "Alert message for multiple transactions missing target accounts",
  },
  "importer.accountMapping.unavailableAccountAlert_one": {
    message:
      "{count} ردیف از حسابی استفاده می‌کند که دفتر در تاریخ آن ردیف نمی‌تواند در آن ثبت کند. پیش از واردسازی، حساب را تغییر دهید یا انتخاب ردیف را بردارید.",
    description:
      "Alert counting selected rows whose source or target account is not open on the row's date, so the ledger would refuse the import",
  },
  "importer.accountMapping.unavailableAccountAlert_other": {
    message:
      "{count} ردیف از حساب‌هایی استفاده می‌کنند که دفتر در تاریخ آن ردیف‌ها نمی‌تواند در آن‌ها ثبت کند. پیش از واردسازی، حساب‌ها را تغییر دهید یا انتخاب ردیف‌ها را بردارید.",
    description:
      "Alert counting selected rows whose source or target account is not open on the row's date, so the ledger would refuse the import",
  },
  "importer.accountMapping.aiSuccess": {
    message: "دسته‌بندی با هوش مصنوعی کامل شد!",
    description: "Toast title for successful AI categorization",
  },
  "importer.accountMapping.aiSuccessDescription": {
    message: "{count} تراکنش با موفقیت دسته‌بندی شدند",
    description:
      "Toast description for AI categorization (base key for pluralization)",
  },
  "importer.accountMapping.aiSuccessDescription_one": {
    message: "{count} تراکنش با موفقیت دسته‌بندی شد",
    description: "Toast description for single transaction categorization",
  },
  "importer.accountMapping.aiSuccessDescription_other": {
    message: "{count} تراکنش با موفقیت دسته‌بندی شدند",
    description: "Toast description for multiple transactions categorization",
  },
  "importer.accountMapping.aiNoneApplied": {
    message: "هیچ پیشنهادی آن‌قدر مطمئن نبود که یک حساب مقصد را پر کند.",
    description:
      "Toast description when AI Fill completed but no suggestion was confident enough to fill a target",
  },
  "importer.accountMapping.aiFailed": {
    message: "دسته‌بندی با هوش مصنوعی ناموفق بود",
    description: "Toast title for failed AI categorization",
  },

  // Importing Step
  "importer.importing.title": {
    message: "در حال واردات تراکنش‌ها...",
    description: "Title shown during import process",
  },
  "importer.importing.description": {
    message: "لطفاً منتظر بمانید تا تراکنش‌های شما را به دفتر کل اضافه کنیم",
    description: "Description shown during import process",
  },

  // Finish Step
  "importer.finish.successTitle": {
    message: "واردات موفق بود!",
    description: "Title for successful import",
  },
  "importer.finish.successMessage": {
    message: "{count} تراکنش با موفقیت وارد شدند",
    description:
      "Success message for transactions with count (base key for pluralization)",
  },
  "importer.finish.successMessage_one": {
    message: "{count} تراکنش با موفقیت وارد شد",
    description: "Success message for single transaction with count",
  },
  "importer.finish.successMessage_other": {
    message: "{count} تراکنش با موفقیت وارد شدند",
    description: "Success message for multiple transactions with count",
  },
  "importer.finish.viewJournal": {
    message: "مشاهده دفتر روزنامه",
    description: "Button to view journal after import",
  },
  "importer.finish.importMore": {
    message: "وارد کردن بیشتر",
    description: "Button to import more transactions",
  },
  "importer.finish.failedTitle": {
    message: "واردات ناموفق بود",
    description: "Title for failed import",
  },
  "importer.finish.failedMessage": {
    message: "هنگام واردات تراکنش‌ها خطایی رخ داد",
    description: "Default error message for failed import",
  },
  "page.importer.title": {
    message: "واردات هوشمند",
    description: "Page title for the importer page",
  },
  "importer.preview.editCellLabel": {
    message: "ویرایش {field}، ردیف {row}. مقدار فعلی: {value}",
    description: "Accessible label for an editable import cell",
  },
  "importer.preview.editFieldLabel": {
    message: "{field}، ردیف {row}",
    description: "Accessible label for the open editor of an import cell",
  },
  "importer.validation.dateRequired": {
    message: "تاریخ لازم است",
    description: "Validation error for a missing import date",
  },
  "importer.validation.invalidDateFormat": {
    message: "قالب تاریخ نامعتبر است. YYYY-MM-DD مورد انتظار",
    description: "Validation error for an invalid import date",
  },
  "importer.validation.dateMixedOrder": {
    message:
      "این ستون هم تاریخ‌هایی با روزِ اول ({dayFirst}) دارد و هم تاریخ‌هایی با ماهِ اول ({monthFirst}). این تاریخ را به شکل YYYY-MM-DD وارد کنید، یا در فایل فقط یک ترتیب به کار ببرید و دوباره بارگذاری کنید.",
    description:
      "Validation error when a date column proves both day-first and month-first order; {dayFirst} and {monthFirst} are dates from the file proving each",
  },
  "importer.validation.invalidDateValue": {
    message: "این تاریخ در تقویم وجود ندارد. ماه و روز را بررسی کنید",
    description:
      "Validation error when a date is written YYYY-MM-DD but is not a calendar day, such as 2026-02-30",
  },
  "importer.validation.payeeRequired": {
    message: "گیرنده پرداخت مورد نیاز است",
    description: "Validation error for a missing import payee",
  },
  "importer.validation.descriptionRequired": {
    message: "توضیحات لازم است",
    description: "Validation error for a missing import description",
  },
  "importer.validation.amountRequired": {
    message: "مبلغ مورد نیاز است",
    description: "Validation error for a missing import amount",
  },
  "importer.validation.amountInvalid": {
    message: "مبلغ باید یک عدد معتبر باشد",
    description: "Validation error for an invalid import amount",
  },
  "importer.validation.amountMixedDecimals": {
    message:
      "این ستون اعشار با نقطه (1,234.56) و اعشار با ویرگول (1.234,56) را با هم دارد. در هر ستون فقط از یک قالب استفاده کنید.",
    description:
      "Validation error when an import amount column mixes point and comma decimal marks",
  },
  "importer.validation.amountUnsupportedPrecision": {
    message:
      "این مبلغ را نمی\u200cتوان دقیقاً وارد کرد — آن را کوتاه کنید تا همه ارقام حفظ شوند",
    description:
      "Validation error when Number conversion would change the exact decimal value",
  },
};

export default faImporter;
