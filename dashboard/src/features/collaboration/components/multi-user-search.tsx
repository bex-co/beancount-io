import { useState, useMemo, useRef, useEffect } from "react";
import { useQuery } from "@apollo/client/react";
import { Input } from "@/common/components/ui/input";
import { Label } from "@/common/components/ui/label";
import { Button } from "@/common/components/ui/button";
import { Avatar, AvatarFallback } from "@/common/components/ui/avatar";
import { Search, X } from "lucide-react";
import {
  GetUserByExactMatchDocument,
  type GetUserByExactMatchQuery,
  type GetUserByExactMatchQueryVariables,
  type SearchUser,
} from "@/graphql/definitions";
import { useTranslations } from "@/common/hooks/use-translations";
import { useDebounce } from "@/common/hooks/use-debounce";
import { useQueryRetry } from "@/common/hooks/use-query-retry";
import { getErrorMessageKey } from "@/common/lib/errors/error-message";
import type {
  CollaboratorAccess,
  CollaboratorPermissionType,
} from "@/common/lib/beancount/collaborator-access";

function ExistingAccess({
  permission,
}: {
  permission: CollaboratorPermissionType | null | undefined;
}) {
  const { t } = useTranslations();
  if (permission === undefined) return null;
  return (
    <p className="text-xs text-muted-foreground">
      {t("collaboration.existingAccess", {
        permission: permission
          ? t(`collaboration.${permission}`)
          : t("common.unknown"),
      })}
    </p>
  );
}

/**
 * Multi-user search component with debounced search to prevent rate limiting
 */
export function MultiUserSearch({
  selectedUsers,
  onUsersChange,
  addedUsernames,
  existingAccess,
}: {
  selectedUsers: SearchUser[];
  onUsersChange: (users: SearchUser[]) => void;
  addedUsernames?: readonly string[];
  existingAccess?: CollaboratorAccess;
}) {
  const { t } = useTranslations();
  const [inputValue, setInputValue] = useState("");
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const keyword = inputValue.trim();
  const debouncedKeyword = useDebounce(keyword, 500);
  const isDebouncing = keyword !== debouncedKeyword;

  const {
    data: searchData,
    loading: searchLoading,
    error: searchError,
    refetch,
  } = useQuery<GetUserByExactMatchQuery, GetUserByExactMatchQueryVariables>(
    GetUserByExactMatchDocument,
    {
      variables: { keyword: debouncedKeyword },
      skip: keyword.length < 2 || isDebouncing,
    },
  );
  const { failure, retrying, retry } = useQueryRetry(
    searchError,
    refetch,
    debouncedKeyword,
  );

  const availableUsers = useMemo(() => {
    if (!searchData?.getUserByExactMatch) return [];

    const excluded = new Set(
      addedUsernames?.map((username) => username.toLowerCase()),
    );
    selectedUsers.forEach(({ username }) =>
      excluded.add(username.toLowerCase()),
    );
    return searchData.getUserByExactMatch.filter(
      (user) => !excluded.has(user.username.toLowerCase()),
    );
  }, [searchData, selectedUsers, addedUsernames]);

  const handleUserSelect = (user: SearchUser) => {
    inputRef.current?.focus();
    onUsersChange([...selectedUsers, user]);
    setInputValue("");
    setIsOpen(false);
  };

  const handleUserRemove = (username: string) => {
    onUsersChange(selectedUsers.filter((user) => user.username !== username));
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    setInputValue(value);
    setIsOpen(value.trim().length >= 2);
  };

  const handleInputFocus = () => {
    if (keyword.length >= 2) {
      setIsOpen(true);
    }
  };

  // Handle click outside to close dropdown
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    };

    if (isOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isOpen]);

  const getInitials = (username: string) => {
    return username
      .split(" ")
      .map((n) => n[0])
      .join("")
      .toUpperCase()
      .slice(0, 2);
  };

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="user-search">{t("collaboration.searchUsers")}</Label>
        <p id="user-search-hint" className="text-sm text-muted-foreground">
          {t("collaboration.typeToSearchUsers")}
        </p>
        <div className="relative" ref={containerRef}>
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            id="user-search"
            ref={inputRef}
            aria-describedby="user-search-hint"
            value={inputValue}
            onChange={handleInputChange}
            onFocus={handleInputFocus}
            className="pl-10"
          />
          {isOpen && (
            <div className="absolute top-full left-0 right-0 z-50 mt-1 w-full rounded-md border bg-popover p-0 shadow-md">
              <div className="max-h-60 overflow-auto">
                {!isDebouncing && failure ? (
                  <div className="flex flex-col items-center gap-2 p-4 text-center">
                    <p role="alert" className="text-sm text-muted-foreground">
                      {t(getErrorMessageKey(failure))}
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      loading={retrying}
                      onClick={() => {
                        inputRef.current?.focus();
                        retry();
                      }}
                    >
                      {t("common.tryAgain")}
                    </Button>
                  </div>
                ) : isDebouncing || searchLoading ? (
                  <div className="p-4 text-center text-sm text-muted-foreground">
                    {t("collaboration.searching")}
                  </div>
                ) : availableUsers.length === 0 ? (
                  <div className="p-4 text-center text-sm text-muted-foreground">
                    {searchData?.getUserByExactMatch.length
                      ? t("collaboration.userAlreadyIncluded")
                      : t("collaboration.noUsersFound")}
                  </div>
                ) : (
                  <div className="p-1">
                    {availableUsers.map((user) => (
                      <button
                        key={user.username}
                        onClick={() => handleUserSelect(user)}
                        className="flex w-full items-center space-x-3 rounded-sm p-2 text-left hover:bg-accent"
                      >
                        <Avatar className="h-8 w-8">
                          <AvatarFallback className="text-xs">
                            {getInitials(user.username)}
                          </AvatarFallback>
                        </Avatar>
                        <div className="flex-1 space-y-1">
                          <p className="text-sm font-medium">{user.username}</p>
                          {user.email && (
                            <p className="text-xs text-muted-foreground">
                              {user.email}
                            </p>
                          )}
                          <ExistingAccess
                            permission={existingAccess?.get(
                              user.username.toLowerCase(),
                            )}
                          />
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {selectedUsers.length > 0 && (
        <div className="space-y-2">
          <Label>{t("collaboration.selectedUsers")}</Label>
          <div className="space-y-2">
            {selectedUsers.map((user) => (
              <div
                key={user.username}
                className="flex items-center justify-between rounded-lg border p-3"
              >
                <div className="flex items-center space-x-3">
                  <Avatar className="h-8 w-8">
                    <AvatarFallback className="text-xs">
                      {getInitials(user.username)}
                    </AvatarFallback>
                  </Avatar>
                  <div>
                    <p className="text-sm font-medium">{user.username}</p>
                    {user.email && (
                      <p className="text-xs text-muted-foreground">
                        {user.email}
                      </p>
                    )}
                    <ExistingAccess
                      permission={existingAccess?.get(
                        user.username.toLowerCase(),
                      )}
                    />
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t("collaboration.removeSelectedUser", {
                    username: user.username,
                  })}
                  onClick={() => handleUserRemove(user.username)}
                  className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
