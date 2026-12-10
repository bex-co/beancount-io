import type { TranslationEntry } from "@/i18n";

const jaBql: Record<string, TranslationEntry> = {
  "bql.queryEditorLabel": {
    message: "BQL クエリ",
    description: "Accessible name of the field for writing a BQL query",
  },
  "bql.executeQuery": {
    message: "クエリを実行",
    description: "Button text to execute query",
  },
  "bql.executing": {
    message: "実行中...",
    description: "Button text when query is executing",
  },
  "bql.queryShortcutHint": {
    message: "Cmd+Enter（Mac）またはCtrl+Enter（Windows/Linux）でクエリを実行",
    description: "Hint text for query keyboard shortcut",
  },
  "bql.queryTooLongForAddress": {
    message:
      "このクエリはページのアドレスに保持するには長すぎるため、このページのブックマークやリンクには含まれません。クエリ履歴に保存されています。",
    description:
      "Note below the query editor after running a query too long for the page address; Query History is the section heading below",
  },
  "bql.queryHistory": {
    message: "クエリ履歴",
    description: "Section title for query history",
  },
  "bql.downloadCSV": {
    message: "CSVをダウンロード",
    description: "Button text to download query results as CSV",
  },
  "bql.noQueryHistory": {
    message:
      "まだクエリが実行されていません。上にクエリを入力して始めてください。",
    description: "Empty state message when no queries have been executed",
  },
  "bql.deleteQuery": {
    message: "クエリを削除",
    description: "Button text to delete a query from history",
  },
  "bql.rowCount": {
    message: "行数: {count}",
    description: "Row count for large query results",
  },
  "bql.textResultStatus": {
    message: "クエリはテキストを返しました。",
    description: "Screen reader announcement when a BQL query returns text",
  },
  "bql.emptyResultStatus": {
    message: "クエリは結果を返しませんでした。",
    description:
      "Screen reader announcement when a BQL query returns no result",
  },
  "bql.errors.storedQueryNotFound": {
    message: "保存済みクエリ「{name}」が見つかりませんでした。",
    description: "The stored query requested by its {name} does not exist",
  },
  "bql.errors.storedQueryNames": {
    message: "保存済みクエリを名前で指定してください。{names}",
    description:
      "The run command needs a query name; {names} lists the available names",
  },
  "bql.errors.noStoredQueries": {
    message: "この帳簿に保存済みクエリはありません。",
    description: "The ledger contains no stored queries to run",
  },
  "bql.errors.storedQueryOneName": {
    message:
      "保存済みクエリの名前を1つ指定してください。空白を含む名前は引用符で囲んでください。",
    description: "The run command takes a single name, which can be quoted",
  },
  "bql.errors.storedQueryMalformedName": {
    message: "保存済みクエリ名の引用符とバックスラッシュを確認してください。",
    description:
      "The name in a run command has an unclosed quote or incomplete escape",
  },
  "bql.errors.storedQuerySyntax": {
    message:
      "保存済みクエリに構文エラーがあります。帳簿ファイルでクエリの BQL を確認してください。",
    description: "The BQL body of the selected stored query cannot be parsed",
  },
  "bql.errors.unknownColumn": {
    message:
      "不明な列「{column}」です。このクエリで選択できる列と綴りを照合してください。",
    description:
      "Query error naming a column the query referenced that does not exist; {column} is the identifier from the query",
  },
  "bql.errors.syntaxError": {
    message:
      "文字 {position} の「{token}」付近に構文エラーがあります。その位置からクエリを確認してください。",
    description:
      "Query error for a BQL parse failure; {token} is the unexpected token and {position} its 1-based character position in the query",
  },
  "bql.errors.costColumn": {
    message:
      "{column} 列は使えません。転記の符号付き原価には {replacement} を使ってください。",
    description:
      "{column} is a BQL column and {replacement} is its supported replacement",
  },
  "bql.errors.syntaxErrorOnLine": {
    message:
      "第 {line} 行の {position} 文字目の「{token}」付近に構文エラーがあります。その位置からクエリを確認してください。",
    description:
      "BQL parse failure in a multiline query. {token} is the unexpected token, {line} is its 1-based line, and {position} is its 1-based character on that line",
  },
  "bql.errors.dateLiteral": {
    message:
      "{example} のように、YYYY-MM-DD 形式で有効な日付を入力してください。",
    description: "{example} is a valid ISO date literal",
  },
  "bql.errors.decimalPrecision": {
    message:
      "小数の有効桁数が多すぎます。桁数を減らすか、計算を分割してください。",
    description: "A decimal literal exceeds the engine's precision",
  },
  "bql.errors.integerOverflow": {
    message:
      "計算結果が数値の範囲を超えています。より小さい数を使うか、計算を分割してください。",
    description: "An integer calculation exceeds the engine's numeric range",
  },
  "bql.errors.joinstrArity": {
    message: "引数を一つだけ取る {replacement} を使ってください。",
    description: "{replacement} is the supported BQL call to join a set",
  },
  "bql.errors.valueTarget": {
    message:
      "{fn} には、この帳簿で定義された通貨を、大文字と小文字を区別して指定してください。",
    description: "{fn} is the BQL currency conversion function",
  },
  "bql.errors.orderByOrdinal": {
    message:
      "{orderBy} の番号は、{select} リストの列に対応している必要があります。",
    description: "{orderBy} and {select} are BQL keywords",
  },
  "bql.errors.windowFunction": {
    message:
      "転記にウィンドウ関数を適用するには {from} を省略してください。名前付きテーブルやサブクエリを使う場合はウィンドウ関数を削除してください。",
    description: "{from} is the BQL keyword introducing the source rows",
  },
  "bql.errors.operatorChain": {
    message:
      "長い式を分割してください。比較条件が複数ある場合は {in} を使ってください。",
    description: "{in} shows BQL syntax for matching a list",
  },
  "bql.errors.unaryChain": {
    message: "連続する単項演算子を減らしてください。",
    description: "An expression contains too many consecutive unary operators",
  },
  "bql.errors.operatorTotal": {
    message: "演算子が多すぎます。クエリを分割してください。",
    description: "A query exceeds the total operator limit",
  },
  "bql.errors.queryBytes": {
    message: "クエリの長さが上限を超えています。クエリを分割してください。",
    description: "A query exceeds the allowed text size",
  },
  "bql.errors.unclosedQuote": {
    message:
      "{position} 文字目の引用符に対応する閉じ引用符 {quote} を追加してください。",
    description:
      "{quote} is the missing closing delimiter and {position} is the position of the opening delimiter",
  },
  "bql.errors.typographicQuote": {
    message:
      "{position} 文字目の曲がった引用符 {quote} を、まっすぐな {apostrophe} または {doubleQuote} に置き換えてください。",
    description:
      "{quote} is the unsupported delimiter, {position} is its character position, and {apostrophe} and {doubleQuote} are straight quotes",
  },
  "bql.errors.unclosedQuoteOnLine": {
    message:
      "第 {line} 行の {position} 文字目の引用符に対応する閉じ引用符 {quote} を追加してください。",
    description:
      "{quote} is the missing closing delimiter. {line} and {position} locate the opening delimiter in a multiline query",
  },
  "bql.errors.typographicQuoteOnLine": {
    message:
      "第 {line} 行の {position} 文字目の曲がった引用符 {quote} を、まっすぐな {apostrophe} または {doubleQuote} に置き換えてください。",
    description:
      "{quote} is the typographic delimiter. {line} and {position} locate it in a multiline query. {apostrophe} and {doubleQuote} are the straight alternatives",
  },
  "bql.errors.invalidRegex": {
    message:
      "~ の後のパターンは有効な正規表現ではありません。括弧とエスケープを確認してください。",
    description:
      "Query error when the pattern after ~ is not a valid regular expression",
  },
  "bql.errors.dateArithmetic": {
    message:
      "このクエリエンジンでは + や - で日数を加算・減算できません。日付をずらすには {dateAdd}、2 つの日付の間の日数を数えるには {dateDiff} を使用してください。",
    description:
      "Query error for date arithmetic with + or -; {dateAdd} and {dateDiff} are BQL functions left untranslated",
  },
  "bql.errors.stringConcat": {
    message:
      "このクエリエンジンでは + で文字列を連結できません。値はクエリの外で組み合わせてください。",
    description:
      "Query error for joining text with +, which this query engine does not support",
  },
  "bql.errors.idColumn": {
    message:
      "「{column}」列はここでは {groupBy} のキーとしてか {count} の中でのみ使えます。取引ごとに 1 行にするには {groupBy} {column} を使ってください。",
    description:
      "Query error for the id column, which this query engine supports only as a GROUP BY key or inside count(); {column} is the column name, {groupBy} and {count} are BQL keywords left untranslated",
  },
  "bql.errors.ungroupedColumn": {
    message:
      "「{column}」は {groupBy} に含めるか、{sum} や {first} などの集計関数で囲む必要があります。",
    description:
      "Query error for a column that is neither in GROUP BY nor aggregated; {column} is the identifier, {groupBy}, {sum} and {first} are BQL keywords left untranslated",
  },
  "bql.errors.unknownFunction": {
    message: "「{name}」という BQL 関数はありません。綴りを確認してください。",
    description:
      "Query error naming a BQL function that does not exist; {name} is the function name from the query",
  },
  "bql.errors.unknownTable": {
    message:
      "「{table}」という名前のテーブルはありません。システムテーブルは {accounts} や {prices} のように # で始まります。",
    description:
      "Query error naming a table that does not exist; {table} is the name from the query, {accounts} and {prices} are example system table names left untranslated",
  },
  "bql.errors.argumentCount_other": {
    message: "{name}() の引数は {count} 個です（{got} 個ではありません）。",
    description:
      "Query error for a function called with the wrong number of arguments; {name} is the function, {count} the number it takes and {got} the number the query gave",
  },
  "bql.errors.typeError": {
    message:
      "この比較または関数に対して値の型が正しくありません。列または関数が返す値を確認してください。",
    description:
      "Query error when a value has the wrong type for a comparison or function",
  },
  "bql.errors.nullFunctionArgument": {
    message:
      "この関数は {nullValue} 値を受け取るとエラーになります。先に {where} などで除外するか、集計してから関数を適用してください。",
    description:
      "Query error for a function that rejects NULL; {nullValue} is NULL and {where} is a BQL filter, both left untranslated",
  },
  "bql.errors.negateInventory": {
    message:
      "ポジションの符号を反転するには、{units} で数量の符号を反転して合計してください。数値の場合は、{numbers} を使い、通貨ごとにグループ化してください。",
    description:
      "Query error when negating an inventory; {units} and {numbers} are BQL expressions left untranslated",
  },
  "bql.errors.filterPositionCurrency": {
    message:
      "この関数は在庫を絞り込みます。まず {inventory} でポジションを集計してください。",
    description:
      "Query error when filtering a single position by currency; {inventory} is a BQL expression left untranslated",
  },
  "bql.errors.balancesWindowLots": {
    message:
      "この期間の売却には、期間開始前に購入したロットが含まれています。この期間の仕訳行を合計するには、{balances} を {postings} に置き換え、同じフィルターを使ってください。",
    description:
      "Query error when a balance report sells a lot opened before its date window; {balances} and {postings} are BQL statements left untranslated",
  },
  "bql.errors.printFrom": {
    message:
      "このクエリエンジンでは {printFrom} で絞り込めません。絞り込んだ行には {select} を、Beancount 構文の帳簿全体には条件なしの {print} を使用してください。",
    description:
      "Query error for PRINT FROM with a filter this query engine cannot apply; {printFrom}, {select} and {print} are BQL left untranslated",
  },
  "bql.errors.clearScope": {
    message:
      "このクエリエンジンは {clear} を無視します。収益と費用の残高はそのまま残り、利益の行も表示されません。{clear} を削除し、期間の利益は {earnings} で確認してください。",
    description:
      "Query error for FROM … CLEAR, which this query engine ignores; {clear} and {earnings} are BQL left untranslated",
  },
  "bql.errors.atValue": {
    message:
      "このクエリエンジンでは {atValue} を適用できません。{statement} は時価ではなく数量を返します。代わりに {replacement} を使用してください。",
    description:
      "Query error for BALANCES or JOURNAL … AT value; {atValue}, {statement} (BALANCES or JOURNAL) and {replacement} are BQL left untranslated",
  },
  "bql.errors.mixedComparison": {
    message:
      "このクエリエンジンでは、日付とテキストのように型の異なる値を比較できません。比較すると、何も知らせずに偽を返します。日付なら {date}、数値なら引用符なしの {number} のように、同じ型の値を比較してください。",
    description:
      "Query error for comparing values of different types; {date} and {number} are BQL examples left untranslated",
  },
  "bql.errors.quotedColumn": {
    message:
      "二重引用符で囲むと、{quoted} はここでは {column} 列ではなくテキストになります。列名は引用符なしで {column} と書いてください。",
    description:
      "Query error for a column name written in double quotes; {quoted} is the quoted spelling from the query and {column} the bare column name",
  },
  "bql.errors.starAlias": {
    message:
      "ここでは {starAlias} はサポートされていません。すべての列がその 1 つの名前で返されます。別名なしの {star} を使うか、必要な列を指定してください。",
    description:
      "Query error for an alias on SELECT *; {starAlias} and {star} are BQL left untranslated",
  },
  "bql.errors.compositeComparison": {
    message:
      "このクエリエンジンでは、集合、ポジション、インベントリ、金額、メタデータ、エントリを = や != で比較できません。結果は常に偽になります。代わりに長さ、数値、名前などの単純な値を比較してください。",
    description:
      "Query error for comparing composite values with = or !=; = and != are BQL operators left untranslated",
  },
  "bql.errors.inventoryGroupBy": {
    message:
      "{groupBy} では、インベントリや集合をキーとして使えません。{distinct} で各値を 1 回ずつ一覧にするか、{column} などの単純な列でグループ化してください。",
    description:
      "Query error for grouping by an inventory or set; {groupBy}, {distinct} and {column} are BQL left untranslated",
  },
  "bql.errors.orderByLookups": {
    message:
      "このクエリは大きすぎて並べ替えられません。選択した列の数に対して {orderBy} のキーが多すぎます。キーを減らすか、選択する列を減らしてください。",
    description:
      "Query error when ORDER BY has too many keys for the selected columns; {orderBy} is BQL left untranslated",
  },
  "bql.errors.selectColumns": {
    message:
      "このクエリは列を多く要求しすぎています。{star} はそれぞれ、それが表すすべての列として数えられます。必要な列を指定するか、{star} は {select} ごとに 1 つにしてください。",
    description:
      "Query error when a query selects too many columns; {star} and {select} are BQL left untranslated",
  },
  "bql.errors.rowWork": {
    message:
      "このクエリは、この帳簿の各行に対する処理が多すぎます。{in} のリスト、テキスト、式を短くするか、選択する列を減らすか、複数のクエリに分けてください。",
    description:
      "Query error when a query is too large for the ledger it runs on; {in} is BQL left untranslated",
  },
  "bql.errors.callBytes": {
    message:
      "{name}() は各行で長すぎる文字列を作る可能性があります。処理するテキストを短くするか、テキスト関数の入れ子を減らすか、クエリの外で文字列を作成してください。",
    description:
      "Query error when a string function could build a string over the size limit; {name} is the BQL function name from the query",
  },
  "page.bql.query": {
    message: "クエリ",
    description: "Sidebar navigation label for the BQL query page",
  },
  "page.bql.queryResult": {
    message: "クエリ結果",
    description: "Label for a query result section header",
  },
  "page.bql.largeResultHint": {
    message:
      "ここでは表示中の行のみ利用できます。CSV ファイルにはすべての行が含まれます（合計：{count}）。",
    description:
      "Screen-reader note on a result too long to render every row; {count} is the total row count",
  },
  "page.bql.unknownResultType": {
    message: "不明な結果タイプ",
    description: "Message when query result type is not recognized",
  },
  "page.bql.noDataReturnedFromQuery": {
    message: "クエリからデータが返されませんでした",
    description: "Message when a query returns no data",
  },
};

export default jaBql;
