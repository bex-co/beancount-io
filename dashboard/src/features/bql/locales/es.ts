export interface TranslationEntry {
  message: string;
  description: string;
}

const esBql: Record<string, TranslationEntry> = {
  "bql.queryEditorLabel": {
    message: "Consulta BQL",
    description: "Accessible name of the field for writing a BQL query",
  },
  "bql.executeQuery": {
    message: "Ejecutar consulta",
    description: "Button text to execute query",
  },
  "bql.executing": {
    message: "Ejecutando...",
    description: "Button text when query is executing",
  },
  "bql.queryShortcutHint": {
    message:
      "Presiona Cmd+Enter (Mac) o Ctrl+Enter (Windows/Linux) para ejecutar la consulta",
    description: "Hint text for query keyboard shortcut",
  },
  "bql.queryTooLongForAddress": {
    message:
      "Esta consulta es demasiado larga para la dirección de la página, así que un marcador o un enlace a esta página no la incluirá. Está guardada en el historial de consultas.",
    description:
      "Note below the query editor after running a query too long for the page address; Query History is the section heading below",
  },
  "bql.queryHistory": {
    message: "Historial de consultas",
    description: "Section title for query history",
  },
  "bql.downloadCSV": {
    message: "Descargar CSV",
    description: "Button text to download query results as CSV",
  },
  "bql.noQueryHistory": {
    message:
      "Aún no se han ejecutado consultas. Ingresa una consulta arriba para comenzar.",
    description: "Empty state message when no queries have been executed",
  },
  "bql.deleteQuery": {
    message: "Eliminar consulta",
    description: "Button text to delete a query from history",
  },
  "bql.rowCount": {
    message: "Filas: {count}",
    description: "Row count for large query results",
  },
  "bql.textResultStatus": {
    message: "La consulta devolvió texto.",
    description: "Screen reader announcement when a BQL query returns text",
  },
  "bql.emptyResultStatus": {
    message: "La consulta no devolvió resultados.",
    description:
      "Screen reader announcement when a BQL query returns no result",
  },
  "bql.errors.storedQueryNotFound": {
    message: "No se encontró la consulta guardada «{name}».",
    description: "The stored query requested by its {name} does not exist",
  },
  "bql.errors.storedQueryNames": {
    message: "Elige una consulta guardada por su nombre. {names}",
    description:
      "The run command needs a query name; {names} lists the available names",
  },
  "bql.errors.noStoredQueries": {
    message: "Este libro contable no tiene consultas guardadas.",
    description: "The ledger contains no stored queries to run",
  },
  "bql.errors.storedQueryOneName": {
    message:
      "Indica un solo nombre de consulta guardada. Escribe entre comillas los nombres que contengan espacios.",
    description: "The run command takes a single name, which can be quoted",
  },
  "bql.errors.storedQueryMalformedName": {
    message:
      "Revisa las comillas y las barras inversas en el nombre de la consulta guardada.",
    description:
      "The name in a run command has an unclosed quote or incomplete escape",
  },
  "bql.errors.storedQuerySyntax": {
    message:
      "La consulta guardada tiene un error de sintaxis. Revisa su BQL en el archivo del libro contable.",
    description: "The BQL body of the selected stored query cannot be parsed",
  },
  "bql.errors.unknownColumn": {
    message:
      "Columna desconocida «{column}». Revisa su ortografía frente a las columnas que esta consulta puede seleccionar.",
    description:
      "Query error naming a column the query referenced that does not exist; {column} is the identifier from the query",
  },
  "bql.errors.syntaxError": {
    message:
      "Error de sintaxis cerca de «{token}» en el carácter {position}. Revisa la consulta desde ese punto.",
    description:
      "Query error for a BQL parse failure; {token} is the unexpected token and {position} its 1-based character position in the query",
  },
  "bql.errors.costColumn": {
    message:
      "La columna {column} no está disponible. Usa {replacement} para obtener el coste con signo del apunte.",
    description:
      "{column} is a BQL column and {replacement} is its supported replacement",
  },
  "bql.errors.syntaxErrorOnLine": {
    message:
      "Error de sintaxis cerca de «{token}» en la línea {line}, carácter {position}. Revisa la consulta desde ese punto.",
    description:
      "BQL parse failure in a multiline query. {token} is the unexpected token, {line} is its 1-based line, and {position} is its 1-based character on that line",
  },
  "bql.errors.dateLiteral": {
    message:
      "Introduce una fecha válida en formato AAAA-MM-DD, por ejemplo, {example}.",
    description: "{example} is a valid ISO date literal",
  },
  "bql.errors.decimalPrecision": {
    message:
      "Este decimal tiene demasiadas cifras significativas. Usa menos cifras o divide el cálculo.",
    description: "A decimal literal exceeds the engine's precision",
  },
  "bql.errors.integerOverflow": {
    message:
      "Este cálculo supera el intervalo numérico. Usa números más pequeños o divide el cálculo.",
    description: "An integer calculation exceeds the engine's numeric range",
  },
  "bql.errors.joinstrArity": {
    message: "Usa {replacement} con un solo argumento.",
    description: "{replacement} is the supported BQL call to join a set",
  },
  "bql.errors.valueTarget": {
    message:
      "Indica a {fn} una moneda definida en este libro y respeta exactamente las mayúsculas y minúsculas.",
    description: "{fn} is the BQL currency conversion function",
  },
  "bql.errors.orderByOrdinal": {
    message:
      "El número en {orderBy} debe referirse a una columna de la lista de {select}.",
    description: "{orderBy} and {select} are BQL keywords",
  },
  "bql.errors.windowFunction": {
    message:
      "Omite {from} para aplicar la función de ventana a los apuntes. Si necesitas una tabla con nombre o una subconsulta, quita la función de ventana.",
    description: "{from} is the BQL keyword introducing the source rows",
  },
  "bql.errors.operatorChain": {
    message:
      "Divide la expresión larga. Para una lista de comparaciones, usa {in}.",
    description: "{in} shows BQL syntax for matching a list",
  },
  "bql.errors.unaryChain": {
    message: "Usa menos operadores unarios consecutivos.",
    description: "An expression contains too many consecutive unary operators",
  },
  "bql.errors.operatorTotal": {
    message:
      "Esta consulta usa demasiados operadores. Divídela en consultas más pequeñas.",
    description: "A query exceeds the total operator limit",
  },
  "bql.errors.queryBytes": {
    message:
      "Esta consulta supera el límite de tamaño. Divídela en consultas más pequeñas.",
    description: "A query exceeds the allowed text size",
  },
  "bql.errors.unclosedQuote": {
    message:
      "Añade la comilla de cierre {quote} que corresponde a la del carácter {position}.",
    description:
      "{quote} is the missing closing delimiter and {position} is the position of the opening delimiter",
  },
  "bql.errors.typographicQuote": {
    message:
      "Sustituye la comilla tipográfica {quote} del carácter {position} por una comilla recta {apostrophe} o {doubleQuote}.",
    description:
      "{quote} is the unsupported delimiter, {position} is its character position, and {apostrophe} and {doubleQuote} are straight quotes",
  },
  "bql.errors.unclosedQuoteOnLine": {
    message:
      "Añade la comilla de cierre {quote} que corresponde a la de la línea {line}, carácter {position}.",
    description:
      "{quote} is the missing closing delimiter. {line} and {position} locate the opening delimiter in a multiline query",
  },
  "bql.errors.typographicQuoteOnLine": {
    message:
      "Sustituye la comilla tipográfica {quote} de la línea {line}, carácter {position} por una comilla recta {apostrophe} o {doubleQuote}.",
    description:
      "{quote} is the typographic delimiter. {line} and {position} locate it in a multiline query. {apostrophe} and {doubleQuote} are the straight alternatives",
  },
  "bql.errors.invalidRegex": {
    message:
      "El patrón después de ~ no es una expresión regular válida. Revisa los corchetes y los caracteres de escape.",
    description:
      "Query error when the pattern after ~ is not a valid regular expression",
  },
  "bql.errors.dateArithmetic": {
    message:
      "Este motor de consultas no puede sumar ni restar días con + o -. Usa {dateAdd} para desplazar una fecha y {dateDiff} para contar los días entre dos fechas.",
    description:
      "Query error for date arithmetic with + or -; {dateAdd} and {dateDiff} are BQL functions left untranslated",
  },
  "bql.errors.stringConcat": {
    message:
      "Este motor de consultas no puede unir texto con +. Combina los valores fuera de la consulta.",
    description:
      "Query error for joining text with +, which this query engine does not support",
  },
  "bql.errors.idColumn": {
    message:
      "La columna «{column}» aquí solo funciona como clave de {groupBy} o dentro de {count}. Usa {groupBy} {column} para obtener una fila por transacción.",
    description:
      "Query error for the id column, which this query engine supports only as a GROUP BY key or inside count(); {column} is the column name, {groupBy} and {count} are BQL keywords left untranslated",
  },
  "bql.errors.ungroupedColumn": {
    message:
      "«{column}» debe figurar en {groupBy} o dentro de una función de agregación como {sum} o {first}.",
    description:
      "Query error for a column that is neither in GROUP BY nor aggregated; {column} is the identifier, {groupBy}, {sum} and {first} are BQL keywords left untranslated",
  },
  "bql.errors.unknownFunction": {
    message:
      "No existe ninguna función BQL llamada «{name}». Revisa su ortografía.",
    description:
      "Query error naming a BQL function that does not exist; {name} is the function name from the query",
  },
  "bql.errors.unknownTable": {
    message:
      "No existe ninguna tabla llamada «{table}». Las tablas del sistema empiezan por #, como {accounts} o {prices}.",
    description:
      "Query error naming a table that does not exist; {table} is the name from the query, {accounts} and {prices} are example system table names left untranslated",
  },
  "bql.errors.argumentCount_one": {
    message: "{name}() admite {count} argumento, no {got}.",
    description:
      "Query error for a function called with the wrong number of arguments; {name} is the function, {count} the number it takes and {got} the number the query gave",
  },
  "bql.errors.argumentCount_many": {
    message: "{name}() admite {count} argumentos, no {got}.",
    description:
      "Query error for a function called with the wrong number of arguments; {name} is the function, {count} the number it takes and {got} the number the query gave",
  },
  "bql.errors.argumentCount_other": {
    message: "{name}() admite {count} argumentos, no {got}.",
    description:
      "Query error for a function called with the wrong number of arguments; {name} is the function, {count} the number it takes and {got} the number the query gave",
  },
  "bql.errors.typeError": {
    message:
      "Un valor tiene un tipo incorrecto para esta comparación o función. Revisa qué devuelve la columna o la función.",
    description:
      "Query error when a value has the wrong type for a comparison or function",
  },
  "bql.errors.nullFunctionArgument": {
    message:
      "Esta función falla con valores {nullValue}. Exclúyelos primero, por ejemplo con {where}, o aplica la función después de agregar los datos.",
    description:
      "Query error for a function that rejects NULL; {nullValue} is NULL and {where} is a BQL filter, both left untranslated",
  },
  "bql.errors.negateInventory": {
    message:
      "Para invertir el signo de las posiciones, suma las unidades con el signo invertido mediante {units}. Para invertir el signo de los números, usa {numbers} y agrupa por moneda.",
    description:
      "Query error when negating an inventory; {units} and {numbers} are BQL expressions left untranslated",
  },
  "bql.errors.filterPositionCurrency": {
    message:
      "Esta función filtra un inventario. Suma primero las posiciones con {inventory}.",
    description:
      "Query error when filtering a single position by currency; {inventory} is a BQL expression left untranslated",
  },
  "bql.errors.balancesWindowLots": {
    message:
      "Una venta de este período usa un lote comprado antes. Para sumar los apuntes del período, sustituye {balances} por {postings} y conserva el mismo filtro.",
    description:
      "Query error when a balance report sells a lot opened before its date window; {balances} and {postings} are BQL statements left untranslated",
  },
  "bql.errors.printFrom": {
    message:
      "Este motor de consultas no puede filtrar con {printFrom}. Usa {select} para obtener filas filtradas, o {print} a secas para el libro completo en sintaxis de Beancount.",
    description:
      "Query error for PRINT FROM with a filter this query engine cannot apply; {printFrom}, {select} and {print} are BQL left untranslated",
  },
  "bql.errors.clearScope": {
    message:
      "Este motor de consultas ignora {clear}: los saldos de ingresos y gastos quedarían como están, sin ninguna fila de ganancias. Quita {clear} y consulta las ganancias del periodo con {earnings}.",
    description:
      "Query error for FROM … CLEAR, which this query engine ignores; {clear} and {earnings} are BQL left untranslated",
  },
  "bql.errors.atValue": {
    message:
      "Este motor de consultas no puede aplicar {atValue}: {statement} devolvería unidades, no valores de mercado. Usa {replacement} en su lugar.",
    description:
      "Query error for BALANCES or JOURNAL … AT value; {atValue}, {statement} (BALANCES or JOURNAL) and {replacement} are BQL left untranslated",
  },
  "bql.errors.mixedComparison": {
    message:
      "Este motor de consultas no puede comparar valores de tipos distintos, como una fecha con un texto: respondería falso sin avisar. Compara valores del mismo tipo, como {date} para una fecha o un {number} sin comillas para un número.",
    description:
      "Query error for comparing values of different types; {date} and {number} are BQL examples left untranslated",
  },
  "bql.errors.quotedColumn": {
    message:
      "Las comillas dobles convierten {quoted} en texto aquí, no en la columna {column}. Escribe el nombre de la columna sin comillas: {column}.",
    description:
      "Query error for a column name written in double quotes; {quoted} is the quoted spelling from the query and {column} the bare column name",
  },
  "bql.errors.starAlias": {
    message:
      "{starAlias} no se admite aquí: todas las columnas volverían con ese único nombre. Usa {star} sin alias o indica las columnas que necesitas.",
    description:
      "Query error for an alias on SELECT *; {starAlias} and {star} are BQL left untranslated",
  },
  "bql.errors.compositeComparison": {
    message:
      "Este motor de consultas no puede comparar conjuntos, posiciones, inventarios, importes, metadatos ni entradas con = o !=: siempre respondería falso. Compara valores simples, como longitudes, números o nombres.",
    description:
      "Query error for comparing composite values with = or !=; = and != are BQL operators left untranslated",
  },
  "bql.errors.inventoryGroupBy": {
    message:
      "{groupBy} no puede usar aquí un inventario ni un conjunto como clave. Enumera cada uno una sola vez con {distinct} o agrupa por una columna simple como {column}.",
    description:
      "Query error for grouping by an inventory or set; {groupBy}, {distinct} and {column} are BQL left untranslated",
  },
  "bql.errors.orderByLookups": {
    message:
      "Esta consulta es demasiado grande para ordenarla: {orderBy} tiene demasiadas claves para tantas columnas seleccionadas. Ordena por menos claves o selecciona menos columnas.",
    description:
      "Query error when ORDER BY has too many keys for the selected columns; {orderBy} is BQL left untranslated",
  },
  "bql.errors.selectColumns": {
    message:
      "Esta consulta pide demasiadas columnas: cada {star} cuenta como todas las columnas que representa. Indica las columnas que necesitas o escribe un solo {star} por {select}.",
    description:
      "Query error when a query selects too many columns; {star} and {select} are BQL left untranslated",
  },
  "bql.errors.rowWork": {
    message:
      "Esta consulta hace demasiado trabajo en cada fila de este libro. Acorta sus listas {in}, textos y expresiones, selecciona menos columnas o divídela en varias consultas.",
    description:
      "Query error when a query is too large for the ledger it runs on; {in} is BQL left untranslated",
  },
  "bql.errors.callBytes": {
    message:
      "{name}() podría crear una cadena demasiado larga en cada fila. Acorta el texto con el que trabaja, anida menos funciones de texto o crea la cadena fuera de la consulta.",
    description:
      "Query error when a string function could build a string over the size limit; {name} is the BQL function name from the query",
  },
  "page.bql.query": {
    message: "Consulta",
    description: "Sidebar navigation label for the BQL query page",
  },
  "page.bql.queryResult": {
    message: "Resultado de consulta",
    description: "Label for a query result section header",
  },
  "page.bql.largeResultHint": {
    message:
      "Aquí solo están disponibles las filas visibles. El archivo CSV contiene todas las filas (total: {count}).",
    description:
      "Screen-reader note on a result too long to render every row; {count} is the total row count",
  },
  "page.bql.unknownResultType": {
    message: "Tipo de resultado desconocido",
    description: "Message when query result type is not recognized",
  },
  "page.bql.noDataReturnedFromQuery": {
    message: "No se obtuvieron datos de la consulta",
    description: "Message when a query returns no data",
  },
};

export default esBql;
