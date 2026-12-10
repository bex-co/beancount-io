export interface TranslationEntry {
  message: string;
  description: string;
}

const bgBql: Record<string, TranslationEntry> = {
  "bql.queryEditorLabel": {
    message: "Заявка на BQL",
    description: "Accessible name of the field for writing a BQL query",
  },
  "bql.executeQuery": {
    message: "Изпълнение на заявка",
    description: "Button text to execute query",
  },
  "bql.executing": {
    message: "Изпълнява се...",
    description: "Button text when query is executing",
  },
  "bql.queryShortcutHint": {
    message:
      "Натиснете Cmd+Enter (Mac) или Ctrl+Enter (Windows/Linux), за да изпълните заявка",
    description: "Hint text for query keyboard shortcut",
  },
  "bql.queryTooLongForAddress": {
    message:
      "Тази заявка е твърде дълга, за да се запази в адреса на страницата, затова отметка или връзка към тази страница няма да я съдържа. Тя е запазена в историята на заявките.",
    description:
      "Note below the query editor after running a query too long for the page address; Query History is the section heading below",
  },
  "bql.queryHistory": {
    message: "История на заявките",
    description: "Section title for query history",
  },
  "bql.downloadCSV": {
    message: "Изтегли CSV",
    description: "Button text to download query results as CSV",
  },
  "bql.noQueryHistory": {
    message:
      "Все още няма изпълнени заявки. Въведете заявка по-горе, за да започнете.",
    description: "Empty state message when no queries have been executed",
  },
  "bql.deleteQuery": {
    message: "Изтриване на заявка",
    description: "Button text to delete a query from history",
  },
  "bql.rowCount": {
    message: "Редове: {count}",
    description: "Row count for large query results",
  },
  "bql.textResultStatus": {
    message: "Заявката върна текст.",
    description: "Screen reader announcement when a BQL query returns text",
  },
  "bql.emptyResultStatus": {
    message: "Заявката не върна резултат.",
    description:
      "Screen reader announcement when a BQL query returns no result",
  },
  "bql.errors.storedQueryNotFound": {
    message: "Запазената заявка „{name}“ не е намерена.",
    description: "The stored query requested by its {name} does not exist",
  },
  "bql.errors.storedQueryNames": {
    message: "Изберете една от запазените заявки по име. {names}",
    description:
      "The run command needs a query name; {names} lists the available names",
  },
  "bql.errors.noStoredQueries": {
    message: "В този регистър няма запазени заявки.",
    description: "The ledger contains no stored queries to run",
  },
  "bql.errors.storedQueryOneName": {
    message:
      "Въведете едно име на запазена заявка. Ако името съдържа интервали, поставете го в кавички.",
    description: "The run command takes a single name, which can be quoted",
  },
  "bql.errors.storedQueryMalformedName": {
    message:
      "Проверете кавичките и обратните наклонени черти в името на запазената заявка.",
    description:
      "The name in a run command has an unclosed quote or incomplete escape",
  },
  "bql.errors.storedQuerySyntax": {
    message:
      "В запазената заявка има синтактична грешка. Проверете нейния BQL във файла на регистъра.",
    description: "The BQL body of the selected stored query cannot be parsed",
  },
  "bql.errors.unknownColumn": {
    message:
      "Непозната колона „{column}“. Проверете изписването ѝ спрямо колоните, които тази заявка може да избере.",
    description:
      "Query error naming a column the query referenced that does not exist; {column} is the identifier from the query",
  },
  "bql.errors.syntaxError": {
    message:
      "Синтактична грешка близо до „{token}“ на символ {position}. Проверете заявката от това място.",
    description:
      "Query error for a BQL parse failure; {token} is the unexpected token and {position} its 1-based character position in the query",
  },
  "bql.errors.costColumn": {
    message:
      "Колоната {column} не е налична. Използвайте {replacement}, за да получите себестойността на осчетоводяването със знак.",
    description:
      "{column} is a BQL column and {replacement} is its supported replacement",
  },
  "bql.errors.syntaxErrorOnLine": {
    message:
      "Синтактична грешка близо до „{token}“ на ред {line}, символ {position}. Проверете заявката от това място.",
    description:
      "BQL parse failure in a multiline query. {token} is the unexpected token, {line} is its 1-based line, and {position} is its 1-based character on that line",
  },
  "bql.errors.dateLiteral": {
    message: "Въведете валидна дата във формат ГГГГ-ММ-ДД, например {example}.",
    description: "{example} is a valid ISO date literal",
  },
  "bql.errors.decimalPrecision": {
    message:
      "Десетичното число има твърде много значещи цифри. Използвайте по-малко цифри или разделете изчислението.",
    description: "A decimal literal exceeds the engine's precision",
  },
  "bql.errors.integerOverflow": {
    message:
      "Резултатът е извън числовия диапазон. Използвайте по-малки числа или разделете изчислението.",
    description: "An integer calculation exceeds the engine's numeric range",
  },
  "bql.errors.joinstrArity": {
    message: "Използвайте {replacement} с един аргумент.",
    description: "{replacement} is the supported BQL call to join a set",
  },
  "bql.errors.valueTarget": {
    message:
      "Подайте на {fn} валута, определена в тази счетоводна книга. Спазете точно главните и малките букви.",
    description: "{fn} is the BQL currency conversion function",
  },
  "bql.errors.orderByOrdinal": {
    message:
      "Числото в {orderBy} трябва да сочи към колона от списъка на {select}.",
    description: "{orderBy} and {select} are BQL keywords",
  },
  "bql.errors.windowFunction": {
    message:
      "Пропуснете {from}, за да приложите прозоречната функция върху осчетоводяванията. Ако ви трябва именувана таблица или подзаявка, премахнете прозоречната функция.",
    description: "{from} is the BQL keyword introducing the source rows",
  },
  "bql.errors.operatorChain": {
    message: "Разделете дългия израз. За списък от сравнения използвайте {in}.",
    description: "{in} shows BQL syntax for matching a list",
  },
  "bql.errors.unaryChain": {
    message: "Използвайте по-малко последователни унарни оператори.",
    description: "An expression contains too many consecutive unary operators",
  },
  "bql.errors.operatorTotal": {
    message:
      "Заявката съдържа твърде много оператори. Разделете я на по-малки заявки.",
    description: "A query exceeds the total operator limit",
  },
  "bql.errors.queryBytes": {
    message:
      "Заявката надхвърля ограничението за размер. Разделете я на по-малки заявки.",
    description: "A query exceeds the allowed text size",
  },
  "bql.errors.unclosedQuote": {
    message:
      "Добавете затварящия знак {quote} за кавичката на позиция {position}.",
    description:
      "{quote} is the missing closing delimiter and {position} is the position of the opening delimiter",
  },
  "bql.errors.typographicQuote": {
    message:
      "Заменете типографската кавичка {quote} на позиция {position} с права {apostrophe} или {doubleQuote}.",
    description:
      "{quote} is the unsupported delimiter, {position} is its character position, and {apostrophe} and {doubleQuote} are straight quotes",
  },
  "bql.errors.unclosedQuoteOnLine": {
    message:
      "Добавете затварящия знак {quote} за кавичката на ред {line}, символ {position}.",
    description:
      "{quote} is the missing closing delimiter. {line} and {position} locate the opening delimiter in a multiline query",
  },
  "bql.errors.typographicQuoteOnLine": {
    message:
      "Заменете типографската кавичка {quote} на ред {line}, символ {position} с права {apostrophe} или {doubleQuote}.",
    description:
      "{quote} is the typographic delimiter. {line} and {position} locate it in a multiline query. {apostrophe} and {doubleQuote} are the straight alternatives",
  },
  "bql.errors.invalidRegex": {
    message:
      "Шаблонът след ~ не е валиден регулярен израз. Проверете скобите и екраниранията.",
    description:
      "Query error when the pattern after ~ is not a valid regular expression",
  },
  "bql.errors.dateArithmetic": {
    message:
      "Тази машина за заявки не може да добавя или изважда дни с + или -. Използвайте {dateAdd}, за да преместите дата, и {dateDiff}, за да преброите дните между две дати.",
    description:
      "Query error for date arithmetic with + or -; {dateAdd} and {dateDiff} are BQL functions left untranslated",
  },
  "bql.errors.stringConcat": {
    message:
      "Тази машина за заявки не може да свързва текст с +. Комбинирайте стойностите извън заявката.",
    description:
      "Query error for joining text with +, which this query engine does not support",
  },
  "bql.errors.idColumn": {
    message:
      "Колоната „{column}“ работи тук само като ключ в {groupBy} или вътре в {count}. Използвайте {groupBy} {column} за по един ред на транзакция.",
    description:
      "Query error for the id column, which this query engine supports only as a GROUP BY key or inside count(); {column} is the column name, {groupBy} and {count} are BQL keywords left untranslated",
  },
  "bql.errors.ungroupedColumn": {
    message:
      "„{column}“ трябва да е в {groupBy} или в агрегатна функция като {sum} или {first}.",
    description:
      "Query error for a column that is neither in GROUP BY nor aggregated; {column} is the identifier, {groupBy}, {sum} and {first} are BQL keywords left untranslated",
  },
  "bql.errors.unknownFunction": {
    message: "Няма BQL функция с име „{name}“. Проверете изписването.",
    description:
      "Query error naming a BQL function that does not exist; {name} is the function name from the query",
  },
  "bql.errors.unknownTable": {
    message:
      "Няма таблица с име „{table}“. Системните таблици започват с #, например {accounts} или {prices}.",
    description:
      "Query error naming a table that does not exist; {table} is the name from the query, {accounts} and {prices} are example system table names left untranslated",
  },
  "bql.errors.argumentCount_one": {
    message: "{name}() приема {count} аргумент, а не {got}.",
    description:
      "Query error for a function called with the wrong number of arguments; {name} is the function, {count} the number it takes and {got} the number the query gave",
  },
  "bql.errors.argumentCount_other": {
    message: "{name}() приема {count} аргумента, а не {got}.",
    description:
      "Query error for a function called with the wrong number of arguments; {name} is the function, {count} the number it takes and {got} the number the query gave",
  },
  "bql.errors.typeError": {
    message:
      "Стойност е от неподходящ тип за това сравнение или тази функция. Проверете какво връща колоната или функцията.",
    description:
      "Query error when a value has the wrong type for a comparison or function",
  },
  "bql.errors.nullFunctionArgument": {
    message:
      "Тази функция не приема стойности {nullValue}. Първо ги изключете с филтър, например {where}, или приложете функцията след агрегирането.",
    description:
      "Query error for a function that rejects NULL; {nullValue} is NULL and {where} is a BQL filter, both left untranslated",
  },
  "bql.errors.negateInventory": {
    message:
      "За да обърнете знака на позициите, съберете количествата с обърнат знак чрез {units}. За числа използвайте {numbers} и групирайте по валута.",
    description:
      "Query error when negating an inventory; {units} and {numbers} are BQL expressions left untranslated",
  },
  "bql.errors.filterPositionCurrency": {
    message:
      "Тази функция филтрира наличност. Първо сумирайте позициите с {inventory}.",
    description:
      "Query error when filtering a single position by currency; {inventory} is a BQL expression left untranslated",
  },
  "bql.errors.balancesWindowLots": {
    message:
      "Продажба в този период използва партида, купена преди него. За да сумирате осчетоводяванията за периода, заменете {balances} с {postings} и запазете същия филтър.",
    description:
      "Query error when a balance report sells a lot opened before its date window; {balances} and {postings} are BQL statements left untranslated",
  },
  "bql.errors.printFrom": {
    message:
      "Тази машина за заявки не може да филтрира с {printFrom}. Използвайте {select} за филтрирани редове или само {print} за целия леджър в синтаксиса на Beancount.",
    description:
      "Query error for PRINT FROM with a filter this query engine cannot apply; {printFrom}, {select} and {print} are BQL left untranslated",
  },
  "bql.errors.clearScope": {
    message:
      "Тази машина за заявки пренебрегва {clear}: салдата на приходите и разходите ще останат както са, без ред с печалбата. Премахнете {clear} и вижте печалбата за периода с {earnings}.",
    description:
      "Query error for FROM … CLEAR, which this query engine ignores; {clear} and {earnings} are BQL left untranslated",
  },
  "bql.errors.atValue": {
    message:
      "Тази машина за заявки не може да приложи {atValue}: {statement} ще върне количества, а не пазарни стойности. Използвайте вместо това {replacement}.",
    description:
      "Query error for BALANCES or JOURNAL … AT value; {atValue}, {statement} (BALANCES or JOURNAL) and {replacement} are BQL left untranslated",
  },
  "bql.errors.mixedComparison": {
    message:
      "Тази машина за заявки не може да сравнява стойности от различни типове, например дата с текст: ще отговори тихо „невярно“. Сравнявайте стойности от един и същи тип, например {date} за дата или само {number} за число.",
    description:
      "Query error for comparing values of different types; {date} and {number} are BQL examples left untranslated",
  },
  "bql.errors.quotedColumn": {
    message:
      "Двойните кавички превръщат {quoted} тук в текст, а не в колоната {column}. Напишете името на колоната без кавички: {column}.",
    description:
      "Query error for a column name written in double quotes; {quoted} is the quoted spelling from the query and {column} the bare column name",
  },
  "bql.errors.starAlias": {
    message:
      "{starAlias} не се поддържа тук: всички колони ще се върнат под това едно име. Използвайте {star} без псевдоним или изброете нужните колони.",
    description:
      "Query error for an alias on SELECT *; {starAlias} and {star} are BQL left untranslated",
  },
  "bql.errors.compositeComparison": {
    message:
      "Тази машина за заявки не може да сравнява множества, позиции, инвентари, суми, метаданни или записи с = или !=: винаги ще отговаря „невярно“. Сравнявайте прости стойности, например дължини, числа или имена.",
    description:
      "Query error for comparing composite values with = or !=; = and != are BQL operators left untranslated",
  },
  "bql.errors.inventoryGroupBy": {
    message:
      "{groupBy} не може да използва тук инвентар или множество като ключ. Изброете всяка стойност по веднъж с {distinct} или групирайте по проста колона като {column}.",
    description:
      "Query error for grouping by an inventory or set; {groupBy}, {distinct} and {column} are BQL left untranslated",
  },
  "bql.errors.orderByLookups": {
    message:
      "Тази заявка е твърде голяма за сортиране: {orderBy} има твърде много ключове за толкова избрани колони. Сортирайте по по-малко ключове или изберете по-малко колони.",
    description:
      "Query error when ORDER BY has too many keys for the selected columns; {orderBy} is BQL left untranslated",
  },
  "bql.errors.selectColumns": {
    message:
      "Тази заявка иска твърде много колони: всяка {star} се брои за всички колони, които замества. Изброете нужните колони или пишете по една {star} на {select}.",
    description:
      "Query error when a query selects too many columns; {star} and {select} are BQL left untranslated",
  },
  "bql.errors.rowWork": {
    message:
      "Тази заявка извършва твърде много работа за всеки ред от този леджър. Съкратете списъците {in}, текстовете и изразите, изберете по-малко колони или я разделете на няколко заявки.",
    description:
      "Query error when a query is too large for the ledger it runs on; {in} is BQL left untranslated",
  },
  "bql.errors.callBytes": {
    message:
      "{name}() може да създаде твърде дълъг текст на всеки ред. Съкратете текста, който обработва, влагайте по-малко текстови функции или създайте текста извън заявката.",
    description:
      "Query error when a string function could build a string over the size limit; {name} is the BQL function name from the query",
  },
  "page.bql.query": {
    message: "Заявка",
    description: "Sidebar navigation label for the BQL query page",
  },
  "page.bql.queryResult": {
    message: "Резултат от заявка",
    description: "Label for a query result section header",
  },
  "page.bql.largeResultHint": {
    message:
      "Тук са достъпни само видимите редове. Файлът CSV съдържа всички редове (общо: {count}).",
    description:
      "Screen-reader note on a result too long to render every row; {count} is the total row count",
  },
  "page.bql.unknownResultType": {
    message: "Неизвестен тип резултат",
    description: "Message when query result type is not recognized",
  },
  "page.bql.noDataReturnedFromQuery": {
    message: "Заявката не върна данни",
    description: "Message when a query returns no data",
  },
};

export default bgBql;
