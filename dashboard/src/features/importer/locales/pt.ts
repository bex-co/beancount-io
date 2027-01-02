export interface TranslationEntry {
  message: string;
  description: string;
}

const ptImporter: Record<string, TranslationEntry> = {
  "importer.access.signedOut": {
    message: "Entre para importar transações para este livro-razão.",
    description: "Explanation when a signed-out visitor opens the importer",
  },
  "importer.access.title": {
    message: "Importação indisponível",
    description: "Title when the importer cannot be used",
  },
  "importer.access.readOnly": {
    message:
      "Você tem acesso somente de leitura a este livro. Importar transações exige acesso de escrita. Você ainda pode explorar o diário, os arquivos e as consultas.",
    description: "Explanation when the user cannot write to the ledger",
  },
  "importer.access.unresolved": {
    message:
      "Não foi possível confirmar o acesso de escrita. A importação fica indisponível até que suas permissões do livro sejam confirmadas.",
    description: "Explanation when ledger write permissions are unavailable",
  },
  // Premium Banner

  // File Upload
  "importer.upload.fileSizeError": {
    message:
      "Este arquivo excede o limite de 10 MB. Por favor, tente um arquivo menor.",
    description: "Error message when file size exceeds limit",
  },
  "importer.upload.unsupportedFormatError": {
    message:
      "Este tipo de arquivo não é suportado. Por favor, use um arquivo CSV, PDF, OFX ou imagem (JPEG, PNG, GIF, WebP).",
    description: "Error message for unsupported file format",
  },
  "importer.upload.unsupportedImageError": {
    message:
      "Imagens {format} não podem ser lidas. Salve ou exporte a imagem como JPEG ou PNG e envie esse arquivo.",
    description:
      "Refusal of an image the AI parser cannot read, such as an iPhone photo; {format} is its format such as HEIC, TIFF or SVG",
  },
  "importer.upload.spreadsheetFormatError": {
    message:
      "Arquivos de planilha ({extension}) ainda não são suportados. No seu aplicativo de planilhas, salve ou exporte a planilha como CSV UTF-8 e envie esse arquivo.",
    description:
      "Refusal of a spreadsheet upload, with how to save it as CSV; {extension} is the file's extension such as .xlsx",
  },
  "importer.upload.parsingFile": {
    message: "Lendo seu arquivo\u2026",
    description: "Loading message while parsing file",
  },
  "importer.upload.chooseDifferentFile": {
    message: "Escolher outro arquivo",
    description: "Button to select a different file",
  },
  "importer.upload.dragAndDrop": {
    message: "Solte seu arquivo aqui",
    description: "Instructions for drag and drop upload",
  },
  "importer.upload.supportedFormats": {
    message: "Suporta CSV, PDF, OFX e imagens até 10 MB",
    description: "Supported file formats hint",
  },
  "importer.upload.csvRowLimit_one": {
    message: "Arquivos CSV podem ter até {count} linha",
    description:
      "Upload hint: the most rows one CSV import takes, plural form one",
  },
  "importer.upload.csvRowLimit_many": {
    message: "Arquivos CSV podem ter até {count} linhas",
    description:
      "Upload hint: the most rows one CSV import takes, plural form many",
  },
  "importer.upload.csvRowLimit_other": {
    message: "Arquivos CSV podem ter até {count} linhas",
    description:
      "Upload hint: the most rows one CSV import takes, plural form other",
  },
  "importer.upload.chooseFile": {
    message: "Procurar arquivos",
    description: "Button to open file picker",
  },
  "importer.upload.csvFormatExample": {
    message: "Referência de formato CSV",
    description: "Label for CSV format example section",
  },
  "importer.upload.csvFormatHint": {
    message:
      "Use colunas para Data, Descrição e Valor, e Beneficiário se o seu arquivo tiver essa coluna; as outras colunas, como Saldo, são ignoradas. As linhas acima da linha de cabeçalho, como o nome da conta ou o período do extrato, são ignoradas. A coluna de data também pode se chamar Transaction Date, Posting Date, Post Date ou Booking Date. As datas podem ser escritas 2026-08-25, 08/25/2026, 25/08/2026, 25.08.2026 ou 25 Aug 2026, e se o dia ou o mês vem primeiro é deduzido do arquivo. Valores negativos representam despesas. Os valores devem ser importados com exatidão — valores que perderiam dígitos são sinalizados para que você possa encurtá-los antes de continuar.",
    description: "Instructions for CSV file format",
  },
  "importer.upload.aiProcessingHint": {
    message:
      "PDFs, arquivos OFX e imagens são analisados automaticamente com IA — sem formatação manual.",
    description: "Hint about AI processing for non-CSV files",
  },

  // Parsing Progress
  "importer.parsing.detectingFormat": {
    message: "Detectando formato do arquivo...",
    description: "Message while detecting file format",
  },
  "importer.parsing.clientParsing": {
    message: "Analisando CSV no seu dispositivo...",
    description: "Message during client-side CSV parsing",
  },
  "importer.parsing.serverParsing": {
    message: "Processando com IA (isso pode levar de 5 a 15 segundos)...",
    description: "Message during server-side AI parsing",
  },
  "importer.parsing.processing": {
    message: "Processando...",
    description: "Generic processing message",
  },
  "importer.parsing.serverParsingDescription": {
    message: "Usando IA para extrair dados de transações do seu arquivo",
    description: "Description of AI parsing process",
  },
  "importer.parsing.clientParsingDescription": {
    message: "Processamento local rápido para formato CSV padrão",
    description: "Description of local CSV parsing",
  },

  // Parse Errors
  "importer.error.uploadDifferentFile": {
    message: "Carregar outro arquivo",
    description: "Button to upload a different file after error",
  },
  "importer.aiOffer.title": {
    message: "Não conseguimos ler as colunas deste CSV",
    description:
      "Title when a CSV's columns could not be read by the free client parser",
  },
  "importer.aiOffer.description": {
    message:
      "A importação inteligente lê gratuitamente arquivos CSV com as colunas Data, Descrição e Valor, e Beneficiário se houver. Este arquivo pode ser lido com IA, o que usa seus tokens de IA.",
    description:
      "Explains the free CSV format and that AI parsing spends AI tokens",
  },
  "importer.aiOffer.reason.malformed": {
    message:
      "O registro {record} não é um CSV válido: há aspas não fechadas ou texto depois de aspas de fechamento.",
    description:
      "Why the free reading refused a CSV: a record breaks CSV quoting; {record} is the record's number in the file",
  },
  "importer.aiOffer.reason.columns": {
    message:
      "A linha de cabeçalho não nomeia exatamente uma vez cada uma das colunas Data, Descrição e Valor, ou nomeia mais de uma coluna Beneficiário.",
    description:
      "Why the free reading refused a CSV: its header lacks a date, description or amount column, names one twice, or names more than one payee column",
  },
  "importer.aiOffer.reason.columnsOnLine": {
    message:
      "O cabeçalho na linha {line} não nomeia exatamente uma vez cada uma das colunas Data, Descrição e Valor, ou nomeia mais de uma coluna Beneficiário.",
    description:
      "Why the free reading refused a CSV: its header row, found below lines it skipped, lacks a date, description or amount column, names one twice, or names more than one payee column; {line} is the header's line number in the file",
  },
  "importer.aiOffer.reason.unknownHeader": {
    message:
      "A linha {line} parece ser uma linha de cabeçalho, mas a importação inteligente não conhece estes nomes de coluna: {columns}.",
    description:
      "Why the free reading refused a CSV: the line above its transactions names columns, but in words Smart Import does not read; {line} is that line's number in the file and {columns} its cells as a list",
  },
  "importer.aiOffer.reason.currencyColumn": {
    message:
      "A coluna {column} dá a cada linha sua própria moeda, mas a importação gratuita lança todas as linhas na única moeda que você escolher.",
    description:
      "Why the free reading refused a CSV: it has a currency column; {column} is the column's name as the file writes it",
  },
  "importer.aiOffer.reason.directionColumn": {
    message:
      "A coluna {column} indica se cada linha é um débito ou um crédito, mas a importação gratuita tira isso do sinal de cada valor.",
    description:
      "Why the free reading refused a CSV: a column of DEBIT/CREDIT words beside unsigned amounts; {column} is the column's name",
  },
  "importer.aiOffer.reason.unnamedDirectionColumn": {
    message:
      "A coluna {position}, que não tem nome, indica se cada linha é um débito ou um crédito, mas a importação gratuita tira isso do sinal de cada valor.",
    description:
      "Why the free reading refused a CSV: a column with a blank header holding debit/credit words (such as S/H) beside unsigned amounts; {position} is the column's place in the header, counting from 1",
  },
  "importer.aiOffer.reason.amountColumn": {
    message:
      "A coluna {column} contém outro valor, mas a importação gratuita usa o valor de cada linha somente da coluna Valor.",
    description:
      "Why the free reading refused a CSV: a second amount column such as Debit, Credit or Withdrawals; {column} is the column's name",
  },
  "importer.aiOffer.parseWithAi": {
    message: "Analisar com IA (usa tokens de IA)",
    description:
      "Button that parses the unreadable CSV with AI, spending AI tokens",
  },
  "importer.error.aiQuotaReached": {
    message: "Você usou os tokens de IA deste mês",
    description:
      "Title when AI parsing of a CSV is refused because the month's AI tokens are used up",
  },
  "importer.error.aiQuotaReachedCsv": {
    message:
      "A análise com IA volta a ficar disponível no próximo mês ou com Premium. Um CSV com as colunas Data, Beneficiário, Descrição e Valor continua a ser importado gratuitamente.",
    description:
      "Explains when AI parsing returns and that a well-formed CSV still imports for free",
  },
  "importer.error.premiumRequired": {
    message: "Recurso premium necessário",
    description: "Title for premium required error",
  },
  "importer.error.premiumRequiredDescription": {
    message: "O tipo de arquivo atual requer análise por IA",
    description: "Description of why premium is required",
  },
  "importer.error.upgradeToPlan": {
    message: "Atualizar para {plan}",
    description:
      "Heading over the paywall's upgrade button; {plan} is the plan the button recommends (the next tier up).",
  },
  "importer.error.upgradePlan": {
    message: "Atualizar o plano",
    description:
      "Heading over the paywall's upgrade button when no higher self-serve plan exists.",
  },
  "importer.error.upgradeDescription": {
    message: "Analise arquivos PDF, OFX e imagens automaticamente com IA",
    description: "Description of premium parsing features",
  },
  "importer.error.upgradeNow": {
    message: "Atualizar agora",
    description: "Button text to start upgrade process",
  },
  "importer.error.or": {
    message: "Ou",
    description: "Separator between upgrade and CSV options",
  },
  "importer.error.useCsvFormat": {
    message: "Usar formato CSV",
    description: "Label for CSV alternative option",
  },
  "importer.error.csvFreeAccess": {
    message:
      "Arquivos CSV podem ser analisados gratuitamente sem acesso premium",
    description: "Description of free CSV parsing",
  },
  "importer.error.downloadCsvExample": {
    message: "Baixar exemplo CSV",
    description: "Button text to download CSV example file",
  },
  "importer.error.failedToParse": {
    message: "Falha ao analisar arquivo",
    description: "Title for parse failure error",
  },
  "importer.error.notUtf8": {
    message: "O arquivo não é texto UTF-8",
    description: "Title when an uploaded CSV is not UTF-8 text",
  },
  "importer.error.notUtf8Description": {
    message:
      "Este CSV tem caracteres que não são UTF-8 válido, então importá-lo alteraria o texto de beneficiários e descrições. Salve-o novamente como CSV UTF-8 no seu banco ou aplicativo de planilhas e envie esse arquivo.",
    description: "How to re-save a CSV that is not UTF-8 text",
  },
  "importer.error.emptyFile": {
    message: "Este arquivo está vazio",
    description: "Title when an uploaded CSV is empty",
  },
  "importer.error.emptyFileDescription": {
    message:
      "Este CSV não tem nada para importar. Exporte o extrato do seu banco novamente e envie o novo arquivo.",
    description: "What to do when an uploaded CSV has nothing in it",
  },
  "importer.error.tooManyRows": {
    message: "Este arquivo tem linhas demais",
    description: "Title when a CSV has more rows than one import takes",
  },
  "importer.error.tooManyRowsDescription_one": {
    message:
      "A importação inteligente lê até {count} linha de um único CSV. Divida o extrato em arquivos menores, por exemplo um por trimestre, e envie-os um de cada vez.",
    description:
      "How to import a CSV past the row limit {count}, plural form one",
  },
  "importer.error.tooManyRowsDescription_many": {
    message:
      "A importação inteligente lê até {count} linhas de um único CSV. Divida o extrato em arquivos menores, por exemplo um por trimestre, e envie-os um de cada vez.",
    description:
      "How to import a CSV past the row limit {count}, plural form many",
  },
  "importer.error.tooManyRowsDescription_other": {
    message:
      "A importação inteligente lê até {count} linhas de um único CSV. Divida o extrato em arquivos menores, por exemplo um por trimestre, e envie-os um de cada vez.",
    description:
      "How to import a CSV past the row limit {count}, plural form other",
  },
  "importer.error.tooManyRowsForAi": {
    message:
      "A IA não consegue listar todas as linhas deste arquivo em uma única importação. Divida o extrato em arquivos menores, por exemplo um por mês, e envie-os um de cada vez.",
    description:
      "How to import a PDF, OFX or image statement with more rows than AI parsing can return at once; the title is importer.error.tooManyRows",
  },
  "importer.error.unreadableFile": {
    message: "Não é possível ler este arquivo",
    description:
      "Title when the server refuses the uploaded file itself, such as an image format the AI cannot read",
  },
  "importer.error.unreadableFileDescription": {
    message:
      "A importação inteligente não consegue ler este arquivo como um extrato. Envie uma exportação CSV, PDF ou OFX do seu banco, ou salve uma foto do extrato como JPEG ou PNG e envie-a.",
    description:
      "What to upload instead when the server refuses the file itself; trying again would not help",
  },
  "importer.error.serverError": {
    message:
      "Ocorreu um erro no servidor ao processar seu arquivo. Por favor, tente novamente em alguns segundos.",
    description: "Description of server error",
  },
  // Preview Table
  "importer.preview.title": {
    message: "Visualizar dados importados",
    description: "Title for preview table",
  },
  "importer.preview.description": {
    message: "Revise as transações analisadas antes de configurar as contas",
    description: "Description for preview table",
  },
  "importer.preview.validCount": {
    message: "{count} válidas",
    description: "Badge label for valid transaction count ({count} rows)",
  },
  "importer.preview.validCount_one": {
    message: "{count} válida",
    description:
      "Badge label for valid transaction count, plural form for count category one",
  },
  "importer.preview.validCount_many": {
    message: "{count} válidas",
    description:
      "Badge label for valid transaction count, plural form for count category many",
  },
  "importer.preview.validCount_other": {
    message: "{count} válidas",
    description:
      "Badge label for valid transaction count, plural form for count category other",
  },
  "importer.preview.errorsCount": {
    message: "{count} erros",
    description: "Badge label for error transaction count ({count} rows)",
  },
  "importer.preview.errorsCount_one": {
    message: "{count} erro",
    description:
      "Badge label for error transaction count, plural form for count category one",
  },
  "importer.preview.errorsCount_many": {
    message: "{count} erros",
    description:
      "Badge label for error transaction count, plural form for count category many",
  },
  "importer.preview.errorsCount_other": {
    message: "{count} erros",
    description:
      "Badge label for error transaction count, plural form for count category other",
  },
  "importer.preview.errorsListedFirst": {
    message: "As linhas com erros aparecem primeiro.",
    description: "Note above a Preview of several pages",
  },
  "importer.preview.row": {
    message: "Linha",
    description: "Table header for row number column",
  },
  "importer.preview.fieldError": {
    message: "{field}: {message}",
    description:
      "Invalid preview row diagnostic: the localized column label, then its validation message",
  },
  "importer.configure.alreadyInLedger": {
    message: "Já está no livro em {date}",
    description:
      "Shown under an import row that matches an existing transaction on the same day, source account, amount and currency; {date} is the row's date",
  },
  "importer.configure.duplicatesFound_one": {
    message:
      "{count} linha corresponde a um lançamento que já está no livro e ficou desmarcada. Marque-a para importá-la mesmo assim.",
    description:
      "Status above the import table counting rows that match existing entries and were left unselected",
  },
  "importer.configure.duplicatesFound_many": {
    message:
      "{count} linhas correspondem a lançamentos que já estão no livro e ficaram desmarcadas. Marque-as para importá-las mesmo assim.",
    description:
      "Status above the import table counting rows that match existing entries and were left unselected",
  },
  "importer.configure.duplicatesFound_other": {
    message:
      "{count} linhas correspondem a lançamentos que já estão no livro e ficaram desmarcadas. Marque-as para importá-las mesmo assim.",
    description:
      "Status above the import table counting rows that match existing entries and were left unselected",
  },
  "importer.configure.maybeInLedger_one": {
    message: "{count} transação selecionada talvez já esteja no seu livro",
    description:
      "Title of the question beside Import about selected rows of which the ledger did not say whether it has them - interpolation: {count} is how many",
  },
  "importer.configure.maybeInLedger_many": {
    message: "{count} transações selecionadas talvez já estejam no seu livro",
    description:
      "Title of the question beside Import about selected rows of which the ledger did not say whether it has them - interpolation: {count} is how many",
  },
  "importer.configure.maybeInLedger_other": {
    message: "{count} transações selecionadas talvez já estejam no seu livro",
    description:
      "Title of the question beside Import about selected rows of which the ledger did not say whether it has them - interpolation: {count} is how many",
  },
  "importer.configure.notCheckedDescription": {
    message:
      "Não foi possível verificar o seu livro. Tente de novo daqui a pouco. Se você importar mesmo assim, o que já estiver no seu livro será contado duas vezes.",
    description:
      "What the question beside Import says when the ledger did not answer whether it has the selected rows. The buttons common.tryAgain, which checks again, and importer.configure.importAnyway follow",
  },
  "importer.configure.stillOpenDescription": {
    message:
      "Uma importação anterior ficou sem resposta, e as transações dela ainda podem ser adicionadas. Tente de novo daqui a pouco. Se você importar mesmo assim, o que for adicionado será contado duas vezes.",
    description:
      "What the question beside Import (importer.configure.maybeInLedger) says when an earlier import of some of the selected rows got no answer and the ledger does not show them yet. The buttons common.tryAgain, which checks again, and importer.configure.importAnyway follow",
  },
  "importer.configure.importAnyway": {
    message: "Importar mesmo assim",
    description:
      "Button that imports all selected rows, also those that were not checked against the ledger",
  },
  "importer.configure.importAnywayHint": {
    message:
      "Se as transações estiverem certas como estão, você pode importá-las mesmo assim.",
    description:
      "Follows common.errors.wouldBreakLedger beside Import, where the ledger refused the transactions for errors they would add. The button importer.configure.importAnyway follows",
  },
  "importer.configure.notChecked": {
    message: "Não verificada no seu livro",
    description:
      "Mark on an import row (a transaction) of which the ledger did not say whether it has it, in place of importer.configure.alreadyInLedger",
  },
  "importer.configure.sourceOpensAfterRow": {
    message: "{account} abre em {openedAt}, depois da linha {row} ({date}).",
    description:
      "Shown under Source Account when the ledger opens it after a selected row's date; {openedAt} is its open date, {row} the row number and {date} that row's date",
  },
  "importer.configure.sourceClosedBeforeRow": {
    message:
      "{account} foi encerrada em {closedAt}, antes da linha {row} ({date}).",
    description:
      "Shown under Source Account when the ledger closed it before a selected row's date; {closedAt} is its close date, {row} the row number and {date} that row's date",
  },
  "importer.preview.date": {
    message: "Data",
    description: "Table header for date column",
  },
  "importer.preview.payee": {
    message: "Beneficiário",
    description: "Table header for payee column",
  },
  "importer.preview.description_column": {
    message: "Descrição",
    description: "Table header for description column",
  },
  "importer.preview.amount": {
    message: "Valor",
    description: "Table header for amount column",
  },
  "importer.preview.noData": {
    message: "Nenhum dado para exibir",
    description: "Empty state message when no transactions",
  },
  "importer.preview.validationErrorsTitle": {
    message: "Erros de validação encontrados",
    description: "Alert title for validation errors",
  },
  "importer.preview.skippedLines": {
    message: "{count} linhas acima da linha de cabeçalho foram ignoradas.",
    description:
      "Preview notice: the file's header row was below its first line, and this many lines of text above it (an account name, a statement period, Excel's sep= line) were left out of the rows ({count} lines)",
  },
  "importer.preview.skippedLines_one": {
    message: "{count} linha acima da linha de cabeçalho foi ignorada.",
    description:
      "Preview notice that lines of text above the header row were skipped, plural form for count category one",
  },
  "importer.preview.skippedLines_many": {
    message: "{count} linhas acima da linha de cabeçalho foram ignoradas.",
    description:
      "Preview notice that lines of text above the header row were skipped, plural form for count category many",
  },
  "importer.preview.skippedLines_other": {
    message: "{count} linhas acima da linha de cabeçalho foram ignoradas.",
    description:
      "Preview notice that lines of text above the header row were skipped, plural form for count category other",
  },
  "importer.preview.recordWidthError": {
    message:
      "Este registro tem um número de campos diferente das colunas do arquivo. Exclua a linha ou corrija o arquivo e envie-o novamente.",
    description:
      "Shown on a preview row whose CSV record has more or fewer fields than the file's header (four without one); editing its cells cannot fix it",
  },
  "importer.preview.dateOrder.dayFirst": {
    message:
      "Nenhuma data deste arquivo tem um dia maior que 12, então as datas foram lidas com o dia primeiro: {example} é {date}.",
    description:
      "When no date decides day or month first, the order used; {example} is a date as the file writes it, {date} that date written out",
  },
  "importer.preview.dateOrder.monthFirst": {
    message:
      "Nenhuma data deste arquivo tem um dia maior que 12, então as datas foram lidas com o mês primeiro: {example} é {date}.",
    description:
      "When no date decides day or month first, the order used; {example} is a date as the file writes it, {date} that date written out",
  },
  "importer.preview.dateOrder.readDayFirst": {
    message: "Ler com o dia primeiro",
    description: "Button that re-reads the file's dates with the day first",
  },
  "importer.preview.dateOrder.readMonthFirst": {
    message: "Ler com o mês primeiro",
    description: "Button that re-reads the file's dates with the month first",
  },
  "importer.preview.validationErrorsMessage": {
    message:
      "Algumas linhas têm erros de validação. Por favor, corrija-os antes de continuar ou eles serão ignorados durante a importação.",
    description: "Alert message explaining validation errors",
  },
  "importer.preview.uploadDifferentFile": {
    message: "Carregar outro arquivo",
    description: "Button to go back to upload step",
  },
  "importer.preview.continueToConfig": {
    message: "Continuar para configurar",
    description: "Button to proceed to configuration step",
  },
  "importer.preview.dateFormat": {
    message: "AAAA-MM-DD",
    description: "Placeholder for date input format",
  },
  "importer.preview.payeePlaceholder": {
    message: "Nome do beneficiário",
    description: "Placeholder for payee input",
  },
  "importer.preview.descriptionPlaceholder": {
    message: "Descrição",
    description: "Placeholder for description input",
  },
  "importer.preview.amountPlaceholder": {
    message: "0.00",
    description: "Placeholder for amount input",
  },
  "importer.preview.clickToEdit": {
    message: "Clique para editar",
    description: "Placeholder text for editable cells",
  },
  "importer.preview.multilineHint": {
    message: "Enter salva. Shift+Enter adiciona uma linha.",
    description:
      "Hint under a multiline editable cell explaining the commit shortcut",
  },
  "importer.preview.actions": {
    message: "Ações",
    description: "Table header for actions column",
  },
  "importer.preview.deleteRow": {
    message: "Excluir linha {row}",
    description: "Aria label for delete row button",
  },
  "importer.preview.emptyFileTitle": {
    message: "Nenhuma transação encontrada",
    description: "Title when file is parsed but contains no data",
  },
  "importer.preview.emptyFileDescription": {
    message:
      "O arquivo foi analisado com sucesso, mas nenhum dado de transação foi encontrado. Verifique seu arquivo e tente novamente.",
    description: "Description when file is parsed but contains no data",
  },
  "importer.preview.retryUpload": {
    message: "Tentar outro arquivo",
    description: "Button text to retry file upload",
  },

  // Configure Step
  "importer.configure.title": {
    message: "Configurar definições de importação",
    description: "Title for configuration step",
  },
  "importer.configure.description": {
    message:
      "Defina a conta de origem e a moeda para todas as transações, depois atribua contas de destino para cada linha",
    description: "Description for configuration step",
  },
  "importer.configure.sourceAccount": {
    message: "Conta de origem",
    description: "Label for source account field",
  },
  "importer.configure.sourceAccountPlaceholder": {
    message: "Selecionar conta de origem...",
    description: "Placeholder for source account selector",
  },
  "importer.configure.sourceAccountHint": {
    message: "A conta bancária de onde vieram essas transações",
    description: "Hint text for source account field",
  },
  "importer.configure.purchasesPositive": {
    message: "Este arquivo mostra as compras como valores positivos",
    description:
      "Label of a switch under Source Account, shown for a credit card or other liability account: the uploaded file writes a purchase as 40.00 instead of -40.00",
  },
  "importer.configure.purchasesPositiveHint": {
    message:
      "Ativar esta opção inverte o sinal de cada valor, de modo que uma compra aumenta o que você deve.",
    description:
      "Hint under the switch 'This file lists purchases as positive amounts'",
  },
  "importer.configure.looksReversed": {
    message:
      "Os sinais parecem invertidos. Há abaixo compras positivas ou pagamentos negativos? Se sim, ative esta opção.",
    description:
      "Question under the switch 'This file lists purchases as positive amounts' when the rows look signed the other way round; 'below' is the table of rows",
  },
  "importer.configure.currency": {
    message: "Moeda",
    description: "Label for currency field",
  },
  "importer.configure.currencyHint": {
    message: "Moeda para todas as transações",
    description: "Hint text for currency field",
  },
  "importer.configure.currencyConflict_one": {
    message:
      "{count} linha ({rows}) está em {symbol} ({currencies}), mas esta importação a lançaria em {currency}.",
    description:
      "Import refusal: a selected row's amount carries a currency symbol that is not the chosen import currency. {count} is 1, {rows} the row number, {symbol} the symbol from the bank file (€, £…), {currencies} the currencies it can mean, {currency} the selected currency code",
  },
  "importer.configure.currencyConflict_many": {
    message:
      "{count} linhas ({rows}) estão em {symbol} ({currencies}), mas esta importação as lançaria em {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry a currency symbol other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.currencyConflict_other": {
    message:
      "{count} linhas ({rows}) estão em {symbol} ({currencies}), mas esta importação as lançaria em {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry a currency symbol other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.currencyCodeConflict_one": {
    message:
      "{count} linha ({rows}) está em {code}, mas esta importação a lançaria em {currency}.",
    description:
      "Import refusal: a selected row's amount carries an ISO currency code beside the number, as mBank's -1 234,56 PLN does, and it is not the chosen import currency. {count} is 1, {rows} the row number, {code} the code from the bank file (EUR, PLN…), {currency} the selected currency code",
  },
  "importer.configure.currencyCodeConflict_many": {
    message:
      "{count} linhas ({rows}) estão em {code}, mas esta importação as lançaria em {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry an ISO currency code other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.currencyCodeConflict_other": {
    message:
      "{count} linhas ({rows}) estão em {code}, mas esta importação as lançaria em {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry an ISO currency code other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.headerCurrencyConflict": {
    message:
      "O cabeçalho da coluna {column} indica que os valores estão em {headerCurrency}, mas esta importação os lançaria em {currency}.",
    description:
      "Import refusal: the bank file's amount column names its currency in its header, as N26's Amount (EUR) does, and the chosen import currency is another. {column} is the column's name as the file writes it, {headerCurrency} the currency its code names, or the currencies its symbol (€, £…) can mean as a localized or-list, {currency} the selected currency code",
  },
  "importer.configure.currencyConflictRemedy": {
    message:
      "Uma importação lança uma única moeda. Escolha a moeda dessas linhas ou desmarque-as e importe-as separadamente. Nada foi importado.",
    description:
      "How to resolve a currency conflict before importing: no conversion happens, so the user picks the matching currency or splits the file",
  },
  "importer.configure.assignTargetAccounts": {
    message: "Atribuir contas de destino",
    description: "Heading for account mapping section",
  },
  "importer.configure.back": {
    message: "Voltar",
    description: "Button to go back to previous step",
  },
  "importer.configure.importing": {
    message: "Importando...",
    description: "Button text while importing",
  },
  "importer.configure.importButton": {
    message: "Importar {count} transações",
    description:
      "Button text to import transactions with count (base key for pluralization)",
  },
  "importer.configure.importButton_one": {
    message: "Importar {count} transação",
    description: "Button text to import single transaction with count",
  },
  "importer.configure.importButton_other": {
    message: "Importar {count} transações",
    description: "Button text to import multiple transactions with count",
  },
  "importer.configure.importButton_many": {
    message: "Importar {count} transações",
    description: "Button text to import multiple transactions with count",
  },
  "importer.configure.partiallyImported_one": {
    message:
      "{count} transação, a primeira, foi importada e ficou desmarcada. O restante não foi importado: {message}",
    description:
      "A later import batch was refused after {count} rows landed, plural form one",
  },
  "importer.configure.partiallyImported_many": {
    message:
      "As primeiras {count} transações foram importadas e ficaram desmarcadas. O restante não foi importado: {message}",
    description:
      "A later import batch was refused after {count} rows landed, plural form many",
  },
  "importer.configure.partiallyImported_other": {
    message:
      "As primeiras {count} transações foram importadas e ficaram desmarcadas. O restante não foi importado: {message}",
    description:
      "A later import batch was refused after {count} rows landed, plural form other",
  },
  "importer.configure.partiallyUnconfirmed_one": {
    message:
      "{count} transação, a primeira, foi importada e ficou desmarcada. O restante não foi confirmado: {message}",
    description:
      "An import got no answer after {count} rows landed; {message} is the reason and importer.configure.importUnconfirmed, plural form one",
  },
  "importer.configure.partiallyUnconfirmed_many": {
    message:
      "As primeiras {count} transações foram importadas e ficaram desmarcadas. O restante não foi confirmado: {message}",
    description:
      "An import got no answer after {count} rows landed; {message} is the reason and importer.configure.importUnconfirmed, plural form many",
  },
  "importer.configure.partiallyUnconfirmed_other": {
    message:
      "As primeiras {count} transações foram importadas e ficaram desmarcadas. O restante não foi confirmado: {message}",
    description:
      "An import got no answer after {count} rows landed; {message} is the reason and importer.configure.importUnconfirmed, plural form other",
  },
  "importer.configure.unconfirmedTitle": {
    message: "Importação não confirmada",
    description:
      "Title of the message beside Import when no answer came back, so that the transactions may or may not be in the ledger",
  },
  "importer.configure.importUnconfirmed": {
    message:
      "É possível que as transações tenham sido adicionadas mesmo assim; verifique o Diário antes de importá-las novamente.",
    description:
      "Follows the reason an import failed when no answer came back from the ledger, so that the transactions may have been added. Shown beside Import, also alone",
  },
  "importer.configure.landedAfterAll": {
    message:
      "A importação ficou sem resposta, mas as linhas sinalizadas estão no seu livro.",
    description:
      "Takes the place of importer.configure.unconfirmedTitle and its text once the ledger shows the transactions of that import. The marks on the rows are importer.configure.alreadyInLedger, and the rows are no longer selected: avoid a word that also means selected",
  },
  "importer.configure.sourceAccountRequired": {
    message: "A conta de origem é obrigatória",
    description: "Validation error for missing source account",
  },
  "importer.configure.currencyRequired": {
    message: "A moeda é obrigatória",
    description: "Validation error for missing currency",
  },
  "importer.configure.atLeastOneTransaction": {
    message: "Pelo menos uma transação é necessária",
    description: "Validation error when no transactions",
  },
  "importer.configure.allSelectedNeedAccount": {
    message: "Todas as transações selecionadas devem ter uma conta de destino",
    description: "Validation error for selected transactions without account",
  },
  "importer.configure.atLeastOneSelected": {
    message: "Pelo menos uma transação deve ser selecionada",
    description: "Validation error when no transactions selected",
  },

  // Account Mapping Table
  "importer.accountMapping.searchPlaceholder": {
    message: "Pesquisar por descrição...",
    description: "Placeholder for search input",
  },
  "importer.accountMapping.filterByAmount": {
    message: "Filtrar por valor",
    description: "Placeholder for amount filter",
  },
  "importer.accountMapping.allAmounts": {
    message: "Todos os valores",
    description: "Filter option for all amounts",
  },
  "importer.accountMapping.positiveOnly": {
    message: "Zero ou positivos",
    description:
      "Filter option for amounts of zero or more: zero amounts are included, negative ones are not",
  },
  "importer.accountMapping.negativeOnly": {
    message: "Apenas negativos",
    description: "Filter option for negative amounts",
  },
  "importer.accountMapping.selectAll": {
    message: "Selecionar todas as linhas visíveis",
    description: "Aria label for select all checkbox",
  },
  "importer.accountMapping.targetAccount": {
    message: "Conta de destino",
    description: "Table header for target account column",
  },
  "importer.accountMapping.categorizing": {
    message: "Categorizando...",
    description: "Button text while AI is categorizing",
  },
  "importer.accountMapping.aiFill": {
    message: "Preenchimento IA",
    description: "Button text for AI categorization",
  },
  "importer.accountMapping.noMatch": {
    message: "Nenhuma transação corresponde aos seus filtros",
    description: "Empty state when filters return no results",
  },
  "importer.accountMapping.noConfigure": {
    message: "Nenhuma transação para configurar",
    description: "Empty state when no transactions available",
  },
  "importer.accountMapping.selectTransaction": {
    message: "Selecionar transação",
    description:
      "Aria label for transaction checkbox (number will be appended)",
  },
  "importer.accountMapping.selectAccountPlaceholder": {
    message: "Selecionar conta...",
    description: "Placeholder for account selector",
  },
  "importer.accountMapping.requiredForSelected": {
    message: "Obrigatório para linhas selecionadas",
    description: "Validation error for missing target account",
  },
  "importer.accountMapping.missingAccountAlert": {
    message:
      "{count} transações não têm contas de destino. Por favor, atribua contas de destino a todas as linhas selecionadas antes de importar.",
    description:
      "Alert message for transactions missing target accounts (base key for pluralization)",
  },
  "importer.accountMapping.missingAccountAlert_one": {
    message:
      "{count} transação não tem uma conta de destino. Por favor, atribua contas de destino a todas as linhas selecionadas antes de importar.",
    description: "Alert message for single transaction missing target account",
  },
  "importer.accountMapping.missingAccountAlert_other": {
    message:
      "{count} transações não têm contas de destino. Por favor, atribua contas de destino a todas as linhas selecionadas antes de importar.",
    description:
      "Alert message for multiple transactions missing target accounts",
  },
  "importer.accountMapping.unavailableAccountAlert_one": {
    message:
      "{count} linha usa uma conta na qual o livro não pode lançar na data dela. Altere a conta ou desmarque a linha antes de importar.",
    description:
      "Alert counting selected rows whose source or target account is not open on the row's date, so the ledger would refuse the import",
  },
  "importer.accountMapping.unavailableAccountAlert_many": {
    message:
      "{count} linhas usam contas nas quais o livro não pode lançar nas datas delas. Altere as contas ou desmarque as linhas antes de importar.",
    description:
      "Alert counting selected rows whose source or target account is not open on the row's date, so the ledger would refuse the import",
  },
  "importer.accountMapping.unavailableAccountAlert_other": {
    message:
      "{count} linhas usam contas nas quais o livro não pode lançar nas datas delas. Altere as contas ou desmarque as linhas antes de importar.",
    description:
      "Alert counting selected rows whose source or target account is not open on the row's date, so the ledger would refuse the import",
  },
  "importer.accountMapping.missingAccountAlert_many": {
    message:
      "{count} transações não têm contas de destino. Por favor, atribua contas de destino a todas as linhas selecionadas antes de importar.",
    description:
      "Alert message for multiple transactions missing target accounts",
  },
  "importer.accountMapping.aiSuccess": {
    message: "Categorização por IA concluída!",
    description: "Toast title for successful AI categorization",
  },
  "importer.accountMapping.aiSuccessDescription": {
    message: "{count} transações categorizadas com sucesso",
    description:
      "Toast description for AI categorization (base key for pluralization)",
  },
  "importer.accountMapping.aiSuccessDescription_one": {
    message: "{count} transação categorizada com sucesso",
    description: "Toast description for single transaction categorization",
  },
  "importer.accountMapping.aiSuccessDescription_other": {
    message: "{count} transações categorizadas com sucesso",
    description: "Toast description for multiple transactions categorization",
  },
  "importer.accountMapping.aiSuccessDescription_many": {
    message: "{count} transações categorizadas com sucesso",
    description: "Toast description for multiple transactions categorization",
  },
  "importer.accountMapping.aiNoneApplied": {
    message:
      "Nenhuma sugestão era confiável o suficiente para preencher uma conta de destino.",
    description:
      "Toast description when AI Fill completed but no suggestion was confident enough to fill a target",
  },
  "importer.accountMapping.aiFailed": {
    message: "Falha na categorização por IA",
    description: "Toast title for failed AI categorization",
  },

  // Importing Step
  "importer.importing.title": {
    message: "Importando transações...",
    description: "Title shown during import process",
  },
  "importer.importing.description": {
    message:
      "Por favor, aguarde enquanto adicionamos suas transações ao livro-razão",
    description: "Description shown during import process",
  },

  // Finish Step
  "importer.finish.successTitle": {
    message: "Importação bem-sucedida!",
    description: "Title for successful import",
  },
  "importer.finish.successMessage": {
    message: "{count} transações importadas com sucesso",
    description:
      "Success message for transactions with count (base key for pluralization)",
  },
  "importer.finish.successMessage_one": {
    message: "{count} transação importada com sucesso",
    description: "Success message for single transaction with count",
  },
  "importer.finish.successMessage_other": {
    message: "{count} transações importadas com sucesso",
    description: "Success message for multiple transactions with count",
  },
  "importer.finish.successMessage_many": {
    message: "{count} transações importadas com sucesso",
    description: "Success message for multiple transactions with count",
  },
  "importer.finish.viewJournal": {
    message: "Ver diário",
    description: "Button to view journal after import",
  },
  "importer.finish.importMore": {
    message: "Importar mais",
    description: "Button to import more transactions",
  },
  "importer.finish.failedTitle": {
    message: "Importação falhou",
    description: "Title for failed import",
  },
  "importer.finish.failedMessage": {
    message: "Ocorreu um erro ao importar transações",
    description: "Default error message for failed import",
  },
  "page.importer.title": {
    message: "Importação inteligente",
    description: "Page title for the importer page",
  },
  "importer.preview.editCellLabel": {
    message: "Editar {field}, linha {row}. Valor atual: {value}",
    description: "Accessible label for an editable import cell",
  },
  "importer.preview.editFieldLabel": {
    message: "{field}, linha {row}",
    description: "Accessible label for the open editor of an import cell",
  },
  "importer.validation.dateRequired": {
    message: "A data é obrigatória",
    description: "Validation error for a missing import date",
  },
  "importer.validation.invalidDateFormat": {
    message: "Formato de data inválido. Esperado AAAA-MM-DD",
    description: "Validation error for an invalid import date",
  },
  "importer.validation.dateMixedOrder": {
    message:
      "Esta coluna tem datas com o dia primeiro ({dayFirst}) e com o mês primeiro ({monthFirst}). Digite esta data como AAAA-MM-DD ou use uma única ordem no arquivo e envie-o novamente.",
    description:
      "Validation error when a date column proves both day-first and month-first order; {dayFirst} and {monthFirst} are dates from the file proving each",
  },
  "importer.validation.invalidDateValue": {
    message: "Esta data não existe no calendário. Verifique o mês e o dia",
    description:
      "Validation error when a date is written YYYY-MM-DD but is not a calendar day, such as 2026-02-30",
  },
  "importer.validation.payeeRequired": {
    message: "O beneficiário é obrigatório",
    description: "Validation error for a missing import payee",
  },
  "importer.validation.descriptionRequired": {
    message: "A descrição é obrigatória",
    description: "Validation error for a missing import description",
  },
  "importer.validation.amountRequired": {
    message: "O valor é obrigatório",
    description: "Validation error for a missing import amount",
  },
  "importer.validation.amountInvalid": {
    message: "O valor deve ser um número válido",
    description: "Validation error for an invalid import amount",
  },
  "importer.validation.amountMixedDecimals": {
    message:
      "Esta coluna mistura decimais com ponto (1,234.56) e com vírgula (1.234,56). Use uma única convenção por coluna.",
    description:
      "Validation error when an import amount column mixes point and comma decimal marks",
  },
  "importer.validation.amountUnsupportedPrecision": {
    message:
      "Este valor não pode ser importado exatamente — encurte-o para manter todos os dígitos",
    description:
      "Validation error when Number conversion would change the exact decimal value",
  },
};

export default ptImporter;
