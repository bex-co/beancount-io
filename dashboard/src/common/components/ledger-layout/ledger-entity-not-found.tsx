import { Link, useParams } from "@tanstack/react-router";
import { Button } from "@/common/components/ui/button";
import { PageSEO } from "@/common/components/seo/page-seo";
import { useTranslations } from "@/common/hooks/use-translations";

export function LedgerEntityNotFound({
  headingKey,
  explanationKey,
  to,
  linkKey,
}: {
  headingKey: string;
  explanationKey?: string;
  to:
    | "/ledger/$ledgerOwner/$ledgerName/journal"
    | "/ledger/$ledgerOwner/$ledgerName/commits";
  linkKey: string;
}) {
  const { ledgerOwner, ledgerName } = useParams({
    from: "/ledger/$ledgerOwner/$ledgerName",
  });
  const { t } = useTranslations();

  return (
    <>
      <PageSEO
        titleKey="seo.notFound.title"
        descriptionKey={explanationKey ?? headingKey}
        params={{ ledgerName }}
        noIndex
      />
      <div className="flex flex-col items-start gap-4 py-6">
        <h1 className="text-xl font-semibold">
          {t(headingKey, { ledgerName })}
        </h1>
        {explanationKey && <p>{t(explanationKey)}</p>}
        <Button asChild>
          <Link to={to} params={{ ledgerOwner, ledgerName }}>
            {t(linkKey)}
          </Link>
        </Button>
      </div>
    </>
  );
}
