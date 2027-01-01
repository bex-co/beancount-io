import { useEffect, useRef } from "react";
import { handleSignedOutSession } from "@/common/apollo/links/auth-error-link";
import { DraftSessionNotice } from "@/common/components/draft-session-notice";
import { PageDraftGuard } from "@/common/components/page-draft-guard";
import { useTranslations } from "@/common/hooks/use-translations";
import { useDraftSignInRequired } from "@/common/lib/auth/draft-session";

/**
 * For a page on which AI reads a file, or fills in accounts (AI Fill): while it
 * does, leaving asks first, because the result would be lost and another try
 * spends AI tokens again (w31-routine/725). A session that ends elsewhere meanwhile keeps the page.
 * The work itself asks `useStaysOnPage` before it sends a request to AI. For a
 * step inside the page that ends the work, see `onStepAnswer` of the guard.
 *
 * Keep it mounted when the reading ends: a question that is open then still
 * needs its answer.
 */
export function AiReadingGuard({
  reading,
  onStepAnswer,
}: {
  reading: boolean;
  onStepAnswer?: (taken: boolean) => void;
}) {
  const { t } = useTranslations();
  const signInRequired = useDraftSignInRequired();
  const wasReading = useRef(false);
  // Refused because the session has ended: with no reading left to keep, the
  // page goes to sign in, as any page without a draft does. The effect of
  // PageDraftGuard ran before this one, so the browser does not ask either.
  useEffect(() => {
    if (wasReading.current && !reading && signInRequired) {
      handleSignedOutSession();
    }
    wasReading.current = reading;
  }, [reading, signInRequired]);
  return (
    <>
      {reading && <DraftSessionNotice />}
      <PageDraftGuard
        dirty={reading}
        onStepAnswer={onStepAnswer}
        question={{
          title: t("common.leaveReadingTitle"),
          description: t("common.leaveReadingDescription"),
          stay: t("common.leaveReadingStay"),
          leave: t("common.leaveReadingLeave"),
        }}
      />
    </>
  );
}
