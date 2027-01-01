import { useEffect, useState } from "react";
import { useApolloClient } from "@apollo/client/react";
import { useTranslations } from "@/common/hooks/use-translations";
import { PreviewDeleteLedgerDocument } from "@/graphql/definitions";

interface BankElsewhere {
  institutionName: string;
  /** The reader's other ledgers with this bank, as `owner/name`. */
  alsoConnectedTo: string[];
}

/**
 * For each bank whose connection is about to be ended, the reader's other ledgers
 * where it may stop too (w31-routine/775). For a question's description, which is a
 * live region when this can come in after it was opened.
 */
export function BanksElsewhere({ banks }: { banks: BankElsewhere[] }) {
  const { t, i18n } = useTranslations();
  const list = new Intl.ListFormat(i18n.language);
  return banks.map(({ institutionName, alsoConnectedTo }) => (
    <p key={institutionName}>
      {t("common.bankAlsoConnected", {
        institution: institutionName,
        // Each a bidi isolate, so that in Persian a name does not join the next.
        ledgers: list.format(
          alsoConnectedTo.map((ledger) => `\u2068${ledger}\u2069`),
        ),
      })}
    </p>
  ));
}

/**
 * The same for the banks that end with a ledger, asked when the question opens. Only
 * the server can tell, so nothing is said until it has, or when it does not: the
 * ledger can be deleted all the same.
 */
export function LedgerBanksElsewhere({ ledgerId }: { ledgerId: string }) {
  const client = useApolloClient();
  const [banks, setBanks] = useState<BankElsewhere[]>([]);

  useEffect(() => {
    let current = true;
    const ask = async () => {
      try {
        const { data } = await client.mutate({
          mutation: PreviewDeleteLedgerDocument,
          variables: { ledgerId },
          fetchPolicy: "no-cache",
        });
        if (current) setBanks(data?.deleteLedger.preview?.banksElsewhere ?? []);
      } catch {
        // Nothing is said, as before the answer.
      }
    };
    void ask();
    return () => {
      current = false;
    };
  }, [client, ledgerId]);

  return <BanksElsewhere banks={banks} />;
}
