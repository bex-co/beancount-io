export interface TranslationEntry {
  message: string;
  description: string;
}

const frBql: Record<string, TranslationEntry> = {
  "bql.queryEditorLabel": {
    message: "Requête BQL",
    description: "Accessible name of the field for writing a BQL query",
  },
  "bql.executeQuery": {
    message: "Exécuter la requête",
    description: "Button text to execute query",
  },
  "bql.executing": {
    message: "Exécution en cours...",
    description: "Button text when query is executing",
  },
  "bql.queryShortcutHint": {
    message:
      "Appuyez sur Cmd+Entrée (Mac) ou Ctrl+Entrée (Windows/Linux) pour exécuter la requête",
    description: "Hint text for query keyboard shortcut",
  },
  "bql.queryTooLongForAddress": {
    message:
      "Cette requête est trop longue pour l'adresse de la page : un favori ou un lien vers cette page ne la contiendra pas. Elle est enregistrée dans l'historique des requêtes.",
    description:
      "Note below the query editor after running a query too long for the page address; Query History is the section heading below",
  },
  "bql.queryHistory": {
    message: "Historique des requêtes",
    description: "Section title for query history",
  },
  "bql.downloadCSV": {
    message: "Télécharger CSV",
    description: "Button text to download query results as CSV",
  },
  "bql.noQueryHistory": {
    message:
      "Aucune requête exécutée pour le moment. Saisissez une requête ci-dessus pour commencer.",
    description: "Empty state message when no queries have been executed",
  },
  "bql.deleteQuery": {
    message: "Supprimer la requête",
    description: "Button text to delete a query from history",
  },
  "bql.rowCount": {
    message: "Lignes : {count}",
    description: "Row count for large query results",
  },
  "bql.textResultStatus": {
    message: "La requête a renvoyé du texte.",
    description: "Screen reader announcement when a BQL query returns text",
  },
  "bql.emptyResultStatus": {
    message: "La requête n’a renvoyé aucun résultat.",
    description:
      "Screen reader announcement when a BQL query returns no result",
  },
  "bql.errors.storedQueryNotFound": {
    message: "La requête enregistrée « {name} » est introuvable.",
    description: "The stored query requested by its {name} does not exist",
  },
  "bql.errors.storedQueryNames": {
    message: "Choisissez une requête enregistrée par son nom. {names}",
    description:
      "The run command needs a query name; {names} lists the available names",
  },
  "bql.errors.noStoredQueries": {
    message: "Ce livre comptable ne contient aucune requête enregistrée.",
    description: "The ledger contains no stored queries to run",
  },
  "bql.errors.storedQueryOneName": {
    message:
      "Indiquez un seul nom de requête enregistrée. Mettez les noms qui contiennent des espaces entre guillemets.",
    description: "The run command takes a single name, which can be quoted",
  },
  "bql.errors.storedQueryMalformedName": {
    message:
      "Vérifiez les guillemets et les barres obliques inverses dans le nom de la requête enregistrée.",
    description:
      "The name in a run command has an unclosed quote or incomplete escape",
  },
  "bql.errors.storedQuerySyntax": {
    message:
      "La requête enregistrée contient une erreur de syntaxe. Vérifiez son code BQL dans le fichier du livre comptable.",
    description: "The BQL body of the selected stored query cannot be parsed",
  },
  "bql.errors.unknownColumn": {
    message:
      "Colonne inconnue « {column} ». Vérifiez son orthographe parmi les colonnes que cette requête peut sélectionner.",
    description:
      "Query error naming a column the query referenced that does not exist; {column} is the identifier from the query",
  },
  "bql.errors.syntaxError": {
    message:
      "Erreur de syntaxe près de « {token} » au caractère {position}. Vérifiez la requête à partir de cet endroit.",
    description:
      "Query error for a BQL parse failure; {token} is the unexpected token and {position} its 1-based character position in the query",
  },
  "bql.errors.costColumn": {
    message:
      "La colonne {column} est indisponible. Utilisez {replacement} pour obtenir le coût signé de la ligne d’écriture.",
    description:
      "{column} is a BQL column and {replacement} is its supported replacement",
  },
  "bql.errors.syntaxErrorOnLine": {
    message:
      "Erreur de syntaxe près de « {token} » à la ligne {line}, au caractère {position}. Vérifiez la requête à partir de cet endroit.",
    description:
      "BQL parse failure in a multiline query. {token} is the unexpected token, {line} is its 1-based line, and {position} is its 1-based character on that line",
  },
  "bql.errors.dateLiteral": {
    message:
      "Saisissez une date valide au format AAAA-MM-JJ, par exemple {example}.",
    description: "{example} is a valid ISO date literal",
  },
  "bql.errors.decimalPrecision": {
    message:
      "Ce nombre décimal comporte trop de chiffres significatifs. Utilisez-en moins ou fractionnez le calcul.",
    description: "A decimal literal exceeds the engine's precision",
  },
  "bql.errors.integerOverflow": {
    message:
      "Le résultat dépasse la plage numérique. Utilisez des valeurs plus petites ou fractionnez le calcul.",
    description: "An integer calculation exceeds the engine's numeric range",
  },
  "bql.errors.joinstrArity": {
    message: "Utilisez {replacement} avec un seul argument.",
    description: "{replacement} is the supported BQL call to join a set",
  },
  "bql.errors.valueTarget": {
    message:
      "Indiquez à {fn} une devise définie dans ce grand livre en respectant exactement les majuscules et minuscules.",
    description: "{fn} is the BQL currency conversion function",
  },
  "bql.errors.orderByOrdinal": {
    message:
      "Le nombre dans {orderBy} doit désigner une colonne de la liste {select}.",
    description: "{orderBy} and {select} are BQL keywords",
  },
  "bql.errors.windowFunction": {
    message:
      "Omettez {from} pour exécuter la fonction de fenêtrage sur les lignes d’écriture. Si vous avez besoin d’une table nommée ou d’une sous-requête, retirez cette fonction.",
    description: "{from} is the BQL keyword introducing the source rows",
  },
  "bql.errors.operatorChain": {
    message:
      "Fractionnez cette expression trop longue. Pour une liste de comparaisons, utilisez {in}.",
    description: "{in} shows BQL syntax for matching a list",
  },
  "bql.errors.unaryChain": {
    message: "Utilisez moins d’opérateurs unaires consécutifs.",
    description: "An expression contains too many consecutive unary operators",
  },
  "bql.errors.operatorTotal": {
    message:
      "Cette requête contient trop d’opérateurs. Fractionnez-la en requêtes plus petites.",
    description: "A query exceeds the total operator limit",
  },
  "bql.errors.queryBytes": {
    message:
      "Cette requête dépasse la taille maximale. Fractionnez-la en requêtes plus petites.",
    description: "A query exceeds the allowed text size",
  },
  "bql.errors.unclosedQuote": {
    message:
      "Ajoutez le guillemet fermant {quote} qui correspond à celui au caractère {position}.",
    description:
      "{quote} is the missing closing delimiter and {position} is the position of the opening delimiter",
  },
  "bql.errors.typographicQuote": {
    message:
      "Remplacez le guillemet typographique {quote} au caractère {position} par un guillemet droit {apostrophe} ou {doubleQuote}.",
    description:
      "{quote} is the unsupported delimiter, {position} is its character position, and {apostrophe} and {doubleQuote} are straight quotes",
  },
  "bql.errors.unclosedQuoteOnLine": {
    message:
      "Ajoutez le guillemet fermant {quote} qui correspond à celui à la ligne {line}, au caractère {position}.",
    description:
      "{quote} is the missing closing delimiter. {line} and {position} locate the opening delimiter in a multiline query",
  },
  "bql.errors.typographicQuoteOnLine": {
    message:
      "Remplacez le guillemet typographique {quote} à la ligne {line}, au caractère {position} par un guillemet droit {apostrophe} ou {doubleQuote}.",
    description:
      "{quote} is the typographic delimiter. {line} and {position} locate it in a multiline query. {apostrophe} and {doubleQuote} are the straight alternatives",
  },
  "bql.errors.invalidRegex": {
    message:
      "Le motif après ~ n’est pas une expression régulière valide. Vérifiez ses crochets et ses échappements.",
    description:
      "Query error when the pattern after ~ is not a valid regular expression",
  },
  "bql.errors.dateArithmetic": {
    message:
      "Ce moteur de requêtes ne peut pas ajouter ou retirer des jours avec + ou -. Utilisez {dateAdd} pour décaler une date et {dateDiff} pour compter les jours entre deux dates.",
    description:
      "Query error for date arithmetic with + or -; {dateAdd} and {dateDiff} are BQL functions left untranslated",
  },
  "bql.errors.stringConcat": {
    message:
      "Ce moteur de requêtes ne peut pas concaténer du texte avec +. Combinez les valeurs en dehors de la requête.",
    description:
      "Query error for joining text with +, which this query engine does not support",
  },
  "bql.errors.idColumn": {
    message:
      "La colonne « {column} » ne fonctionne ici que comme clé de {groupBy} ou dans {count}. Utilisez {groupBy} {column} pour obtenir une ligne par transaction.",
    description:
      "Query error for the id column, which this query engine supports only as a GROUP BY key or inside count(); {column} is the column name, {groupBy} and {count} are BQL keywords left untranslated",
  },
  "bql.errors.ungroupedColumn": {
    message:
      "« {column} » doit figurer dans {groupBy} ou dans une fonction d’agrégation comme {sum} ou {first}.",
    description:
      "Query error for a column that is neither in GROUP BY nor aggregated; {column} is the identifier, {groupBy}, {sum} and {first} are BQL keywords left untranslated",
  },
  "bql.errors.unknownFunction": {
    message:
      "Aucune fonction BQL ne s’appelle « {name} ». Vérifiez son orthographe.",
    description:
      "Query error naming a BQL function that does not exist; {name} is the function name from the query",
  },
  "bql.errors.unknownTable": {
    message:
      "Aucune table ne s’appelle « {table} ». Les tables système commencent par #, comme {accounts} ou {prices}.",
    description:
      "Query error naming a table that does not exist; {table} is the name from the query, {accounts} and {prices} are example system table names left untranslated",
  },
  "bql.errors.argumentCount_one": {
    message: "{name}() prend {count} argument, pas {got}.",
    description:
      "Query error for a function called with the wrong number of arguments; {name} is the function, {count} the number it takes and {got} the number the query gave",
  },
  "bql.errors.argumentCount_many": {
    message: "{name}() prend {count} arguments, pas {got}.",
    description:
      "Query error for a function called with the wrong number of arguments; {name} is the function, {count} the number it takes and {got} the number the query gave",
  },
  "bql.errors.argumentCount_other": {
    message: "{name}() prend {count} arguments, pas {got}.",
    description:
      "Query error for a function called with the wrong number of arguments; {name} is the function, {count} the number it takes and {got} the number the query gave",
  },
  "bql.errors.typeError": {
    message:
      "Une valeur n’a pas le bon type pour cette comparaison ou cette fonction. Vérifiez ce que renvoie la colonne ou la fonction.",
    description:
      "Query error when a value has the wrong type for a comparison or function",
  },
  "bql.errors.nullFunctionArgument": {
    message:
      "Cette fonction échoue sur les valeurs {nullValue}. Excluez-les d'abord, par exemple avec {where}, ou appliquez la fonction après l'agrégation.",
    description:
      "Query error for a function that rejects NULL; {nullValue} is NULL and {where} is a BQL filter, both left untranslated",
  },
  "bql.errors.negateInventory": {
    message:
      "Pour inverser le signe des positions, additionnez les unités dont le signe a été inversé avec {units}. Pour les nombres, utilisez {numbers} et regroupez-les par devise.",
    description:
      "Query error when negating an inventory; {units} and {numbers} are BQL expressions left untranslated",
  },
  "bql.errors.filterPositionCurrency": {
    message:
      "Cette fonction filtre un inventaire. Additionnez d'abord les positions avec {inventory}.",
    description:
      "Query error when filtering a single position by currency; {inventory} is a BQL expression left untranslated",
  },
  "bql.errors.balancesWindowLots": {
    message:
      "Une vente de cette période utilise un lot acheté avant son début. Pour totaliser les lignes d'écriture de cette période, remplacez {balances} par {postings} et gardez le même filtre.",
    description:
      "Query error when a balance report sells a lot opened before its date window; {balances} and {postings} are BQL statements left untranslated",
  },
  "bql.errors.printFrom": {
    message:
      "Ce moteur de requêtes ne peut pas filtrer avec {printFrom}. Utilisez {select} pour obtenir des lignes filtrées, ou {print} seul pour tout le grand livre en syntaxe Beancount.",
    description:
      "Query error for PRINT FROM with a filter this query engine cannot apply; {printFrom}, {select} and {print} are BQL left untranslated",
  },
  "bql.errors.clearScope": {
    message:
      "Ce moteur de requêtes ignore {clear} : les soldes de produits et de charges resteraient tels quels, sans ligne de résultat. Retirez {clear} et lisez le résultat de la période avec {earnings}.",
    description:
      "Query error for FROM … CLEAR, which this query engine ignores; {clear} and {earnings} are BQL left untranslated",
  },
  "bql.errors.atValue": {
    message:
      "Ce moteur de requêtes ne peut pas appliquer {atValue} : {statement} renverrait des unités, pas des valeurs de marché. Utilisez plutôt {replacement}.",
    description:
      "Query error for BALANCES or JOURNAL … AT value; {atValue}, {statement} (BALANCES or JOURNAL) and {replacement} are BQL left untranslated",
  },
  "bql.errors.mixedComparison": {
    message:
      "Ce moteur de requêtes ne peut pas comparer des valeurs de types différents, comme une date et un texte : il répondrait faux sans prévenir. Comparez des valeurs du même type, comme {date} pour une date ou {number} sans guillemets pour un nombre.",
    description:
      "Query error for comparing values of different types; {date} and {number} are BQL examples left untranslated",
  },
  "bql.errors.quotedColumn": {
    message:
      "Les guillemets doubles font ici de {quoted} un texte, et non la colonne {column}. Écrivez le nom de la colonne sans guillemets : {column}.",
    description:
      "Query error for a column name written in double quotes; {quoted} is the quoted spelling from the query and {column} the bare column name",
  },
  "bql.errors.starAlias": {
    message:
      "{starAlias} n’est pas pris en charge ici : toutes les colonnes reviendraient sous ce seul nom. Utilisez {star} sans alias, ou nommez les colonnes dont vous avez besoin.",
    description:
      "Query error for an alias on SELECT *; {starAlias} and {star} are BQL left untranslated",
  },
  "bql.errors.compositeComparison": {
    message:
      "Ce moteur de requêtes ne peut pas comparer des ensembles, des positions, des inventaires, des montants, des métadonnées ou des écritures avec = ou != : il répondrait toujours faux. Comparez plutôt des valeurs simples, comme des longueurs, des nombres ou des noms.",
    description:
      "Query error for comparing composite values with = or !=; = and != are BQL operators left untranslated",
  },
  "bql.errors.inventoryGroupBy": {
    message:
      "{groupBy} ne peut pas utiliser ici un inventaire ou un ensemble comme clé. Listez chaque valeur une seule fois avec {distinct}, ou regroupez par une colonne simple comme {column}.",
    description:
      "Query error for grouping by an inventory or set; {groupBy}, {distinct} and {column} are BQL left untranslated",
  },
  "bql.errors.orderByLookups": {
    message:
      "Cette requête est trop volumineuse pour être triée : {orderBy} a trop de clés pour autant de colonnes sélectionnées. Triez sur moins de clés, ou sélectionnez moins de colonnes.",
    description:
      "Query error when ORDER BY has too many keys for the selected columns; {orderBy} is BQL left untranslated",
  },
  "bql.errors.selectColumns": {
    message:
      "Cette requête demande trop de colonnes : chaque {star} compte pour toutes les colonnes qu’il représente. Nommez les colonnes dont vous avez besoin, ou écrivez un seul {star} par {select}.",
    description:
      "Query error when a query selects too many columns; {star} and {select} are BQL left untranslated",
  },
  "bql.errors.rowWork": {
    message:
      "Cette requête demande trop de travail pour chaque ligne de ce grand livre. Raccourcissez ses listes {in}, ses textes et ses expressions, sélectionnez moins de colonnes, ou répartissez-la sur plusieurs requêtes.",
    description:
      "Query error when a query is too large for the ledger it runs on; {in} is BQL left untranslated",
  },
  "bql.errors.callBytes": {
    message:
      "{name}() pourrait construire une chaîne trop longue sur chaque ligne. Raccourcissez le texte qu’elle traite, imbriquez moins de fonctions de texte, ou construisez la chaîne en dehors de la requête.",
    description:
      "Query error when a string function could build a string over the size limit; {name} is the BQL function name from the query",
  },
  "page.bql.query": {
    message: "Requête",
    description: "Sidebar navigation label for the BQL query page",
  },
  "page.bql.queryResult": {
    message: "Résultat de la requête",
    description: "Label for a query result section header",
  },
  "page.bql.largeResultHint": {
    message:
      "Seules les lignes visibles sont disponibles ici. Le fichier CSV contient toutes les lignes (total : {count}).",
    description:
      "Screen-reader note on a result too long to render every row; {count} is the total row count",
  },
  "page.bql.unknownResultType": {
    message: "Type de résultat inconnu",
    description: "Message when query result type is not recognized",
  },
  "page.bql.noDataReturnedFromQuery": {
    message: "Aucune donnée retournée par la requête",
    description: "Message when a query returns no data",
  },
};

export default frBql;
