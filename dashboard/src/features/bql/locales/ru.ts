export interface TranslationEntry {
  message: string;
  description: string;
}

const ruBql: Record<string, TranslationEntry> = {
  "bql.queryEditorLabel": {
    message: "Запрос BQL",
    description: "Accessible name of the field for writing a BQL query",
  },
  "bql.executeQuery": {
    message: "Выполнить запрос",
    description: "Button text to execute query",
  },
  "bql.executing": {
    message: "Выполняется...",
    description: "Button text when query is executing",
  },
  "bql.queryShortcutHint": {
    message:
      "Нажмите Cmd+Enter (Mac) или Ctrl+Enter (Windows/Linux) для выполнения запроса",
    description: "Hint text for query keyboard shortcut",
  },
  "bql.queryTooLongForAddress": {
    message:
      "Этот запрос слишком длинный для адреса страницы, поэтому закладка или ссылка на эту страницу не будет его содержать. Он сохранён в истории запросов.",
    description:
      "Note below the query editor after running a query too long for the page address; Query History is the section heading below",
  },
  "bql.queryHistory": {
    message: "История запросов",
    description: "Section title for query history",
  },
  "bql.downloadCSV": {
    message: "Скачать CSV",
    description: "Button text to download query results as CSV",
  },
  "bql.noQueryHistory": {
    message: "Запросы еще не выполнялись. Введите запрос выше, чтобы начать.",
    description: "Empty state message when no queries have been executed",
  },
  "bql.deleteQuery": {
    message: "Удалить запрос",
    description: "Button text to delete a query from history",
  },
  "bql.rowCount": {
    message: "Строк: {count}",
    description: "Row count for large query results",
  },
  "bql.textResultStatus": {
    message: "Запрос вернул текст.",
    description: "Screen reader announcement when a BQL query returns text",
  },
  "bql.emptyResultStatus": {
    message: "Запрос не вернул результатов.",
    description:
      "Screen reader announcement when a BQL query returns no result",
  },
  "bql.errors.storedQueryNotFound": {
    message: "Сохранённый запрос «{name}» не найден.",
    description: "The stored query requested by its {name} does not exist",
  },
  "bql.errors.storedQueryNames": {
    message: "Выберите один из сохранённых запросов по имени. {names}",
    description:
      "The run command needs a query name; {names} lists the available names",
  },
  "bql.errors.noStoredQueries": {
    message: "В этой книге нет сохранённых запросов.",
    description: "The ledger contains no stored queries to run",
  },
  "bql.errors.storedQueryOneName": {
    message:
      "Укажите имя одного сохранённого запроса. Заключите имена с пробелами в кавычки.",
    description: "The run command takes a single name, which can be quoted",
  },
  "bql.errors.storedQueryMalformedName": {
    message:
      "Проверьте кавычки и обратные косые черты в имени сохранённого запроса.",
    description:
      "The name in a run command has an unclosed quote or incomplete escape",
  },
  "bql.errors.storedQuerySyntax": {
    message:
      "В сохранённом запросе есть синтаксическая ошибка. Проверьте его код BQL в файле книги.",
    description: "The BQL body of the selected stored query cannot be parsed",
  },
  "bql.errors.unknownColumn": {
    message:
      "Неизвестный столбец «{column}». Проверьте его написание по списку столбцов, которые может выбрать этот запрос.",
    description:
      "Query error naming a column the query referenced that does not exist; {column} is the identifier from the query",
  },
  "bql.errors.syntaxError": {
    message:
      "Синтаксическая ошибка рядом с «{token}» на символе {position}. Проверьте запрос с этого места.",
    description:
      "Query error for a BQL parse failure; {token} is the unexpected token and {position} its 1-based character position in the query",
  },
  "bql.errors.costColumn": {
    message:
      "Столбец {column} недоступен. Для получения себестоимости проводки с учётом знака используйте {replacement}.",
    description:
      "{column} is a BQL column and {replacement} is its supported replacement",
  },
  "bql.errors.syntaxErrorOnLine": {
    message:
      "Синтаксическая ошибка рядом с «{token}» в строке {line}, символ {position}. Проверьте запрос с этого места.",
    description:
      "BQL parse failure in a multiline query. {token} is the unexpected token, {line} is its 1-based line, and {position} is its 1-based character on that line",
  },
  "bql.errors.dateLiteral": {
    message:
      "Введите допустимую дату в формате ГГГГ-ММ-ДД, например {example}.",
    description: "{example} is a valid ISO date literal",
  },
  "bql.errors.decimalPrecision": {
    message:
      "У этого десятичного числа слишком много значащих цифр. Уменьшите их число или разделите вычисление.",
    description: "A decimal literal exceeds the engine's precision",
  },
  "bql.errors.integerOverflow": {
    message:
      "Результат выходит за допустимый числовой диапазон. Возьмите меньшие числа или разделите вычисление.",
    description: "An integer calculation exceeds the engine's numeric range",
  },
  "bql.errors.joinstrArity": {
    message: "Используйте {replacement} с одним аргументом.",
    description: "{replacement} is the supported BQL call to join a set",
  },
  "bql.errors.valueTarget": {
    message:
      "Передайте в {fn} валюту, заданную в этой книге. Соблюдайте регистр букв.",
    description: "{fn} is the BQL currency conversion function",
  },
  "bql.errors.orderByOrdinal": {
    message:
      "Число в {orderBy} должно указывать на столбец из списка {select}.",
    description: "{orderBy} and {select} are BQL keywords",
  },
  "bql.errors.windowFunction": {
    message:
      "Опустите {from}, чтобы применить оконную функцию к проводкам. Если нужна именованная таблица или подзапрос, уберите оконную функцию.",
    description: "{from} is the BQL keyword introducing the source rows",
  },
  "bql.errors.operatorChain": {
    message:
      "Разбейте длинное выражение на части. Для списка сравнений используйте {in}.",
    description: "{in} shows BQL syntax for matching a list",
  },
  "bql.errors.unaryChain": {
    message: "Сократите число унарных операторов, стоящих подряд.",
    description: "An expression contains too many consecutive unary operators",
  },
  "bql.errors.operatorTotal": {
    message:
      "В запросе слишком много операторов. Разбейте его на несколько небольших запросов.",
    description: "A query exceeds the total operator limit",
  },
  "bql.errors.queryBytes": {
    message:
      "Запрос превышает допустимый размер. Разбейте его на несколько небольших запросов.",
    description: "A query exceeds the allowed text size",
  },
  "bql.errors.unclosedQuote": {
    message:
      "Добавьте закрывающую кавычку {quote} для кавычки в позиции {position}.",
    description:
      "{quote} is the missing closing delimiter and {position} is the position of the opening delimiter",
  },
  "bql.errors.typographicQuote": {
    message:
      "Замените типографскую кавычку {quote} в позиции {position} прямой кавычкой {apostrophe} или {doubleQuote}.",
    description:
      "{quote} is the unsupported delimiter, {position} is its character position, and {apostrophe} and {doubleQuote} are straight quotes",
  },
  "bql.errors.unclosedQuoteOnLine": {
    message:
      "Добавьте закрывающую кавычку {quote} для кавычки в строке {line}, символ {position}.",
    description:
      "{quote} is the missing closing delimiter. {line} and {position} locate the opening delimiter in a multiline query",
  },
  "bql.errors.typographicQuoteOnLine": {
    message:
      "Замените типографскую кавычку {quote} в строке {line}, символ {position} прямой кавычкой {apostrophe} или {doubleQuote}.",
    description:
      "{quote} is the typographic delimiter. {line} and {position} locate it in a multiline query. {apostrophe} and {doubleQuote} are the straight alternatives",
  },
  "bql.errors.invalidRegex": {
    message:
      "Шаблон после ~ не является допустимым регулярным выражением. Проверьте скобки и экранирование.",
    description:
      "Query error when the pattern after ~ is not a valid regular expression",
  },
  "bql.errors.dateArithmetic": {
    message:
      "Этот движок запросов не умеет прибавлять или вычитать дни с помощью + или -. Используйте {dateAdd}, чтобы сдвинуть дату, и {dateDiff}, чтобы посчитать дни между двумя датами.",
    description:
      "Query error for date arithmetic with + or -; {dateAdd} and {dateDiff} are BQL functions left untranslated",
  },
  "bql.errors.stringConcat": {
    message:
      "Этот движок запросов не умеет соединять текст с помощью +. Объедините значения вне запроса.",
    description:
      "Query error for joining text with +, which this query engine does not support",
  },
  "bql.errors.idColumn": {
    message:
      "Столбец «{column}» здесь работает только как ключ {groupBy} или внутри {count}. Используйте {groupBy} {column}, чтобы получить одну строку на транзакцию.",
    description:
      "Query error for the id column, which this query engine supports only as a GROUP BY key or inside count(); {column} is the column name, {groupBy} and {count} are BQL keywords left untranslated",
  },
  "bql.errors.ungroupedColumn": {
    message:
      "Столбец «{column}» должен быть в {groupBy} или внутри агрегатной функции, например {sum} или {first}.",
    description:
      "Query error for a column that is neither in GROUP BY nor aggregated; {column} is the identifier, {groupBy}, {sum} and {first} are BQL keywords left untranslated",
  },
  "bql.errors.unknownFunction": {
    message: "Функции BQL с именем «{name}» нет. Проверьте написание.",
    description:
      "Query error naming a BQL function that does not exist; {name} is the function name from the query",
  },
  "bql.errors.unknownTable": {
    message:
      "Таблицы с именем «{table}» нет. Системные таблицы начинаются с #, например {accounts} или {prices}.",
    description:
      "Query error naming a table that does not exist; {table} is the name from the query, {accounts} and {prices} are example system table names left untranslated",
  },
  "bql.errors.argumentCount_one": {
    message: "{name}() принимает {count} аргумент, а не {got}.",
    description:
      "Query error for a function called with the wrong number of arguments; {name} is the function, {count} the number it takes and {got} the number the query gave",
  },
  "bql.errors.argumentCount_few": {
    message: "{name}() принимает {count} аргумента, а не {got}.",
    description:
      "Query error for a function called with the wrong number of arguments; {name} is the function, {count} the number it takes and {got} the number the query gave",
  },
  "bql.errors.argumentCount_many": {
    message: "{name}() принимает {count} аргументов, а не {got}.",
    description:
      "Query error for a function called with the wrong number of arguments; {name} is the function, {count} the number it takes and {got} the number the query gave",
  },
  "bql.errors.argumentCount_other": {
    message: "{name}() принимает {count} аргумента, а не {got}.",
    description:
      "Query error for a function called with the wrong number of arguments; {name} is the function, {count} the number it takes and {got} the number the query gave",
  },
  "bql.errors.typeError": {
    message:
      "Значение имеет неподходящий тип для этого сравнения или функции. Проверьте, что возвращает столбец или функция.",
    description:
      "Query error when a value has the wrong type for a comparison or function",
  },
  "bql.errors.nullFunctionArgument": {
    message:
      "Эта функция выдаёт ошибку при значениях {nullValue}. Сначала исключите их, например с помощью {where}, или примените функцию после агрегирования.",
    description:
      "Query error for a function that rejects NULL; {nullValue} is NULL and {where} is a BQL filter, both left untranslated",
  },
  "bql.errors.negateInventory": {
    message:
      "Чтобы поменять знак позиций, сложите количества с обратным знаком с помощью {units}. Для чисел используйте {numbers} и сгруппируйте их по валюте.",
    description:
      "Query error when negating an inventory; {units} and {numbers} are BQL expressions left untranslated",
  },
  "bql.errors.filterPositionCurrency": {
    message:
      "Эта функция фильтрует совокупность позиций. Сначала сложите позиции с помощью {inventory}.",
    description:
      "Query error when filtering a single position by currency; {inventory} is a BQL expression left untranslated",
  },
  "bql.errors.balancesWindowLots": {
    message:
      "При продаже в этом периоде используется лот, купленный до начала периода. Чтобы суммировать проводки за этот период, замените {balances} на {postings} и сохраните тот же фильтр.",
    description:
      "Query error when a balance report sells a lot opened before its date window; {balances} and {postings} are BQL statements left untranslated",
  },
  "bql.errors.printFrom": {
    message:
      "Этот движок запросов не умеет фильтровать с помощью {printFrom}. Используйте {select} для отфильтрованных строк или просто {print} для всей книги в синтаксисе Beancount.",
    description:
      "Query error for PRINT FROM with a filter this query engine cannot apply; {printFrom}, {select} and {print} are BQL left untranslated",
  },
  "bql.errors.clearScope": {
    message:
      "Этот движок запросов игнорирует {clear}: остатки доходов и расходов останутся как есть, а строки с прибылью не будет. Уберите {clear} и посмотрите прибыль за период с помощью {earnings}.",
    description:
      "Query error for FROM … CLEAR, which this query engine ignores; {clear} and {earnings} are BQL left untranslated",
  },
  "bql.errors.atValue": {
    message:
      "Этот движок запросов не умеет применять {atValue}: {statement} вернёт количество единиц, а не рыночную стоимость. Используйте вместо этого {replacement}.",
    description:
      "Query error for BALANCES or JOURNAL … AT value; {atValue}, {statement} (BALANCES or JOURNAL) and {replacement} are BQL left untranslated",
  },
  "bql.errors.mixedComparison": {
    message:
      "Этот движок запросов не умеет сравнивать значения разных типов, например дату с текстом: он молча ответит «ложь». Сравнивайте значения одного типа, например {date} для даты или просто {number} для числа.",
    description:
      "Query error for comparing values of different types; {date} and {number} are BQL examples left untranslated",
  },
  "bql.errors.quotedColumn": {
    message:
      "Двойные кавычки делают {quoted} здесь текстом, а не столбцом {column}. Напишите имя столбца без кавычек: {column}.",
    description:
      "Query error for a column name written in double quotes; {quoted} is the quoted spelling from the query and {column} the bare column name",
  },
  "bql.errors.starAlias": {
    message:
      "{starAlias} здесь не поддерживается: все столбцы вернутся под одним этим именем. Используйте {star} без псевдонима или перечислите нужные столбцы.",
    description:
      "Query error for an alias on SELECT *; {starAlias} and {star} are BQL left untranslated",
  },
  "bql.errors.compositeComparison": {
    message:
      "Этот движок запросов не умеет сравнивать множества, позиции, инвентари, суммы, метаданные или записи с помощью = или !=: он всегда ответит «ложь». Сравнивайте простые значения, например длины, числа или имена.",
    description:
      "Query error for comparing composite values with = or !=; = and != are BQL operators left untranslated",
  },
  "bql.errors.inventoryGroupBy": {
    message:
      "{groupBy} не может использовать здесь инвентарь или множество как ключ. Перечислите каждое значение один раз с помощью {distinct} или группируйте по простому столбцу, например {column}.",
    description:
      "Query error for grouping by an inventory or set; {groupBy}, {distinct} and {column} are BQL left untranslated",
  },
  "bql.errors.orderByLookups": {
    message:
      "Этот запрос слишком велик для сортировки: у {orderBy} слишком много ключей для такого числа выбранных столбцов. Сортируйте по меньшему числу ключей или выберите меньше столбцов.",
    description:
      "Query error when ORDER BY has too many keys for the selected columns; {orderBy} is BQL left untranslated",
  },
  "bql.errors.selectColumns": {
    message:
      "Этот запрос запрашивает слишком много столбцов: каждая {star} считается за все столбцы, которые она обозначает. Перечислите нужные столбцы или пишите одну {star} на каждый {select}.",
    description:
      "Query error when a query selects too many columns; {star} and {select} are BQL left untranslated",
  },
  "bql.errors.rowWork": {
    message:
      "Этот запрос выполняет слишком много работы для каждой строки этой книги. Сократите списки {in}, тексты и выражения, выберите меньше столбцов или разбейте его на несколько запросов.",
    description:
      "Query error when a query is too large for the ledger it runs on; {in} is BQL left untranslated",
  },
  "bql.errors.callBytes": {
    message:
      "{name}() может создать слишком длинный текст в каждой строке. Сократите текст, который она обрабатывает, вкладывайте меньше текстовых функций или создайте текст вне запроса.",
    description:
      "Query error when a string function could build a string over the size limit; {name} is the BQL function name from the query",
  },
  "page.bql.query": {
    message: "Запрос",
    description: "Sidebar navigation label for the BQL query page",
  },
  "page.bql.queryResult": {
    message: "Результат запроса",
    description: "Label for a query result section header",
  },
  "page.bql.largeResultHint": {
    message:
      "Здесь доступны только видимые строки. Файл CSV содержит все строки (всего: {count}).",
    description:
      "Screen-reader note on a result too long to render every row; {count} is the total row count",
  },
  "page.bql.unknownResultType": {
    message: "Неизвестный тип результата",
    description: "Message when query result type is not recognized",
  },
  "page.bql.noDataReturnedFromQuery": {
    message: "Запрос не вернул данных",
    description: "Message when a query returns no data",
  },
};

export default ruBql;
