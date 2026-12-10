import type { TranslationEntry } from "@/i18n";

const koBql: Record<string, TranslationEntry> = {
  "bql.queryEditorLabel": {
    message: "BQL 쿼리",
    description: "Accessible name of the field for writing a BQL query",
  },
  "bql.executeQuery": {
    message: "쿼리 실행",
    description: "Button text to execute query",
  },
  "bql.executing": {
    message: "실행 중...",
    description: "Button text when query is executing",
  },
  "bql.queryShortcutHint": {
    message: "Cmd+Enter(Mac) 또는 Ctrl+Enter(Windows/Linux)로 쿼리 실행",
    description: "Hint text for query keyboard shortcut",
  },
  "bql.queryTooLongForAddress": {
    message:
      "이 쿼리는 페이지 주소에 담기에는 너무 길어서 이 페이지의 북마크나 링크에 포함되지 않습니다. 쿼리 기록에 저장되어 있습니다.",
    description:
      "Note below the query editor after running a query too long for the page address; Query History is the section heading below",
  },
  "bql.queryHistory": {
    message: "쿼리 기록",
    description: "Section title for query history",
  },
  "bql.downloadCSV": {
    message: "CSV 다운로드",
    description: "Button text to download query results as CSV",
  },
  "bql.noQueryHistory": {
    message: "아직 실행된 쿼리가 없습니다. 위에 쿼리를 입력하여 시작하세요.",
    description: "Empty state message when no queries have been executed",
  },
  "bql.deleteQuery": {
    message: "쿼리 삭제",
    description: "Button text to delete a query from history",
  },
  "bql.rowCount": {
    message: "행: {count}",
    description: "Row count for large query results",
  },
  "bql.textResultStatus": {
    message: "쿼리가 텍스트를 반환했습니다.",
    description: "Screen reader announcement when a BQL query returns text",
  },
  "bql.emptyResultStatus": {
    message: "쿼리가 결과를 반환하지 않았습니다.",
    description:
      "Screen reader announcement when a BQL query returns no result",
  },
  "bql.errors.storedQueryNotFound": {
    message: "저장된 쿼리 ‘{name}’을(를) 찾을 수 없습니다.",
    description: "The stored query requested by its {name} does not exist",
  },
  "bql.errors.storedQueryNames": {
    message: "저장된 쿼리 중 하나를 이름으로 선택하세요. {names}",
    description:
      "The run command needs a query name; {names} lists the available names",
  },
  "bql.errors.noStoredQueries": {
    message: "이 장부에 저장된 쿼리가 없습니다.",
    description: "The ledger contains no stored queries to run",
  },
  "bql.errors.storedQueryOneName": {
    message:
      "저장된 쿼리 이름을 하나만 입력하세요. 이름에 공백이 있으면 따옴표로 감싸세요.",
    description: "The run command takes a single name, which can be quoted",
  },
  "bql.errors.storedQueryMalformedName": {
    message: "저장된 쿼리 이름에 있는 따옴표와 역슬래시를 확인하세요.",
    description:
      "The name in a run command has an unclosed quote or incomplete escape",
  },
  "bql.errors.storedQuerySyntax": {
    message:
      "저장된 쿼리에 구문 오류가 있습니다. 장부 파일에서 해당 쿼리의 BQL을 확인하세요.",
    description: "The BQL body of the selected stored query cannot be parsed",
  },
  "bql.errors.unknownColumn": {
    message:
      "알 수 없는 열 “{column}”입니다. 이 쿼리에서 선택할 수 있는 열과 철자를 비교해 확인하세요.",
    description:
      "Query error naming a column the query referenced that does not exist; {column} is the identifier from the query",
  },
  "bql.errors.syntaxError": {
    message:
      "{position}번째 문자의 “{token}” 근처에 구문 오류가 있습니다. 그 위치부터 쿼리를 확인하세요.",
    description:
      "Query error for a BQL parse failure; {token} is the unexpected token and {position} its 1-based character position in the query",
  },
  "bql.errors.costColumn": {
    message:
      "{column} 열은 사용할 수 없습니다. 전기 항목의 부호 있는 원가를 보려면 {replacement}를 사용하세요.",
    description:
      "{column} is a BQL column and {replacement} is its supported replacement",
  },
  "bql.errors.syntaxErrorOnLine": {
    message:
      "{line}행 {position}번째 문자의 “{token}” 근처에 구문 오류가 있습니다. 그 위치부터 쿼리를 확인하세요.",
    description:
      "BQL parse failure in a multiline query. {token} is the unexpected token, {line} is its 1-based line, and {position} is its 1-based character on that line",
  },
  "bql.errors.dateLiteral": {
    message: "{example}처럼 YYYY-MM-DD 형식으로 유효한 날짜를 입력하세요.",
    description: "{example} is a valid ISO date literal",
  },
  "bql.errors.decimalPrecision": {
    message:
      "소수의 유효 자릿수가 너무 많습니다. 자릿수를 줄이거나 계산을 나누세요.",
    description: "A decimal literal exceeds the engine's precision",
  },
  "bql.errors.integerOverflow": {
    message:
      "계산 결과가 숫자 범위를 벗어났습니다. 더 작은 수를 사용하거나 계산을 나누세요.",
    description: "An integer calculation exceeds the engine's numeric range",
  },
  "bql.errors.joinstrArity": {
    message: "인수 하나를 받는 {replacement}를 사용하세요.",
    description: "{replacement} is the supported BQL call to join a set",
  },
  "bql.errors.valueTarget": {
    message:
      "{fn}에는 이 원장에 정의된 통화를 대소문자까지 일치시켜 지정하세요.",
    description: "{fn} is the BQL currency conversion function",
  },
  "bql.errors.orderByOrdinal": {
    message: "{orderBy}의 숫자는 {select} 목록에 있는 열을 가리켜야 합니다.",
    description: "{orderBy} and {select} are BQL keywords",
  },
  "bql.errors.windowFunction": {
    message:
      "전기 항목에 윈도 함수를 적용하려면 {from}을 생략하세요. 이름이 지정된 테이블이나 하위 쿼리가 필요하면 윈도 함수를 제거하세요.",
    description: "{from} is the BQL keyword introducing the source rows",
  },
  "bql.errors.operatorChain": {
    message: "긴 식을 나누세요. 여러 비교 조건에는 {in}을 사용하세요.",
    description: "{in} shows BQL syntax for matching a list",
  },
  "bql.errors.unaryChain": {
    message: "연속된 단항 연산자의 수를 줄이세요.",
    description: "An expression contains too many consecutive unary operators",
  },
  "bql.errors.operatorTotal": {
    message: "이 쿼리에 연산자가 너무 많습니다. 더 짧은 쿼리로 나누세요.",
    description: "A query exceeds the total operator limit",
  },
  "bql.errors.queryBytes": {
    message: "이 쿼리가 길이 제한을 초과합니다. 더 짧은 쿼리로 나누세요.",
    description: "A query exceeds the allowed text size",
  },
  "bql.errors.unclosedQuote": {
    message: "{position}번째 문자의 따옴표를 닫는 {quote}를 추가하세요.",
    description:
      "{quote} is the missing closing delimiter and {position} is the position of the opening delimiter",
  },
  "bql.errors.typographicQuote": {
    message:
      "{position}번째 문자의 굽은 따옴표 {quote}를 곧은 따옴표 {apostrophe} 또는 {doubleQuote}로 바꾸세요.",
    description:
      "{quote} is the unsupported delimiter, {position} is its character position, and {apostrophe} and {doubleQuote} are straight quotes",
  },
  "bql.errors.unclosedQuoteOnLine": {
    message:
      "{line}행 {position}번째 문자의 따옴표를 닫는 {quote}를 추가하세요.",
    description:
      "{quote} is the missing closing delimiter. {line} and {position} locate the opening delimiter in a multiline query",
  },
  "bql.errors.typographicQuoteOnLine": {
    message:
      "{line}행 {position}번째 문자의 굽은 따옴표 {quote}를 곧은 따옴표 {apostrophe} 또는 {doubleQuote}로 바꾸세요.",
    description:
      "{quote} is the typographic delimiter. {line} and {position} locate it in a multiline query. {apostrophe} and {doubleQuote} are the straight alternatives",
  },
  "bql.errors.invalidRegex": {
    message:
      "~ 뒤의 패턴은 올바른 정규식이 아닙니다. 괄호와 이스케이프를 확인하세요.",
    description:
      "Query error when the pattern after ~ is not a valid regular expression",
  },
  "bql.errors.dateArithmetic": {
    message:
      "이 쿼리 엔진은 + 또는 -로 날짜를 더하거나 뺄 수 없습니다. 날짜를 옮기려면 {dateAdd}, 두 날짜 사이의 일수를 세려면 {dateDiff}를 사용하세요.",
    description:
      "Query error for date arithmetic with + or -; {dateAdd} and {dateDiff} are BQL functions left untranslated",
  },
  "bql.errors.stringConcat": {
    message:
      "이 쿼리 엔진은 +로 텍스트를 이어 붙일 수 없습니다. 값은 쿼리 밖에서 합치세요.",
    description:
      "Query error for joining text with +, which this query engine does not support",
  },
  "bql.errors.idColumn": {
    message:
      "“{column}” 열은 여기에서 {groupBy} 키로 쓰거나 {count} 안에서만 사용할 수 있습니다. 거래당 한 행을 얻으려면 {groupBy} {column}을(를) 사용하세요.",
    description:
      "Query error for the id column, which this query engine supports only as a GROUP BY key or inside count(); {column} is the column name, {groupBy} and {count} are BQL keywords left untranslated",
  },
  "bql.errors.ungroupedColumn": {
    message:
      "“{column}”은(는) {groupBy}에 포함하거나 {sum} 또는 {first} 같은 집계 함수로 감싸야 합니다.",
    description:
      "Query error for a column that is neither in GROUP BY nor aggregated; {column} is the identifier, {groupBy}, {sum} and {first} are BQL keywords left untranslated",
  },
  "bql.errors.unknownFunction": {
    message: "“{name}”(이)라는 BQL 함수가 없습니다. 철자를 확인하세요.",
    description:
      "Query error naming a BQL function that does not exist; {name} is the function name from the query",
  },
  "bql.errors.unknownTable": {
    message:
      "“{table}”(이)라는 테이블이 없습니다. 시스템 테이블은 {accounts}나 {prices}처럼 #으로 시작합니다.",
    description:
      "Query error naming a table that does not exist; {table} is the name from the query, {accounts} and {prices} are example system table names left untranslated",
  },
  "bql.errors.argumentCount_other": {
    message: "{name}()의 인수는 {got}개가 아니라 {count}개입니다.",
    description:
      "Query error for a function called with the wrong number of arguments; {name} is the function, {count} the number it takes and {got} the number the query gave",
  },
  "bql.errors.typeError": {
    message:
      "이 비교 또는 함수에 맞지 않는 형식의 값이 있습니다. 열이나 함수가 반환하는 값을 확인하세요.",
    description:
      "Query error when a value has the wrong type for a comparison or function",
  },
  "bql.errors.nullFunctionArgument": {
    message:
      "이 함수는 {nullValue} 값에서 오류가 납니다. 먼저 {where} 같은 조건으로 이 값을 제외하거나 집계한 뒤 함수를 적용하세요.",
    description:
      "Query error for a function that rejects NULL; {nullValue} is NULL and {where} is a BQL filter, both left untranslated",
  },
  "bql.errors.negateInventory": {
    message:
      "포지션의 부호를 바꾸려면 {units}로 부호를 바꾼 수량을 합산하세요. 숫자의 부호를 바꾸려면 {numbers}를 사용하고 통화별로 그룹화하세요.",
    description:
      "Query error when negating an inventory; {units} and {numbers} are BQL expressions left untranslated",
  },
  "bql.errors.filterPositionCurrency": {
    message:
      "이 함수는 보유 내역을 필터링합니다. {inventory}로 포지션을 먼저 합산하세요.",
    description:
      "Query error when filtering a single position by currency; {inventory} is a BQL expression left untranslated",
  },
  "bql.errors.balancesWindowLots": {
    message:
      "이 기간의 매도 중에는 기간 시작 전에 매수한 로트가 포함되어 있습니다. 기간 내 기입 항목을 합산하려면 {balances}를 {postings}로 바꾸고 같은 필터를 유지하세요.",
    description:
      "Query error when a balance report sells a lot opened before its date window; {balances} and {postings} are BQL statements left untranslated",
  },
  "bql.errors.printFrom": {
    message:
      "이 쿼리 엔진은 {printFrom}(으)로 필터링할 수 없습니다. 필터링된 행에는 {select}을(를), Beancount 구문의 전체 원장에는 조건 없는 {print}을(를) 사용하세요.",
    description:
      "Query error for PRINT FROM with a filter this query engine cannot apply; {printFrom}, {select} and {print} are BQL left untranslated",
  },
  "bql.errors.clearScope": {
    message:
      "이 쿼리 엔진은 {clear}을(를) 무시합니다. 수익과 비용 잔액이 그대로 남고 이익 행도 나타나지 않습니다. {clear}을(를) 제거하고 기간 이익은 {earnings}(으)로 확인하세요.",
    description:
      "Query error for FROM … CLEAR, which this query engine ignores; {clear} and {earnings} are BQL left untranslated",
  },
  "bql.errors.atValue": {
    message:
      "이 쿼리 엔진은 {atValue}을(를) 적용할 수 없습니다. {statement}은(는) 시장 가치가 아니라 수량을 반환합니다. 대신 {replacement}을(를) 사용하세요.",
    description:
      "Query error for BALANCES or JOURNAL … AT value; {atValue}, {statement} (BALANCES or JOURNAL) and {replacement} are BQL left untranslated",
  },
  "bql.errors.mixedComparison": {
    message:
      "이 쿼리 엔진은 날짜와 텍스트처럼 형식이 다른 값을 비교할 수 없습니다. 아무 경고 없이 거짓으로 답하게 됩니다. 날짜에는 {date}, 숫자에는 따옴표 없는 {number}처럼 같은 형식의 값을 비교하세요.",
    description:
      "Query error for comparing values of different types; {date} and {number} are BQL examples left untranslated",
  },
  "bql.errors.quotedColumn": {
    message:
      "큰따옴표를 쓰면 {quoted}은(는) 여기서 {column} 열이 아니라 텍스트가 됩니다. 열 이름은 따옴표 없이 {column}(으)로 쓰세요.",
    description:
      "Query error for a column name written in double quotes; {quoted} is the quoted spelling from the query and {column} the bare column name",
  },
  "bql.errors.starAlias": {
    message:
      "여기서는 {starAlias}을(를) 지원하지 않습니다. 모든 열이 그 하나의 이름으로 반환됩니다. 별칭 없이 {star}을(를) 사용하거나 필요한 열을 지정하세요.",
    description:
      "Query error for an alias on SELECT *; {starAlias} and {star} are BQL left untranslated",
  },
  "bql.errors.compositeComparison": {
    message:
      "이 쿼리 엔진은 집합, 포지션, 인벤토리, 금액, 메타데이터, 항목을 = 또는 !=로 비교할 수 없습니다. 결과는 항상 거짓이 됩니다. 대신 길이, 숫자, 이름 같은 단순한 값을 비교하세요.",
    description:
      "Query error for comparing composite values with = or !=; = and != are BQL operators left untranslated",
  },
  "bql.errors.inventoryGroupBy": {
    message:
      "{groupBy}에서는 인벤토리나 집합을 키로 쓸 수 없습니다. {distinct}(으)로 각 값을 한 번씩 나열하거나 {column} 같은 단순한 열로 그룹화하세요.",
    description:
      "Query error for grouping by an inventory or set; {groupBy}, {distinct} and {column} are BQL left untranslated",
  },
  "bql.errors.orderByLookups": {
    message:
      "이 쿼리는 너무 커서 정렬할 수 없습니다. 선택한 열 수에 비해 {orderBy} 키가 너무 많습니다. 정렬 키를 줄이거나 선택하는 열을 줄이세요.",
    description:
      "Query error when ORDER BY has too many keys for the selected columns; {orderBy} is BQL left untranslated",
  },
  "bql.errors.selectColumns": {
    message:
      "이 쿼리는 열을 너무 많이 요청합니다. 각 {star}은(는) 그것이 나타내는 모든 열로 계산됩니다. 필요한 열을 지정하거나 {select}마다 {star}을(를) 하나만 쓰세요.",
    description:
      "Query error when a query selects too many columns; {star} and {select} are BQL left untranslated",
  },
  "bql.errors.rowWork": {
    message:
      "이 쿼리는 이 원장의 각 행에서 처리할 작업이 너무 많습니다. {in} 목록, 텍스트, 식을 줄이거나, 선택하는 열을 줄이거나, 여러 쿼리로 나누세요.",
    description:
      "Query error when a query is too large for the ledger it runs on; {in} is BQL left untranslated",
  },
  "bql.errors.callBytes": {
    message:
      "{name}()이(가) 각 행에서 너무 긴 문자열을 만들 수 있습니다. 처리하는 텍스트를 줄이거나, 텍스트 함수를 덜 중첩하거나, 쿼리 밖에서 문자열을 만드세요.",
    description:
      "Query error when a string function could build a string over the size limit; {name} is the BQL function name from the query",
  },
  "page.bql.query": {
    message: "쿼리",
    description: "Sidebar navigation label for the BQL query page",
  },
  "page.bql.queryResult": {
    message: "쿼리 결과",
    description: "Label for a query result section header",
  },
  "page.bql.largeResultHint": {
    message:
      "여기에서는 보이는 행만 사용할 수 있습니다. CSV 파일에는 모든 행이 포함됩니다(총 {count}).",
    description:
      "Screen-reader note on a result too long to render every row; {count} is the total row count",
  },
  "page.bql.unknownResultType": {
    message: "알 수 없는 결과 유형",
    description: "Message when query result type is not recognized",
  },
  "page.bql.noDataReturnedFromQuery": {
    message: "쿼리에서 반환된 데이터가 없습니다",
    description: "Message when a query returns no data",
  },
};

export default koBql;
