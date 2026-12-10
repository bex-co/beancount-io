export interface TranslationEntry {
  message: string;
  description: string;
}

const deBql: Record<string, TranslationEntry> = {
  "bql.queryEditorLabel": {
    message: "BQL-Abfrage",
    description: "Accessible name of the field for writing a BQL query",
  },
  "bql.executeQuery": {
    message: "Abfrage ausführen",
    description: "Button text to execute query",
  },
  "bql.executing": {
    message: "Wird ausgeführt...",
    description: "Button text when query is executing",
  },
  "bql.queryShortcutHint": {
    message:
      "Drücken Sie Cmd+Enter (Mac) oder Strg+Enter (Windows/Linux), um die Abfrage auszuführen",
    description: "Hint text for query keyboard shortcut",
  },
  "bql.queryTooLongForAddress": {
    message:
      "Diese Abfrage ist zu lang für die Seitenadresse, daher enthalten Lesezeichen und Links zu dieser Seite sie nicht. Im Abfrageverlauf ist sie gespeichert.",
    description:
      "Note below the query editor after running a query too long for the page address; Query History is the section heading below",
  },
  "bql.queryHistory": {
    message: "Abfrageverlauf",
    description: "Section title for query history",
  },
  "bql.downloadCSV": {
    message: "CSV herunterladen",
    description: "Button text to download query results as CSV",
  },
  "bql.noQueryHistory": {
    message:
      "Noch keine Abfragen ausgeführt. Geben Sie oben eine Abfrage ein, um zu beginnen.",
    description: "Empty state message when no queries have been executed",
  },
  "bql.deleteQuery": {
    message: "Abfrage löschen",
    description: "Button text to delete a query from history",
  },
  "bql.rowCount": {
    message: "Zeilen: {count}",
    description: "Row count for large query results",
  },
  "bql.textResultStatus": {
    message: "Die Abfrage hat Text zurückgegeben.",
    description: "Screen reader announcement when a BQL query returns text",
  },
  "bql.emptyResultStatus": {
    message: "Die Abfrage hat kein Ergebnis geliefert.",
    description:
      "Screen reader announcement when a BQL query returns no result",
  },
  "bql.errors.storedQueryNotFound": {
    message: "Die gespeicherte Abfrage „{name}“ wurde nicht gefunden.",
    description: "The stored query requested by its {name} does not exist",
  },
  "bql.errors.storedQueryNames": {
    message:
      "Wählen Sie eine gespeicherte Abfrage anhand ihres Namens aus. {names}",
    description:
      "The run command needs a query name; {names} lists the available names",
  },
  "bql.errors.noStoredQueries": {
    message: "Dieses Hauptbuch enthält keine gespeicherten Abfragen.",
    description: "The ledger contains no stored queries to run",
  },
  "bql.errors.storedQueryOneName": {
    message:
      "Geben Sie genau einen Abfragenamen an. Setzen Sie Namen mit Leerzeichen in Anführungszeichen.",
    description: "The run command takes a single name, which can be quoted",
  },
  "bql.errors.storedQueryMalformedName": {
    message:
      "Prüfen Sie die Anführungszeichen und umgekehrten Schrägstriche im Namen der gespeicherten Abfrage.",
    description:
      "The name in a run command has an unclosed quote or incomplete escape",
  },
  "bql.errors.storedQuerySyntax": {
    message:
      "Die gespeicherte Abfrage enthält einen Syntaxfehler. Prüfen Sie ihren BQL-Code in der Hauptbuchdatei.",
    description: "The BQL body of the selected stored query cannot be parsed",
  },
  "bql.errors.unknownColumn": {
    message:
      "Unbekannte Spalte „{column}“. Prüfen Sie die Schreibweise anhand der Spalten, die diese Abfrage auswählen kann.",
    description:
      "Query error naming a column the query referenced that does not exist; {column} is the identifier from the query",
  },
  "bql.errors.syntaxError": {
    message:
      "Syntaxfehler bei „{token}“ an Zeichen {position}. Prüfen Sie die Abfrage ab dieser Stelle.",
    description:
      "Query error for a BQL parse failure; {token} is the unexpected token and {position} its 1-based character position in the query",
  },
  "bql.errors.costColumn": {
    message:
      "Die Spalte {column} ist nicht verfügbar. Verwenden Sie {replacement} für die Kosten des Buchungspostens mit Vorzeichen.",
    description:
      "{column} is a BQL column and {replacement} is its supported replacement",
  },
  "bql.errors.syntaxErrorOnLine": {
    message:
      "Syntaxfehler bei „{token}“ in Zeile {line}, Zeichen {position}. Prüfen Sie die Abfrage ab dieser Stelle.",
    description:
      "BQL parse failure in a multiline query. {token} is the unexpected token, {line} is its 1-based line, and {position} is its 1-based character on that line",
  },
  "bql.errors.dateLiteral": {
    message:
      "Geben Sie ein gültiges Datum im Format JJJJ-MM-TT ein, zum Beispiel {example}.",
    description: "{example} is a valid ISO date literal",
  },
  "bql.errors.decimalPrecision": {
    message:
      "Diese Dezimalzahl hat zu viele signifikante Stellen. Verwenden Sie weniger Stellen oder teilen Sie die Berechnung auf.",
    description: "A decimal literal exceeds the engine's precision",
  },
  "bql.errors.integerOverflow": {
    message:
      "Diese Berechnung überschreitet den Zahlenbereich. Verwenden Sie kleinere Zahlen oder teilen Sie die Berechnung auf.",
    description: "An integer calculation exceeds the engine's numeric range",
  },
  "bql.errors.joinstrArity": {
    message: "Verwenden Sie {replacement} mit einem Argument.",
    description: "{replacement} is the supported BQL call to join a set",
  },
  "bql.errors.valueTarget": {
    message:
      "Geben Sie für {fn} eine im Journal definierte Währung an. Achten Sie auf die genaue Groß- und Kleinschreibung.",
    description: "{fn} is the BQL currency conversion function",
  },
  "bql.errors.orderByOrdinal": {
    message:
      "Die Zahl in {orderBy} muss auf eine Spalte in der {select}-Liste verweisen.",
    description: "{orderBy} and {select} are BQL keywords",
  },
  "bql.errors.windowFunction": {
    message:
      "Lassen Sie {from} weg, um die Fensterfunktion auf Buchungsposten anzuwenden. Wenn Sie eine benannte Tabelle oder Unterabfrage benötigen, entfernen Sie die Fensterfunktion.",
    description: "{from} is the BQL keyword introducing the source rows",
  },
  "bql.errors.operatorChain": {
    message:
      "Teilen Sie den langen Ausdruck auf. Verwenden Sie {in} für eine Liste von Vergleichen.",
    description: "{in} shows BQL syntax for matching a list",
  },
  "bql.errors.unaryChain": {
    message: "Verwenden Sie weniger aufeinanderfolgende unäre Operatoren.",
    description: "An expression contains too many consecutive unary operators",
  },
  "bql.errors.operatorTotal": {
    message:
      "Diese Abfrage verwendet zu viele Operatoren. Teilen Sie sie in kleinere Abfragen auf.",
    description: "A query exceeds the total operator limit",
  },
  "bql.errors.queryBytes": {
    message:
      "Diese Abfrage überschreitet das Größenlimit. Teilen Sie sie in kleinere Abfragen auf.",
    description: "A query exceeds the allowed text size",
  },
  "bql.errors.unclosedQuote": {
    message:
      "Fügen Sie das schließende Zeichen {quote} für das Anführungszeichen an Position {position} hinzu.",
    description:
      "{quote} is the missing closing delimiter and {position} is the position of the opening delimiter",
  },
  "bql.errors.typographicQuote": {
    message:
      "Ersetzen Sie das typografische Anführungszeichen {quote} an Position {position} durch ein gerades {apostrophe} oder {doubleQuote}.",
    description:
      "{quote} is the unsupported delimiter, {position} is its character position, and {apostrophe} and {doubleQuote} are straight quotes",
  },
  "bql.errors.unclosedQuoteOnLine": {
    message:
      "Fügen Sie das schließende Zeichen {quote} für das Anführungszeichen in Zeile {line}, Zeichen {position} hinzu.",
    description:
      "{quote} is the missing closing delimiter. {line} and {position} locate the opening delimiter in a multiline query",
  },
  "bql.errors.typographicQuoteOnLine": {
    message:
      "Ersetzen Sie das typografische Anführungszeichen {quote} in Zeile {line}, Zeichen {position} durch ein gerades {apostrophe} oder {doubleQuote}.",
    description:
      "{quote} is the typographic delimiter. {line} and {position} locate it in a multiline query. {apostrophe} and {doubleQuote} are the straight alternatives",
  },
  "bql.errors.invalidRegex": {
    message:
      "Das Muster nach ~ ist kein gültiger regulärer Ausdruck. Prüfen Sie Klammern und Escape-Zeichen.",
    description:
      "Query error when the pattern after ~ is not a valid regular expression",
  },
  "bql.errors.dateArithmetic": {
    message:
      "Diese Abfrage-Engine kann mit + oder - keine Tage addieren oder subtrahieren. Verwenden Sie {dateAdd}, um ein Datum zu verschieben, und {dateDiff}, um die Tage zwischen zwei Daten zu zählen.",
    description:
      "Query error for date arithmetic with + or -; {dateAdd} and {dateDiff} are BQL functions left untranslated",
  },
  "bql.errors.stringConcat": {
    message:
      "Diese Abfrage-Engine kann Text nicht mit + verbinden. Kombinieren Sie die Werte außerhalb der Abfrage.",
    description:
      "Query error for joining text with +, which this query engine does not support",
  },
  "bql.errors.idColumn": {
    message:
      "Die Spalte „{column}“ funktioniert hier nur als {groupBy}-Schlüssel oder innerhalb von {count}. Verwenden Sie {groupBy} {column} für eine Zeile pro Transaktion.",
    description:
      "Query error for the id column, which this query engine supports only as a GROUP BY key or inside count(); {column} is the column name, {groupBy} and {count} are BQL keywords left untranslated",
  },
  "bql.errors.ungroupedColumn": {
    message:
      "„{column}“ muss in {groupBy} stehen oder in einer Aggregatfunktion wie {sum} oder {first}.",
    description:
      "Query error for a column that is neither in GROUP BY nor aggregated; {column} is the identifier, {groupBy}, {sum} and {first} are BQL keywords left untranslated",
  },
  "bql.errors.unknownFunction": {
    message:
      "Es gibt keine BQL-Funktion namens „{name}“. Prüfen Sie die Schreibweise.",
    description:
      "Query error naming a BQL function that does not exist; {name} is the function name from the query",
  },
  "bql.errors.unknownTable": {
    message:
      "Es gibt keine Tabelle namens „{table}“. Systemtabellen beginnen mit #, etwa {accounts} oder {prices}.",
    description:
      "Query error naming a table that does not exist; {table} is the name from the query, {accounts} and {prices} are example system table names left untranslated",
  },
  "bql.errors.argumentCount_one": {
    message: "{name}() erwartet {count} Argument, nicht {got}.",
    description:
      "Query error for a function called with the wrong number of arguments; {name} is the function, {count} the number it takes and {got} the number the query gave",
  },
  "bql.errors.argumentCount_other": {
    message: "{name}() erwartet {count} Argumente, nicht {got}.",
    description:
      "Query error for a function called with the wrong number of arguments; {name} is the function, {count} the number it takes and {got} the number the query gave",
  },
  "bql.errors.typeError": {
    message:
      "Ein Wert hat den falschen Typ für diesen Vergleich oder diese Funktion. Prüfen Sie, was die Spalte oder Funktion zurückgibt.",
    description:
      "Query error when a value has the wrong type for a comparison or function",
  },
  "bql.errors.nullFunctionArgument": {
    message:
      "Diese Funktion schlägt bei {nullValue}-Werten fehl. Filtern Sie diese zuerst heraus, zum Beispiel mit {where}, oder wenden Sie die Funktion nach dem Aggregieren an.",
    description:
      "Query error for a function that rejects NULL; {nullValue} is NULL and {where} is a BQL filter, both left untranslated",
  },
  "bql.errors.negateInventory": {
    message:
      "Um das Vorzeichen der Positionen umzukehren, summieren Sie die negierten Einheiten mit {units}. Für Zahlen verwenden Sie {numbers} und gruppieren nach Währung.",
    description:
      "Query error when negating an inventory; {units} and {numbers} are BQL expressions left untranslated",
  },
  "bql.errors.filterPositionCurrency": {
    message:
      "Diese Funktion filtert einen Bestand. Summieren Sie die Positionen zuerst mit {inventory}.",
    description:
      "Query error when filtering a single position by currency; {inventory} is a BQL expression left untranslated",
  },
  "bql.errors.balancesWindowLots": {
    message:
      "Ein Verkauf in diesem Zeitraum greift auf ein Los zurück, das davor gekauft wurde. Um die Buchungszeilen des Zeitraums zu summieren, ersetzen Sie {balances} durch {postings} und behalten Sie denselben Filter bei.",
    description:
      "Query error when a balance report sells a lot opened before its date window; {balances} and {postings} are BQL statements left untranslated",
  },
  "bql.errors.printFrom": {
    message:
      "Diese Abfrage-Engine kann nicht mit {printFrom} filtern. Verwenden Sie {select} für gefilterte Zeilen oder ein einfaches {print} für das ganze Hauptbuch in Beancount-Syntax.",
    description:
      "Query error for PRINT FROM with a filter this query engine cannot apply; {printFrom}, {select} and {print} are BQL left untranslated",
  },
  "bql.errors.clearScope": {
    message:
      "Diese Abfrage-Engine ignoriert {clear}: Die Salden der Erträge und Aufwendungen blieben unverändert, und es gäbe keine Zeile für den Gewinn. Entfernen Sie {clear} und lesen Sie den Gewinn des Zeitraums mit {earnings} ab.",
    description:
      "Query error for FROM … CLEAR, which this query engine ignores; {clear} and {earnings} are BQL left untranslated",
  },
  "bql.errors.atValue": {
    message:
      "Diese Abfrage-Engine kann {atValue} nicht anwenden: {statement} würde Einheiten statt Marktwerten liefern. Verwenden Sie stattdessen {replacement}.",
    description:
      "Query error for BALANCES or JOURNAL … AT value; {atValue}, {statement} (BALANCES or JOURNAL) and {replacement} are BQL left untranslated",
  },
  "bql.errors.mixedComparison": {
    message:
      "Diese Abfrage-Engine kann keine Werte unterschiedlichen Typs vergleichen, etwa ein Datum mit Text: Die Antwort wäre stillschweigend „falsch“. Vergleichen Sie Werte desselben Typs, etwa {date} für ein Datum oder eine bloße {number} für eine Zahl.",
    description:
      "Query error for comparing values of different types; {date} and {number} are BQL examples left untranslated",
  },
  "bql.errors.quotedColumn": {
    message:
      "Doppelte Anführungszeichen machen {quoted} hier zu Text statt zur Spalte {column}. Schreiben Sie den Spaltennamen ohne Anführungszeichen: {column}.",
    description:
      "Query error for a column name written in double quotes; {quoted} is the quoted spelling from the query and {column} the bare column name",
  },
  "bql.errors.starAlias": {
    message:
      "{starAlias} wird hier nicht unterstützt: Alle Spalten kämen unter diesem einen Namen zurück. Verwenden Sie {star} ohne Alias oder nennen Sie die benötigten Spalten.",
    description:
      "Query error for an alias on SELECT *; {starAlias} and {star} are BQL left untranslated",
  },
  "bql.errors.compositeComparison": {
    message:
      "Diese Abfrage-Engine kann Mengen, Positionen, Inventare, Beträge, Metadaten oder Einträge nicht mit = oder != vergleichen: Die Antwort wäre immer „falsch“. Vergleichen Sie stattdessen einfache Werte wie Längen, Zahlen oder Namen.",
    description:
      "Query error for comparing composite values with = or !=; = and != are BQL operators left untranslated",
  },
  "bql.errors.inventoryGroupBy": {
    message:
      "{groupBy} kann hier kein Inventar und keine Menge als Schlüssel verwenden. Listen Sie jeden Wert einmal mit {distinct} auf oder gruppieren Sie nach einer einfachen Spalte wie {column}.",
    description:
      "Query error for grouping by an inventory or set; {groupBy}, {distinct} and {column} are BQL left untranslated",
  },
  "bql.errors.orderByLookups": {
    message:
      "Diese Abfrage ist zu groß zum Sortieren: {orderBy} hat zu viele Schlüssel für so viele ausgewählte Spalten. Sortieren Sie nach weniger Schlüsseln oder wählen Sie weniger Spalten aus.",
    description:
      "Query error when ORDER BY has too many keys for the selected columns; {orderBy} is BQL left untranslated",
  },
  "bql.errors.selectColumns": {
    message:
      "Diese Abfrage verlangt zu viele Spalten: Jedes {star} zählt als alle Spalten, für die es steht. Nennen Sie die benötigten Spalten oder schreiben Sie ein {star} pro {select}.",
    description:
      "Query error when a query selects too many columns; {star} and {select} are BQL left untranslated",
  },
  "bql.errors.rowWork": {
    message:
      "Diese Abfrage erfordert zu viel Arbeit für jede Zeile dieses Hauptbuchs. Kürzen Sie ihre {in}-Listen, Texte und Ausdrücke, wählen Sie weniger Spalten aus oder teilen Sie sie auf mehrere Abfragen auf.",
    description:
      "Query error when a query is too large for the ledger it runs on; {in} is BQL left untranslated",
  },
  "bql.errors.callBytes": {
    message:
      "{name}() könnte in jeder Zeile eine zu lange Zeichenkette erzeugen. Kürzen Sie den verarbeiteten Text, verschachteln Sie weniger Textfunktionen oder erzeugen Sie die Zeichenkette außerhalb der Abfrage.",
    description:
      "Query error when a string function could build a string over the size limit; {name} is the BQL function name from the query",
  },
  "page.bql.query": {
    message: "Abfrage",
    description: "Sidebar navigation label for the BQL query page",
  },
  "page.bql.queryResult": {
    message: "Abfrageergebnis",
    description: "Label for a query result section header",
  },
  "page.bql.largeResultHint": {
    message:
      "Hier sind nur die sichtbaren Zeilen verfügbar. Die CSV-Datei enthält alle Zeilen (insgesamt: {count}).",
    description:
      "Screen-reader note on a result too long to render every row; {count} is the total row count",
  },
  "page.bql.unknownResultType": {
    message: "Unbekannter Ergebnistyp",
    description: "Message when query result type is not recognized",
  },
  "page.bql.noDataReturnedFromQuery": {
    message: "Keine Daten von der Abfrage zurückgegeben",
    description: "Message when a query returns no data",
  },
};

export default deBql;
