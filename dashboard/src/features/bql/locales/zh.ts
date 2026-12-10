export interface TranslationEntry {
  message: string;
  description: string;
}

const zhBql: Record<string, TranslationEntry> = {
  "bql.queryEditorLabel": {
    message: "BQL 查询",
    description: "Accessible name of the field for writing a BQL query",
  },
  "bql.executeQuery": {
    message: "执行查询",
    description: "Button text to execute query",
  },
  "bql.executing": {
    message: "执行中...",
    description: "Button text when query is executing",
  },
  "bql.queryShortcutHint": {
    message: "按 Cmd+Enter（Mac）或 Ctrl+Enter（Windows/Linux）执行查询",
    description: "Hint text for query keyboard shortcut",
  },
  "bql.queryTooLongForAddress": {
    message:
      "此查询太长，无法保留在页面地址中，因此此页面的书签或链接不会包含它。它已保存在查询历史中。",
    description:
      "Note below the query editor after running a query too long for the page address; Query History is the section heading below",
  },
  "bql.queryHistory": {
    message: "查询历史",
    description: "Section title for query history",
  },
  "bql.downloadCSV": {
    message: "下载 CSV",
    description: "Button text to download query results as CSV",
  },
  "bql.noQueryHistory": {
    message: "还没有执行过查询。在上方输入查询开始使用。",
    description: "Empty state message when no queries have been executed",
  },
  "bql.deleteQuery": {
    message: "删除查询",
    description: "Button text to delete a query from history",
  },
  "bql.rowCount": {
    message: "行数：{count}",
    description: "Row count for large query results",
  },
  "bql.textResultStatus": {
    message: "查询返回了文本。",
    description: "Screen reader announcement when a BQL query returns text",
  },
  "bql.emptyResultStatus": {
    message: "查询未返回结果。",
    description:
      "Screen reader announcement when a BQL query returns no result",
  },
  "bql.errors.storedQueryNotFound": {
    message: "找不到已保存的查询“{name}”。",
    description: "The stored query requested by its {name} does not exist",
  },
  "bql.errors.storedQueryNames": {
    message: "请按名称选择一条已保存的查询。{names}",
    description:
      "The run command needs a query name; {names} lists the available names",
  },
  "bql.errors.noStoredQueries": {
    message: "此账本没有已保存的查询。",
    description: "The ledger contains no stored queries to run",
  },
  "bql.errors.storedQueryOneName": {
    message: "请输入一条已保存查询的名称。如果名称中有空格，请用引号括起来。",
    description: "The run command takes a single name, which can be quoted",
  },
  "bql.errors.storedQueryMalformedName": {
    message: "请检查已保存查询名称中的引号和反斜杠。",
    description:
      "The name in a run command has an unclosed quote or incomplete escape",
  },
  "bql.errors.storedQuerySyntax": {
    message: "已保存的查询有语法错误。请在账本文件中检查这条查询的 BQL。",
    description: "The BQL body of the selected stored query cannot be parsed",
  },
  "bql.errors.unknownColumn": {
    message: "未知列“{column}”。请对照此查询可选择的列检查其拼写。",
    description:
      "Query error naming a column the query referenced that does not exist; {column} is the identifier from the query",
  },
  "bql.errors.syntaxError": {
    message:
      "第 {position} 个字符的“{token}”附近存在语法错误。请从该位置开始检查查询。",
    description:
      "Query error for a BQL parse failure; {token} is the unexpected token and {position} its 1-based character position in the query",
  },
  "bql.errors.costColumn": {
    message:
      "不能使用 {column} 列。请用 {replacement} 获取分录中带正负号的成本。",
    description:
      "{column} is a BQL column and {replacement} is its supported replacement",
  },
  "bql.errors.syntaxErrorOnLine": {
    message:
      "第 {line} 行第 {position} 个字符的“{token}”附近存在语法错误。请从该位置开始检查查询。",
    description:
      "BQL parse failure in a multiline query. {token} is the unexpected token, {line} is its 1-based line, and {position} is its 1-based character on that line",
  },
  "bql.errors.dateLiteral": {
    message: "请输入有效的日期，格式为 YYYY-MM-DD，例如 {example}。",
    description: "{example} is a valid ISO date literal",
  },
  "bql.errors.decimalPrecision": {
    message: "这个小数的有效数字过多。请减少有效数字或拆分计算。",
    description: "A decimal literal exceeds the engine's precision",
  },
  "bql.errors.integerOverflow": {
    message: "计算结果超出数值范围。请改用较小的数值或拆分计算。",
    description: "An integer calculation exceeds the engine's numeric range",
  },
  "bql.errors.joinstrArity": {
    message: "请使用只有一个参数的 {replacement}。",
    description: "{replacement} is the supported BQL call to join a set",
  },
  "bql.errors.valueTarget": {
    message: "请向 {fn} 传入此账本中定义的币种，并确保大小写完全一致。",
    description: "{fn} is the BQL currency conversion function",
  },
  "bql.errors.orderByOrdinal": {
    message: "{orderBy} 中的数字必须对应 {select} 列表中的一列。",
    description: "{orderBy} and {select} are BQL keywords",
  },
  "bql.errors.windowFunction": {
    message:
      "请省略 {from}，让窗口函数直接处理分录。如果你需要指定表名或使用子查询，请移除窗口函数。",
    description: "{from} is the BQL keyword introducing the source rows",
  },
  "bql.errors.operatorChain": {
    message: "请拆分这个长表达式。对于一组比较条件，请使用 {in}。",
    description: "{in} shows BQL syntax for matching a list",
  },
  "bql.errors.unaryChain": {
    message: "请减少连续使用的一元运算符。",
    description: "An expression contains too many consecutive unary operators",
  },
  "bql.errors.operatorTotal": {
    message: "此查询的运算符过多。请拆分为多个较短的查询。",
    description: "A query exceeds the total operator limit",
  },
  "bql.errors.queryBytes": {
    message: "此查询超出长度限制。请拆分为多个较短的查询。",
    description: "A query exceeds the allowed text size",
  },
  "bql.errors.unclosedQuote": {
    message: "请为第 {position} 个字符处的引号补上闭合引号 {quote}。",
    description:
      "{quote} is the missing closing delimiter and {position} is the position of the opening delimiter",
  },
  "bql.errors.typographicQuote": {
    message:
      "请把第 {position} 个字符处的弯引号 {quote} 改为直引号 {apostrophe} 或 {doubleQuote}。",
    description:
      "{quote} is the unsupported delimiter, {position} is its character position, and {apostrophe} and {doubleQuote} are straight quotes",
  },
  "bql.errors.unclosedQuoteOnLine": {
    message:
      "请为第 {line} 行第 {position} 个字符处的引号补上闭合引号 {quote}。",
    description:
      "{quote} is the missing closing delimiter. {line} and {position} locate the opening delimiter in a multiline query",
  },
  "bql.errors.typographicQuoteOnLine": {
    message:
      "请把第 {line} 行第 {position} 个字符处的弯引号 {quote} 改为直引号 {apostrophe} 或 {doubleQuote}。",
    description:
      "{quote} is the typographic delimiter. {line} and {position} locate it in a multiline query. {apostrophe} and {doubleQuote} are the straight alternatives",
  },
  "bql.errors.invalidRegex": {
    message: "~ 后面的模式不是有效的正则表达式。请检查括号和转义符。",
    description:
      "Query error when the pattern after ~ is not a valid regular expression",
  },
  "bql.errors.dateArithmetic": {
    message:
      "此查询引擎无法用 + 或 - 加减天数。请用 {dateAdd} 调整日期，用 {dateDiff} 计算两个日期之间的天数。",
    description:
      "Query error for date arithmetic with + or -; {dateAdd} and {dateDiff} are BQL functions left untranslated",
  },
  "bql.errors.stringConcat": {
    message: "此查询引擎无法用 + 连接文本。请在查询之外组合这些值。",
    description:
      "Query error for joining text with +, which this query engine does not support",
  },
  "bql.errors.idColumn": {
    message:
      "此处“{column}”列只能用作 {groupBy} 的键或放在 {count} 中。要每笔交易一行，请使用 {groupBy} {column}。",
    description:
      "Query error for the id column, which this query engine supports only as a GROUP BY key or inside count(); {column} is the column name, {groupBy} and {count} are BQL keywords left untranslated",
  },
  "bql.errors.ungroupedColumn": {
    message:
      "“{column}”必须写在 {groupBy} 中，或放在 {sum}、{first} 等聚合函数内。",
    description:
      "Query error for a column that is neither in GROUP BY nor aggregated; {column} is the identifier, {groupBy}, {sum} and {first} are BQL keywords left untranslated",
  },
  "bql.errors.unknownFunction": {
    message: "没有名为“{name}”的 BQL 函数。请检查拼写。",
    description:
      "Query error naming a BQL function that does not exist; {name} is the function name from the query",
  },
  "bql.errors.unknownTable": {
    message:
      "没有名为“{table}”的表。系统表以 # 开头，例如 {accounts} 或 {prices}。",
    description:
      "Query error naming a table that does not exist; {table} is the name from the query, {accounts} and {prices} are example system table names left untranslated",
  },
  "bql.errors.argumentCount_other": {
    message: "{name}() 接受 {count} 个参数，而不是 {got} 个。",
    description:
      "Query error for a function called with the wrong number of arguments; {name} is the function, {count} the number it takes and {got} the number the query gave",
  },
  "bql.errors.typeError": {
    message: "某个值的类型不适用于此比较或函数。请检查列或函数返回的内容。",
    description:
      "Query error when a value has the wrong type for a comparison or function",
  },
  "bql.errors.nullFunctionArgument": {
    message:
      "此函数遇到 {nullValue} 值时会报错。你可以先用 {where} 等条件排除这些值，或在聚合后再应用函数。",
    description:
      "Query error for a function that rejects NULL; {nullValue} is NULL and {where} is a BQL filter, both left untranslated",
  },
  "bql.errors.negateInventory": {
    message:
      "要反转头寸的符号，请用 {units} 将数量取反后求和。要反转数值的符号，请用 {numbers} 并按币种分组。",
    description:
      "Query error when negating an inventory; {units} and {numbers} are BQL expressions left untranslated",
  },
  "bql.errors.filterPositionCurrency": {
    message: "此函数筛选的是持仓集合。请先用 {inventory} 汇总头寸。",
    description:
      "Query error when filtering a single position by currency; {inventory} is a BQL expression left untranslated",
  },
  "bql.errors.balancesWindowLots": {
    message:
      "此期间的一笔卖出使用了期初前购入的批次。要汇总此期间的分录，请将 {balances} 替换为 {postings}，并保留相同的筛选条件。",
    description:
      "Query error when a balance report sells a lot opened before its date window; {balances} and {postings} are BQL statements left untranslated",
  },
  "bql.errors.printFrom": {
    message:
      "此查询引擎无法用 {printFrom} 筛选。要筛选行，请用 {select}；要以 Beancount 语法输出整个账本，请用不带条件的 {print}。",
    description:
      "Query error for PRINT FROM with a filter this query engine cannot apply; {printFrom}, {select} and {print} are BQL left untranslated",
  },
  "bql.errors.clearScope": {
    message:
      "此查询引擎会忽略 {clear}：收入和支出的余额会保持不变，也不会出现收益行。请删除 {clear}，并用 {earnings} 查看该期间的收益。",
    description:
      "Query error for FROM … CLEAR, which this query engine ignores; {clear} and {earnings} are BQL left untranslated",
  },
  "bql.errors.atValue": {
    message:
      "此查询引擎无法应用 {atValue}：{statement} 会返回数量而不是市值。请改用 {replacement}。",
    description:
      "Query error for BALANCES or JOURNAL … AT value; {atValue}, {statement} (BALANCES or JOURNAL) and {replacement} are BQL left untranslated",
  },
  "bql.errors.mixedComparison": {
    message:
      "此查询引擎无法比较不同类型的值，例如日期与文本：结果会在没有提示的情况下为假。请比较同类型的值，例如日期用 {date}，数字直接写不带引号的 {number}。",
    description:
      "Query error for comparing values of different types; {date} and {number} are BQL examples left untranslated",
  },
  "bql.errors.quotedColumn": {
    message:
      "双引号会让 {quoted} 在这里成为文本，而不是 {column} 列。请写不带引号的列名：{column}。",
    description:
      "Query error for a column name written in double quotes; {quoted} is the quoted spelling from the query and {column} the bare column name",
  },
  "bql.errors.starAlias": {
    message:
      "此处不支持 {starAlias}：所有列都会以这一个名称返回。请使用不带别名的 {star}，或写出你需要的列。",
    description:
      "Query error for an alias on SELECT *; {starAlias} and {star} are BQL left untranslated",
  },
  "bql.errors.compositeComparison": {
    message:
      "此查询引擎无法用 = 或 != 比较集合、持仓、库存、金额、元数据或条目：结果总会为假。请改为比较简单的值，例如长度、数字或名称。",
    description:
      "Query error for comparing composite values with = or !=; = and != are BQL operators left untranslated",
  },
  "bql.errors.inventoryGroupBy": {
    message:
      "{groupBy} 在这里不能用库存或集合作为键。请用 {distinct} 将每个值列出一次，或按 {column} 等简单列分组。",
    description:
      "Query error for grouping by an inventory or set; {groupBy}, {distinct} and {column} are BQL left untranslated",
  },
  "bql.errors.orderByLookups": {
    message:
      "此查询太大，无法排序：对于这么多已选列，{orderBy} 的键太多。请减少排序键，或少选一些列。",
    description:
      "Query error when ORDER BY has too many keys for the selected columns; {orderBy} is BQL left untranslated",
  },
  "bql.errors.selectColumns": {
    message:
      "此查询请求的列太多：每个 {star} 都算作它代表的所有列。请写出你需要的列，或每个 {select} 只写一个 {star}。",
    description:
      "Query error when a query selects too many columns; {star} and {select} are BQL left untranslated",
  },
  "bql.errors.rowWork": {
    message:
      "此查询对此账本的每一行要做的工作太多。请缩短其中的 {in} 列表、文本和表达式，少选一些列，或拆分成多个查询。",
    description:
      "Query error when a query is too large for the ledger it runs on; {in} is BQL left untranslated",
  },
  "bql.errors.callBytes": {
    message:
      "{name}() 可能在每一行生成过长的字符串。请缩短它处理的文本，减少嵌套的文本函数，或在查询之外生成该字符串。",
    description:
      "Query error when a string function could build a string over the size limit; {name} is the BQL function name from the query",
  },
  "page.bql.query": {
    message: "查询",
    description: "Sidebar navigation label for the BQL query page",
  },
  "page.bql.queryResult": {
    message: "查询结果",
    description: "Label for a query result section header",
  },
  "page.bql.largeResultHint": {
    message: "此处仅提供可见的行。CSV 文件包含所有行（共 {count} 行）。",
    description:
      "Screen-reader note on a result too long to render every row; {count} is the total row count",
  },
  "page.bql.unknownResultType": {
    message: "未知结果类型",
    description: "Message when query result type is not recognized",
  },
  "page.bql.noDataReturnedFromQuery": {
    message: "查询未返回数据",
    description: "Message when a query returns no data",
  },
};

export default zhBql;
