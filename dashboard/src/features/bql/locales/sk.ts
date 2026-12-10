export interface TranslationEntry {
  message: string;
  description: string;
}

const skBql: Record<string, TranslationEntry> = {
  "bql.queryEditorLabel": {
    message: "Dotaz BQL",
    description: "Accessible name of the field for writing a BQL query",
  },
  "bql.executeQuery": {
    message: "Vykonať dotaz",
    description: "Button text to execute query",
  },
  "bql.executing": {
    message: "Vykonáva sa...",
    description: "Button text when query is executing",
  },
  "bql.queryShortcutHint": {
    message:
      "Stlačte Cmd+Enter (Mac) alebo Ctrl+Enter (Windows/Linux) pre vykonanie dotazu",
    description: "Hint text for query keyboard shortcut",
  },
  "bql.queryTooLongForAddress": {
    message:
      "Tento dotaz je príliš dlhý na adresu stránky, takže ho záložka ani odkaz na túto stránku nebude obsahovať. Je uložený v histórii dotazov.",
    description:
      "Note below the query editor after running a query too long for the page address; Query History is the section heading below",
  },
  "bql.queryHistory": {
    message: "História dotazov",
    description: "Section title for query history",
  },
  "bql.downloadCSV": {
    message: "Stiahnuť CSV",
    description: "Button text to download query results as CSV",
  },
  "bql.noQueryHistory": {
    message:
      "Zatiaľ neboli vykonané žiadne dotazy. Zadajte dotaz vyššie, aby ste mohli začať.",
    description: "Empty state message when no queries have been executed",
  },
  "bql.deleteQuery": {
    message: "Odstrániť dotaz",
    description: "Button text to delete a query from history",
  },
  "bql.rowCount": {
    message: "Riadky: {count}",
    description: "Row count for large query results",
  },
  "bql.textResultStatus": {
    message: "Dotaz vrátil text.",
    description: "Screen reader announcement when a BQL query returns text",
  },
  "bql.emptyResultStatus": {
    message: "Dotaz nevrátil žiadny výsledok.",
    description:
      "Screen reader announcement when a BQL query returns no result",
  },
  "bql.errors.storedQueryNotFound": {
    message: "Uložený dopyt „{name}“ sa nenašiel.",
    description: "The stored query requested by its {name} does not exist",
  },
  "bql.errors.storedQueryNames": {
    message: "Vyberte jeden z uložených dopytov podľa názvu. {names}",
    description:
      "The run command needs a query name; {names} lists the available names",
  },
  "bql.errors.noStoredQueries": {
    message: "Táto účtovná kniha neobsahuje žiadne uložené dopyty.",
    description: "The ledger contains no stored queries to run",
  },
  "bql.errors.storedQueryOneName": {
    message:
      "Zadajte názov jedného uloženého dopytu. Názvy s medzerami vložte do úvodzoviek.",
    description: "The run command takes a single name, which can be quoted",
  },
  "bql.errors.storedQueryMalformedName": {
    message: "Skontrolujte úvodzovky a spätné lomky v názve uloženého dopytu.",
    description:
      "The name in a run command has an unclosed quote or incomplete escape",
  },
  "bql.errors.storedQuerySyntax": {
    message:
      "Uložený dopyt obsahuje syntaktickú chybu. Skontrolujte jeho kód BQL v súbore účtovnej knihy.",
    description: "The BQL body of the selected stored query cannot be parsed",
  },
  "bql.errors.unknownColumn": {
    message:
      "Neznámy stĺpec „{column}“. Skontrolujte jeho pravopis podľa stĺpcov, ktoré môže tento dotaz vybrať.",
    description:
      "Query error naming a column the query referenced that does not exist; {column} is the identifier from the query",
  },
  "bql.errors.syntaxError": {
    message:
      "Syntaktická chyba pri „{token}“ na znaku {position}. Skontrolujte dopyt od tohto miesta.",
    description:
      "Query error for a BQL parse failure; {token} is the unexpected token and {position} its 1-based character position in the query",
  },
  "bql.errors.costColumn": {
    message:
      "Stĺpec {column} nie je dostupný. Na získanie nákladov položky so znamienkom použite {replacement}.",
    description:
      "{column} is a BQL column and {replacement} is its supported replacement",
  },
  "bql.errors.syntaxErrorOnLine": {
    message:
      "Syntaktická chyba pri „{token}“ na riadku {line}, znak {position}. Skontrolujte dopyt od tohto miesta.",
    description:
      "BQL parse failure in a multiline query. {token} is the unexpected token, {line} is its 1-based line, and {position} is its 1-based character on that line",
  },
  "bql.errors.dateLiteral": {
    message: "Zadajte platný dátum vo formáte RRRR-MM-DD, napríklad {example}.",
    description: "{example} is a valid ISO date literal",
  },
  "bql.errors.decimalPrecision": {
    message:
      "Toto desatinné číslo má príliš veľa platných číslic. Použite menej číslic alebo rozdeľte výpočet.",
    description: "A decimal literal exceeds the engine's precision",
  },
  "bql.errors.integerOverflow": {
    message:
      "Výpočet prekračuje číselný rozsah. Použite menšie čísla alebo rozdeľte výpočet.",
    description: "An integer calculation exceeds the engine's numeric range",
  },
  "bql.errors.joinstrArity": {
    message: "Použite {replacement} s jedným argumentom.",
    description: "{replacement} is the supported BQL call to join a set",
  },
  "bql.errors.valueTarget": {
    message:
      "Funkcii {fn} zadajte menu definovanú v tejto účtovnej knihe. Dodržte presnú veľkosť písmen.",
    description: "{fn} is the BQL currency conversion function",
  },
  "bql.errors.orderByOrdinal": {
    message: "Číslo v {orderBy} musí odkazovať na stĺpec v zozname {select}.",
    description: "{orderBy} and {select} are BQL keywords",
  },
  "bql.errors.windowFunction": {
    message:
      "Vynechajte {from}, aby sa oknová funkcia použila na účtovné položky. Ak potrebujete pomenovanú tabuľku alebo poddotaz, odstráňte oknovú funkciu.",
    description: "{from} is the BQL keyword introducing the source rows",
  },
  "bql.errors.operatorChain": {
    message: "Rozdeľte dlhý výraz. Pri zozname porovnaní použite {in}.",
    description: "{in} shows BQL syntax for matching a list",
  },
  "bql.errors.unaryChain": {
    message: "Použite menej po sebe idúcich unárnych operátorov.",
    description: "An expression contains too many consecutive unary operators",
  },
  "bql.errors.operatorTotal": {
    message:
      "Dotaz obsahuje príliš veľa operátorov. Rozdeľte ho na menšie dotazy.",
    description: "A query exceeds the total operator limit",
  },
  "bql.errors.queryBytes": {
    message: "Dotaz prekračuje povolenú veľkosť. Rozdeľte ho na menšie dotazy.",
    description: "A query exceeds the allowed text size",
  },
  "bql.errors.unclosedQuote": {
    message:
      "Pridajte zatváraciu úvodzovku {quote}, ktorá patrí k úvodzovke na pozícii {position}.",
    description:
      "{quote} is the missing closing delimiter and {position} is the position of the opening delimiter",
  },
  "bql.errors.typographicQuote": {
    message:
      "Typografickú úvodzovku {quote} na pozícii {position} nahraďte rovnou úvodzovkou {apostrophe} alebo {doubleQuote}.",
    description:
      "{quote} is the unsupported delimiter, {position} is its character position, and {apostrophe} and {doubleQuote} are straight quotes",
  },
  "bql.errors.unclosedQuoteOnLine": {
    message:
      "Pridajte zatváraciu úvodzovku {quote}, ktorá patrí k úvodzovke na riadku {line}, znak {position}.",
    description:
      "{quote} is the missing closing delimiter. {line} and {position} locate the opening delimiter in a multiline query",
  },
  "bql.errors.typographicQuoteOnLine": {
    message:
      "Typografickú úvodzovku {quote} na riadku {line}, znak {position} nahraďte rovnou úvodzovkou {apostrophe} alebo {doubleQuote}.",
    description:
      "{quote} is the typographic delimiter. {line} and {position} locate it in a multiline query. {apostrophe} and {doubleQuote} are the straight alternatives",
  },
  "bql.errors.invalidRegex": {
    message:
      "Vzor za ~ nie je platný regulárny výraz. Skontrolujte zátvorky a únikové znaky.",
    description:
      "Query error when the pattern after ~ is not a valid regular expression",
  },
  "bql.errors.dateArithmetic": {
    message:
      "Tento dotazovací nástroj nedokáže pripočítať ani odpočítať dni pomocou + alebo -. Na posun dátumu použite {dateAdd} a na spočítanie dní medzi dvoma dátumami {dateDiff}.",
    description:
      "Query error for date arithmetic with + or -; {dateAdd} and {dateDiff} are BQL functions left untranslated",
  },
  "bql.errors.stringConcat": {
    message:
      "Tento dotazovací nástroj nedokáže spájať text pomocou +. Hodnoty skombinujte mimo dotazu.",
    description:
      "Query error for joining text with +, which this query engine does not support",
  },
  "bql.errors.idColumn": {
    message:
      "Stĺpec „{column}“ tu funguje len ako kľúč {groupBy} alebo vnútri {count}. Ak chcete jeden riadok na transakciu, použite {groupBy} {column}.",
    description:
      "Query error for the id column, which this query engine supports only as a GROUP BY key or inside count(); {column} is the column name, {groupBy} and {count} are BQL keywords left untranslated",
  },
  "bql.errors.ungroupedColumn": {
    message:
      "Stĺpec „{column}“ musí byť v {groupBy} alebo v agregačnej funkcii, napríklad {sum} alebo {first}.",
    description:
      "Query error for a column that is neither in GROUP BY nor aggregated; {column} is the identifier, {groupBy}, {sum} and {first} are BQL keywords left untranslated",
  },
  "bql.errors.unknownFunction": {
    message: "Funkcia BQL s názvom „{name}“ neexistuje. Skontrolujte pravopis.",
    description:
      "Query error naming a BQL function that does not exist; {name} is the function name from the query",
  },
  "bql.errors.unknownTable": {
    message:
      "Tabuľka s názvom „{table}“ neexistuje. Systémové tabuľky sa začínajú znakom #, napríklad {accounts} alebo {prices}.",
    description:
      "Query error naming a table that does not exist; {table} is the name from the query, {accounts} and {prices} are example system table names left untranslated",
  },
  "bql.errors.argumentCount_one": {
    message: "{name}() prijíma {count} argument, nie {got}.",
    description:
      "Query error for a function called with the wrong number of arguments; {name} is the function, {count} the number it takes and {got} the number the query gave",
  },
  "bql.errors.argumentCount_few": {
    message: "{name}() prijíma {count} argumenty, nie {got}.",
    description:
      "Query error for a function called with the wrong number of arguments; {name} is the function, {count} the number it takes and {got} the number the query gave",
  },
  "bql.errors.argumentCount_many": {
    message: "{name}() prijíma {count} argumentu, nie {got}.",
    description:
      "Query error for a function called with the wrong number of arguments; {name} is the function, {count} the number it takes and {got} the number the query gave",
  },
  "bql.errors.argumentCount_other": {
    message: "{name}() prijíma {count} argumentov, nie {got}.",
    description:
      "Query error for a function called with the wrong number of arguments; {name} is the function, {count} the number it takes and {got} the number the query gave",
  },
  "bql.errors.typeError": {
    message:
      "Hodnota má nesprávny typ pre toto porovnanie alebo funkciu. Skontrolujte, čo stĺpec alebo funkcia vracia.",
    description:
      "Query error when a value has the wrong type for a comparison or function",
  },
  "bql.errors.nullFunctionArgument": {
    message:
      "Táto funkcia zlyhá pri hodnotách {nullValue}. Najprv ich odfiltrujte, napríklad pomocou {where}, alebo funkciu použite až po agregácii.",
    description:
      "Query error for a function that rejects NULL; {nullValue} is NULL and {where} is a BQL filter, both left untranslated",
  },
  "bql.errors.negateInventory": {
    message:
      "Ak chcete obrátiť znamienko pozícií, sčítajte jednotky s opačným znamienkom pomocou {units}. Pri číslach použite {numbers} a zoskupte ich podľa meny.",
    description:
      "Query error when negating an inventory; {units} and {numbers} are BQL expressions left untranslated",
  },
  "bql.errors.filterPositionCurrency": {
    message:
      "Táto funkcia filtruje súbor pozícií. Najprv pozície sčítajte pomocou {inventory}.",
    description:
      "Query error when filtering a single position by currency; {inventory} is a BQL expression left untranslated",
  },
  "bql.errors.balancesWindowLots": {
    message:
      "Pri predaji v tomto období sa používa lot kúpený pred jeho začiatkom. Ak chcete sčítať účtovné riadky za dané obdobie, nahraďte {balances} výrazom {postings} a ponechajte rovnaký filter.",
    description:
      "Query error when a balance report sells a lot opened before its date window; {balances} and {postings} are BQL statements left untranslated",
  },
  "bql.errors.printFrom": {
    message:
      "Tento dotazovací nástroj nedokáže filtrovať pomocou {printFrom}. Na filtrované riadky použite {select}, na celú účtovnú knihu v syntaxi Beancount samotné {print}.",
    description:
      "Query error for PRINT FROM with a filter this query engine cannot apply; {printFrom}, {select} and {print} are BQL left untranslated",
  },
  "bql.errors.clearScope": {
    message:
      "Tento dotazovací nástroj ignoruje {clear}: zostatky výnosov a nákladov by zostali tak, ako sú, bez riadka so ziskom. Odstráňte {clear} a zisk za obdobie zistite pomocou {earnings}.",
    description:
      "Query error for FROM … CLEAR, which this query engine ignores; {clear} and {earnings} are BQL left untranslated",
  },
  "bql.errors.atValue": {
    message:
      "Tento dotazovací nástroj nedokáže použiť {atValue}: {statement} by vrátil počty jednotiek, nie trhové hodnoty. Namiesto toho použite {replacement}.",
    description:
      "Query error for BALANCES or JOURNAL … AT value; {atValue}, {statement} (BALANCES or JOURNAL) and {replacement} are BQL left untranslated",
  },
  "bql.errors.mixedComparison": {
    message:
      "Tento dotazovací nástroj nedokáže porovnávať hodnoty rôznych typov, napríklad dátum s textom: potichu by odpovedal „nepravda“. Porovnávajte hodnoty rovnakého typu, napríklad {date} pre dátum alebo samotné {number} pre číslo.",
    description:
      "Query error for comparing values of different types; {date} and {number} are BQL examples left untranslated",
  },
  "bql.errors.quotedColumn": {
    message:
      "Dvojité úvodzovky tu z {quoted} robia text, nie stĺpec {column}. Napíšte názov stĺpca bez úvodzoviek: {column}.",
    description:
      "Query error for a column name written in double quotes; {quoted} is the quoted spelling from the query and {column} the bare column name",
  },
  "bql.errors.starAlias": {
    message:
      "{starAlias} sa tu nepodporuje: všetky stĺpce by sa vrátili pod týmto jediným názvom. Použite {star} bez aliasu alebo uveďte stĺpce, ktoré potrebujete.",
    description:
      "Query error for an alias on SELECT *; {starAlias} and {star} are BQL left untranslated",
  },
  "bql.errors.compositeComparison": {
    message:
      "Tento dotazovací nástroj nedokáže porovnávať množiny, pozície, inventáre, sumy, metadáta ani záznamy pomocou = alebo !=: vždy by odpovedal „nepravda“. Porovnávajte radšej jednoduché hodnoty, napríklad dĺžky, čísla alebo názvy.",
    description:
      "Query error for comparing composite values with = or !=; = and != are BQL operators left untranslated",
  },
  "bql.errors.inventoryGroupBy": {
    message:
      "{groupBy} tu nemôže použiť inventár ani množinu ako kľúč. Vypíšte každú hodnotu raz pomocou {distinct} alebo zoskupte podľa jednoduchého stĺpca, napríklad {column}.",
    description:
      "Query error for grouping by an inventory or set; {groupBy}, {distinct} and {column} are BQL left untranslated",
  },
  "bql.errors.orderByLookups": {
    message:
      "Tento dotaz je príliš veľký na zoradenie: {orderBy} má príliš veľa kľúčov na toľko vybraných stĺpcov. Zoraďte podľa menšieho počtu kľúčov alebo vyberte menej stĺpcov.",
    description:
      "Query error when ORDER BY has too many keys for the selected columns; {orderBy} is BQL left untranslated",
  },
  "bql.errors.selectColumns": {
    message:
      "Tento dotaz žiada príliš veľa stĺpcov: každá {star} sa počíta ako všetky stĺpce, ktoré zastupuje. Uveďte stĺpce, ktoré potrebujete, alebo napíšte jednu {star} na každý {select}.",
    description:
      "Query error when a query selects too many columns; {star} and {select} are BQL left untranslated",
  },
  "bql.errors.rowWork": {
    message:
      "Tento dotaz robí príliš veľa práce na každom riadku tejto účtovnej knihy. Skráťte jeho zoznamy {in}, texty a výrazy, vyberte menej stĺpcov alebo ho rozdeľte na viac dotazov.",
    description:
      "Query error when a query is too large for the ledger it runs on; {in} is BQL left untranslated",
  },
  "bql.errors.callBytes": {
    message:
      "{name}() by mohla na každom riadku vytvoriť príliš dlhý reťazec. Skráťte text, ktorý spracúva, vnárajte menej textových funkcií alebo reťazec vytvorte mimo dotazu.",
    description:
      "Query error when a string function could build a string over the size limit; {name} is the BQL function name from the query",
  },
  "page.bql.query": {
    message: "Dotaz",
    description: "Sidebar navigation label for the BQL query page",
  },
  "page.bql.queryResult": {
    message: "Výsledok dotazu",
    description: "Label for a query result section header",
  },
  "page.bql.largeResultHint": {
    message:
      "Tu sú dostupné len viditeľné riadky. Súbor CSV obsahuje všetky riadky (spolu: {count}).",
    description:
      "Screen-reader note on a result too long to render every row; {count} is the total row count",
  },
  "page.bql.unknownResultType": {
    message: "Neznámy typ výsledku",
    description: "Message when query result type is not recognized",
  },
  "page.bql.noDataReturnedFromQuery": {
    message: "Dotaz nevrátil žiadne údaje",
    description: "Message when a query returns no data",
  },
};

export default skBql;
