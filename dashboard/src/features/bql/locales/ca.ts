export interface TranslationEntry {
  message: string;
  description: string;
}

const caBql: Record<string, TranslationEntry> = {
  "bql.queryEditorLabel": {
    message: "Consulta BQL",
    description: "Accessible name of the field for writing a BQL query",
  },
  "bql.executeQuery": {
    message: "Executar consulta",
    description: "Button text to execute query",
  },
  "bql.executing": {
    message: "Executant...",
    description: "Button text when query is executing",
  },
  "bql.queryShortcutHint": {
    message:
      "Premeu Cmd+Enter (Mac) o Ctrl+Enter (Windows/Linux) per executar la consulta",
    description: "Hint text for query keyboard shortcut",
  },
  "bql.queryTooLongForAddress": {
    message:
      "Aquesta consulta és massa llarga per a l'adreça de la pàgina, de manera que un marcador o un enllaç a aquesta pàgina no la inclourà. Queda desada a l'historial de consultes.",
    description:
      "Note below the query editor after running a query too long for the page address; Query History is the section heading below",
  },
  "bql.queryHistory": {
    message: "Historial de consultes",
    description: "Section title for query history",
  },
  "bql.downloadCSV": {
    message: "Descarregar CSV",
    description: "Button text to download query results as CSV",
  },
  "bql.noQueryHistory": {
    message:
      "Encara no s'han executat consultes. Introduïu una consulta a dalt per començar.",
    description: "Empty state message when no queries have been executed",
  },
  "bql.deleteQuery": {
    message: "Eliminar consulta",
    description: "Button text to delete a query from history",
  },
  "bql.rowCount": {
    message: "Files: {count}",
    description: "Row count for large query results",
  },
  "bql.textResultStatus": {
    message: "La consulta ha retornat text.",
    description: "Screen reader announcement when a BQL query returns text",
  },
  "bql.emptyResultStatus": {
    message: "La consulta no ha retornat cap resultat.",
    description:
      "Screen reader announcement when a BQL query returns no result",
  },
  "bql.errors.storedQueryNotFound": {
    message: "No s’ha trobat la consulta desada «{name}».",
    description: "The stored query requested by its {name} does not exist",
  },
  "bql.errors.storedQueryNames": {
    message: "Trieu una de les consultes desades pel nom. {names}",
    description:
      "The run command needs a query name; {names} lists the available names",
  },
  "bql.errors.noStoredQueries": {
    message: "Aquest llibre comptable no té consultes desades.",
    description: "The ledger contains no stored queries to run",
  },
  "bql.errors.storedQueryOneName": {
    message:
      "Indiqueu un sol nom de consulta desada. Poseu entre cometes els noms que continguin espais.",
    description: "The run command takes a single name, which can be quoted",
  },
  "bql.errors.storedQueryMalformedName": {
    message:
      "Comproveu les cometes i les barres inverses al nom de la consulta desada.",
    description:
      "The name in a run command has an unclosed quote or incomplete escape",
  },
  "bql.errors.storedQuerySyntax": {
    message:
      "La consulta desada conté un error de sintaxi. Reviseu el seu BQL al fitxer del llibre comptable.",
    description: "The BQL body of the selected stored query cannot be parsed",
  },
  "bql.errors.unknownColumn": {
    message:
      "Columna desconeguda «{column}». Comproveu-ne l’ortografia amb les columnes que aquesta consulta pot seleccionar.",
    description:
      "Query error naming a column the query referenced that does not exist; {column} is the identifier from the query",
  },
  "bql.errors.syntaxError": {
    message:
      "Error de sintaxi a prop de «{token}» al caràcter {position}. Reviseu la consulta a partir d’aquest punt.",
    description:
      "Query error for a BQL parse failure; {token} is the unexpected token and {position} its 1-based character position in the query",
  },
  "bql.errors.costColumn": {
    message:
      "La columna {column} no està disponible. Feu servir {replacement} per obtenir el cost amb signe de l’apunt.",
    description:
      "{column} is a BQL column and {replacement} is its supported replacement",
  },
  "bql.errors.syntaxErrorOnLine": {
    message:
      "Error de sintaxi a prop de «{token}» a la línia {line}, al caràcter {position}. Reviseu la consulta a partir d’aquest punt.",
    description:
      "BQL parse failure in a multiline query. {token} is the unexpected token, {line} is its 1-based line, and {position} is its 1-based character on that line",
  },
  "bql.errors.dateLiteral": {
    message:
      "Introduïu una data vàlida en format AAAA-MM-DD, com ara {example}.",
    description: "{example} is a valid ISO date literal",
  },
  "bql.errors.decimalPrecision": {
    message:
      "Aquest decimal té massa xifres significatives. Feu-ne servir menys o dividiu el càlcul.",
    description: "A decimal literal exceeds the engine's precision",
  },
  "bql.errors.integerOverflow": {
    message:
      "Aquest càlcul supera l’interval numèric. Feu servir nombres més petits o dividiu el càlcul.",
    description: "An integer calculation exceeds the engine's numeric range",
  },
  "bql.errors.joinstrArity": {
    message: "Feu servir {replacement} amb un sol argument.",
    description: "{replacement} is the supported BQL call to join a set",
  },
  "bql.errors.valueTarget": {
    message:
      "Indiqueu a {fn} una moneda definida en aquest llibre i respecteu exactament les majúscules i minúscules.",
    description: "{fn} is the BQL currency conversion function",
  },
  "bql.errors.orderByOrdinal": {
    message:
      "El nombre a {orderBy} ha de fer referència a una columna de la llista de {select}.",
    description: "{orderBy} and {select} are BQL keywords",
  },
  "bql.errors.windowFunction": {
    message:
      "Ometeu {from} perquè la funció de finestra s’apliqui als apunts. Si necessiteu una taula amb nom o una subconsulta, suprimiu la funció de finestra.",
    description: "{from} is the BQL keyword introducing the source rows",
  },
  "bql.errors.operatorChain": {
    message:
      "Dividiu l’expressió llarga. Per a una llista de comparacions, feu servir {in}.",
    description: "{in} shows BQL syntax for matching a list",
  },
  "bql.errors.unaryChain": {
    message: "Feu servir menys operadors unaris consecutius.",
    description: "An expression contains too many consecutive unary operators",
  },
  "bql.errors.operatorTotal": {
    message:
      "Aquesta consulta conté massa operadors. Dividiu-la en consultes més petites.",
    description: "A query exceeds the total operator limit",
  },
  "bql.errors.queryBytes": {
    message:
      "Aquesta consulta supera el límit de mida. Dividiu-la en consultes més petites.",
    description: "A query exceeds the allowed text size",
  },
  "bql.errors.unclosedQuote": {
    message:
      "Afegiu la cometa de tancament {quote} que correspon a la del caràcter {position}.",
    description:
      "{quote} is the missing closing delimiter and {position} is the position of the opening delimiter",
  },
  "bql.errors.typographicQuote": {
    message:
      "Substituïu la cometa tipogràfica {quote} del caràcter {position} per una cometa recta {apostrophe} o {doubleQuote}.",
    description:
      "{quote} is the unsupported delimiter, {position} is its character position, and {apostrophe} and {doubleQuote} are straight quotes",
  },
  "bql.errors.unclosedQuoteOnLine": {
    message:
      "Afegiu la cometa de tancament {quote} que correspon a la de la línia {line}, caràcter {position}.",
    description:
      "{quote} is the missing closing delimiter. {line} and {position} locate the opening delimiter in a multiline query",
  },
  "bql.errors.typographicQuoteOnLine": {
    message:
      "Substituïu la cometa tipogràfica {quote} de la línia {line}, caràcter {position} per una cometa recta {apostrophe} o {doubleQuote}.",
    description:
      "{quote} is the typographic delimiter. {line} and {position} locate it in a multiline query. {apostrophe} and {doubleQuote} are the straight alternatives",
  },
  "bql.errors.invalidRegex": {
    message:
      "El patró després de ~ no és una expressió regular vàlida. Comproveu-ne els claudàtors i les seqüències d’escapament.",
    description:
      "Query error when the pattern after ~ is not a valid regular expression",
  },
  "bql.errors.dateArithmetic": {
    message:
      "Aquest motor de consultes no pot sumar ni restar dies amb + o -. Feu servir {dateAdd} per desplaçar una data i {dateDiff} per comptar els dies entre dues dates.",
    description:
      "Query error for date arithmetic with + or -; {dateAdd} and {dateDiff} are BQL functions left untranslated",
  },
  "bql.errors.stringConcat": {
    message:
      "Aquest motor de consultes no pot unir text amb +. Combineu els valors fora de la consulta.",
    description:
      "Query error for joining text with +, which this query engine does not support",
  },
  "bql.errors.idColumn": {
    message:
      "La columna «{column}» aquí només funciona com a clau de {groupBy} o dins de {count}. Feu servir {groupBy} {column} per obtenir una fila per transacció.",
    description:
      "Query error for the id column, which this query engine supports only as a GROUP BY key or inside count(); {column} is the column name, {groupBy} and {count} are BQL keywords left untranslated",
  },
  "bql.errors.ungroupedColumn": {
    message:
      "«{column}» ha de figurar a {groupBy} o dins d’una funció d’agregació com {sum} o {first}.",
    description:
      "Query error for a column that is neither in GROUP BY nor aggregated; {column} is the identifier, {groupBy}, {sum} and {first} are BQL keywords left untranslated",
  },
  "bql.errors.unknownFunction": {
    message:
      "No hi ha cap funció BQL anomenada «{name}». Comproveu-ne l’ortografia.",
    description:
      "Query error naming a BQL function that does not exist; {name} is the function name from the query",
  },
  "bql.errors.unknownTable": {
    message:
      "No hi ha cap taula anomenada «{table}». Les taules del sistema comencen amb #, com ara {accounts} o {prices}.",
    description:
      "Query error naming a table that does not exist; {table} is the name from the query, {accounts} and {prices} are example system table names left untranslated",
  },
  "bql.errors.argumentCount_one": {
    message: "{name}() admet {count} argument, no {got}.",
    description:
      "Query error for a function called with the wrong number of arguments; {name} is the function, {count} the number it takes and {got} the number the query gave",
  },
  "bql.errors.argumentCount_many": {
    message: "{name}() admet {count} arguments, no {got}.",
    description:
      "Query error for a function called with the wrong number of arguments; {name} is the function, {count} the number it takes and {got} the number the query gave",
  },
  "bql.errors.argumentCount_other": {
    message: "{name}() admet {count} arguments, no {got}.",
    description:
      "Query error for a function called with the wrong number of arguments; {name} is the function, {count} the number it takes and {got} the number the query gave",
  },
  "bql.errors.typeError": {
    message:
      "Un valor té un tipus incorrecte per a aquesta comparació o funció. Comproveu què retorna la columna o la funció.",
    description:
      "Query error when a value has the wrong type for a comparison or function",
  },
  "bql.errors.nullFunctionArgument": {
    message:
      "Aquesta funció falla amb valors {nullValue}. Excloeu-los abans, per exemple amb {where}, o apliqueu la funció després d'agregar les dades.",
    description:
      "Query error for a function that rejects NULL; {nullValue} is NULL and {where} is a BQL filter, both left untranslated",
  },
  "bql.errors.negateInventory": {
    message:
      "Per canviar el signe de les posicions, sumeu les unitats amb el signe invertit mitjançant {units}. Per canviar el signe dels nombres, feu servir {numbers} i agrupeu-los per moneda.",
    description:
      "Query error when negating an inventory; {units} and {numbers} are BQL expressions left untranslated",
  },
  "bql.errors.filterPositionCurrency": {
    message:
      "Aquesta funció filtra un inventari. Sumeu primer les posicions amb {inventory}.",
    description:
      "Query error when filtering a single position by currency; {inventory} is a BQL expression left untranslated",
  },
  "bql.errors.balancesWindowLots": {
    message:
      "Una venda dins d'aquest període fa servir un lot comprat abans. Per sumar els apunts del període, substituïu {balances} per {postings} i mantingueu el mateix filtre.",
    description:
      "Query error when a balance report sells a lot opened before its date window; {balances} and {postings} are BQL statements left untranslated",
  },
  "bql.errors.printFrom": {
    message:
      "Aquest motor de consultes no pot filtrar amb {printFrom}. Feu servir {select} per obtenir files filtrades, o {print} sol per al llibre complet en sintaxi de Beancount.",
    description:
      "Query error for PRINT FROM with a filter this query engine cannot apply; {printFrom}, {select} and {print} are BQL left untranslated",
  },
  "bql.errors.clearScope": {
    message:
      "Aquest motor de consultes ignora {clear}: els saldos d’ingressos i despeses quedarien igual, sense cap fila de guanys. Traieu {clear} i consulteu els guanys del període amb {earnings}.",
    description:
      "Query error for FROM … CLEAR, which this query engine ignores; {clear} and {earnings} are BQL left untranslated",
  },
  "bql.errors.atValue": {
    message:
      "Aquest motor de consultes no pot aplicar {atValue}: {statement} retornaria unitats, no valors de mercat. Feu servir {replacement} en lloc seu.",
    description:
      "Query error for BALANCES or JOURNAL … AT value; {atValue}, {statement} (BALANCES or JOURNAL) and {replacement} are BQL left untranslated",
  },
  "bql.errors.mixedComparison": {
    message:
      "Aquest motor de consultes no pot comparar valors de tipus diferents, com una data amb un text: respondria fals sense avisar. Compareu valors del mateix tipus, com {date} per a una data o un {number} sense cometes per a un nombre.",
    description:
      "Query error for comparing values of different types; {date} and {number} are BQL examples left untranslated",
  },
  "bql.errors.quotedColumn": {
    message:
      "Les cometes dobles fan que {quoted} sigui text aquí, no la columna {column}. Escriviu el nom de la columna sense cometes: {column}.",
    description:
      "Query error for a column name written in double quotes; {quoted} is the quoted spelling from the query and {column} the bare column name",
  },
  "bql.errors.starAlias": {
    message:
      "{starAlias} no s’admet aquí: totes les columnes tornarien amb aquest únic nom. Feu servir {star} sense àlies o indiqueu les columnes que necessiteu.",
    description:
      "Query error for an alias on SELECT *; {starAlias} and {star} are BQL left untranslated",
  },
  "bql.errors.compositeComparison": {
    message:
      "Aquest motor de consultes no pot comparar conjunts, posicions, inventaris, imports, metadades ni entrades amb = o !=: sempre respondria fals. Compareu valors simples, com longituds, nombres o noms.",
    description:
      "Query error for comparing composite values with = or !=; = and != are BQL operators left untranslated",
  },
  "bql.errors.inventoryGroupBy": {
    message:
      "{groupBy} no pot fer servir aquí un inventari ni un conjunt com a clau. Llisteu cadascun una sola vegada amb {distinct} o agrupeu per una columna simple com {column}.",
    description:
      "Query error for grouping by an inventory or set; {groupBy}, {distinct} and {column} are BQL left untranslated",
  },
  "bql.errors.orderByLookups": {
    message:
      "Aquesta consulta és massa gran per ordenar-la: {orderBy} té massa claus per a tantes columnes seleccionades. Ordeneu per menys claus o seleccioneu menys columnes.",
    description:
      "Query error when ORDER BY has too many keys for the selected columns; {orderBy} is BQL left untranslated",
  },
  "bql.errors.selectColumns": {
    message:
      "Aquesta consulta demana massa columnes: cada {star} compta com totes les columnes que representa. Indiqueu les columnes que necessiteu o escriviu un sol {star} per {select}.",
    description:
      "Query error when a query selects too many columns; {star} and {select} are BQL left untranslated",
  },
  "bql.errors.rowWork": {
    message:
      "Aquesta consulta fa massa feina a cada fila d’aquest llibre. Escurceu-ne les llistes {in}, els textos i les expressions, seleccioneu menys columnes o dividiu-la en diverses consultes.",
    description:
      "Query error when a query is too large for the ledger it runs on; {in} is BQL left untranslated",
  },
  "bql.errors.callBytes": {
    message:
      "{name}() podria crear una cadena massa llarga a cada fila. Escurceu el text amb què treballa, niueu menys funcions de text o creeu la cadena fora de la consulta.",
    description:
      "Query error when a string function could build a string over the size limit; {name} is the BQL function name from the query",
  },
  "page.bql.query": {
    message: "Consulta",
    description: "Sidebar navigation label for the BQL query page",
  },
  "page.bql.queryResult": {
    message: "Resultat de la consulta",
    description: "Label for a query result section header",
  },
  "page.bql.largeResultHint": {
    message:
      "Aquí només hi ha disponibles les files visibles. El fitxer CSV conté totes les files (total: {count}).",
    description:
      "Screen-reader note on a result too long to render every row; {count} is the total row count",
  },
  "page.bql.unknownResultType": {
    message: "Tipus de resultat desconegut",
    description: "Message when query result type is not recognized",
  },
  "page.bql.noDataReturnedFromQuery": {
    message: "La consulta no ha retornat dades",
    description: "Message when a query returns no data",
  },
};

export default caBql;
