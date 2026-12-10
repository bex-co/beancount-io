export interface TranslationEntry {
  message: string;
  description: string;
}

const enBql: Record<string, TranslationEntry> = {
  "bql.queryEditorLabel": {
    message: "BQL query",
    description: "Accessible name of the field for writing a BQL query",
  },
  "bql.executeQuery": {
    message: "Execute Query",
    description: "Button text to execute query",
  },
  "bql.executing": {
    message: "Executing...",
    description: "Button text when query is executing",
  },
  "bql.queryShortcutHint": {
    message:
      "Press Cmd+Enter (Mac) or Ctrl+Enter (Windows/Linux) to execute query",
    description: "Hint text for query keyboard shortcut",
  },
  "bql.queryTooLongForAddress": {
    message:
      "This query is too long to keep in the page address, so a bookmark or link to this page won't include it. It's saved in Query History.",
    description:
      "Note below the query editor after running a query too long for the page address; Query History is the section heading below",
  },
  "bql.queryHistory": {
    message: "Query History",
    description: "Section title for query history",
  },
  "bql.downloadCSV": {
    message: "Download CSV",
    description: "Button text to download query results as CSV",
  },
  "bql.noQueryHistory": {
    message: "No queries executed yet. Enter a query above to get started.",
    description: "Empty state message when no queries have been executed",
  },
  "bql.deleteQuery": {
    message: "Delete query",
    description: "Button text to delete a query from history",
  },
  "bql.rowCount": {
    message: "Rows: {count}",
    description: "Row count for large query results",
  },
  "bql.textResultStatus": {
    message: "Query returned text.",
    description: "Screen reader announcement when a BQL query returns text",
  },
  "bql.emptyResultStatus": {
    message: "Query returned no result.",
    description:
      "Screen reader announcement when a BQL query returns no result",
  },
  "bql.errors.storedQueryNotFound": {
    message: "Stored query “{name}” was not found.",
    description: "The stored query requested by its {name} does not exist",
  },
  "bql.errors.storedQueryNames": {
    message: "Choose one of the stored queries by name. {names}",
    description:
      "The run command needs a query name; {names} lists the available names",
  },
  "bql.errors.noStoredQueries": {
    message: "This ledger has no stored queries.",
    description: "The ledger contains no stored queries to run",
  },
  "bql.errors.storedQueryOneName": {
    message:
      "Use one stored query name. Put names that contain spaces in quotes.",
    description: "The run command takes a single name, which can be quoted",
  },
  "bql.errors.storedQueryMalformedName": {
    message: "Check the quotes and backslashes in the stored query name.",
    description:
      "The name in a run command has an unclosed quote or incomplete escape",
  },
  "bql.errors.storedQuerySyntax": {
    message:
      "The stored query has a syntax error. Check its BQL in the ledger file.",
    description: "The BQL body of the selected stored query cannot be parsed",
  },
  "bql.errors.unknownColumn": {
    message:
      "Unknown column “{column}”. Check its spelling against the columns this query can select.",
    description:
      "Query error naming a column the query referenced that does not exist; {column} is the identifier from the query",
  },
  "bql.errors.syntaxError": {
    message:
      "Syntax error near “{token}” at character {position}. Check the query from that point.",
    description:
      "Query error for a BQL parse failure; {token} is the unexpected token and {position} its 1-based character position in the query",
  },
  "bql.errors.costColumn": {
    message:
      "The {column} column is unavailable. Use {replacement} for the posting's signed cost.",
    description:
      "{column} is a BQL column and {replacement} is its supported replacement",
  },
  "bql.errors.syntaxErrorOnLine": {
    message:
      "Syntax error near “{token}” on line {line}, character {position}. Check the query from that point.",
    description:
      "BQL parse failure in a multiline query. {token} is the unexpected token, {line} is its 1-based line, and {position} is its 1-based character on that line",
  },
  "bql.errors.dateLiteral": {
    message: "Enter a valid date in YYYY-MM-DD format, such as {example}.",
    description: "{example} is a valid ISO date literal",
  },
  "bql.errors.decimalPrecision": {
    message:
      "This decimal has too many significant digits. Use fewer digits or split the calculation.",
    description: "A decimal literal exceeds the engine's precision",
  },
  "bql.errors.integerOverflow": {
    message:
      "This calculation exceeds the numeric range. Use smaller numbers or split the calculation.",
    description: "An integer calculation exceeds the engine's numeric range",
  },
  "bql.errors.joinstrArity": {
    message: "Use {replacement} with one argument.",
    description: "{replacement} is the supported BQL call to join a set",
  },
  "bql.errors.valueTarget": {
    message:
      "Pass a currency defined in this ledger to {fn}, using its exact case.",
    description: "{fn} is the BQL currency conversion function",
  },
  "bql.errors.orderByOrdinal": {
    message:
      "The number in {orderBy} must refer to a column in the {select} list.",
    description: "{orderBy} and {select} are BQL keywords",
  },
  "bql.errors.windowFunction": {
    message:
      "Omit {from} to run the window function over postings. If you need a named table or subquery, remove the window function.",
    description: "{from} is the BQL keyword introducing the source rows",
  },
  "bql.errors.operatorChain": {
    message: "Split the long expression. For a list of comparisons, use {in}.",
    description: "{in} shows BQL syntax for matching a list",
  },
  "bql.errors.unaryChain": {
    message: "Use fewer consecutive unary operators.",
    description: "An expression contains too many consecutive unary operators",
  },
  "bql.errors.operatorTotal": {
    message:
      "This query uses too many operators. Split it into smaller queries.",
    description: "A query exceeds the total operator limit",
  },
  "bql.errors.queryBytes": {
    message:
      "This query exceeds the size limit. Split it into smaller queries.",
    description: "A query exceeds the allowed text size",
  },
  "bql.errors.unclosedQuote": {
    message: "Add the closing {quote} for the quote at character {position}.",
    description:
      "{quote} is the missing closing delimiter and {position} is the position of the opening delimiter",
  },
  "bql.errors.typographicQuote": {
    message:
      "Replace the curly quote {quote} at character {position} with a straight {apostrophe} or {doubleQuote}.",
    description:
      "{quote} is the unsupported delimiter, {position} is its character position, and {apostrophe} and {doubleQuote} are straight quotes",
  },
  "bql.errors.unclosedQuoteOnLine": {
    message:
      "Add the closing {quote} for the quote on line {line}, character {position}.",
    description:
      "{quote} is the missing closing delimiter. {line} and {position} locate the opening delimiter in a multiline query",
  },
  "bql.errors.typographicQuoteOnLine": {
    message:
      "Replace the curly quote {quote} on line {line}, character {position}, with a straight {apostrophe} or {doubleQuote}.",
    description:
      "{quote} is the typographic delimiter. {line} and {position} locate it in a multiline query. {apostrophe} and {doubleQuote} are the straight alternatives",
  },
  "bql.errors.invalidRegex": {
    message:
      "The pattern after ~ isn't a valid regular expression. Check its brackets and escapes.",
    description:
      "Query error when the pattern after ~ is not a valid regular expression",
  },
  "bql.errors.dateArithmetic": {
    message:
      "This query engine can't add or subtract days with + or -. Use {dateAdd} to shift a date and {dateDiff} to count the days between two.",
    description:
      "Query error for date arithmetic with + or -; {dateAdd} and {dateDiff} are BQL functions left untranslated",
  },
  "bql.errors.stringConcat": {
    message:
      "This query engine can't join text with +. Combine the values outside the query.",
    description:
      "Query error for joining text with +, which this query engine does not support",
  },
  "bql.errors.idColumn": {
    message:
      "The “{column}” column works here only as a {groupBy} key or inside {count}. Use {groupBy} {column} for one row per transaction.",
    description:
      "Query error for the id column, which this query engine supports only as a GROUP BY key or inside count(); {column} is the column name, {groupBy} and {count} are BQL keywords left untranslated",
  },
  "bql.errors.ungroupedColumn": {
    message:
      "“{column}” must be listed in {groupBy} or wrapped in an aggregate such as {sum} or {first}.",
    description:
      "Query error for a column that is neither in GROUP BY nor aggregated; {column} is the identifier, {groupBy}, {sum} and {first} are BQL keywords left untranslated",
  },
  "bql.errors.unknownFunction": {
    message: "There is no BQL function named “{name}”. Check its spelling.",
    description:
      "Query error naming a BQL function that does not exist; {name} is the function name from the query",
  },
  "bql.errors.unknownTable": {
    message:
      "There is no table named “{table}”. System tables start with #, such as {accounts} or {prices}.",
    description:
      "Query error naming a table that does not exist; {table} is the name from the query, {accounts} and {prices} are example system table names left untranslated",
  },
  "bql.errors.argumentCount_one": {
    message: "{name}() takes {count} argument, not {got}.",
    description:
      "Query error for a function called with the wrong number of arguments; {name} is the function, {count} the number it takes and {got} the number the query gave",
  },
  "bql.errors.argumentCount_other": {
    message: "{name}() takes {count} arguments, not {got}.",
    description:
      "Query error for a function called with the wrong number of arguments; {name} is the function, {count} the number it takes and {got} the number the query gave",
  },
  "bql.errors.typeError": {
    message:
      "A value has the wrong type for this comparison or function. Check what the column or function returns.",
    description:
      "Query error when a value has the wrong type for a comparison or function",
  },
  "bql.errors.nullFunctionArgument": {
    message:
      "This function fails on {nullValue} values. Filter them out first, for example with {where}, or apply the function after aggregating.",
    description:
      "Query error for a function that rejects NULL; {nullValue} is NULL and {where} is a BQL filter, both left untranslated",
  },
  "bql.errors.negateInventory": {
    message:
      "To negate positions, sum the negated units with {units}. To negate numbers, use {numbers} and group by currency.",
    description:
      "Query error when negating an inventory; {units} and {numbers} are BQL expressions left untranslated",
  },
  "bql.errors.filterPositionCurrency": {
    message:
      "This function filters an inventory. Sum the positions first with {inventory}.",
    description:
      "Query error when filtering a single position by currency; {inventory} is a BQL expression left untranslated",
  },
  "bql.errors.balancesWindowLots": {
    message:
      "A sale in this window uses a lot bought before it. To total the window's postings, replace {balances} with {postings} and keep the same filter.",
    description:
      "Query error when a balance report sells a lot opened before its date window; {balances} and {postings} are BQL statements left untranslated",
  },
  "bql.errors.printFrom": {
    message:
      "This query engine can't filter with {printFrom}. Use {select} for filtered rows, or plain {print} for the whole ledger in Beancount syntax.",
    description:
      "Query error for PRINT FROM with a filter this query engine cannot apply; {printFrom}, {select} and {print} are BQL left untranslated",
  },
  "bql.errors.clearScope": {
    message:
      "This query engine ignores {clear}: income and expense balances would stay as they are, with no earnings row. Remove {clear} and read the period's earnings with {earnings}.",
    description:
      "Query error for FROM … CLEAR, which this query engine ignores; {clear} and {earnings} are BQL left untranslated",
  },
  "bql.errors.atValue": {
    message:
      "This query engine can't apply {atValue}: {statement} would return units, not market values. Use {replacement} instead.",
    description:
      "Query error for BALANCES or JOURNAL … AT value; {atValue}, {statement} (BALANCES or JOURNAL) and {replacement} are BQL left untranslated",
  },
  "bql.errors.mixedComparison": {
    message:
      "This query engine can't compare values of different types, such as a date with text: it would silently answer false. Compare values of the same type, such as {date} for a date or a bare {number} for a number.",
    description:
      "Query error for comparing values of different types; {date} and {number} are BQL examples left untranslated",
  },
  "bql.errors.quotedColumn": {
    message:
      "Double quotes make {quoted} text here, not the {column} column. Write the column name without quotes: {column}.",
    description:
      "Query error for a column name written in double quotes; {quoted} is the quoted spelling from the query and {column} the bare column name",
  },
  "bql.errors.starAlias": {
    message:
      "{starAlias} isn't supported here: every column would come back under that one name. Use {star} without an alias, or name the columns you need.",
    description:
      "Query error for an alias on SELECT *; {starAlias} and {star} are BQL left untranslated",
  },
  "bql.errors.compositeComparison": {
    message:
      "This query engine can't compare sets, positions, inventories, amounts, metadata or entries with = or !=: it would always answer false. Compare simple values instead, such as lengths, numbers or names.",
    description:
      "Query error for comparing composite values with = or !=; = and != are BQL operators left untranslated",
  },
  "bql.errors.inventoryGroupBy": {
    message:
      "{groupBy} can't use an inventory or a set as a key here. List each one once with {distinct}, or group by a simple column such as {column}.",
    description:
      "Query error for grouping by an inventory or set; {groupBy}, {distinct} and {column} are BQL left untranslated",
  },
  "bql.errors.orderByLookups": {
    message:
      "This query is too large to sort: {orderBy} has too many keys for this many selected columns. Order by fewer keys, or select fewer columns.",
    description:
      "Query error when ORDER BY has too many keys for the selected columns; {orderBy} is BQL left untranslated",
  },
  "bql.errors.selectColumns": {
    message:
      "This query asks for too many columns: each {star} counts as every column it stands for. Name the columns you need, or write one {star} per {select}.",
    description:
      "Query error when a query selects too many columns; {star} and {select} are BQL left untranslated",
  },
  "bql.errors.rowWork": {
    message:
      "This query does too much work on each row of this ledger. Shorten its {in} lists, text and expressions, select fewer columns, or split it into several queries.",
    description:
      "Query error when a query is too large for the ledger it runs on; {in} is BQL left untranslated",
  },
  "bql.errors.callBytes": {
    message:
      "{name}() could build too long a string on each row. Shorten the text it works on, nest fewer text functions, or build the string outside the query.",
    description:
      "Query error when a string function could build a string over the size limit; {name} is the BQL function name from the query",
  },
  "page.bql.query": {
    message: "Query",
    description: "Sidebar navigation label for the BQL query page",
  },
  "page.bql.queryResult": {
    message: "Query Result",
    description: "Label for a query result section header",
  },
  "page.bql.largeResultHint": {
    message:
      "Only the rows in view are available here. Download CSV contains every row (total: {count}).",
    description:
      "Screen-reader note on a result too long to render every row; {count} is the total row count",
  },
  "page.bql.unknownResultType": {
    message: "Unknown result type",
    description: "Message when query result type is not recognized",
  },
  "page.bql.noDataReturnedFromQuery": {
    message: "No data returned from query",
    description: "Message when a query returns no data",
  },
};

export default enBql;
