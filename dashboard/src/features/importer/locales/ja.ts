import type { TranslationEntry } from "@/i18n";

const jaImporter: Record<string, TranslationEntry> = {
  "importer.access.signedOut": {
    message: "ログインすると、この台帳に取引をインポートできます。",
    description: "Explanation when a signed-out visitor opens the importer",
  },
  "importer.access.title": {
    message: "インポートできません",
    description: "Title when the importer cannot be used",
  },
  "importer.access.readOnly": {
    message:
      "この台帳へのアクセスは読み取り専用です。取引のインポートには書き込み権限が必要です。仕訳帳、ファイル、クエリは引き続き閲覧できます。",
    description: "Explanation when the user cannot write to the ledger",
  },
  "importer.access.unresolved": {
    message:
      "書き込み権限を確認できませんでした。台帳の権限が確認されるまでインポートは利用できません。",
    description: "Explanation when ledger write permissions are unavailable",
  },
  // Premium Banner

  // File Upload
  "importer.upload.fileSizeError": {
    message:
      "このファイルは10MBの制限を超えています。小さいファイルをお試しください。",
    description: "Error message when file size exceeds limit",
  },
  "importer.upload.unsupportedFormatError": {
    message:
      "このファイル形式はサポートされていません。CSV、PDF、OFX、または画像ファイル（JPEG、PNG、GIF、WebP）を使用してください。",
    description: "Error message for unsupported file format",
  },
  "importer.upload.unsupportedImageError": {
    message:
      "{format} 画像は読み取れません。画像を JPEG または PNG として保存またはエクスポートし、そのファイルをアップロードしてください。",
    description:
      "Refusal of an image the AI parser cannot read, such as an iPhone photo; {format} is its format such as HEIC, TIFF or SVG",
  },
  "importer.upload.spreadsheetFormatError": {
    message:
      "表計算ファイル（{extension}）にはまだ対応していません。表計算アプリでシートを CSV UTF-8 として保存またはエクスポートし、そのファイルをアップロードしてください。",
    description:
      "Refusal of a spreadsheet upload, with how to save it as CSV; {extension} is the file's extension such as .xlsx",
  },
  "importer.upload.parsingFile": {
    message: "ファイルを読み込み中\u2026",
    description: "Loading message while parsing file",
  },
  "importer.upload.chooseDifferentFile": {
    message: "別のファイルを選択",
    description: "Button to select a different file",
  },
  "importer.upload.dragAndDrop": {
    message: "ここにファイルをドロップしてください",
    description: "Instructions for drag and drop upload",
  },
  "importer.upload.supportedFormats": {
    message: "CSV、PDF、OFX、および最大10MBの画像ファイルに対応",
    description: "Supported file formats hint",
  },
  "importer.upload.csvRowLimit_other": {
    message: "CSV ファイルは最大 {count} 行まで",
    description:
      "Upload hint: the most rows one CSV import takes, plural form other",
  },
  "importer.upload.chooseFile": {
    message: "ファイルを参照",
    description: "Button to open file picker",
  },
  "importer.upload.csvFormatExample": {
    message: "CSV形式の参考",
    description: "Label for CSV format example section",
  },
  "importer.upload.csvFormatHint": {
    message:
      "日付・説明・金額の列を使用してください。支払先の列は、ファイルにあれば読み取ります。残高などほかの列は無視されます。見出し行より上の行（口座名や明細の期間など）は読み飛ばします。日付の列の見出しは Transaction Date、Posting Date、Post Date、Booking Date でもかまいません。日付は 2026-08-25、08/25/2026、25/08/2026、25.08.2026 のように書けます。日と月のどちらが先かはファイルから判断します。負の値は支出を表します。金額は正確に取り込む必要があり、桁が失われる値には印が付くので、続行する前に短くしてください。",
    description: "Instructions for CSV file format",
  },
  "importer.upload.aiProcessingHint": {
    message:
      "PDF、OFXファイル、画像はAIで自動的に解析されます \u2014 手動フォーマット不要。",
    description: "Hint about AI processing for non-CSV files",
  },

  // Parsing Progress
  "importer.parsing.detectingFormat": {
    message: "ファイル形式を検出中...",
    description: "Message while detecting file format",
  },
  "importer.parsing.clientParsing": {
    message: "デバイスでCSVを解析中...",
    description: "Message during client-side CSV parsing",
  },
  "importer.parsing.serverParsing": {
    message: "AIで処理中（5〜15秒かかる場合があります）...",
    description: "Message during server-side AI parsing",
  },
  "importer.parsing.processing": {
    message: "処理中...",
    description: "Generic processing message",
  },
  "importer.parsing.serverParsingDescription": {
    message: "AIを使用してファイルからトランザクションデータを抽出しています",
    description: "Description of AI parsing process",
  },
  "importer.parsing.clientParsingDescription": {
    message: "標準CSV形式の高速ローカル処理",
    description: "Description of local CSV parsing",
  },

  // Parse Errors
  "importer.error.uploadDifferentFile": {
    message: "別のファイルをアップロード",
    description: "Button to upload a different file after error",
  },
  "importer.aiOffer.title": {
    message: "この CSV の列を読み取れませんでした",
    description:
      "Title when a CSV's columns could not be read by the free client parser",
  },
  "importer.aiOffer.description": {
    message:
      "スマートインポートは、日付・説明・金額の列（支払先の列は任意）がある CSV ファイルを無料で読み取ります。このファイルは AI で読み取ることもでき、その場合は AI トークンを使用します。",
    description:
      "Explains the free CSV format and that AI parsing spends AI tokens",
  },
  "importer.aiOffer.reason.malformed": {
    message:
      "レコード {record} は有効な CSV ではありません。引用符が閉じられていないか、閉じ引用符の後に文字があります。",
    description:
      "Why the free reading refused a CSV: a record breaks CSV quoting; {record} is the record's number in the file",
  },
  "importer.aiOffer.reason.columns": {
    message:
      "見出し行に、日付・説明・金額の列がそれぞれちょうど 1 回ずつ含まれていないか、支払先の列が 2 つ以上あります。",
    description:
      "Why the free reading refused a CSV: its header lacks a date, description or amount column, names one twice, or names more than one payee column",
  },
  "importer.aiOffer.reason.columnsOnLine": {
    message:
      "{line} 行目の見出し行に、日付・説明・金額の列がそれぞれちょうど 1 回ずつ含まれていないか、支払先の列が 2 つ以上あります。",
    description:
      "Why the free reading refused a CSV: its header row, found below lines it skipped, lacks a date, description or amount column, names one twice, or names more than one payee column; {line} is the header's line number in the file",
  },
  "importer.aiOffer.reason.unknownHeader": {
    message:
      "{line} 行目は見出し行のようですが、スマートインポートはこれらの列名を認識できません：{columns}。",
    description:
      "Why the free reading refused a CSV: the line above its transactions names columns, but in words Smart Import does not read; {line} is that line's number in the file and {columns} its cells as a list",
  },
  "importer.aiOffer.reason.currencyColumn": {
    message:
      "{column} 列は行ごとに通貨を指定していますが、無料の読み取りではすべての行を選択した 1 つの通貨で記帳します。",
    description:
      "Why the free reading refused a CSV: it has a currency column; {column} is the column's name as the file writes it",
  },
  "importer.aiOffer.reason.directionColumn": {
    message:
      "{column} 列は各行が借方か貸方かを示していますが、無料の読み取りではそれを金額の符号から判断します。",
    description:
      "Why the free reading refused a CSV: a column of DEBIT/CREDIT words beside unsigned amounts; {column} is the column's name",
  },
  "importer.aiOffer.reason.unnamedDirectionColumn": {
    message:
      "名前のない {position} 列目は各行が借方か貸方かを示していますが、無料の読み取りではそれを金額の符号から判断します。",
    description:
      "Why the free reading refused a CSV: a column with a blank header holding debit/credit words (such as S/H) beside unsigned amounts; {position} is the column's place in the header, counting from 1",
  },
  "importer.aiOffer.reason.amountColumn": {
    message:
      "{column} 列には別の金額がありますが、無料の読み取りでは各行の金額を金額列からのみ取ります。",
    description:
      "Why the free reading refused a CSV: a second amount column such as Debit, Credit or Withdrawals; {column} is the column's name",
  },
  "importer.aiOffer.parseWithAi": {
    message: "AI で解析（AI トークンを使用）",
    description:
      "Button that parses the unreadable CSV with AI, spending AI tokens",
  },
  "importer.error.aiQuotaReached": {
    message: "今月の AI トークンを使い切りました",
    description:
      "Title when AI parsing of a CSV is refused because the month's AI tokens are used up",
  },
  "importer.error.aiQuotaReachedCsv": {
    message:
      "AI 解析は来月、または Premium で再び利用できます。日付・支払先・説明・金額の列がある CSV は引き続き無料でインポートできます。",
    description:
      "Explains when AI parsing returns and that a well-formed CSV still imports for free",
  },
  "importer.error.premiumRequired": {
    message: "プレミアム機能が必要です",
    description: "Title for premium required error",
  },
  "importer.error.premiumRequiredDescription": {
    message: "現在のファイル形式にはAI解析が必要です",
    description: "Description of why premium is required",
  },
  "importer.error.upgradeToPlan": {
    message: "{plan}にアップグレード",
    description:
      "Heading over the paywall's upgrade button; {plan} is the plan the button recommends (the next tier up).",
  },
  "importer.error.upgradePlan": {
    message: "プランをアップグレード",
    description:
      "Heading over the paywall's upgrade button when no higher self-serve plan exists.",
  },
  "importer.error.upgradeDescription": {
    message: "AIでPDF、OFX、画像ファイルを自動解析",
    description: "Description of premium parsing features",
  },
  "importer.error.upgradeNow": {
    message: "今すぐアップグレード",
    description: "Button text to start upgrade process",
  },
  "importer.error.or": {
    message: "または",
    description: "Separator between upgrade and CSV options",
  },
  "importer.error.useCsvFormat": {
    message: "CSV形式を使用",
    description: "Label for CSV alternative option",
  },
  "importer.error.csvFreeAccess": {
    message: "CSVファイルはプレミアムなしで無料で解析できます",
    description: "Description of free CSV parsing",
  },
  "importer.error.downloadCsvExample": {
    message: "CSVサンプルをダウンロード",
    description: "Button text to download CSV example file",
  },
  "importer.error.failedToParse": {
    message: "ファイルの解析に失敗しました",
    description: "Title for parse failure error",
  },
  "importer.error.notUtf8": {
    message: "ファイルが UTF-8 テキストではありません",
    description: "Title when an uploaded CSV is not UTF-8 text",
  },
  "importer.error.notUtf8Description": {
    message:
      "この CSV には有効な UTF-8 ではない文字が含まれているため、インポートすると支払先や説明のテキストが変わってしまいます。銀行または表計算アプリで CSV UTF-8 として保存し直し、そのファイルをアップロードしてください。",
    description: "How to re-save a CSV that is not UTF-8 text",
  },
  "importer.error.emptyFile": {
    message: "このファイルは空です",
    description: "Title when an uploaded CSV is empty",
  },
  "importer.error.emptyFileDescription": {
    message:
      "この CSV にはインポートする内容がありません。銀行から明細をもう一度エクスポートし、新しいファイルをアップロードしてください。",
    description: "What to do when an uploaded CSV has nothing in it",
  },
  "importer.error.tooManyRows": {
    message: "このファイルは行数が多すぎます",
    description: "Title when a CSV has more rows than one import takes",
  },
  "importer.error.tooManyRowsDescription_other": {
    message:
      "スマートインポートが 1 つの CSV から読み取れるのは最大 {count} 行です。明細を四半期ごとなどの小さなファイルに分割し、順番にアップロードしてください。",
    description:
      "How to import a CSV past the row limit {count}, plural form other",
  },
  "importer.error.tooManyRowsForAi": {
    message:
      "AI は 1 回のインポートでこのファイルのすべての行を読み取れません。明細を月ごとなどの小さなファイルに分割し、順番にアップロードしてください。",
    description:
      "How to import a PDF, OFX or image statement with more rows than AI parsing can return at once; the title is importer.error.tooManyRows",
  },
  "importer.error.unreadableFile": {
    message: "このファイルは読み取れません",
    description:
      "Title when the server refuses the uploaded file itself, such as an image format the AI cannot read",
  },
  "importer.error.unreadableFileDescription": {
    message:
      "スマートインポートはこのファイルを明細として読み取れません。銀行からエクスポートした CSV、PDF、OFX ファイルをアップロードするか、明細の写真を JPEG または PNG で保存してアップロードしてください。",
    description:
      "What to upload instead when the server refuses the file itself; trying again would not help",
  },
  "importer.error.serverError": {
    message:
      "ファイルの処理中にサーバーエラーが発生しました。数秒後にもう一度お試しください。",
    description: "Description of server error",
  },

  // Preview Table
  "importer.preview.title": {
    message: "インポートデータのプレビュー",
    description: "Title for preview table",
  },
  "importer.preview.description": {
    message:
      "勘定科目を設定する前に解析されたトランザクションを確認してください",
    description: "Description for preview table",
  },
  "importer.preview.validCount": {
    message: "{count} 有効",
    description: "Badge label for valid transaction count ({count} rows)",
  },
  "importer.preview.validCount_other": {
    message: "{count} 有効",
    description:
      "Badge label for valid transaction count, plural form for count category other",
  },
  "importer.preview.errorsCount": {
    message: "{count} エラー",
    description: "Badge label for error transaction count ({count} rows)",
  },
  "importer.preview.errorsCount_other": {
    message: "{count} エラー",
    description:
      "Badge label for error transaction count, plural form for count category other",
  },
  "importer.preview.errorsListedFirst": {
    message: "エラーのある行を先頭に表示しています。",
    description: "Note above a Preview of several pages",
  },
  "importer.preview.row": {
    message: "行",
    description: "Table header for row number column",
  },
  "importer.preview.fieldError": {
    message: "{field}：{message}",
    description:
      "Invalid preview row diagnostic: the localized column label, then its validation message",
  },
  "importer.configure.alreadyInLedger": {
    message: "{date} に台帳に記録済み",
    description:
      "Shown under an import row that matches an existing transaction on the same day, source account, amount and currency; {date} is the row's date",
  },
  "importer.configure.duplicatesFound_other": {
    message:
      "{count} 行が台帳に既にある仕訳と一致したため、選択を外しました。それでも取り込む場合は選択してください。",
    description:
      "Status above the import table counting rows that match existing entries and were left unselected",
  },
  "importer.configure.maybeInLedger_other": {
    message: "選択した{count}件の取引は、すでに台帳にある可能性があります",
    description:
      "Title of the question beside Import about selected rows of which the ledger did not say whether it has them - interpolation: {count} is how many",
  },
  "importer.configure.notCheckedDescription": {
    message:
      "台帳を確認できませんでした。しばらくしてからもう一度お試しください。それでもインポートすると、すでに台帳にある取引は二重に計上されます。",
    description:
      "What the question beside Import says when the ledger did not answer whether it has the selected rows. The buttons common.tryAgain, which checks again, and importer.configure.importAnyway follow",
  },
  "importer.configure.stillOpenDescription": {
    message:
      "前回のインポートは応答がなく、その取引がこれから追加される可能性があります。しばらくしてからもう一度お試しください。それでもインポートすると、追加された取引は二重に計上されます。",
    description:
      "What the question beside Import (importer.configure.maybeInLedger) says when an earlier import of some of the selected rows got no answer and the ledger does not show them yet. The buttons common.tryAgain, which checks again, and importer.configure.importAnyway follow",
  },
  "importer.configure.importAnyway": {
    message: "それでもインポート",
    description:
      "Button that imports all selected rows, also those that were not checked against the ledger",
  },
  "importer.configure.importAnywayHint": {
    message:
      "このままで正しいトランザクションであれば、それでもインポートできます。",
    description:
      "Follows common.errors.wouldBreakLedger beside Import, where the ledger refused the transactions for errors they would add. The button importer.configure.importAnyway follows",
  },
  "importer.configure.notChecked": {
    message: "台帳と照合できていません",
    description:
      "Mark on an import row (a transaction) of which the ledger did not say whether it has it, in place of importer.configure.alreadyInLedger",
  },
  "importer.configure.sourceOpensAfterRow": {
    message:
      "{account} は {row} 行目（{date}）より後の {openedAt} に開設されます。",
    description:
      "Shown under Source Account when the ledger opens it after a selected row's date; {openedAt} is its open date, {row} the row number and {date} that row's date",
  },
  "importer.configure.sourceClosedBeforeRow": {
    message:
      "{account} は {row} 行目（{date}）より前の {closedAt} に閉鎖されています。",
    description:
      "Shown under Source Account when the ledger closed it before a selected row's date; {closedAt} is its close date, {row} the row number and {date} that row's date",
  },
  "importer.preview.date": {
    message: "日付",
    description: "Table header for date column",
  },
  "importer.preview.payee": {
    message: "支払先",
    description: "Table header for payee column",
  },
  "importer.preview.description_column": {
    message: "説明",
    description: "Table header for description column",
  },
  "importer.preview.amount": {
    message: "金額",
    description: "Table header for amount column",
  },
  "importer.preview.noData": {
    message: "表示するデータがありません",
    description: "Empty state message when no transactions",
  },
  "importer.preview.validationErrorsTitle": {
    message: "検証エラーが見つかりました",
    description: "Alert title for validation errors",
  },
  "importer.preview.skippedLines": {
    message: "見出し行より上の {count} 行をスキップしました。",
    description:
      "Preview notice: the file's header row was below its first line, and this many lines of text above it (an account name, a statement period, Excel's sep= line) were left out of the rows ({count} lines)",
  },
  "importer.preview.skippedLines_other": {
    message: "見出し行より上の {count} 行をスキップしました。",
    description:
      "Preview notice that lines of text above the header row were skipped, plural form for count category other",
  },
  "importer.preview.recordWidthError": {
    message:
      "このレコードの項目数がファイルの列数と一致しません。行を削除するか、ファイルを修正してもう一度アップロードしてください。",
    description:
      "Shown on a preview row whose CSV record has more or fewer fields than the file's header (four without one); editing its cells cannot fix it",
  },
  "importer.preview.dateOrder.dayFirst": {
    message:
      "このファイルには日が 12 を超える日付がないため、日を先として日付を読み取りました。{example} は {date} です。",
    description:
      "When no date decides day or month first, the order used; {example} is a date as the file writes it, {date} that date written out",
  },
  "importer.preview.dateOrder.monthFirst": {
    message:
      "このファイルには日が 12 を超える日付がないため、月を先として日付を読み取りました。{example} は {date} です。",
    description:
      "When no date decides day or month first, the order used; {example} is a date as the file writes it, {date} that date written out",
  },
  "importer.preview.dateOrder.readDayFirst": {
    message: "日を先に読む",
    description: "Button that re-reads the file's dates with the day first",
  },
  "importer.preview.dateOrder.readMonthFirst": {
    message: "月を先に読む",
    description: "Button that re-reads the file's dates with the month first",
  },
  "importer.preview.validationErrorsMessage": {
    message:
      "一部の行に検証エラーがあります。続行する前に修正してください。修正しない場合、インポート時にスキップされます。",
    description: "Alert message explaining validation errors",
  },
  "importer.preview.uploadDifferentFile": {
    message: "別のファイルをアップロード",
    description: "Button to go back to upload step",
  },
  "importer.preview.continueToConfig": {
    message: "設定に進む",
    description: "Button to proceed to configuration step",
  },
  "importer.preview.dateFormat": {
    message: "YYYY-MM-DD",
    description: "Placeholder for date input format",
  },
  "importer.preview.payeePlaceholder": {
    message: "支払先名",
    description: "Placeholder for payee input",
  },
  "importer.preview.descriptionPlaceholder": {
    message: "説明",
    description: "Placeholder for description input",
  },
  "importer.preview.amountPlaceholder": {
    message: "0.00",
    description: "Placeholder for amount input",
  },
  "importer.preview.clickToEdit": {
    message: "クリックして編集",
    description: "Placeholder text for editable cells",
  },
  "importer.preview.multilineHint": {
    message: "Enter で保存、Shift+Enter で改行します。",
    description:
      "Hint under a multiline editable cell explaining the commit shortcut",
  },
  "importer.preview.actions": {
    message: "操作",
    description: "Table header for actions column",
  },
  "importer.preview.deleteRow": {
    message: "{row} 行目を削除",
    description: "Aria label for delete row button",
  },
  "importer.preview.emptyFileTitle": {
    message: "トランザクションが見つかりません",
    description: "Title when file is parsed but contains no data",
  },
  "importer.preview.emptyFileDescription": {
    message:
      "ファイルは正常に解析されましたが、トランザクションデータが見つかりませんでした。ファイルを確認してもう一度お試しください。",
    description: "Description when file is parsed but contains no data",
  },
  "importer.preview.retryUpload": {
    message: "別のファイルを試す",
    description: "Button text to retry file upload",
  },

  // Configure Step
  "importer.configure.title": {
    message: "インポート設定を構成",
    description: "Title for configuration step",
  },
  "importer.configure.description": {
    message:
      "すべてのトランザクションのソース口座と通貨を設定し、各行にターゲット口座を割り当てます",
    description: "Description for configuration step",
  },
  "importer.configure.sourceAccount": {
    message: "ソース口座",
    description: "Label for source account field",
  },
  "importer.configure.sourceAccountPlaceholder": {
    message: "ソース口座を選択...",
    description: "Placeholder for source account selector",
  },
  "importer.configure.sourceAccountHint": {
    message: "これらのトランザクションが発生した銀行口座",
    description: "Hint text for source account field",
  },
  "importer.configure.purchasesPositive": {
    message: "このファイルでは購入がプラスの金額で記載されています",
    description:
      "Label of a switch under Source Account, shown for a credit card or other liability account: the uploaded file writes a purchase as 40.00 instead of -40.00",
  },
  "importer.configure.purchasesPositiveHint": {
    message:
      "オンにすると、すべての金額の符号が反転し、購入が負債の増加として記帳されます。",
    description:
      "Hint under the switch 'This file lists purchases as positive amounts'",
  },
  "importer.configure.looksReversed": {
    message:
      "符号が逆のようです。下の表で購入がプラス、または支払いがマイナスになっていませんか？その場合はオンにしてください。",
    description:
      "Question under the switch 'This file lists purchases as positive amounts' when the rows look signed the other way round; 'below' is the table of rows",
  },
  "importer.configure.currency": {
    message: "通貨",
    description: "Label for currency field",
  },
  "importer.configure.currencyHint": {
    message: "すべてのトランザクションの通貨",
    description: "Hint text for currency field",
  },
  "importer.configure.currencyConflict_other": {
    message:
      "{count} 行（{rows}）は {symbol}（{currencies}）で記載されていますが、このインポートでは {currency} として記帳されます。",
    description:
      "Import refusal for several selected rows whose amounts carry a currency symbol other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.currencyCodeConflict_other": {
    message:
      "{count} 行（{rows}）は {code} で記載されていますが、このインポートでは {currency} として記帳されます。",
    description:
      "Import refusal for several selected rows whose amounts carry an ISO currency code other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.headerCurrencyConflict": {
    message:
      "{column} 列の見出しでは金額が {headerCurrency} とされていますが、このインポートでは {currency} として記帳されます。",
    description:
      "Import refusal: the bank file's amount column names its currency in its header, as N26's Amount (EUR) does, and the chosen import currency is another. {column} is the column's name as the file writes it, {headerCurrency} the currency its code names, or the currencies its symbol (€, £…) can mean as a localized or-list, {currency} the selected currency code",
  },
  "importer.configure.currencyConflictRemedy": {
    message:
      "1 回のインポートで記帳できる通貨は 1 つです。これらの行の通貨を選択するか、選択を解除して別にインポートしてください。まだ何もインポートされていません。",
    description:
      "How to resolve a currency conflict before importing: no conversion happens, so the user picks the matching currency or splits the file",
  },
  "importer.configure.assignTargetAccounts": {
    message: "ターゲット口座を割り当て",
    description: "Heading for account mapping section",
  },
  "importer.configure.back": {
    message: "戻る",
    description: "Button to go back to previous step",
  },
  "importer.configure.importing": {
    message: "インポート中...",
    description: "Button text while importing",
  },
  "importer.configure.importButton": {
    message: "{count}件のトランザクションをインポート",
    description:
      "Button text to import transactions with count (base key for pluralization)",
  },
  "importer.configure.importButton_other": {
    message: "{count}件のトランザクションをインポート",
    description: "Button text to import multiple transactions with count",
  },
  "importer.configure.partiallyImported_other": {
    message:
      "最初の {count} 件のトランザクションをインポートし、選択を外しました。残りはインポートされていません：{message}",
    description:
      "A later import batch was refused after {count} rows landed, plural form other",
  },
  "importer.configure.partiallyUnconfirmed_other": {
    message:
      "最初の {count} 件のトランザクションをインポートし、選択を外しました。残りは確認できていません：{message}",
    description:
      "An import got no answer after {count} rows landed; {message} is the reason and importer.configure.importUnconfirmed, plural form other",
  },
  "importer.configure.unconfirmedTitle": {
    message: "インポートを確認できませんでした",
    description:
      "Title of the message beside Import when no answer came back, so that the transactions may or may not be in the ledger",
  },
  "importer.configure.importUnconfirmed": {
    message:
      "取引が追加されている可能性があります。再度インポートする前に仕訳帳を確認してください。",
    description:
      "Follows the reason an import failed when no answer came back from the ledger, so that the transactions may have been added. Shown beside Import, also alone",
  },
  "importer.configure.landedAfterAll": {
    message:
      "インポートの応答はありませんでしたが、印の付いた行は台帳に入っています。",
    description:
      "Takes the place of importer.configure.unconfirmedTitle and its text once the ledger shows the transactions of that import. The marks on the rows are importer.configure.alreadyInLedger, and the rows are no longer selected: avoid a word that also means selected",
  },
  "importer.configure.sourceAccountRequired": {
    message: "ソース口座は必須です",
    description: "Validation error for missing source account",
  },
  "importer.configure.currencyRequired": {
    message: "通貨は必須です",
    description: "Validation error for missing currency",
  },
  "importer.configure.atLeastOneTransaction": {
    message: "少なくとも1件のトランザクションが必要です",
    description: "Validation error when no transactions",
  },
  "importer.configure.allSelectedNeedAccount": {
    message: "選択されたすべてのトランザクションにターゲット口座が必要です",
    description: "Validation error for selected transactions without account",
  },
  "importer.configure.atLeastOneSelected": {
    message: "少なくとも1件のトランザクションを選択する必要があります",
    description: "Validation error when no transactions selected",
  },

  // Account Mapping Table
  "importer.accountMapping.searchPlaceholder": {
    message: "説明で検索...",
    description: "Placeholder for search input",
  },
  "importer.accountMapping.filterByAmount": {
    message: "金額でフィルター",
    description: "Placeholder for amount filter",
  },
  "importer.accountMapping.allAmounts": {
    message: "すべての金額",
    description: "Filter option for all amounts",
  },
  "importer.accountMapping.positiveOnly": {
    message: "ゼロまたはプラス",
    description:
      "Filter option for amounts of zero or more: zero amounts are included, negative ones are not",
  },
  "importer.accountMapping.negativeOnly": {
    message: "マイナスのみ",
    description: "Filter option for negative amounts",
  },
  "importer.accountMapping.selectAll": {
    message: "表示中の行をすべて選択",
    description: "Aria label for select all checkbox",
  },
  "importer.accountMapping.targetAccount": {
    message: "ターゲット口座",
    description: "Table header for target account column",
  },
  "importer.accountMapping.categorizing": {
    message: "カテゴリ分類中...",
    description: "Button text while AI is categorizing",
  },
  "importer.accountMapping.aiFill": {
    message: "AI自動入力",
    description: "Button text for AI categorization",
  },
  "importer.accountMapping.noMatch": {
    message: "フィルターに一致するトランザクションがありません",
    description: "Empty state when filters return no results",
  },
  "importer.accountMapping.noConfigure": {
    message: "設定するトランザクションがありません",
    description: "Empty state when no transactions available",
  },
  "importer.accountMapping.selectTransaction": {
    message: "トランザクションを選択",
    description:
      "Aria label for transaction checkbox (number will be appended)",
  },
  "importer.accountMapping.selectAccountPlaceholder": {
    message: "口座を選択...",
    description: "Placeholder for account selector",
  },
  "importer.accountMapping.requiredForSelected": {
    message: "選択された行に必須",
    description: "Validation error for missing target account",
  },
  "importer.accountMapping.missingAccountAlert": {
    message:
      "{count}件のトランザクションにターゲット口座が不足しています。インポート前に選択されたすべての行にターゲット口座を割り当ててください。",
    description:
      "Alert message for transactions missing target accounts (base key for pluralization)",
  },
  "importer.accountMapping.missingAccountAlert_other": {
    message:
      "{count}件のトランザクションにターゲット口座が不足しています。インポート前に選択されたすべての行にターゲット口座を割り当ててください。",
    description:
      "Alert message for multiple transactions missing target accounts",
  },
  "importer.accountMapping.unavailableAccountAlert_other": {
    message:
      "{count} 行で、その日付に台帳が記帳できない口座が使われています。インポートする前に口座を変更するか、行の選択を解除してください。",
    description:
      "Alert counting selected rows whose source or target account is not open on the row's date, so the ledger would refuse the import",
  },
  "importer.accountMapping.aiSuccess": {
    message: "AIカテゴリ分類完了！",
    description: "Toast title for successful AI categorization",
  },
  "importer.accountMapping.aiSuccessDescription": {
    message: "{count}件のトランザクションを正常にカテゴリ分類しました",
    description:
      "Toast description for AI categorization (base key for pluralization)",
  },
  "importer.accountMapping.aiSuccessDescription_other": {
    message: "{count}件のトランザクションを正常にカテゴリ分類しました",
    description: "Toast description for multiple transactions categorization",
  },
  "importer.accountMapping.aiNoneApplied": {
    message: "対象勘定を入力できるほど確度の高い提案はありませんでした。",
    description:
      "Toast description when AI Fill completed but no suggestion was confident enough to fill a target",
  },
  "importer.accountMapping.aiFailed": {
    message: "AIカテゴリ分類に失敗しました",
    description: "Toast title for failed AI categorization",
  },

  // Importing Step
  "importer.importing.title": {
    message: "トランザクションをインポート中...",
    description: "Title shown during import process",
  },
  "importer.importing.description": {
    message: "台帳にトランザクションを追加しています。しばらくお待ちください",
    description: "Description shown during import process",
  },

  // Finish Step
  "importer.finish.successTitle": {
    message: "インポート成功！",
    description: "Title for successful import",
  },
  "importer.finish.successMessage": {
    message: "{count}件のトランザクションを正常にインポートしました",
    description:
      "Success message for transactions with count (base key for pluralization)",
  },
  "importer.finish.successMessage_other": {
    message: "{count}件のトランザクションを正常にインポートしました",
    description: "Success message for multiple transactions with count",
  },
  "importer.finish.viewJournal": {
    message: "仕訳帳を表示",
    description: "Button to view journal after import",
  },
  "importer.finish.importMore": {
    message: "さらにインポート",
    description: "Button to import more transactions",
  },
  "importer.finish.failedTitle": {
    message: "インポート失敗",
    description: "Title for failed import",
  },
  "importer.finish.failedMessage": {
    message: "トランザクションのインポート中にエラーが発生しました",
    description: "Default error message for failed import",
  },
  "page.importer.title": {
    message: "スマートインポート",
    description: "Page title for the importer page",
  },
  "importer.preview.editCellLabel": {
    message: "{field}（{row} 行目）を編集します。現在の値: {value}",
    description: "Accessible label for an editable import cell",
  },
  "importer.preview.editFieldLabel": {
    message: "{field}、{row} 行目",
    description: "Accessible label for the open editor of an import cell",
  },
  "importer.validation.dateRequired": {
    message: "日付は必須です",
    description: "Validation error for a missing import date",
  },
  "importer.validation.invalidDateFormat": {
    message: "無効な日付形式です。 YYYY-MM-DD予定",
    description: "Validation error for an invalid import date",
  },
  "importer.validation.dateMixedOrder": {
    message:
      "この列には日が先の日付（{dayFirst}）と月が先の日付（{monthFirst}）が混在しています。この日付を YYYY-MM-DD で入力するか、ファイル内の順序を揃えてもう一度アップロードしてください。",
    description:
      "Validation error when a date column proves both day-first and month-first order; {dayFirst} and {monthFirst} are dates from the file proving each",
  },
  "importer.validation.invalidDateValue": {
    message: "暦に存在しない日付です。月と日を確認してください",
    description:
      "Validation error when a date is written YYYY-MM-DD but is not a calendar day, such as 2026-02-30",
  },
  "importer.validation.payeeRequired": {
    message: "受取人は必須です",
    description: "Validation error for a missing import payee",
  },
  "importer.validation.descriptionRequired": {
    message: "説明は必須です",
    description: "Validation error for a missing import description",
  },
  "importer.validation.amountRequired": {
    message: "金額が必要です",
    description: "Validation error for a missing import amount",
  },
  "importer.validation.amountInvalid": {
    message: "金額は有効な数値でなければなりません",
    description: "Validation error for an invalid import amount",
  },
  "importer.validation.amountMixedDecimals": {
    message:
      "この列には小数点がピリオドの値（1,234.56）とカンマの値（1.234,56）が混在しています。列ごとに 1 つの表記に揃えてください。",
    description:
      "Validation error when an import amount column mixes point and comma decimal marks",
  },
  "importer.validation.amountUnsupportedPrecision": {
    message:
      "この金額は正確にインポートできません。すべての桁が保たれるよう短くしてください",
    description:
      "Validation error when Number conversion would change the exact decimal value",
  },
};

export default jaImporter;
