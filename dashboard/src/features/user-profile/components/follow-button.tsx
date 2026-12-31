import { Button } from "@/common/components/ui/button";
import { UserPlus, UserCheck } from "lucide-react";
import { useFollowUser } from "../hooks/use-follow-user";
import { useUnfollowUser } from "../hooks/use-unfollow-user";
import { useHydrated, useNavigate } from "@tanstack/react-router";
import { useTranslations } from "@/common/hooks/use-translations";
import { useAuthStatus } from "@/common/hooks/use-auth-status";
import { useSafeReturnPath } from "@/common/hooks/use-safe-return-path";

interface FollowButtonProps {
  username: string;
  isFollowing?: boolean;
  descriptionId?: string;
  className?: string;
}

export function FollowButton({
  username,
  isFollowing,
  descriptionId,
  className,
}: FollowButtonProps) {
  const hydrated = useHydrated();
  const navigate = useNavigate();
  const { t } = useTranslations();
  const { followUser, loading: followLoading } = useFollowUser();
  const { unfollowUser, loading: unfollowLoading } = useUnfollowUser();
  const authStatus = useAuthStatus();
  const next = useSafeReturnPath();

  const loading = followLoading || unfollowLoading;

  const handleClick = async () => {
    // If not logged in, redirect to login and come back to this profile after.
    // When the server could not say so, it is asked to follow: it either does,
    // or the reader is told that it did not work.
    if (authStatus === "signed-out") {
      void navigate({ to: "/auth/login", search: { next } });
      return;
    }

    // Toggle follow/unfollow
    try {
      if (isFollowing) {
        await unfollowUser({ variables: { username } });
      } else {
        await followUser({ variables: { username } });
      }
    } catch {
      // Mutation errors are handled by Apollo; prevent unhandled rejection
    }
  };

  return (
    <Button
      variant={isFollowing ? "outline" : "default"}
      size="default"
      onClick={handleClick}
      loading={loading}
      disabled={!hydrated}
      className={className}
      aria-describedby={descriptionId}
    >
      {isFollowing ? (
        <UserCheck className="size-4 mr-2" />
      ) : (
        <UserPlus className="size-4 mr-2" />
      )}
      {isFollowing ? t("userProfile.unfollow") : t("userProfile.follow")}
    </Button>
  );
}
