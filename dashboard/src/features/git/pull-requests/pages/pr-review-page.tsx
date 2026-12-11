import { useParams } from "@tanstack/react-router";
import { useQuery, useMutation } from "@apollo/client/react";
import { useLedgerWriteRefresh } from "@/common/hooks/use-apollo-cache";
import { useTranslations } from "@/common/hooks/use-translations";
import {
  getErrorMessageKey,
  useErrorMessage,
} from "@/common/lib/errors/error-message";
import { Alert, AlertDescription } from "@/common/components/ui/alert";
import { Skeleton } from "@/common/components/ui/skeleton";
import { PRMetadata } from "../components/pr-metadata";
import { PRFileList } from "../components/pr-file-list";
import { DiffViewer } from "@/common/components/diff-viewer";
import { LedgerWritePermission } from "@/common/components/ledger-permission/write";
import { PRActions } from "../components/pr-actions";
import { toast } from "sonner";
import {
  GetPullRequestDetailsDocument,
  ApprovePullRequestDocument,
  RejectPullRequestDocument,
} from "@/graphql/definitions";

export default function PRReviewPage() {
  const { ledgerOwner, ledgerName, prNumber } = useParams({
    from: "/ledger/$ledgerOwner/$ledgerName/pull/$prNumber",
  });
  const { t } = useTranslations();
  const formatError = useErrorMessage();

  const prNumberInt = parseInt(prNumber, 10);

  const { data, loading, error, refetch } = useQuery(
    GetPullRequestDetailsDocument,
    {
      variables: { ledgerOwner, ledgerName, prNumber: prNumberInt },
    },
  );

  const [approvePR, { loading: approving }] = useMutation(
    ApprovePullRequestDocument,
  );
  const [rejectPR, { loading: rejecting }] = useMutation(
    RejectPullRequestDocument,
  );
  const refreshAfterWrite = useLedgerWriteRefresh();

  const handleApprove = async () => {
    try {
      const result = await approvePR({
        variables: { ledgerOwner, ledgerName, prNumber: prNumberInt },
      });

      if (result.data?.approvePullRequest.success) {
        toast.success(t("pullRequests.approveSuccess"));
        // The merge is a commit on the ledger's main branch: every page
        // refetches what it shows, and Out of date takes it as the reader's
        // own (w5/1230).
        refreshAfterWrite();
        void refetch();
      } else {
        toast.error(
          result.data?.approvePullRequest.message ||
            t("pullRequests.approveError"),
        );
      }
    } catch (error) {
      // A refusal the app has words for (a plan limit, missing permission, an
      // outage) is named, a size refusal with the sizes the merge would
      // leave; anything else keeps the action's own failure text.
      toast.error(formatError(error, "pullRequests.approveError"));
    }
  };

  const handleReject = async () => {
    try {
      const result = await rejectPR({
        variables: { ledgerOwner, ledgerName, prNumber: prNumberInt },
      });

      if (result.data?.rejectPullRequest.success) {
        toast.success(t("pullRequests.rejectSuccess"));
        void refetch();
      } else {
        toast.error(
          result.data?.rejectPullRequest.message ||
            t("pullRequests.rejectError"),
        );
      }
    } catch (error) {
      toast.error(t(getErrorMessageKey(error, "pullRequests.rejectError")));
    }
  };

  if (error) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{t(getErrorMessageKey(error))}</AlertDescription>
      </Alert>
    );
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const pr = data?.getPullRequestDetails;

  if (!pr) {
    return (
      <Alert>
        <AlertDescription>{t("pullRequests.prNotFound")}</AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="space-y-6">
      <PRMetadata
        title={pr.title}
        number={pr.number}
        state={pr.state}
        author={pr.author}
        headBranch={pr.headBranch}
        baseBranch={pr.baseBranch}
        description={pr.description}
      />

      <PRFileList files={pr.files} />

      <DiffViewer diff={pr.diff || ""} />

      <LedgerWritePermission>
        <PRActions
          state={pr.state}
          onApprove={handleApprove}
          onReject={handleReject}
          approving={approving}
          rejecting={rejecting}
        />
      </LedgerWritePermission>
    </div>
  );
}
