export interface TranslationEntry {
  message: string;
  description: string;
}

const nlBql: Record<string, TranslationEntry> = {
  "bql.queryEditorLabel": {
    message: "BQL-query",
    description: "Accessible name of the field for writing a BQL query",
  },
  "bql.executeQuery": {
    message: "Query uitvoeren",
    description: "Button text to execute query",
  },
  "bql.executing": {
    message: "Uitvoeren...",
    description: "Button text when query is executing",
  },
  "bql.queryShortcutHint": {
    message:
      "Druk op Cmd+Enter (Mac) of Ctrl+Enter (Windows/Linux) om de query uit te voeren",
    description: "Hint text for query keyboard shortcut",
  },
  "bql.queryTooLongForAddress": {
    message:
      "Deze query is te lang voor het paginaadres, dus een bladwijzer of link naar deze pagina bevat hem niet. Hij is bewaard in de querygeschiedenis.",
    description:
      "Note below the query editor after running a query too long for the page address; Query History is the section heading below",
  },
  "bql.queryHistory": {
    message: "Query geschiedenis",
    description: "Section title for query history",
  },
  "bql.downloadCSV": {
    message: "CSV downloaden",
    description: "Button text to download query results as CSV",
  },
  "bql.noQueryHistory": {
    message:
      "Nog geen queries uitgevoerd. Voer hierboven een query in om te beginnen.",
    description: "Empty state message when no queries have been executed",
  },
  "bql.deleteQuery": {
    message: "Query verwijderen",
    description: "Button text to delete a query from history",
  },
  "bql.rowCount": {
    message: "Rijen: {count}",
    description: "Row count for large query results",
  },
  "bql.textResultStatus": {
    message: "De query heeft tekst opgeleverd.",
    description: "Screen reader announcement when a BQL query returns text",
  },
  "bql.emptyResultStatus": {
    message: "De query heeft geen resultaat opgeleverd.",
    description:
      "Screen reader announcement when a BQL query returns no result",
  },
  "bql.errors.storedQueryNotFound": {
    message: "De opgeslagen query ‘{name}’ is niet gevonden.",
    description: "The stored query requested by its {name} does not exist",
  },
  "bql.errors.storedQueryNames": {
    message: "Kies een opgeslagen query op naam. {names}",
    description:
      "The run command needs a query name; {names} lists the available names",
  },
  "bql.errors.noStoredQueries": {
    message: "Dit grootboek bevat geen opgeslagen query’s.",
    description: "The ledger contains no stored queries to run",
  },
  "bql.errors.storedQueryOneName": {
    message:
      "Geef één naam van een opgeslagen query op. Zet namen met spaties tussen aanhalingstekens.",
    description: "The run command takes a single name, which can be quoted",
  },
  "bql.errors.storedQueryMalformedName": {
    message:
      "Controleer de aanhalingstekens en backslashes in de naam van de opgeslagen query.",
    description:
      "The name in a run command has an unclosed quote or incomplete escape",
  },
  "bql.errors.storedQuerySyntax": {
    message:
      "De opgeslagen query bevat een syntaxisfout. Bekijk de BQL-code in het grootboekbestand.",
    description: "The BQL body of the selected stored query cannot be parsed",
  },
  "bql.errors.unknownColumn": {
    message:
      "Onbekende kolom ‘{column}’. Controleer de spelling aan de hand van de kolommen die deze query kan selecteren.",
    description:
      "Query error naming a column the query referenced that does not exist; {column} is the identifier from the query",
  },
  "bql.errors.syntaxError": {
    message:
      "Syntaxfout bij “{token}” op teken {position}. Controleer de query vanaf dat punt.",
    description:
      "Query error for a BQL parse failure; {token} is the unexpected token and {position} its 1-based character position in the query",
  },
  "bql.errors.costColumn": {
    message:
      "De kolom {column} is niet beschikbaar. Gebruik {replacement} voor de kosten van de boekingsregel met het juiste teken.",
    description:
      "{column} is a BQL column and {replacement} is its supported replacement",
  },
  "bql.errors.syntaxErrorOnLine": {
    message:
      "Syntaxfout bij “{token}” op regel {line}, teken {position}. Controleer de query vanaf dat punt.",
    description:
      "BQL parse failure in a multiline query. {token} is the unexpected token, {line} is its 1-based line, and {position} is its 1-based character on that line",
  },
  "bql.errors.dateLiteral": {
    message:
      "Voer een geldige datum in als JJJJ-MM-DD, bijvoorbeeld {example}.",
    description: "{example} is a valid ISO date literal",
  },
  "bql.errors.decimalPrecision": {
    message:
      "Dit getal heeft te veel significante cijfers. Gebruik minder cijfers of splits de berekening op.",
    description: "A decimal literal exceeds the engine's precision",
  },
  "bql.errors.integerOverflow": {
    message:
      "Deze berekening valt buiten het getalbereik. Gebruik kleinere getallen of splits de berekening op.",
    description: "An integer calculation exceeds the engine's numeric range",
  },
  "bql.errors.joinstrArity": {
    message: "Gebruik {replacement} met één argument.",
    description: "{replacement} is the supported BQL call to join a set",
  },
  "bql.errors.valueTarget": {
    message:
      "Geef {fn} een valuta die in dit grootboek is gedefinieerd. Neem hoofdletters en kleine letters exact over.",
    description: "{fn} is the BQL currency conversion function",
  },
  "bql.errors.orderByOrdinal": {
    message:
      "Het getal in {orderBy} moet verwijzen naar een kolom in de {select}-lijst.",
    description: "{orderBy} and {select} are BQL keywords",
  },
  "bql.errors.windowFunction": {
    message:
      "Laat {from} weg om de vensterfunctie toe te passen op boekingsregels. Heb je een tabel met naam of een subquery nodig, verwijder dan de vensterfunctie.",
    description: "{from} is the BQL keyword introducing the source rows",
  },
  "bql.errors.operatorChain": {
    message:
      "Splits de lange expressie op. Gebruik {in} voor een lijst met vergelijkingen.",
    description: "{in} shows BQL syntax for matching a list",
  },
  "bql.errors.unaryChain": {
    message: "Gebruik minder opeenvolgende unaire operatoren.",
    description: "An expression contains too many consecutive unary operators",
  },
  "bql.errors.operatorTotal": {
    message:
      "Deze query bevat te veel operatoren. Splits de query op in kleinere query’s.",
    description: "A query exceeds the total operator limit",
  },
  "bql.errors.queryBytes": {
    message:
      "Deze query is langer dan toegestaan. Splits de query op in kleinere query’s.",
    description: "A query exceeds the allowed text size",
  },
  "bql.errors.unclosedQuote": {
    message:
      "Voeg het sluitende teken {quote} toe voor het aanhalingsteken op positie {position}.",
    description:
      "{quote} is the missing closing delimiter and {position} is the position of the opening delimiter",
  },
  "bql.errors.typographicQuote": {
    message:
      "Vervang het gekrulde aanhalingsteken {quote} op positie {position} door een rechte {apostrophe} of {doubleQuote}.",
    description:
      "{quote} is the unsupported delimiter, {position} is its character position, and {apostrophe} and {doubleQuote} are straight quotes",
  },
  "bql.errors.unclosedQuoteOnLine": {
    message:
      "Voeg het sluitende teken {quote} toe voor het aanhalingsteken op regel {line}, teken {position}.",
    description:
      "{quote} is the missing closing delimiter. {line} and {position} locate the opening delimiter in a multiline query",
  },
  "bql.errors.typographicQuoteOnLine": {
    message:
      "Vervang het gekrulde aanhalingsteken {quote} op regel {line}, teken {position} door een rechte {apostrophe} of {doubleQuote}.",
    description:
      "{quote} is the typographic delimiter. {line} and {position} locate it in a multiline query. {apostrophe} and {doubleQuote} are the straight alternatives",
  },
  "bql.errors.invalidRegex": {
    message:
      "Het patroon na ~ is geen geldige reguliere expressie. Controleer de haakjes en escapes.",
    description:
      "Query error when the pattern after ~ is not a valid regular expression",
  },
  "bql.errors.dateArithmetic": {
    message:
      "Deze query-engine kan geen dagen optellen of aftrekken met + of -. Gebruik {dateAdd} om een datum te verschuiven en {dateDiff} om de dagen tussen twee datums te tellen.",
    description:
      "Query error for date arithmetic with + or -; {dateAdd} and {dateDiff} are BQL functions left untranslated",
  },
  "bql.errors.stringConcat": {
    message:
      "Deze query-engine kan geen tekst samenvoegen met +. Combineer de waarden buiten de query.",
    description:
      "Query error for joining text with +, which this query engine does not support",
  },
  "bql.errors.idColumn": {
    message:
      "De kolom ‘{column}’ werkt hier alleen als {groupBy}-sleutel of binnen {count}. Gebruik {groupBy} {column} voor één rij per transactie.",
    description:
      "Query error for the id column, which this query engine supports only as a GROUP BY key or inside count(); {column} is the column name, {groupBy} and {count} are BQL keywords left untranslated",
  },
  "bql.errors.ungroupedColumn": {
    message:
      "‘{column}’ moet in {groupBy} staan of in een aggregatiefunctie zoals {sum} of {first}.",
    description:
      "Query error for a column that is neither in GROUP BY nor aggregated; {column} is the identifier, {groupBy}, {sum} and {first} are BQL keywords left untranslated",
  },
  "bql.errors.unknownFunction": {
    message:
      "Er bestaat geen BQL-functie met de naam ‘{name}’. Controleer de spelling.",
    description:
      "Query error naming a BQL function that does not exist; {name} is the function name from the query",
  },
  "bql.errors.unknownTable": {
    message:
      "Er bestaat geen tabel met de naam ‘{table}’. Systeemtabellen beginnen met #, zoals {accounts} of {prices}.",
    description:
      "Query error naming a table that does not exist; {table} is the name from the query, {accounts} and {prices} are example system table names left untranslated",
  },
  "bql.errors.argumentCount_one": {
    message: "{name}() verwacht {count} argument, niet {got}.",
    description:
      "Query error for a function called with the wrong number of arguments; {name} is the function, {count} the number it takes and {got} the number the query gave",
  },
  "bql.errors.argumentCount_other": {
    message: "{name}() verwacht {count} argumenten, niet {got}.",
    description:
      "Query error for a function called with the wrong number of arguments; {name} is the function, {count} the number it takes and {got} the number the query gave",
  },
  "bql.errors.typeError": {
    message:
      "Een waarde heeft het verkeerde type voor deze vergelijking of functie. Controleer wat de kolom of functie teruggeeft.",
    description:
      "Query error when a value has the wrong type for a comparison or function",
  },
  "bql.errors.nullFunctionArgument": {
    message:
      "Deze functie geeft een fout bij {nullValue}-waarden. Filter ze eerst weg, bijvoorbeeld met {where}, of pas de functie na het aggregeren toe.",
    description:
      "Query error for a function that rejects NULL; {nullValue} is NULL and {where} is a BQL filter, both left untranslated",
  },
  "bql.errors.negateInventory": {
    message:
      "Wil je het teken van posities omkeren, tel dan de eenheden met omgekeerd teken op met {units}. Gebruik {numbers} voor getallen en groepeer op valuta.",
    description:
      "Query error when negating an inventory; {units} and {numbers} are BQL expressions left untranslated",
  },
  "bql.errors.filterPositionCurrency": {
    message:
      "Deze functie filtert een voorraad. Tel de posities eerst op met {inventory}.",
    description:
      "Query error when filtering a single position by currency; {inventory} is a BQL expression left untranslated",
  },
  "bql.errors.balancesWindowLots": {
    message:
      "Bij een verkoop in deze periode wordt een partij gebruikt die vóór de periode is gekocht. Wil je de boekingsregels van deze periode optellen, vervang dan {balances} door {postings} en behoud hetzelfde filter.",
    description:
      "Query error when a balance report sells a lot opened before its date window; {balances} and {postings} are BQL statements left untranslated",
  },
  "bql.errors.printFrom": {
    message:
      "Deze query-engine kan niet filteren met {printFrom}. Gebruik {select} voor gefilterde rijen, of alleen {print} voor het hele grootboek in Beancount-syntaxis.",
    description:
      "Query error for PRINT FROM with a filter this query engine cannot apply; {printFrom}, {select} and {print} are BQL left untranslated",
  },
  "bql.errors.clearScope": {
    message:
      "Deze query-engine negeert {clear}: de saldi van opbrengsten en kosten zouden blijven zoals ze zijn, zonder rij voor het resultaat. Verwijder {clear} en lees het resultaat van de periode af met {earnings}.",
    description:
      "Query error for FROM … CLEAR, which this query engine ignores; {clear} and {earnings} are BQL left untranslated",
  },
  "bql.errors.atValue": {
    message:
      "Deze query-engine kan {atValue} niet toepassen: {statement} zou eenheden teruggeven, geen marktwaarden. Gebruik in plaats daarvan {replacement}.",
    description:
      "Query error for BALANCES or JOURNAL … AT value; {atValue}, {statement} (BALANCES or JOURNAL) and {replacement} are BQL left untranslated",
  },
  "bql.errors.mixedComparison": {
    message:
      "Deze query-engine kan geen waarden van verschillende typen vergelijken, zoals een datum met tekst: het antwoord zou ongemerkt onwaar zijn. Vergelijk waarden van hetzelfde type, zoals {date} voor een datum of een kale {number} voor een getal.",
    description:
      "Query error for comparing values of different types; {date} and {number} are BQL examples left untranslated",
  },
  "bql.errors.quotedColumn": {
    message:
      "Dubbele aanhalingstekens maken van {quoted} hier tekst, niet de kolom {column}. Schrijf de kolomnaam zonder aanhalingstekens: {column}.",
    description:
      "Query error for a column name written in double quotes; {quoted} is the quoted spelling from the query and {column} the bare column name",
  },
  "bql.errors.starAlias": {
    message:
      "{starAlias} wordt hier niet ondersteund: alle kolommen zouden onder die ene naam terugkomen. Gebruik {star} zonder alias, of noem de kolommen die je nodig hebt.",
    description:
      "Query error for an alias on SELECT *; {starAlias} and {star} are BQL left untranslated",
  },
  "bql.errors.compositeComparison": {
    message:
      "Deze query-engine kan verzamelingen, posities, inventarissen, bedragen, metadata of boekingen niet vergelijken met = of !=: het antwoord zou altijd onwaar zijn. Vergelijk in plaats daarvan eenvoudige waarden, zoals lengtes, getallen of namen.",
    description:
      "Query error for comparing composite values with = or !=; = and != are BQL operators left untranslated",
  },
  "bql.errors.inventoryGroupBy": {
    message:
      "{groupBy} kan hier geen inventaris of verzameling als sleutel gebruiken. Toon elke waarde één keer met {distinct}, of groepeer op een eenvoudige kolom zoals {column}.",
    description:
      "Query error for grouping by an inventory or set; {groupBy}, {distinct} and {column} are BQL left untranslated",
  },
  "bql.errors.orderByLookups": {
    message:
      "Deze query is te groot om te sorteren: {orderBy} heeft te veel sleutels voor zoveel geselecteerde kolommen. Sorteer op minder sleutels, of selecteer minder kolommen.",
    description:
      "Query error when ORDER BY has too many keys for the selected columns; {orderBy} is BQL left untranslated",
  },
  "bql.errors.selectColumns": {
    message:
      "Deze query vraagt te veel kolommen: elke {star} telt als alle kolommen waarvoor die staat. Noem de kolommen die je nodig hebt, of schrijf één {star} per {select}.",
    description:
      "Query error when a query selects too many columns; {star} and {select} are BQL left untranslated",
  },
  "bql.errors.rowWork": {
    message:
      "Deze query doet te veel werk per rij van dit grootboek. Maak de {in}-lijsten, teksten en expressies korter, selecteer minder kolommen, of splits de query op in meerdere query’s.",
    description:
      "Query error when a query is too large for the ledger it runs on; {in} is BQL left untranslated",
  },
  "bql.errors.callBytes": {
    message:
      "{name}() zou op elke rij een te lange tekenreeks kunnen maken. Maak de tekst die de functie verwerkt korter, nest minder tekstfuncties, of maak de tekenreeks buiten de query.",
    description:
      "Query error when a string function could build a string over the size limit; {name} is the BQL function name from the query",
  },
  "page.bql.query": {
    message: "Query",
    description: "Sidebar navigation label for the BQL query page",
  },
  "page.bql.queryResult": {
    message: "Query resultaat",
    description: "Label for a query result section header",
  },
  "page.bql.largeResultHint": {
    message:
      "Hier zijn alleen de zichtbare rijen beschikbaar. Het CSV-bestand bevat alle rijen (totaal: {count}).",
    description:
      "Screen-reader note on a result too long to render every row; {count} is the total row count",
  },
  "page.bql.unknownResultType": {
    message: "Onbekend resultaattype",
    description: "Message when query result type is not recognized",
  },
  "page.bql.noDataReturnedFromQuery": {
    message: "Geen gegevens geretourneerd door query",
    description: "Message when a query returns no data",
  },
};

export default nlBql;
