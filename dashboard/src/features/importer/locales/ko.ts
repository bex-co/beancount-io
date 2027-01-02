import type { TranslationEntry } from "@/i18n";

const koImporter: Record<string, TranslationEntry> = {
  "importer.access.signedOut": {
    message: "로그인하면 이 원장으로 거래를 가져올 수 있습니다.",
    description: "Explanation when a signed-out visitor opens the importer",
  },
  "importer.access.title": {
    message: "가져오기를 사용할 수 없습니다",
    description: "Title when the importer cannot be used",
  },
  "importer.access.readOnly": {
    message:
      "이 원장에는 읽기 전용으로 접근할 수 있습니다. 거래를 가져오려면 쓰기 권한이 필요합니다. 분개장, 파일, 쿼리는 계속 살펴볼 수 있습니다.",
    description: "Explanation when the user cannot write to the ledger",
  },
  "importer.access.unresolved": {
    message:
      "쓰기 권한을 확인할 수 없습니다. 원장 권한이 확인될 때까지 가져오기를 사용할 수 없습니다.",
    description: "Explanation when ledger write permissions are unavailable",
  },
  // Premium Banner

  // File Upload
  "importer.upload.fileSizeError": {
    message: "이 파일은 10MB 제한을 초과합니다. 더 작은 파일을 사용해 주세요.",
    description: "Error message when file size exceeds limit",
  },
  "importer.upload.unsupportedFormatError": {
    message:
      "이 파일 형식은 지원되지 않습니다. CSV, PDF, OFX, 또는 이미지 파일(JPEG, PNG, GIF, WebP)을 사용해 주세요.",
    description: "Error message for unsupported file format",
  },
  "importer.upload.unsupportedImageError": {
    message:
      "{format} 이미지는 읽을 수 없습니다. 이미지를 JPEG 또는 PNG로 저장하거나 내보낸 뒤 그 파일을 업로드하세요.",
    description:
      "Refusal of an image the AI parser cannot read, such as an iPhone photo; {format} is its format such as HEIC, TIFF or SVG",
  },
  "importer.upload.spreadsheetFormatError": {
    message:
      "스프레드시트 파일({extension})은 아직 지원되지 않습니다. 스프레드시트 앱에서 시트를 CSV UTF-8로 저장하거나 내보낸 뒤 그 파일을 업로드하세요.",
    description:
      "Refusal of a spreadsheet upload, with how to save it as CSV; {extension} is the file's extension such as .xlsx",
  },
  "importer.upload.parsingFile": {
    message: "파일 읽는 중\u2026",
    description: "Loading message while parsing file",
  },
  "importer.upload.chooseDifferentFile": {
    message: "다른 파일 선택",
    description: "Button to select a different file",
  },
  "importer.upload.dragAndDrop": {
    message: "여기에 파일을 드롭하세요",
    description: "Instructions for drag and drop upload",
  },
  "importer.upload.supportedFormats": {
    message: "CSV, PDF, OFX, 최대 10MB 이미지 파일 지원",
    description: "Supported file formats hint",
  },
  "importer.upload.csvRowLimit_other": {
    message: "CSV 파일은 최대 {count}행까지",
    description:
      "Upload hint: the most rows one CSV import takes, plural form other",
  },
  "importer.upload.chooseFile": {
    message: "파일 찾아보기",
    description: "Button to open file picker",
  },
  "importer.upload.csvFormatExample": {
    message: "CSV 형식 참조",
    description: "Label for CSV format example section",
  },
  "importer.upload.csvFormatHint": {
    message:
      "날짜, 설명, 금액 열을 사용하세요. 수취인 열은 파일에 있으면 함께 읽습니다. 잔액 같은 다른 열은 무시됩니다. 머리글 행 위의 줄(계좌 이름이나 명세서 기간 등)은 건너뜁니다. 날짜 열의 머리글은 Transaction Date, Posting Date, Post Date, Booking Date 중 하나여도 됩니다. 날짜는 2026-08-25, 08/25/2026, 25/08/2026, 25.08.2026 형식으로 쓸 수 있으며, 일과 월 중 무엇이 먼저인지는 파일에서 판단합니다. 음수 값은 지출을 나타냅니다. 금액은 정확히 가져와야 하며, 자릿수가 손실될 값은 표시되므로 계속하기 전에 줄일 수 있습니다.",
    description: "Instructions for CSV file format",
  },
  "importer.upload.aiProcessingHint": {
    message:
      "PDF, OFX 파일, 이미지는 AI로 자동 파싱됩니다 \u2014 수동 형식 지정 불필요.",
    description: "Hint about AI processing for non-CSV files",
  },

  // Parsing Progress
  "importer.parsing.detectingFormat": {
    message: "파일 형식 감지 중...",
    description: "Message while detecting file format",
  },
  "importer.parsing.clientParsing": {
    message: "기기에서 CSV 파싱 중...",
    description: "Message during client-side CSV parsing",
  },
  "importer.parsing.serverParsing": {
    message: "AI로 처리 중(5-15초 소요될 수 있습니다)...",
    description: "Message during server-side AI parsing",
  },
  "importer.parsing.processing": {
    message: "처리 중...",
    description: "Generic processing message",
  },
  "importer.parsing.serverParsingDescription": {
    message: "AI를 사용하여 파일에서 거래 데이터를 추출하고 있습니다",
    description: "Description of AI parsing process",
  },
  "importer.parsing.clientParsingDescription": {
    message: "표준 CSV 형식의 빠른 로컬 처리",
    description: "Description of local CSV parsing",
  },

  // Parse Errors
  "importer.error.uploadDifferentFile": {
    message: "다른 파일 업로드",
    description: "Button to upload a different file after error",
  },
  "importer.aiOffer.title": {
    message: "이 CSV의 열을 읽을 수 없습니다",
    description:
      "Title when a CSV's columns could not be read by the free client parser",
  },
  "importer.aiOffer.description": {
    message:
      "스마트 가져오기는 날짜, 설명, 금액 열(수취인 열은 선택)이 있는 CSV 파일을 무료로 읽습니다. 이 파일은 AI로 읽을 수도 있으며, 이 경우 AI 토큰이 사용됩니다.",
    description:
      "Explains the free CSV format and that AI parsing spends AI tokens",
  },
  "importer.aiOffer.reason.malformed": {
    message:
      "레코드 {record}은(는) 올바른 CSV가 아닙니다. 따옴표가 닫히지 않았거나 닫는 따옴표 뒤에 텍스트가 있습니다.",
    description:
      "Why the free reading refused a CSV: a record breaks CSV quoting; {record} is the record's number in the file",
  },
  "importer.aiOffer.reason.columns": {
    message:
      "머리글 행에 날짜, 설명, 금액 열이 각각 정확히 한 번씩 있지 않거나, 수취인 열이 두 개 이상 있습니다.",
    description:
      "Why the free reading refused a CSV: its header lacks a date, description or amount column, names one twice, or names more than one payee column",
  },
  "importer.aiOffer.reason.columnsOnLine": {
    message:
      "{line}번째 줄의 머리글 행에 날짜, 설명, 금액 열이 각각 정확히 한 번씩 있지 않거나, 수취인 열이 두 개 이상 있습니다.",
    description:
      "Why the free reading refused a CSV: its header row, found below lines it skipped, lacks a date, description or amount column, names one twice, or names more than one payee column; {line} is the header's line number in the file",
  },
  "importer.aiOffer.reason.unknownHeader": {
    message:
      "{line}번째 줄은 머리글 행으로 보이지만, 스마트 가져오기는 이 열 이름을 알지 못합니다: {columns}.",
    description:
      "Why the free reading refused a CSV: the line above its transactions names columns, but in words Smart Import does not read; {line} is that line's number in the file and {columns} its cells as a list",
  },
  "importer.aiOffer.reason.currencyColumn": {
    message:
      "{column} 열은 행마다 통화를 지정하지만, 무료 읽기는 모든 행을 선택한 하나의 통화로 기록합니다.",
    description:
      "Why the free reading refused a CSV: it has a currency column; {column} is the column's name as the file writes it",
  },
  "importer.aiOffer.reason.directionColumn": {
    message:
      "{column} 열은 각 행이 차변인지 대변인지 나타내지만, 무료 읽기는 이를 금액의 부호로 판단합니다.",
    description:
      "Why the free reading refused a CSV: a column of DEBIT/CREDIT words beside unsigned amounts; {column} is the column's name",
  },
  "importer.aiOffer.reason.unnamedDirectionColumn": {
    message:
      "이름이 없는 {position}번째 열은 각 행이 차변인지 대변인지 나타내지만, 무료 읽기는 이를 금액의 부호로 판단합니다.",
    description:
      "Why the free reading refused a CSV: a column with a blank header holding debit/credit words (such as S/H) beside unsigned amounts; {position} is the column's place in the header, counting from 1",
  },
  "importer.aiOffer.reason.amountColumn": {
    message:
      "{column} 열에 다른 금액이 있지만, 무료 읽기는 각 행의 금액을 금액 열에서만 가져옵니다.",
    description:
      "Why the free reading refused a CSV: a second amount column such as Debit, Credit or Withdrawals; {column} is the column's name",
  },
  "importer.aiOffer.parseWithAi": {
    message: "AI로 분석(AI 토큰 사용)",
    description:
      "Button that parses the unreadable CSV with AI, spending AI tokens",
  },
  "importer.error.aiQuotaReached": {
    message: "이번 달 AI 토큰을 모두 사용했습니다",
    description:
      "Title when AI parsing of a CSV is refused because the month's AI tokens are used up",
  },
  "importer.error.aiQuotaReachedCsv": {
    message:
      "AI 분석은 다음 달 또는 Premium으로 다시 사용할 수 있습니다. 날짜, 수취인, 설명, 금액 열이 있는 CSV는 계속 무료로 가져올 수 있습니다.",
    description:
      "Explains when AI parsing returns and that a well-formed CSV still imports for free",
  },
  "importer.error.premiumRequired": {
    message: "프리미엄 기능 필요",
    description: "Title for premium required error",
  },
  "importer.error.premiumRequiredDescription": {
    message: "현재 파일 형식에는 AI 기반 파싱이 필요합니다",
    description: "Description of why premium is required",
  },
  "importer.error.upgradeToPlan": {
    message: "{plan}(으)로 업그레이드",
    description:
      "Heading over the paywall's upgrade button; {plan} is the plan the button recommends (the next tier up).",
  },
  "importer.error.upgradePlan": {
    message: "플랜 업그레이드",
    description:
      "Heading over the paywall's upgrade button when no higher self-serve plan exists.",
  },
  "importer.error.upgradeDescription": {
    message: "AI로 PDF, OFX, 이미지 파일을 자동 파싱",
    description: "Description of premium parsing features",
  },
  "importer.error.upgradeNow": {
    message: "지금 업그레이드",
    description: "Button text to start upgrade process",
  },
  "importer.error.or": {
    message: "또는",
    description: "Separator between upgrade and CSV options",
  },
  "importer.error.useCsvFormat": {
    message: "CSV 형식 사용",
    description: "Label for CSV alternative option",
  },
  "importer.error.csvFreeAccess": {
    message: "CSV 파일은 프리미엄 없이 무료로 파싱할 수 있습니다",
    description: "Description of free CSV parsing",
  },
  "importer.error.downloadCsvExample": {
    message: "CSV 예시 다운로드",
    description: "Button text to download CSV example file",
  },
  "importer.error.failedToParse": {
    message: "파일 파싱에 실패했습니다",
    description: "Title for parse failure error",
  },
  "importer.error.notUtf8": {
    message: "파일이 UTF-8 텍스트가 아닙니다",
    description: "Title when an uploaded CSV is not UTF-8 text",
  },
  "importer.error.notUtf8Description": {
    message:
      "이 CSV에는 유효한 UTF-8이 아닌 문자가 있어 가져오면 수취인과 설명 텍스트가 바뀝니다. 은행이나 스프레드시트 앱에서 CSV UTF-8로 다시 저장한 뒤 그 파일을 업로드하세요.",
    description: "How to re-save a CSV that is not UTF-8 text",
  },
  "importer.error.emptyFile": {
    message: "빈 파일입니다",
    description: "Title when an uploaded CSV is empty",
  },
  "importer.error.emptyFileDescription": {
    message:
      "이 CSV에는 가져올 내용이 없습니다. 은행에서 명세서를 다시 내보낸 뒤 새 파일을 업로드하세요.",
    description: "What to do when an uploaded CSV has nothing in it",
  },
  "importer.error.tooManyRows": {
    message: "이 파일은 행이 너무 많습니다",
    description: "Title when a CSV has more rows than one import takes",
  },
  "importer.error.tooManyRowsDescription_other": {
    message:
      "스마트 가져오기는 CSV 파일 하나에서 최대 {count}행까지 읽습니다. 명세서를 분기별 등 더 작은 파일로 나눈 뒤 하나씩 업로드하세요.",
    description:
      "How to import a CSV past the row limit {count}, plural form other",
  },
  "importer.error.tooManyRowsForAi": {
    message:
      "AI가 이 파일의 모든 행을 한 번의 가져오기로 읽을 수 없습니다. 명세서를 월별 등 더 작은 파일로 나눈 뒤 하나씩 업로드하세요.",
    description:
      "How to import a PDF, OFX or image statement with more rows than AI parsing can return at once; the title is importer.error.tooManyRows",
  },
  "importer.error.unreadableFile": {
    message: "이 파일을 읽을 수 없습니다",
    description:
      "Title when the server refuses the uploaded file itself, such as an image format the AI cannot read",
  },
  "importer.error.unreadableFileDescription": {
    message:
      "스마트 가져오기는 이 파일을 명세서로 읽을 수 없습니다. 은행에서 내보낸 CSV, PDF 또는 OFX 파일을 업로드하거나, 명세서 사진을 JPEG 또는 PNG로 저장해 업로드하세요.",
    description:
      "What to upload instead when the server refuses the file itself; trying again would not help",
  },
  "importer.error.serverError": {
    message:
      "파일 처리 중 서버 오류가 발생했습니다. 몇 초 후 다시 시도해 주세요.",
    description: "Description of server error",
  },

  // Preview Table
  "importer.preview.title": {
    message: "가져온 데이터 미리보기",
    description: "Title for preview table",
  },
  "importer.preview.description": {
    message: "계정을 구성하기 전에 파싱된 거래를 검토하세요",
    description: "Description for preview table",
  },
  "importer.preview.validCount": {
    message: "{count} 유효",
    description: "Badge label for valid transaction count ({count} rows)",
  },
  "importer.preview.validCount_other": {
    message: "{count} 유효",
    description:
      "Badge label for valid transaction count, plural form for count category other",
  },
  "importer.preview.errorsCount": {
    message: "{count} 오류",
    description: "Badge label for error transaction count ({count} rows)",
  },
  "importer.preview.errorsCount_other": {
    message: "{count} 오류",
    description:
      "Badge label for error transaction count, plural form for count category other",
  },
  "importer.preview.errorsListedFirst": {
    message: "오류가 있는 행이 먼저 표시됩니다.",
    description: "Note above a Preview of several pages",
  },
  "importer.preview.row": {
    message: "행",
    description: "Table header for row number column",
  },
  "importer.preview.fieldError": {
    message: "{field}: {message}",
    description:
      "Invalid preview row diagnostic: the localized column label, then its validation message",
  },
  "importer.configure.alreadyInLedger": {
    message: "{date}에 이미 장부에 있음",
    description:
      "Shown under an import row that matches an existing transaction on the same day, source account, amount and currency; {date} is the row's date",
  },
  "importer.configure.duplicatesFound_other": {
    message:
      "{count}개 행이 장부에 이미 있는 항목과 일치하여 선택 해제했습니다. 그래도 가져오려면 선택하세요.",
    description:
      "Status above the import table counting rows that match existing entries and were left unselected",
  },
  "importer.configure.maybeInLedger_other": {
    message: "선택한 거래 {count}건이 이미 원장에 있을 수 있습니다",
    description:
      "Title of the question beside Import about selected rows of which the ledger did not say whether it has them - interpolation: {count} is how many",
  },
  "importer.configure.notCheckedDescription": {
    message:
      "원장을 확인할 수 없습니다. 잠시 후 다시 시도하세요. 그래도 가져오면 이미 원장에 있는 거래는 두 번 계산됩니다.",
    description:
      "What the question beside Import says when the ledger did not answer whether it has the selected rows. The buttons common.tryAgain, which checks again, and importer.configure.importAnyway follow",
  },
  "importer.configure.stillOpenDescription": {
    message:
      "이전 가져오기에 대한 응답이 없었으며 해당 거래가 아직 추가될 수 있습니다. 잠시 후 다시 시도하세요. 그래도 가져오면 추가된 거래는 두 번 계산됩니다.",
    description:
      "What the question beside Import (importer.configure.maybeInLedger) says when an earlier import of some of the selected rows got no answer and the ledger does not show them yet. The buttons common.tryAgain, which checks again, and importer.configure.importAnyway follow",
  },
  "importer.configure.importAnyway": {
    message: "그래도 가져오기",
    description:
      "Button that imports all selected rows, also those that were not checked against the ledger",
  },
  "importer.configure.importAnywayHint": {
    message: "거래가 이대로 맞다면 그래도 가져올 수 있습니다.",
    description:
      "Follows common.errors.wouldBreakLedger beside Import, where the ledger refused the transactions for errors they would add. The button importer.configure.importAnyway follows",
  },
  "importer.configure.notChecked": {
    message: "원장과 대조하지 못함",
    description:
      "Mark on an import row (a transaction) of which the ledger did not say whether it has it, in place of importer.configure.alreadyInLedger",
  },
  "importer.configure.sourceOpensAfterRow": {
    message: "{account} 계정은 {row}행({date}) 이후인 {openedAt}에 열립니다.",
    description:
      "Shown under Source Account when the ledger opens it after a selected row's date; {openedAt} is its open date, {row} the row number and {date} that row's date",
  },
  "importer.configure.sourceClosedBeforeRow": {
    message:
      "{account} 계정은 {row}행({date})보다 앞선 {closedAt}에 닫혔습니다.",
    description:
      "Shown under Source Account when the ledger closed it before a selected row's date; {closedAt} is its close date, {row} the row number and {date} that row's date",
  },
  "importer.preview.date": {
    message: "날짜",
    description: "Table header for date column",
  },
  "importer.preview.payee": {
    message: "수취인",
    description: "Table header for payee column",
  },
  "importer.preview.description_column": {
    message: "설명",
    description: "Table header for description column",
  },
  "importer.preview.amount": {
    message: "금액",
    description: "Table header for amount column",
  },
  "importer.preview.noData": {
    message: "표시할 데이터가 없습니다",
    description: "Empty state message when no transactions",
  },
  "importer.preview.validationErrorsTitle": {
    message: "유효성 검사 오류 발견",
    description: "Alert title for validation errors",
  },
  "importer.preview.skippedLines": {
    message: "머리글 행 위의 {count}줄을 건너뛰었습니다.",
    description:
      "Preview notice: the file's header row was below its first line, and this many lines of text above it (an account name, a statement period, Excel's sep= line) were left out of the rows ({count} lines)",
  },
  "importer.preview.skippedLines_other": {
    message: "머리글 행 위의 {count}줄을 건너뛰었습니다.",
    description:
      "Preview notice that lines of text above the header row were skipped, plural form for count category other",
  },
  "importer.preview.recordWidthError": {
    message:
      "이 레코드의 필드 수가 파일의 열 수와 다릅니다. 행을 삭제하거나 파일을 수정해 다시 업로드하세요.",
    description:
      "Shown on a preview row whose CSV record has more or fewer fields than the file's header (four without one); editing its cells cannot fix it",
  },
  "importer.preview.dateOrder.dayFirst": {
    message:
      "이 파일에는 일이 12보다 큰 날짜가 없어 날짜를 일이 먼저인 것으로 읽었습니다: {example}은(는) {date}입니다.",
    description:
      "When no date decides day or month first, the order used; {example} is a date as the file writes it, {date} that date written out",
  },
  "importer.preview.dateOrder.monthFirst": {
    message:
      "이 파일에는 일이 12보다 큰 날짜가 없어 날짜를 월이 먼저인 것으로 읽었습니다: {example}은(는) {date}입니다.",
    description:
      "When no date decides day or month first, the order used; {example} is a date as the file writes it, {date} that date written out",
  },
  "importer.preview.dateOrder.readDayFirst": {
    message: "일을 먼저 읽기",
    description: "Button that re-reads the file's dates with the day first",
  },
  "importer.preview.dateOrder.readMonthFirst": {
    message: "월을 먼저 읽기",
    description: "Button that re-reads the file's dates with the month first",
  },
  "importer.preview.validationErrorsMessage": {
    message:
      "일부 행에 유효성 검사 오류가 있습니다. 진행하기 전에 수정하거나 가져오기 시 건너뜁니다.",
    description: "Alert message explaining validation errors",
  },
  "importer.preview.uploadDifferentFile": {
    message: "다른 파일 업로드",
    description: "Button to go back to upload step",
  },
  "importer.preview.continueToConfig": {
    message: "구성으로 계속",
    description: "Button to proceed to configuration step",
  },
  "importer.preview.dateFormat": {
    message: "YYYY-MM-DD",
    description: "Placeholder for date input format",
  },
  "importer.preview.payeePlaceholder": {
    message: "수취인 이름",
    description: "Placeholder for payee input",
  },
  "importer.preview.descriptionPlaceholder": {
    message: "설명",
    description: "Placeholder for description input",
  },
  "importer.preview.amountPlaceholder": {
    message: "0.00",
    description: "Placeholder for amount input",
  },
  "importer.preview.clickToEdit": {
    message: "클릭하여 편집",
    description: "Placeholder text for editable cells",
  },
  "importer.preview.multilineHint": {
    message: "Enter로 저장하고 Shift+Enter로 줄을 추가합니다.",
    description:
      "Hint under a multiline editable cell explaining the commit shortcut",
  },
  "importer.preview.actions": {
    message: "작업",
    description: "Table header for actions column",
  },
  "importer.preview.deleteRow": {
    message: "{row}행 삭제",
    description: "Aria label for delete row button",
  },
  "importer.preview.emptyFileTitle": {
    message: "거래를 찾을 수 없습니다",
    description: "Title when file is parsed but contains no data",
  },
  "importer.preview.emptyFileDescription": {
    message:
      "파일이 성공적으로 파싱되었지만 거래 데이터를 찾을 수 없습니다. 파일을 확인하고 다시 시도해 주세요.",
    description: "Description when file is parsed but contains no data",
  },
  "importer.preview.retryUpload": {
    message: "다른 파일 시도",
    description: "Button text to retry file upload",
  },

  // Configure Step
  "importer.configure.title": {
    message: "가져오기 설정 구성",
    description: "Title for configuration step",
  },
  "importer.configure.description": {
    message:
      "모든 거래의 소스 계정과 통화를 설정하고 각 행에 대상 계정을 할당하세요",
    description: "Description for configuration step",
  },
  "importer.configure.sourceAccount": {
    message: "소스 계정",
    description: "Label for source account field",
  },
  "importer.configure.sourceAccountPlaceholder": {
    message: "소스 계정 선택...",
    description: "Placeholder for source account selector",
  },
  "importer.configure.sourceAccountHint": {
    message: "이 거래가 발생한 은행 계좌",
    description: "Hint text for source account field",
  },
  "importer.configure.purchasesPositive": {
    message: "이 파일은 구매를 양수 금액으로 표시합니다",
    description:
      "Label of a switch under Source Account, shown for a credit card or other liability account: the uploaded file writes a purchase as 40.00 instead of -40.00",
  },
  "importer.configure.purchasesPositiveHint": {
    message: "켜면 모든 금액의 부호가 바뀌어 구매가 갚을 금액을 늘립니다.",
    description:
      "Hint under the switch 'This file lists purchases as positive amounts'",
  },
  "importer.configure.looksReversed": {
    message:
      "부호가 반대로 보입니다. 아래에서 구매가 양수이거나 결제 대금 납부가 음수인가요? 그렇다면 이 옵션을 켜세요.",
    description:
      "Question under the switch 'This file lists purchases as positive amounts' when the rows look signed the other way round; 'below' is the table of rows",
  },
  "importer.configure.currency": {
    message: "통화",
    description: "Label for currency field",
  },
  "importer.configure.currencyHint": {
    message: "모든 거래의 통화",
    description: "Hint text for currency field",
  },
  "importer.configure.currencyConflict_other": {
    message:
      "{count}개 행({rows})은 {symbol}({currencies})로 기재되어 있지만, 이 가져오기는 {currency}(으)로 기록합니다.",
    description:
      "Import refusal for several selected rows whose amounts carry a currency symbol other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.currencyCodeConflict_other": {
    message:
      "{count}개 행({rows})은 {code}(으)로 기재되어 있지만, 이 가져오기는 {currency}(으)로 기록합니다.",
    description:
      "Import refusal for several selected rows whose amounts carry an ISO currency code other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.headerCurrencyConflict": {
    message:
      "{column} 열의 머리글에는 금액이 {headerCurrency}(으)로 표시되어 있지만, 이 가져오기는 {currency}(으)로 기록합니다.",
    description:
      "Import refusal: the bank file's amount column names its currency in its header, as N26's Amount (EUR) does, and the chosen import currency is another. {column} is the column's name as the file writes it, {headerCurrency} the currency its code names, or the currencies its symbol (€, £…) can mean as a localized or-list, {currency} the selected currency code",
  },
  "importer.configure.currencyConflictRemedy": {
    message:
      "한 번의 가져오기에는 하나의 통화만 기록됩니다. 해당 행의 통화를 선택하거나 선택을 해제한 뒤 따로 가져오세요. 아직 아무것도 가져오지 않았습니다.",
    description:
      "How to resolve a currency conflict before importing: no conversion happens, so the user picks the matching currency or splits the file",
  },
  "importer.configure.assignTargetAccounts": {
    message: "대상 계정 할당",
    description: "Heading for account mapping section",
  },
  "importer.configure.back": {
    message: "뒤로",
    description: "Button to go back to previous step",
  },
  "importer.configure.importing": {
    message: "가져오는 중...",
    description: "Button text while importing",
  },
  "importer.configure.importButton": {
    message: "거래 {count}건 가져오기",
    description:
      "Button text to import transactions with count (base key for pluralization)",
  },
  "importer.configure.importButton_other": {
    message: "거래 {count}건 가져오기",
    description: "Button text to import multiple transactions with count",
  },
  "importer.configure.partiallyImported_other": {
    message:
      "처음 {count}건의 거래를 가져오고 선택 해제했습니다. 나머지는 가져오지 못했습니다: {message}",
    description:
      "A later import batch was refused after {count} rows landed, plural form other",
  },
  "importer.configure.partiallyUnconfirmed_other": {
    message:
      "처음 {count}건의 거래를 가져오고 선택 해제했습니다. 나머지는 확인되지 않았습니다: {message}",
    description:
      "An import got no answer after {count} rows landed; {message} is the reason and importer.configure.importUnconfirmed, plural form other",
  },
  "importer.configure.unconfirmedTitle": {
    message: "가져오기를 확인할 수 없음",
    description:
      "Title of the message beside Import when no answer came back, so that the transactions may or may not be in the ledger",
  },
  "importer.configure.importUnconfirmed": {
    message:
      "거래가 이미 추가되었을 수 있습니다. 다시 가져오기 전에 분개장을 확인하세요.",
    description:
      "Follows the reason an import failed when no answer came back from the ledger, so that the transactions may have been added. Shown beside Import, also alone",
  },
  "importer.configure.landedAfterAll": {
    message: "가져오기에 대한 응답은 없었지만 표시된 행은 원장에 있습니다.",
    description:
      "Takes the place of importer.configure.unconfirmedTitle and its text once the ledger shows the transactions of that import. The marks on the rows are importer.configure.alreadyInLedger, and the rows are no longer selected: avoid a word that also means selected",
  },
  "importer.configure.sourceAccountRequired": {
    message: "소스 계정은 필수입니다",
    description: "Validation error for missing source account",
  },
  "importer.configure.currencyRequired": {
    message: "통화는 필수입니다",
    description: "Validation error for missing currency",
  },
  "importer.configure.atLeastOneTransaction": {
    message: "최소 하나의 거래가 필요합니다",
    description: "Validation error when no transactions",
  },
  "importer.configure.allSelectedNeedAccount": {
    message: "선택한 모든 거래에 대상 계정이 있어야 합니다",
    description: "Validation error for selected transactions without account",
  },
  "importer.configure.atLeastOneSelected": {
    message: "최소 하나의 거래를 선택해야 합니다",
    description: "Validation error when no transactions selected",
  },

  // Account Mapping Table
  "importer.accountMapping.searchPlaceholder": {
    message: "설명으로 검색...",
    description: "Placeholder for search input",
  },
  "importer.accountMapping.filterByAmount": {
    message: "금액으로 필터",
    description: "Placeholder for amount filter",
  },
  "importer.accountMapping.allAmounts": {
    message: "모든 금액",
    description: "Filter option for all amounts",
  },
  "importer.accountMapping.positiveOnly": {
    message: "0 또는 양수",
    description:
      "Filter option for amounts of zero or more: zero amounts are included, negative ones are not",
  },
  "importer.accountMapping.negativeOnly": {
    message: "음수만",
    description: "Filter option for negative amounts",
  },
  "importer.accountMapping.selectAll": {
    message: "표시된 모든 행 선택",
    description: "Aria label for select all checkbox",
  },
  "importer.accountMapping.targetAccount": {
    message: "대상 계정",
    description: "Table header for target account column",
  },
  "importer.accountMapping.categorizing": {
    message: "분류 중...",
    description: "Button text while AI is categorizing",
  },
  "importer.accountMapping.aiFill": {
    message: "AI 자동 채우기",
    description: "Button text for AI categorization",
  },
  "importer.accountMapping.noMatch": {
    message: "필터와 일치하는 거래가 없습니다",
    description: "Empty state when filters return no results",
  },
  "importer.accountMapping.noConfigure": {
    message: "구성할 거래가 없습니다",
    description: "Empty state when no transactions available",
  },
  "importer.accountMapping.selectTransaction": {
    message: "거래 선택",
    description:
      "Aria label for transaction checkbox (number will be appended)",
  },
  "importer.accountMapping.selectAccountPlaceholder": {
    message: "계정 선택...",
    description: "Placeholder for account selector",
  },
  "importer.accountMapping.requiredForSelected": {
    message: "선택한 행에 필수",
    description: "Validation error for missing target account",
  },
  "importer.accountMapping.missingAccountAlert": {
    message:
      "{count}건의 거래에 대상 계정이 없습니다. 가져오기 전에 선택한 모든 행에 대상 계정을 할당해 주세요.",
    description:
      "Alert message for transactions missing target accounts (base key for pluralization)",
  },
  "importer.accountMapping.missingAccountAlert_other": {
    message:
      "{count}건의 거래에 대상 계정이 없습니다. 가져오기 전에 선택한 모든 행에 대상 계정을 할당해 주세요.",
    description:
      "Alert message for multiple transactions missing target accounts",
  },
  "importer.accountMapping.unavailableAccountAlert_other": {
    message:
      "{count}개 행이 해당 날짜에 장부가 기록할 수 없는 계정을 사용합니다. 가져오기 전에 계정을 변경하거나 행 선택을 해제하세요.",
    description:
      "Alert counting selected rows whose source or target account is not open on the row's date, so the ledger would refuse the import",
  },
  "importer.accountMapping.aiSuccess": {
    message: "AI 분류 완료!",
    description: "Toast title for successful AI categorization",
  },
  "importer.accountMapping.aiSuccessDescription": {
    message: "{count}건의 거래를 성공적으로 분류했습니다",
    description:
      "Toast description for AI categorization (base key for pluralization)",
  },
  "importer.accountMapping.aiSuccessDescription_other": {
    message: "{count}건의 거래를 성공적으로 분류했습니다",
    description: "Toast description for multiple transactions categorization",
  },
  "importer.accountMapping.aiNoneApplied": {
    message: "대상 계정을 채울 만큼 신뢰도가 높은 제안이 없었습니다.",
    description:
      "Toast description when AI Fill completed but no suggestion was confident enough to fill a target",
  },
  "importer.accountMapping.aiFailed": {
    message: "AI 분류에 실패했습니다",
    description: "Toast title for failed AI categorization",
  },

  // Importing Step
  "importer.importing.title": {
    message: "거래 가져오는 중...",
    description: "Title shown during import process",
  },
  "importer.importing.description": {
    message: "장부에 거래를 추가하는 동안 기다려 주세요",
    description: "Description shown during import process",
  },

  // Finish Step
  "importer.finish.successTitle": {
    message: "가져오기 성공!",
    description: "Title for successful import",
  },
  "importer.finish.successMessage": {
    message: "{count}건의 거래를 성공적으로 가져왔습니다",
    description:
      "Success message for transactions with count (base key for pluralization)",
  },
  "importer.finish.successMessage_other": {
    message: "{count}건의 거래를 성공적으로 가져왔습니다",
    description: "Success message for multiple transactions with count",
  },
  "importer.finish.viewJournal": {
    message: "분개장 보기",
    description: "Button to view journal after import",
  },
  "importer.finish.importMore": {
    message: "더 가져오기",
    description: "Button to import more transactions",
  },
  "importer.finish.failedTitle": {
    message: "가져오기 실패",
    description: "Title for failed import",
  },
  "importer.finish.failedMessage": {
    message: "거래를 가져오는 중 오류가 발생했습니다",
    description: "Default error message for failed import",
  },
  "page.importer.title": {
    message: "스마트 가져오기",
    description: "Page title for the importer page",
  },
  "importer.preview.editCellLabel": {
    message: "{row}행의 {field}을(를) 편집합니다. 현재 값: {value}",
    description: "Accessible label for an editable import cell",
  },
  "importer.preview.editFieldLabel": {
    message: "{field}, {row}행",
    description: "Accessible label for the open editor of an import cell",
  },
  "importer.validation.dateRequired": {
    message: "날짜가 필요합니다",
    description: "Validation error for a missing import date",
  },
  "importer.validation.invalidDateFormat": {
    message: "날짜 형식이 잘못되었습니다. 예상 YYYY-MM-DD",
    description: "Validation error for an invalid import date",
  },
  "importer.validation.dateMixedOrder": {
    message:
      "이 열에 일이 먼저인 날짜({dayFirst})와 월이 먼저인 날짜({monthFirst})가 섞여 있습니다. 이 날짜를 YYYY-MM-DD로 입력하거나, 파일에서 한 가지 순서만 사용해 다시 업로드하세요.",
    description:
      "Validation error when a date column proves both day-first and month-first order; {dayFirst} and {monthFirst} are dates from the file proving each",
  },
  "importer.validation.invalidDateValue": {
    message: "달력에 없는 날짜입니다. 월과 일을 확인하세요",
    description:
      "Validation error when a date is written YYYY-MM-DD but is not a calendar day, such as 2026-02-30",
  },
  "importer.validation.payeeRequired": {
    message: "수취인이 필요합니다",
    description: "Validation error for a missing import payee",
  },
  "importer.validation.descriptionRequired": {
    message: "설명이 필요합니다",
    description: "Validation error for a missing import description",
  },
  "importer.validation.amountRequired": {
    message: "금액이 필요합니다",
    description: "Validation error for a missing import amount",
  },
  "importer.validation.amountInvalid": {
    message: "금액은 유효한 숫자여야 합니다.",
    description: "Validation error for an invalid import amount",
  },
  "importer.validation.amountMixedDecimals": {
    message:
      "이 열에 마침표 소수점(1,234.56)과 쉼표 소수점(1.234,56)이 섞여 있습니다. 열마다 한 가지 표기만 사용하세요.",
    description:
      "Validation error when an import amount column mixes point and comma decimal marks",
  },
  "importer.validation.amountUnsupportedPrecision": {
    message:
      "이 금액은 정확히 가져올 수 없습니다. 모든 자릿수가 유지되도록 짧게 줄이세요",
    description:
      "Validation error when Number conversion would change the exact decimal value",
  },
};

export default koImporter;
