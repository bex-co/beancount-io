export interface TranslationEntry {
  message: string;
  description: string;
}

const faBql: Record<string, TranslationEntry> = {
  "bql.queryEditorLabel": {
    message: "پرس‌وجوی BQL",
    description: "Accessible name of the field for writing a BQL query",
  },
  "bql.executeQuery": {
    message: "اجرای پرسمان",
    description: "Button text to execute query",
  },
  "bql.executing": {
    message: "در حال اجرا...",
    description: "Button text when query is executing",
  },
  "bql.queryShortcutHint": {
    message:
      "برای اجرای پرسمان Cmd+Enter (مک) یا Ctrl+Enter (ویندوز/لینوکس) را فشار دهید",
    description: "Hint text for query keyboard shortcut",
  },
  "bql.queryTooLongForAddress": {
    message:
      "این پرسمان برای نگه‌داشتن در نشانی صفحه بیش از حد طولانی است، پس نشانک یا پیوند این صفحه آن را در بر نخواهد داشت. این پرسمان در تاریخچه پرسمان‌ها ذخیره شده است.",
    description:
      "Note below the query editor after running a query too long for the page address; Query History is the section heading below",
  },
  "bql.queryHistory": {
    message: "تاریخچه پرسمان‌ها",
    description: "Section title for query history",
  },
  "bql.downloadCSV": {
    message: "دانلود CSV",
    description: "Button text to download query results as CSV",
  },
  "bql.noQueryHistory": {
    message:
      "هنوز پرسمانی اجرا نشده است. برای شروع پرسمانی را در بالا وارد کنید.",
    description: "Empty state message when no queries have been executed",
  },
  "bql.deleteQuery": {
    message: "حذف پرسمان",
    description: "Button text to delete a query from history",
  },
  "bql.rowCount": {
    message: "ردیف‌ها: {count}",
    description: "Row count for large query results",
  },
  "bql.textResultStatus": {
    message: "پرسمان یک نتیجهٔ متنی برگرداند.",
    description: "Screen reader announcement when a BQL query returns text",
  },
  "bql.emptyResultStatus": {
    message: "پرسمان نتیجه‌ای برنگرداند.",
    description:
      "Screen reader announcement when a BQL query returns no result",
  },
  "bql.errors.storedQueryNotFound": {
    message: "پرسمان ذخیره‌شده «{name}» پیدا نشد.",
    description: "The stored query requested by its {name} does not exist",
  },
  "bql.errors.storedQueryNames": {
    message: "یکی از پرسمان‌های ذخیره‌شده را با نام آن انتخاب کنید. {names}",
    description:
      "The run command needs a query name; {names} lists the available names",
  },
  "bql.errors.noStoredQueries": {
    message: "این دفتر هیچ پرسمان ذخیره‌شده‌ای ندارد.",
    description: "The ledger contains no stored queries to run",
  },
  "bql.errors.storedQueryOneName": {
    message:
      "نام یک پرسمان ذخیره‌شده را وارد کنید. اگر نام فاصله دارد، آن را داخل گیومه بگذارید.",
    description: "The run command takes a single name, which can be quoted",
  },
  "bql.errors.storedQueryMalformedName": {
    message: "گیومه‌ها و ممیزهای وارونه را در نام پرسمان ذخیره‌شده بررسی کنید.",
    description:
      "The name in a run command has an unclosed quote or incomplete escape",
  },
  "bql.errors.storedQuerySyntax": {
    message:
      "پرسمان ذخیره‌شده خطای نحوی دارد. کد BQL آن را در فایل دفتر بررسی کنید.",
    description: "The BQL body of the selected stored query cannot be parsed",
  },
  "bql.errors.unknownColumn": {
    message:
      "ستون ناشناخته «{column}». املای آن را با ستون‌هایی که این پرس‌وجو می‌تواند انتخاب کند بررسی کنید.",
    description:
      "Query error naming a column the query referenced that does not exist; {column} is the identifier from the query",
  },
  "bql.errors.syntaxError": {
    message:
      "خطای نحوی نزدیک «{token}» در نویسه {position}. پرس\u200cوجو را از همان نقطه بررسی کنید.",
    description:
      "Query error for a BQL parse failure; {token} is the unexpected token and {position} its 1-based character position in the query",
  },
  "bql.errors.costColumn": {
    message:
      "ستون {column} در دسترس نیست. برای هزینهٔ علامت‌دار ثبت از {replacement} استفاده کنید.",
    description:
      "{column} is a BQL column and {replacement} is its supported replacement",
  },
  "bql.errors.syntaxErrorOnLine": {
    message:
      "خطای نحوی نزدیک «{token}» در سطر {line}، نویسهٔ {position}. پرس\u200cوجو را از همان نقطه بررسی کنید.",
    description:
      "BQL parse failure in a multiline query. {token} is the unexpected token, {line} is its 1-based line, and {position} is its 1-based character on that line",
  },
  "bql.errors.dateLiteral": {
    message: "تاریخ معتبری با قالب YYYY-MM-DD وارد کنید، برای نمونه {example}.",
    description: "{example} is a valid ISO date literal",
  },
  "bql.errors.decimalPrecision": {
    message:
      "این عدد اعشاری رقم‌های معنادار زیادی دارد. رقم‌ها را کمتر کنید یا محاسبه را به چند بخش تقسیم کنید.",
    description: "A decimal literal exceeds the engine's precision",
  },
  "bql.errors.integerOverflow": {
    message:
      "نتیجهٔ محاسبه از محدودهٔ عددی خارج است. اعداد کوچک‌تری به کار ببرید یا محاسبه را تقسیم کنید.",
    description: "An integer calculation exceeds the engine's numeric range",
  },
  "bql.errors.joinstrArity": {
    message: "از {replacement} با یک آرگومان استفاده کنید.",
    description: "{replacement} is the supported BQL call to join a set",
  },
  "bql.errors.valueTarget": {
    message:
      "برای {fn} ارزی را وارد کنید که در این دفتر تعریف شده باشد. بزرگی و کوچکی حروف باید دقیقاً یکسان باشد.",
    description: "{fn} is the BQL currency conversion function",
  },
  "bql.errors.orderByOrdinal": {
    message:
      "عدد در {orderBy} باید به یکی از ستون‌های فهرست {select} اشاره کند.",
    description: "{orderBy} and {select} are BQL keywords",
  },
  "bql.errors.windowFunction": {
    message:
      "برای اجرای تابع پنجره‌ای روی ثبت‌ها، {from} را حذف کنید. اگر به جدولی نام‌دار یا زیرپرس‌وجو نیاز دارید، تابع پنجره‌ای را حذف کنید.",
    description: "{from} is the BQL keyword introducing the source rows",
  },
  "bql.errors.operatorChain": {
    message:
      "عبارت طولانی را تقسیم کنید. برای فهرستی از مقایسه‌ها از {in} استفاده کنید.",
    description: "{in} shows BQL syntax for matching a list",
  },
  "bql.errors.unaryChain": {
    message: "تعداد عملگرهای یکانی پشت سر هم را کمتر کنید.",
    description: "An expression contains too many consecutive unary operators",
  },
  "bql.errors.operatorTotal": {
    message:
      "عملگرهای این پرس‌وجو بیش از حد مجازند. آن را به چند پرس‌وجوی کوچک‌تر تقسیم کنید.",
    description: "A query exceeds the total operator limit",
  },
  "bql.errors.queryBytes": {
    message:
      "این پرس‌وجو از حداکثر طول مجاز بیشتر است. آن را به چند پرس‌وجوی کوچک‌تر تقسیم کنید.",
    description: "A query exceeds the allowed text size",
  },
  "bql.errors.unclosedQuote": {
    message:
      "برای علامت نقل‌قول در نویسهٔ {position}، علامت پایانی {quote} را اضافه کنید.",
    description:
      "{quote} is the missing closing delimiter and {position} is the position of the opening delimiter",
  },
  "bql.errors.typographicQuote": {
    message:
      "علامت نقل‌قول خمیدهٔ {quote} در نویسهٔ {position} را با علامت راست {apostrophe} یا {doubleQuote} جایگزین کنید.",
    description:
      "{quote} is the unsupported delimiter, {position} is its character position, and {apostrophe} and {doubleQuote} are straight quotes",
  },
  "bql.errors.unclosedQuoteOnLine": {
    message:
      "برای علامت نقل‌قول در سطر {line}، نویسهٔ {position}، علامت پایانی {quote} را اضافه کنید.",
    description:
      "{quote} is the missing closing delimiter. {line} and {position} locate the opening delimiter in a multiline query",
  },
  "bql.errors.typographicQuoteOnLine": {
    message:
      "علامت نقل‌قول خمیدهٔ {quote} در سطر {line}، نویسهٔ {position} را با علامت راست {apostrophe} یا {doubleQuote} جایگزین کنید.",
    description:
      "{quote} is the typographic delimiter. {line} and {position} locate it in a multiline query. {apostrophe} and {doubleQuote} are the straight alternatives",
  },
  "bql.errors.invalidRegex": {
    message:
      "الگوی پس از ~ یک عبارت باقاعده معتبر نیست. کروشه‌ها و نویسه‌های گریز آن را بررسی کنید.",
    description:
      "Query error when the pattern after ~ is not a valid regular expression",
  },
  "bql.errors.dateArithmetic": {
    message:
      "این موتور پرس‌وجو نمی‌تواند با + یا - روز اضافه یا کم کند. برای جابه‌جا کردن تاریخ از {dateAdd} و برای شمردن روزهای بین دو تاریخ از {dateDiff} استفاده کنید.",
    description:
      "Query error for date arithmetic with + or -; {dateAdd} and {dateDiff} are BQL functions left untranslated",
  },
  "bql.errors.stringConcat": {
    message:
      "این موتور پرس‌وجو نمی‌تواند متن را با + به هم بچسباند. مقدارها را بیرون از پرس‌وجو ترکیب کنید.",
    description:
      "Query error for joining text with +, which this query engine does not support",
  },
  "bql.errors.idColumn": {
    message:
      "ستون «{column}» در اینجا فقط به‌عنوان کلید {groupBy} یا درون {count} کار می‌کند. برای داشتن یک ردیف برای هر تراکنش، از {groupBy} {column} استفاده کنید.",
    description:
      "Query error for the id column, which this query engine supports only as a GROUP BY key or inside count(); {column} is the column name, {groupBy} and {count} are BQL keywords left untranslated",
  },
  "bql.errors.ungroupedColumn": {
    message:
      "«{column}» باید در {groupBy} باشد یا درون یک تابع تجمیعی مانند {sum} یا {first} قرار گیرد.",
    description:
      "Query error for a column that is neither in GROUP BY nor aggregated; {column} is the identifier, {groupBy}, {sum} and {first} are BQL keywords left untranslated",
  },
  "bql.errors.unknownFunction": {
    message: "هیچ تابع BQL با نام «{name}» وجود ندارد. املای آن را بررسی کنید.",
    description:
      "Query error naming a BQL function that does not exist; {name} is the function name from the query",
  },
  "bql.errors.unknownTable": {
    message:
      "هیچ جدولی با نام «{table}» وجود ندارد. جدول‌های سیستمی با # شروع می‌شوند، مانند {accounts} یا {prices}.",
    description:
      "Query error naming a table that does not exist; {table} is the name from the query, {accounts} and {prices} are example system table names left untranslated",
  },
  "bql.errors.argumentCount_one": {
    message: "تابع {name}() باید {count} آرگومان بگیرد، نه {got}.",
    description:
      "Query error for a function called with the wrong number of arguments; {name} is the function, {count} the number it takes and {got} the number the query gave",
  },
  "bql.errors.argumentCount_other": {
    message: "تابع {name}() باید {count} آرگومان بگیرد، نه {got}.",
    description:
      "Query error for a function called with the wrong number of arguments; {name} is the function, {count} the number it takes and {got} the number the query gave",
  },
  "bql.errors.typeError": {
    message:
      "نوع یک مقدار برای این مقایسه یا تابع نادرست است. بررسی کنید ستون یا تابع چه چیزی برمی‌گرداند.",
    description:
      "Query error when a value has the wrong type for a comparison or function",
  },
  "bql.errors.nullFunctionArgument": {
    message:
      "این تابع با مقدارهای {nullValue} خطا می‌دهد. ابتدا آن‌ها را با شرطی مانند {where} کنار بگذارید یا تابع را پس از تجمیع اجرا کنید.",
    description:
      "Query error for a function that rejects NULL; {nullValue} is NULL and {where} is a BQL filter, both left untranslated",
  },
  "bql.errors.negateInventory": {
    message:
      "برای معکوس کردن علامت موقعیت‌ها، تعداد واحدها را با علامت معکوس به کمک {units} جمع کنید. برای عددها از {numbers} استفاده کنید و آن‌ها را بر اساس ارز گروه‌بندی کنید.",
    description:
      "Query error when negating an inventory; {units} and {numbers} are BQL expressions left untranslated",
  },
  "bql.errors.filterPositionCurrency": {
    message:
      "این تابع روی موجودی فیلتر اعمال می‌کند. ابتدا موقعیت‌ها را با {inventory} جمع کنید.",
    description:
      "Query error when filtering a single position by currency; {inventory} is a BQL expression left untranslated",
  },
  "bql.errors.balancesWindowLots": {
    message:
      "فروشی در این بازه از دسته‌ای استفاده می‌کند که پیش از شروع بازه خریداری شده است. برای جمع کردن ثبت‌های این بازه، {balances} را با {postings} جایگزین کنید و همان فیلتر را نگه دارید.",
    description:
      "Query error when a balance report sells a lot opened before its date window; {balances} and {postings} are BQL statements left untranslated",
  },
  "bql.errors.printFrom": {
    message:
      "این موتور پرس‌وجو نمی‌تواند با {printFrom} فیلتر کند. برای ردیف‌های فیلترشده از {select} و برای کل دفترکل با نحو Beancount از {print} ساده استفاده کنید.",
    description:
      "Query error for PRINT FROM with a filter this query engine cannot apply; {printFrom}, {select} and {print} are BQL left untranslated",
  },
  "bql.errors.clearScope": {
    message:
      "این موتور پرس‌وجو {clear} را نادیده می‌گیرد: مانده‌های درآمد و هزینه همان‌طور می‌مانند و ردیفی برای سود ظاهر نمی‌شود. {clear} را حذف کنید و سود دوره را با {earnings} بخوانید.",
    description:
      "Query error for FROM … CLEAR, which this query engine ignores; {clear} and {earnings} are BQL left untranslated",
  },
  "bql.errors.atValue": {
    message:
      "این موتور پرس‌وجو نمی‌تواند {atValue} را اعمال کند: {statement} به‌جای ارزش بازار، تعداد واحدها را برمی‌گرداند. به‌جای آن از {replacement} استفاده کنید.",
    description:
      "Query error for BALANCES or JOURNAL … AT value; {atValue}, {statement} (BALANCES or JOURNAL) and {replacement} are BQL left untranslated",
  },
  "bql.errors.mixedComparison": {
    message:
      "این موتور پرس‌وجو نمی‌تواند مقدارهایی از نوع‌های مختلف را مقایسه کند، مثلاً تاریخ را با متن: بی‌صدا پاسخ «نادرست» می‌دهد. مقدارهای هم‌نوع را مقایسه کنید، مثلاً {date} برای تاریخ یا {number} بدون علامت نقل‌قول برای عدد.",
    description:
      "Query error for comparing values of different types; {date} and {number} are BQL examples left untranslated",
  },
  "bql.errors.quotedColumn": {
    message:
      "علامت نقل‌قول دوتایی در اینجا {quoted} را به متن تبدیل می‌کند، نه به ستون {column}. نام ستون را بدون علامت نقل‌قول بنویسید: {column}.",
    description:
      "Query error for a column name written in double quotes; {quoted} is the quoted spelling from the query and {column} the bare column name",
  },
  "bql.errors.starAlias": {
    message:
      "{starAlias} در اینجا پشتیبانی نمی‌شود: همهٔ ستون‌ها با همان یک نام برمی‌گردند. از {star} بدون نام مستعار استفاده کنید یا ستون‌های لازم را نام ببرید.",
    description:
      "Query error for an alias on SELECT *; {starAlias} and {star} are BQL left untranslated",
  },
  "bql.errors.compositeComparison": {
    message:
      "این موتور پرس‌وجو نمی‌تواند مجموعه‌ها، موقعیت‌ها، موجودی‌ها، مبلغ‌ها، فراداده‌ها یا ورودی‌ها را با = یا != مقایسه کند: همیشه پاسخ «نادرست» می‌دهد. به‌جای آن مقدارهای ساده مانند طول، عدد یا نام را مقایسه کنید.",
    description:
      "Query error for comparing composite values with = or !=; = and != are BQL operators left untranslated",
  },
  "bql.errors.inventoryGroupBy": {
    message:
      "{groupBy} در اینجا نمی‌تواند موجودی یا مجموعه را به‌عنوان کلید به کار ببرد. هر مقدار را با {distinct} یک بار فهرست کنید یا بر اساس ستونی ساده مانند {column} گروه‌بندی کنید.",
    description:
      "Query error for grouping by an inventory or set; {groupBy}, {distinct} and {column} are BQL left untranslated",
  },
  "bql.errors.orderByLookups": {
    message:
      "این پرس‌وجو برای مرتب‌سازی بیش از حد بزرگ است: {orderBy} برای این تعداد ستون انتخاب‌شده کلیدهای زیادی دارد. بر اساس کلیدهای کمتری مرتب کنید یا ستون‌های کمتری انتخاب کنید.",
    description:
      "Query error when ORDER BY has too many keys for the selected columns; {orderBy} is BQL left untranslated",
  },
  "bql.errors.selectColumns": {
    message:
      "این پرس‌وجو ستون‌های بیش از حدی می‌خواهد: هر {star} به اندازهٔ همهٔ ستون‌هایی که نمایندگی می‌کند شمرده می‌شود. ستون‌های لازم را نام ببرید یا در هر {select} فقط یک {star} بنویسید.",
    description:
      "Query error when a query selects too many columns; {star} and {select} are BQL left untranslated",
  },
  "bql.errors.rowWork": {
    message:
      "این پرس‌وجو برای هر ردیف این دفترکل کار بیش از حدی انجام می‌دهد. فهرست‌های {in}، متن‌ها و عبارت‌های آن را کوتاه کنید، ستون‌های کمتری انتخاب کنید یا آن را به چند پرس‌وجو تقسیم کنید.",
    description:
      "Query error when a query is too large for the ledger it runs on; {in} is BQL left untranslated",
  },
  "bql.errors.callBytes": {
    message:
      "{name}() ممکن است در هر ردیف رشته‌ای بیش از حد بلند بسازد. متنی را که پردازش می‌کند کوتاه کنید، تابع‌های متنی کمتری را تودرتو کنید یا رشته را بیرون از پرس‌وجو بسازید.",
    description:
      "Query error when a string function could build a string over the size limit; {name} is the BQL function name from the query",
  },
  "page.bql.query": {
    message: "پرس‌وجو",
    description: "Sidebar navigation label for the BQL query page",
  },
  "page.bql.queryResult": {
    message: "نتیجه پرس‌وجو",
    description: "Label for a query result section header",
  },
  "page.bql.largeResultHint": {
    message:
      "اینجا فقط ردیف‌های قابل‌مشاهده در دسترس‌اند. فایل CSV همهٔ ردیف‌ها را دارد (مجموع: {count}).",
    description:
      "Screen-reader note on a result too long to render every row; {count} is the total row count",
  },
  "page.bql.unknownResultType": {
    message: "نوع نتیجه نامشخص",
    description: "Message when query result type is not recognized",
  },
  "page.bql.noDataReturnedFromQuery": {
    message: "پرس‌وجو هیچ داده‌ای برنگرداند",
    description: "Message when a query returns no data",
  },
};

export default faBql;
