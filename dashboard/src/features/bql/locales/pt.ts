export interface TranslationEntry {
  message: string;
  description: string;
}

const ptBql: Record<string, TranslationEntry> = {
  "bql.queryEditorLabel": {
    message: "Consulta BQL",
    description: "Accessible name of the field for writing a BQL query",
  },
  "bql.executeQuery": {
    message: "Executar consulta",
    description: "Button text to execute query",
  },
  "bql.executing": {
    message: "Executando...",
    description: "Button text when query is executing",
  },
  "bql.queryShortcutHint": {
    message:
      "Pressione Cmd+Enter (Mac) ou Ctrl+Enter (Windows/Linux) para executar a consulta",
    description: "Hint text for query keyboard shortcut",
  },
  "bql.queryTooLongForAddress": {
    message:
      "Esta consulta é longa demais para o endereço da página, então um favorito ou link para esta página não a incluirá. Ela está salva no histórico de consultas.",
    description:
      "Note below the query editor after running a query too long for the page address; Query History is the section heading below",
  },
  "bql.queryHistory": {
    message: "Histórico de consultas",
    description: "Section title for query history",
  },
  "bql.downloadCSV": {
    message: "Baixar CSV",
    description: "Button text to download query results as CSV",
  },
  "bql.noQueryHistory": {
    message:
      "Nenhuma consulta executada ainda. Digite uma consulta acima para começar.",
    description: "Empty state message when no queries have been executed",
  },
  "bql.deleteQuery": {
    message: "Excluir consulta",
    description: "Button text to delete a query from history",
  },
  "bql.rowCount": {
    message: "Linhas: {count}",
    description: "Row count for large query results",
  },
  "bql.textResultStatus": {
    message: "A consulta retornou texto.",
    description: "Screen reader announcement when a BQL query returns text",
  },
  "bql.emptyResultStatus": {
    message: "A consulta não retornou resultados.",
    description:
      "Screen reader announcement when a BQL query returns no result",
  },
  "bql.errors.storedQueryNotFound": {
    message: "A consulta salva “{name}” não foi encontrada.",
    description: "The stored query requested by its {name} does not exist",
  },
  "bql.errors.storedQueryNames": {
    message: "Escolha uma das consultas salvas pelo nome. {names}",
    description:
      "The run command needs a query name; {names} lists the available names",
  },
  "bql.errors.noStoredQueries": {
    message: "Este livro contábil não tem consultas salvas.",
    description: "The ledger contains no stored queries to run",
  },
  "bql.errors.storedQueryOneName": {
    message:
      "Informe o nome de uma única consulta salva. Coloque nomes com espaços entre aspas.",
    description: "The run command takes a single name, which can be quoted",
  },
  "bql.errors.storedQueryMalformedName": {
    message:
      "Confira as aspas e as barras invertidas no nome da consulta salva.",
    description:
      "The name in a run command has an unclosed quote or incomplete escape",
  },
  "bql.errors.storedQuerySyntax": {
    message:
      "A consulta salva tem um erro de sintaxe. Confira seu BQL no arquivo do livro contábil.",
    description: "The BQL body of the selected stored query cannot be parsed",
  },
  "bql.errors.unknownColumn": {
    message:
      "Coluna desconhecida “{column}”. Verifique a grafia em relação às colunas que esta consulta pode selecionar.",
    description:
      "Query error naming a column the query referenced that does not exist; {column} is the identifier from the query",
  },
  "bql.errors.syntaxError": {
    message:
      "Erro de sintaxe perto de “{token}” no caractere {position}. Verifique a consulta a partir desse ponto.",
    description:
      "Query error for a BQL parse failure; {token} is the unexpected token and {position} its 1-based character position in the query",
  },
  "bql.errors.costColumn": {
    message:
      "A coluna {column} está indisponível. Use {replacement} para obter o custo com sinal do lançamento.",
    description:
      "{column} is a BQL column and {replacement} is its supported replacement",
  },
  "bql.errors.syntaxErrorOnLine": {
    message:
      "Erro de sintaxe perto de “{token}” na linha {line}, caractere {position}. Verifique a consulta a partir desse ponto.",
    description:
      "BQL parse failure in a multiline query. {token} is the unexpected token, {line} is its 1-based line, and {position} is its 1-based character on that line",
  },
  "bql.errors.dateLiteral": {
    message: "Insira uma data válida no formato AAAA-MM-DD, como {example}.",
    description: "{example} is a valid ISO date literal",
  },
  "bql.errors.decimalPrecision": {
    message:
      "Esse decimal tem dígitos significativos demais. Use menos dígitos ou divida o cálculo.",
    description: "A decimal literal exceeds the engine's precision",
  },
  "bql.errors.integerOverflow": {
    message:
      "O cálculo excede o intervalo numérico. Use números menores ou divida o cálculo.",
    description: "An integer calculation exceeds the engine's numeric range",
  },
  "bql.errors.joinstrArity": {
    message: "Use {replacement} com um único argumento.",
    description: "{replacement} is the supported BQL call to join a set",
  },
  "bql.errors.valueTarget": {
    message:
      "Informe a {fn} uma moeda definida neste livro-razão. Respeite exatamente as maiúsculas e minúsculas.",
    description: "{fn} is the BQL currency conversion function",
  },
  "bql.errors.orderByOrdinal": {
    message:
      "O número em {orderBy} deve apontar para uma coluna da lista de {select}.",
    description: "{orderBy} and {select} are BQL keywords",
  },
  "bql.errors.windowFunction": {
    message:
      "Omita {from} para aplicar a função de janela aos lançamentos. Se precisar de uma tabela com nome ou de uma subconsulta, remova a função de janela.",
    description: "{from} is the BQL keyword introducing the source rows",
  },
  "bql.errors.operatorChain": {
    message:
      "Divida a expressão longa. Para uma lista de comparações, use {in}.",
    description: "{in} shows BQL syntax for matching a list",
  },
  "bql.errors.unaryChain": {
    message: "Use menos operadores unários consecutivos.",
    description: "An expression contains too many consecutive unary operators",
  },
  "bql.errors.operatorTotal": {
    message:
      "Esta consulta tem operadores demais. Divida-a em consultas menores.",
    description: "A query exceeds the total operator limit",
  },
  "bql.errors.queryBytes": {
    message:
      "Esta consulta excede o limite de tamanho. Divida-a em consultas menores.",
    description: "A query exceeds the allowed text size",
  },
  "bql.errors.unclosedQuote": {
    message:
      "Acrescente as aspas de fechamento {quote} para as aspas no caractere {position}.",
    description:
      "{quote} is the missing closing delimiter and {position} is the position of the opening delimiter",
  },
  "bql.errors.typographicQuote": {
    message:
      "Substitua as aspas curvas {quote} no caractere {position} por aspas retas {apostrophe} ou {doubleQuote}.",
    description:
      "{quote} is the unsupported delimiter, {position} is its character position, and {apostrophe} and {doubleQuote} are straight quotes",
  },
  "bql.errors.unclosedQuoteOnLine": {
    message:
      "Acrescente as aspas de fechamento {quote} para as aspas na linha {line}, caractere {position}.",
    description:
      "{quote} is the missing closing delimiter. {line} and {position} locate the opening delimiter in a multiline query",
  },
  "bql.errors.typographicQuoteOnLine": {
    message:
      "Substitua as aspas curvas {quote} na linha {line}, caractere {position} por aspas retas {apostrophe} ou {doubleQuote}.",
    description:
      "{quote} is the typographic delimiter. {line} and {position} locate it in a multiline query. {apostrophe} and {doubleQuote} are the straight alternatives",
  },
  "bql.errors.invalidRegex": {
    message:
      "O padrão após ~ não é uma expressão regular válida. Verifique os colchetes e os escapes.",
    description:
      "Query error when the pattern after ~ is not a valid regular expression",
  },
  "bql.errors.dateArithmetic": {
    message:
      "Este mecanismo de consultas não consegue somar ou subtrair dias com + ou -. Use {dateAdd} para deslocar uma data e {dateDiff} para contar os dias entre duas datas.",
    description:
      "Query error for date arithmetic with + or -; {dateAdd} and {dateDiff} are BQL functions left untranslated",
  },
  "bql.errors.stringConcat": {
    message:
      "Este mecanismo de consultas não consegue unir texto com +. Combine os valores fora da consulta.",
    description:
      "Query error for joining text with +, which this query engine does not support",
  },
  "bql.errors.idColumn": {
    message:
      "A coluna “{column}” só funciona aqui como chave de {groupBy} ou dentro de {count}. Use {groupBy} {column} para obter uma linha por transação.",
    description:
      "Query error for the id column, which this query engine supports only as a GROUP BY key or inside count(); {column} is the column name, {groupBy} and {count} are BQL keywords left untranslated",
  },
  "bql.errors.ungroupedColumn": {
    message:
      "“{column}” deve constar em {groupBy} ou dentro de uma função de agregação como {sum} ou {first}.",
    description:
      "Query error for a column that is neither in GROUP BY nor aggregated; {column} is the identifier, {groupBy}, {sum} and {first} are BQL keywords left untranslated",
  },
  "bql.errors.unknownFunction": {
    message:
      "Não existe nenhuma função BQL chamada “{name}”. Verifique a grafia.",
    description:
      "Query error naming a BQL function that does not exist; {name} is the function name from the query",
  },
  "bql.errors.unknownTable": {
    message:
      "Não existe nenhuma tabela chamada “{table}”. As tabelas do sistema começam com #, como {accounts} ou {prices}.",
    description:
      "Query error naming a table that does not exist; {table} is the name from the query, {accounts} and {prices} are example system table names left untranslated",
  },
  "bql.errors.argumentCount_one": {
    message: "{name}() recebe {count} argumento, não {got}.",
    description:
      "Query error for a function called with the wrong number of arguments; {name} is the function, {count} the number it takes and {got} the number the query gave",
  },
  "bql.errors.argumentCount_many": {
    message: "{name}() recebe {count} argumentos, não {got}.",
    description:
      "Query error for a function called with the wrong number of arguments; {name} is the function, {count} the number it takes and {got} the number the query gave",
  },
  "bql.errors.argumentCount_other": {
    message: "{name}() recebe {count} argumentos, não {got}.",
    description:
      "Query error for a function called with the wrong number of arguments; {name} is the function, {count} the number it takes and {got} the number the query gave",
  },
  "bql.errors.typeError": {
    message:
      "Um valor tem o tipo errado para esta comparação ou função. Verifique o que a coluna ou a função retorna.",
    description:
      "Query error when a value has the wrong type for a comparison or function",
  },
  "bql.errors.nullFunctionArgument": {
    message:
      "Esta função falha com valores {nullValue}. Exclua-os primeiro, por exemplo com {where}, ou aplique a função após a agregação.",
    description:
      "Query error for a function that rejects NULL; {nullValue} is NULL and {where} is a BQL filter, both left untranslated",
  },
  "bql.errors.negateInventory": {
    message:
      "Para inverter o sinal das posições, some as unidades com sinal invertido usando {units}. Para números, use {numbers} e agrupe por moeda.",
    description:
      "Query error when negating an inventory; {units} and {numbers} are BQL expressions left untranslated",
  },
  "bql.errors.filterPositionCurrency": {
    message:
      "Esta função filtra um inventário. Some primeiro as posições com {inventory}.",
    description:
      "Query error when filtering a single position by currency; {inventory} is a BQL expression left untranslated",
  },
  "bql.errors.balancesWindowLots": {
    message:
      "Uma venda neste período usa um lote comprado antes do seu início. Para somar os lançamentos do período, substitua {balances} por {postings} e mantenha o mesmo filtro.",
    description:
      "Query error when a balance report sells a lot opened before its date window; {balances} and {postings} are BQL statements left untranslated",
  },
  "bql.errors.printFrom": {
    message:
      "Este mecanismo de consultas não consegue filtrar com {printFrom}. Use {select} para obter linhas filtradas, ou apenas {print} para o livro-razão inteiro em sintaxe Beancount.",
    description:
      "Query error for PRINT FROM with a filter this query engine cannot apply; {printFrom}, {select} and {print} are BQL left untranslated",
  },
  "bql.errors.clearScope": {
    message:
      "Este mecanismo de consultas ignora {clear}: os saldos de receitas e despesas ficariam como estão, sem linha de resultado. Remova {clear} e consulte o resultado do período com {earnings}.",
    description:
      "Query error for FROM … CLEAR, which this query engine ignores; {clear} and {earnings} are BQL left untranslated",
  },
  "bql.errors.atValue": {
    message:
      "Este mecanismo de consultas não consegue aplicar {atValue}: {statement} retornaria unidades, não valores de mercado. Use {replacement} em vez disso.",
    description:
      "Query error for BALANCES or JOURNAL … AT value; {atValue}, {statement} (BALANCES or JOURNAL) and {replacement} are BQL left untranslated",
  },
  "bql.errors.mixedComparison": {
    message:
      "Este mecanismo de consultas não consegue comparar valores de tipos diferentes, como uma data com um texto: responderia falso sem avisar. Compare valores do mesmo tipo, como {date} para uma data ou {number} sem aspas para um número.",
    description:
      "Query error for comparing values of different types; {date} and {number} are BQL examples left untranslated",
  },
  "bql.errors.quotedColumn": {
    message:
      "As aspas duplas tornam {quoted} um texto aqui, e não a coluna {column}. Escreva o nome da coluna sem aspas: {column}.",
    description:
      "Query error for a column name written in double quotes; {quoted} is the quoted spelling from the query and {column} the bare column name",
  },
  "bql.errors.starAlias": {
    message:
      "{starAlias} não é suportado aqui: todas as colunas voltariam com esse único nome. Use {star} sem alias ou indique as colunas de que precisa.",
    description:
      "Query error for an alias on SELECT *; {starAlias} and {star} are BQL left untranslated",
  },
  "bql.errors.compositeComparison": {
    message:
      "Este mecanismo de consultas não consegue comparar conjuntos, posições, inventários, valores, metadados ou lançamentos com = ou !=: responderia sempre falso. Compare valores simples, como comprimentos, números ou nomes.",
    description:
      "Query error for comparing composite values with = or !=; = and != are BQL operators left untranslated",
  },
  "bql.errors.inventoryGroupBy": {
    message:
      "{groupBy} não pode usar aqui um inventário ou um conjunto como chave. Liste cada um uma única vez com {distinct} ou agrupe por uma coluna simples como {column}.",
    description:
      "Query error for grouping by an inventory or set; {groupBy}, {distinct} and {column} are BQL left untranslated",
  },
  "bql.errors.orderByLookups": {
    message:
      "Esta consulta é grande demais para ser ordenada: {orderBy} tem chaves demais para tantas colunas selecionadas. Ordene por menos chaves ou selecione menos colunas.",
    description:
      "Query error when ORDER BY has too many keys for the selected columns; {orderBy} is BQL left untranslated",
  },
  "bql.errors.selectColumns": {
    message:
      "Esta consulta pede colunas demais: cada {star} conta como todas as colunas que representa. Indique as colunas de que precisa ou escreva um único {star} por {select}.",
    description:
      "Query error when a query selects too many columns; {star} and {select} are BQL left untranslated",
  },
  "bql.errors.rowWork": {
    message:
      "Esta consulta faz trabalho demais em cada linha deste livro-razão. Encurte as listas {in}, os textos e as expressões, selecione menos colunas ou divida-a em várias consultas.",
    description:
      "Query error when a query is too large for the ledger it runs on; {in} is BQL left untranslated",
  },
  "bql.errors.callBytes": {
    message:
      "{name}() pode gerar um texto longo demais em cada linha. Encurte o texto que ela processa, aninhe menos funções de texto ou gere o texto fora da consulta.",
    description:
      "Query error when a string function could build a string over the size limit; {name} is the BQL function name from the query",
  },
  "page.bql.query": {
    message: "Consulta",
    description: "Sidebar navigation label for the BQL query page",
  },
  "page.bql.queryResult": {
    message: "Resultado da consulta",
    description: "Label for a query result section header",
  },
  "page.bql.largeResultHint": {
    message:
      "Aqui só estão disponíveis as linhas visíveis. O arquivo CSV contém todas as linhas (total: {count}).",
    description:
      "Screen-reader note on a result too long to render every row; {count} is the total row count",
  },
  "page.bql.unknownResultType": {
    message: "Tipo de resultado desconhecido",
    description: "Message when query result type is not recognized",
  },
  "page.bql.noDataReturnedFromQuery": {
    message: "Nenhum dado retornado da consulta",
    description: "Message when a query returns no data",
  },
};

export default ptBql;
