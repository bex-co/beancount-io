export interface TranslationEntry {
  message: string;
  description: string;
}

const ukBql: Record<string, TranslationEntry> = {
  "bql.queryEditorLabel": {
    message: "Запит BQL",
    description: "Accessible name of the field for writing a BQL query",
  },
  "bql.executeQuery": {
    message: "Виконати запит",
    description: "Button text to execute query",
  },
  "bql.executing": {
    message: "Виконання...",
    description: "Button text when query is executing",
  },
  "bql.queryShortcutHint": {
    message:
      "Натисніть Cmd+Enter (Mac) або Ctrl+Enter (Windows/Linux) для виконання запиту",
    description: "Hint text for query keyboard shortcut",
  },
  "bql.queryTooLongForAddress": {
    message:
      "Цей запит задовгий для адреси сторінки, тож закладка чи посилання на цю сторінку не міститиме його. Його збережено в історії запитів.",
    description:
      "Note below the query editor after running a query too long for the page address; Query History is the section heading below",
  },
  "bql.queryHistory": {
    message: "Історія запитів",
    description: "Section title for query history",
  },
  "bql.downloadCSV": {
    message: "Завантажити CSV",
    description: "Button text to download query results as CSV",
  },
  "bql.noQueryHistory": {
    message: "Запити ще не виконувалися. Введіть запит вище, щоб почати.",
    description: "Empty state message when no queries have been executed",
  },
  "bql.deleteQuery": {
    message: "Видалити запит",
    description: "Button text to delete a query from history",
  },
  "bql.rowCount": {
    message: "Рядків: {count}",
    description: "Row count for large query results",
  },
  "bql.textResultStatus": {
    message: "Запит повернув текст.",
    description: "Screen reader announcement when a BQL query returns text",
  },
  "bql.emptyResultStatus": {
    message: "Запит не повернув результатів.",
    description:
      "Screen reader announcement when a BQL query returns no result",
  },
  "bql.errors.storedQueryNotFound": {
    message: "Збережений запит «{name}» не знайдено.",
    description: "The stored query requested by its {name} does not exist",
  },
  "bql.errors.storedQueryNames": {
    message: "Виберіть один зі збережених запитів за назвою. {names}",
    description:
      "The run command needs a query name; {names} lists the available names",
  },
  "bql.errors.noStoredQueries": {
    message: "У цій книзі немає збережених запитів.",
    description: "The ledger contains no stored queries to run",
  },
  "bql.errors.storedQueryOneName": {
    message:
      "Укажіть назву одного збереженого запиту. Назви з пробілами візьміть у лапки.",
    description: "The run command takes a single name, which can be quoted",
  },
  "bql.errors.storedQueryMalformedName": {
    message:
      "Перевірте лапки та зворотні скісні риски в назві збереженого запиту.",
    description:
      "The name in a run command has an unclosed quote or incomplete escape",
  },
  "bql.errors.storedQuerySyntax": {
    message:
      "Збережений запит містить синтаксичну помилку. Перевірте його код BQL у файлі книги.",
    description: "The BQL body of the selected stored query cannot be parsed",
  },
  "bql.errors.unknownColumn": {
    message:
      "Невідомий стовпець «{column}». Перевірте його написання за списком стовпців, які може вибрати цей запит.",
    description:
      "Query error naming a column the query referenced that does not exist; {column} is the identifier from the query",
  },
  "bql.errors.syntaxError": {
    message:
      "Синтаксична помилка біля «{token}» на символі {position}. Перевірте запит із цього місця.",
    description:
      "Query error for a BQL parse failure; {token} is the unexpected token and {position} its 1-based character position in the query",
  },
  "bql.errors.costColumn": {
    message:
      "Стовпець {column} недоступний. Щоб отримати собівартість проведення зі знаком, використовуйте {replacement}.",
    description:
      "{column} is a BQL column and {replacement} is its supported replacement",
  },
  "bql.errors.syntaxErrorOnLine": {
    message:
      "Синтаксична помилка біля «{token}» у рядку {line}, символ {position}. Перевірте запит із цього місця.",
    description:
      "BQL parse failure in a multiline query. {token} is the unexpected token, {line} is its 1-based line, and {position} is its 1-based character on that line",
  },
  "bql.errors.dateLiteral": {
    message: "Введіть дійсну дату у форматі РРРР-ММ-ДД, наприклад {example}.",
    description: "{example} is a valid ISO date literal",
  },
  "bql.errors.decimalPrecision": {
    message:
      "Це десяткове число має забагато значущих цифр. Використайте менше цифр або розділіть обчислення.",
    description: "A decimal literal exceeds the engine's precision",
  },
  "bql.errors.integerOverflow": {
    message:
      "Результат виходить за межі числового діапазону. Використайте менші числа або розділіть обчислення.",
    description: "An integer calculation exceeds the engine's numeric range",
  },
  "bql.errors.joinstrArity": {
    message: "Використайте {replacement} з одним аргументом.",
    description: "{replacement} is the supported BQL call to join a set",
  },
  "bql.errors.valueTarget": {
    message:
      "Передайте у {fn} валюту, визначену в цій книзі. Точно відтворіть регістр літер.",
    description: "{fn} is the BQL currency conversion function",
  },
  "bql.errors.orderByOrdinal": {
    message: "Число в {orderBy} має вказувати на стовпець зі списку {select}.",
    description: "{orderBy} and {select} are BQL keywords",
  },
  "bql.errors.windowFunction": {
    message:
      "Пропустіть {from}, щоб застосувати віконну функцію до проведень. Якщо потрібна іменована таблиця або підзапит, вилучіть віконну функцію.",
    description: "{from} is the BQL keyword introducing the source rows",
  },
  "bql.errors.operatorChain": {
    message: "Розділіть довгий вираз. Для списку порівнянь використайте {in}.",
    description: "{in} shows BQL syntax for matching a list",
  },
  "bql.errors.unaryChain": {
    message: "Зменште кількість унарних операторів, що стоять поспіль.",
    description: "An expression contains too many consecutive unary operators",
  },
  "bql.errors.operatorTotal": {
    message: "У запиті забагато операторів. Розділіть його на менші запити.",
    description: "A query exceeds the total operator limit",
  },
  "bql.errors.queryBytes": {
    message:
      "Розмір запиту перевищує обмеження. Розділіть його на менші запити.",
    description: "A query exceeds the allowed text size",
  },
  "bql.errors.unclosedQuote": {
    message:
      "Додайте закривальні лапки {quote} для лапок у позиції {position}.",
    description:
      "{quote} is the missing closing delimiter and {position} is the position of the opening delimiter",
  },
  "bql.errors.typographicQuote": {
    message:
      "Замініть типографські лапки {quote} у позиції {position} на прямі лапки {apostrophe} або {doubleQuote}.",
    description:
      "{quote} is the unsupported delimiter, {position} is its character position, and {apostrophe} and {doubleQuote} are straight quotes",
  },
  "bql.errors.unclosedQuoteOnLine": {
    message:
      "Додайте закривальні лапки {quote} для лапок у рядку {line}, символ {position}.",
    description:
      "{quote} is the missing closing delimiter. {line} and {position} locate the opening delimiter in a multiline query",
  },
  "bql.errors.typographicQuoteOnLine": {
    message:
      "Замініть типографські лапки {quote} у рядку {line}, символ {position} на прямі лапки {apostrophe} або {doubleQuote}.",
    description:
      "{quote} is the typographic delimiter. {line} and {position} locate it in a multiline query. {apostrophe} and {doubleQuote} are the straight alternatives",
  },
  "bql.errors.invalidRegex": {
    message:
      "Шаблон після ~ не є допустимим регулярним виразом. Перевірте дужки й екранування.",
    description:
      "Query error when the pattern after ~ is not a valid regular expression",
  },
  "bql.errors.dateArithmetic": {
    message:
      "Цей рушій запитів не вміє додавати чи віднімати дні за допомогою + або -. Використовуйте {dateAdd}, щоб зсунути дату, і {dateDiff}, щоб порахувати дні між двома датами.",
    description:
      "Query error for date arithmetic with + or -; {dateAdd} and {dateDiff} are BQL functions left untranslated",
  },
  "bql.errors.stringConcat": {
    message:
      "Цей рушій запитів не вміє з’єднувати текст за допомогою +. Об’єднайте значення поза запитом.",
    description:
      "Query error for joining text with +, which this query engine does not support",
  },
  "bql.errors.idColumn": {
    message:
      "Стовпець «{column}» тут працює лише як ключ {groupBy} або всередині {count}. Використовуйте {groupBy} {column}, щоб отримати один рядок на транзакцію.",
    description:
      "Query error for the id column, which this query engine supports only as a GROUP BY key or inside count(); {column} is the column name, {groupBy} and {count} are BQL keywords left untranslated",
  },
  "bql.errors.ungroupedColumn": {
    message:
      "Стовпець «{column}» має бути в {groupBy} або всередині агрегатної функції, наприклад {sum} чи {first}.",
    description:
      "Query error for a column that is neither in GROUP BY nor aggregated; {column} is the identifier, {groupBy}, {sum} and {first} are BQL keywords left untranslated",
  },
  "bql.errors.unknownFunction": {
    message: "Функції BQL з назвою «{name}» немає. Перевірте написання.",
    description:
      "Query error naming a BQL function that does not exist; {name} is the function name from the query",
  },
  "bql.errors.unknownTable": {
    message:
      "Таблиці з назвою «{table}» немає. Системні таблиці починаються з #, наприклад {accounts} або {prices}.",
    description:
      "Query error naming a table that does not exist; {table} is the name from the query, {accounts} and {prices} are example system table names left untranslated",
  },
  "bql.errors.argumentCount_one": {
    message: "{name}() приймає {count} аргумент, а не {got}.",
    description:
      "Query error for a function called with the wrong number of arguments; {name} is the function, {count} the number it takes and {got} the number the query gave",
  },
  "bql.errors.argumentCount_few": {
    message: "{name}() приймає {count} аргументи, а не {got}.",
    description:
      "Query error for a function called with the wrong number of arguments; {name} is the function, {count} the number it takes and {got} the number the query gave",
  },
  "bql.errors.argumentCount_many": {
    message: "{name}() приймає {count} аргументів, а не {got}.",
    description:
      "Query error for a function called with the wrong number of arguments; {name} is the function, {count} the number it takes and {got} the number the query gave",
  },
  "bql.errors.argumentCount_other": {
    message: "{name}() приймає {count} аргументу, а не {got}.",
    description:
      "Query error for a function called with the wrong number of arguments; {name} is the function, {count} the number it takes and {got} the number the query gave",
  },
  "bql.errors.typeError": {
    message:
      "Значення має невідповідний тип для цього порівняння або функції. Перевірте, що повертає стовпець або функція.",
    description:
      "Query error when a value has the wrong type for a comparison or function",
  },
  "bql.errors.nullFunctionArgument": {
    message:
      "Ця функція повертає помилку для значень {nullValue}. Спочатку відфільтруйте їх, наприклад за допомогою {where}, або застосуйте функцію після агрегування.",
    description:
      "Query error for a function that rejects NULL; {nullValue} is NULL and {where} is a BQL filter, both left untranslated",
  },
  "bql.errors.negateInventory": {
    message:
      "Щоб змінити знак позицій, підсумуйте кількості з протилежним знаком за допомогою {units}. Для чисел використовуйте {numbers} і групуйте за валютою.",
    description:
      "Query error when negating an inventory; {units} and {numbers} are BQL expressions left untranslated",
  },
  "bql.errors.filterPositionCurrency": {
    message:
      "Ця функція фільтрує сукупність позицій. Спочатку підсумуйте позиції за допомогою {inventory}.",
    description:
      "Query error when filtering a single position by currency; {inventory} is a BQL expression left untranslated",
  },
  "bql.errors.balancesWindowLots": {
    message:
      "Продаж у цьому періоді використовує лот, придбаний до його початку. Щоб підсумувати проводки за цей період, замініть {balances} на {postings} і залиште той самий фільтр.",
    description:
      "Query error when a balance report sells a lot opened before its date window; {balances} and {postings} are BQL statements left untranslated",
  },
  "bql.errors.printFrom": {
    message:
      "Цей рушій запитів не вміє фільтрувати за допомогою {printFrom}. Використовуйте {select} для відфільтрованих рядків або просто {print} для всієї книги в синтаксисі Beancount.",
    description:
      "Query error for PRINT FROM with a filter this query engine cannot apply; {printFrom}, {select} and {print} are BQL left untranslated",
  },
  "bql.errors.clearScope": {
    message:
      "Цей рушій запитів ігнорує {clear}: залишки доходів і витрат залишаться як є, а рядка з прибутком не буде. Приберіть {clear} і перегляньте прибуток за період за допомогою {earnings}.",
    description:
      "Query error for FROM … CLEAR, which this query engine ignores; {clear} and {earnings} are BQL left untranslated",
  },
  "bql.errors.atValue": {
    message:
      "Цей рушій запитів не вміє застосовувати {atValue}: {statement} поверне кількість одиниць, а не ринкову вартість. Використовуйте натомість {replacement}.",
    description:
      "Query error for BALANCES or JOURNAL … AT value; {atValue}, {statement} (BALANCES or JOURNAL) and {replacement} are BQL left untranslated",
  },
  "bql.errors.mixedComparison": {
    message:
      "Цей рушій запитів не вміє порівнювати значення різних типів, наприклад дату з текстом: він мовчки відповість «хибно». Порівнюйте значення одного типу, наприклад {date} для дати або просто {number} для числа.",
    description:
      "Query error for comparing values of different types; {date} and {number} are BQL examples left untranslated",
  },
  "bql.errors.quotedColumn": {
    message:
      "Подвійні лапки роблять {quoted} тут текстом, а не стовпцем {column}. Напишіть назву стовпця без лапок: {column}.",
    description:
      "Query error for a column name written in double quotes; {quoted} is the quoted spelling from the query and {column} the bare column name",
  },
  "bql.errors.starAlias": {
    message:
      "{starAlias} тут не підтримується: усі стовпці повернуться під однією цією назвою. Використовуйте {star} без псевдоніма або перелічіть потрібні стовпці.",
    description:
      "Query error for an alias on SELECT *; {starAlias} and {star} are BQL left untranslated",
  },
  "bql.errors.compositeComparison": {
    message:
      "Цей рушій запитів не вміє порівнювати множини, позиції, інвентарі, суми, метадані чи записи за допомогою = або !=: він завжди відповість «хибно». Порівнюйте прості значення, наприклад довжини, числа чи назви.",
    description:
      "Query error for comparing composite values with = or !=; = and != are BQL operators left untranslated",
  },
  "bql.errors.inventoryGroupBy": {
    message:
      "{groupBy} не може використовувати тут інвентар або множину як ключ. Перелічіть кожне значення один раз за допомогою {distinct} або групуйте за простим стовпцем, наприклад {column}.",
    description:
      "Query error for grouping by an inventory or set; {groupBy}, {distinct} and {column} are BQL left untranslated",
  },
  "bql.errors.orderByLookups": {
    message:
      "Цей запит завеликий для сортування: у {orderBy} забагато ключів для такої кількості вибраних стовпців. Сортуйте за меншою кількістю ключів або виберіть менше стовпців.",
    description:
      "Query error when ORDER BY has too many keys for the selected columns; {orderBy} is BQL left untranslated",
  },
  "bql.errors.selectColumns": {
    message:
      "Цей запит просить забагато стовпців: кожна {star} рахується як усі стовпці, які вона позначає. Перелічіть потрібні стовпці або пишіть одну {star} на кожен {select}.",
    description:
      "Query error when a query selects too many columns; {star} and {select} are BQL left untranslated",
  },
  "bql.errors.rowWork": {
    message:
      "Цей запит виконує забагато роботи для кожного рядка цієї книги. Скоротіть списки {in}, тексти й вирази, виберіть менше стовпців або розбийте його на кілька запитів.",
    description:
      "Query error when a query is too large for the ledger it runs on; {in} is BQL left untranslated",
  },
  "bql.errors.callBytes": {
    message:
      "{name}() може створити задовгий текст у кожному рядку. Скоротіть текст, який вона обробляє, вкладайте менше текстових функцій або створіть текст поза запитом.",
    description:
      "Query error when a string function could build a string over the size limit; {name} is the BQL function name from the query",
  },
  "page.bql.query": {
    message: "Запит",
    description: "Sidebar navigation label for the BQL query page",
  },
  "page.bql.queryResult": {
    message: "Результат запиту",
    description: "Label for a query result section header",
  },
  "page.bql.largeResultHint": {
    message:
      "Тут доступні лише видимі рядки. Файл CSV містить усі рядки (усього: {count}).",
    description:
      "Screen-reader note on a result too long to render every row; {count} is the total row count",
  },
  "page.bql.unknownResultType": {
    message: "Невідомий тип результату",
    description: "Message when query result type is not recognized",
  },
  "page.bql.noDataReturnedFromQuery": {
    message: "Запит не повернув даних",
    description: "Message when a query returns no data",
  },
};

export default ukBql;
