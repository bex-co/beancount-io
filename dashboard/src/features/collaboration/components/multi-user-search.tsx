import {
  useState,
  useMemo,
  useRef,
  useEffect,
  useId,
  useCallback,
  useImperativeHandle,
  type KeyboardEvent,
  type Ref,
} from "react";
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
import { isCompositionKey } from "@/common/lib/keyboard/is-composition-key";
import { cn } from "@/common/lib/utils/utils";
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

export type MultiUserSearchHandle = { dismissResults: () => boolean };

/**
 * Multi-user search component with debounced search to prevent rate limiting
 */
export function MultiUserSearch({
  ref,
  selectedUsers,
  onUsersChange,
  addedUsernames,
  existingAccess,
}: {
  ref?: Ref<MultiUserSearchHandle>;
  selectedUsers: SearchUser[];
  onUsersChange: (users: SearchUser[]) => void;
  addedUsernames?: readonly string[];
  existingAccess?: CollaboratorAccess;
}) {
  const { t } = useTranslations();
  const [inputValue, setInputValue] = useState("");
  const [isOpen, setIsOpen] = useState(false);
  const [activeUsername, setActiveUsername] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const selectedListRef = useRef<HTMLDivElement>(null);
  const searchId = useId();
  const listId = `${searchId}-results`;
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

  const currentFailure = isDebouncing ? undefined : failure;
  const isSearching = isDebouncing || searchLoading;
  const options = currentFailure || isSearching ? [] : availableUsers;
  const activeIndex = options.findIndex(
    ({ username }) => username === activeUsername,
  );
  const optionId = (index: number) => `${listId}-${index}`;
  const activeId =
    isOpen && activeIndex >= 0 ? optionId(activeIndex) : undefined;

  useEffect(() => {
    if (activeId)
      document.getElementById(activeId)?.scrollIntoView?.({ block: "nearest" });
  }, [activeId]);

  const closeResults = useCallback(() => {
    setIsOpen(false);
    setActiveUsername(null);
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      dismissResults() {
        if (!isOpen) return false;
        inputRef.current?.focus();
        closeResults();
        return true;
      },
    }),
    [isOpen, closeResults],
  );

  const handleUserSelect = (user: SearchUser) => {
    inputRef.current?.focus();
    onUsersChange([...selectedUsers, user]);
    setInputValue("");
    closeResults();
  };

  const handleUserRemove = (username: string, trigger: HTMLButtonElement) => {
    const buttons = Array.from(
      selectedListRef.current?.querySelectorAll<HTMLButtonElement>(
        "[data-remove-selected-user]",
      ) ?? [],
    );
    const index = buttons.indexOf(trigger);
    // Move focus before removing the button that currently owns it.
    (buttons[index + 1] ?? buttons[index - 1] ?? inputRef.current)?.focus();
    onUsersChange(selectedUsers.filter((user) => user.username !== username));
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    setInputValue(value);
    setIsOpen(value.trim().length >= 2);
    setActiveUsername(null);
  };

  const handleInputFocus = () => {
    if (keyword.length >= 2) {
      setIsOpen(true);
    }
  };

  const handleInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (isCompositionKey(event.nativeEvent)) return;
    const { key } = event;
    if (
      key === "ArrowLeft" ||
      key === "ArrowRight" ||
      key === "Home" ||
      key === "End"
    ) {
      setActiveUsername(null);
    }
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
      return;

    const activeUser = options[activeIndex];
    if (key === "Enter" && isOpen && activeUser) {
      event.preventDefault();
      handleUserSelect(activeUser);
    } else if (
      keyword.length >= 2 &&
      (key === "ArrowDown" || key === "ArrowUp")
    ) {
      event.preventDefault();
      setIsOpen(true);
      const nextIndex =
        key === "ArrowDown"
          ? Math.min(activeIndex + 1, options.length - 1)
          : activeIndex < 0
            ? options.length - 1
            : Math.max(activeIndex - 1, 0);
      setActiveUsername(options[nextIndex]?.username ?? null);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (event: Event) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        closeResults();
      }
    };

    // Wait for focus to land. Removing the popup during blur can make the
    // dialog's focus trap redirect focus before the next control receives it.
    document.addEventListener("focusin", handleOutside);
    document.addEventListener("pointerdown", handleOutside);
    return () => {
      document.removeEventListener("focusin", handleOutside);
      document.removeEventListener("pointerdown", handleOutside);
    };
  }, [isOpen, closeResults]);

  const getInitials = (username: string) => {
    return username
      .split(" ")
      .map((n) => n[0])
      .join("")
      .toUpperCase()
      .slice(0, 2);
  };

  let statusMessage = "";
  if (isOpen) {
    if (currentFailure) statusMessage = t(getErrorMessageKey(currentFailure));
    else if (isSearching) statusMessage = t("collaboration.searching");
    else if (options.length)
      statusMessage = t("collaboration.searchMatchFound");
    else if (searchData?.getUserByExactMatch.length)
      statusMessage = t("collaboration.userAlreadyIncluded");
    else statusMessage = t("collaboration.noUsersFound");
  }

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label id={`${searchId}-label`} htmlFor={searchId}>
          {t("collaboration.searchUsers")}
        </Label>
        <p id={`${searchId}-hint`} className="text-sm text-muted-foreground">
          {t("collaboration.typeToSearchUsers")}
        </p>
        <div className="relative" ref={containerRef}>
          <Search
            aria-hidden="true"
            className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            id={searchId}
            ref={inputRef}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={isOpen}
            aria-controls={isOpen ? listId : undefined}
            aria-activedescendant={activeId}
            aria-describedby={`${searchId}-hint`}
            autoComplete="off"
            value={inputValue}
            onChange={handleInputChange}
            onFocus={handleInputFocus}
            onClick={handleInputFocus}
            onKeyDown={handleInputKeyDown}
            className="pl-10"
          />
          <div
            className={cn(
              "absolute inset-x-0 top-full z-50",
              isOpen && "mt-1 rounded-md border bg-popover shadow-md",
            )}
          >
            <p
              role="status"
              className={
                isOpen && !options.length
                  ? "p-4 text-center text-sm text-muted-foreground"
                  : "sr-only"
              }
            >
              {statusMessage}
            </p>
            {isOpen && (
              <div
                id={listId}
                role="listbox"
                tabIndex={-1}
                aria-labelledby={`${searchId}-label`}
                aria-busy={isSearching || retrying}
                className={cn(
                  "max-h-60 overflow-auto",
                  options.length > 0 && "p-1",
                )}
              >
                {options.map((user, index) => (
                  <div
                    key={user.username}
                    id={optionId(index)}
                    role="option"
                    aria-selected={activeIndex === index}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => handleUserSelect(user)}
                    className="flex w-full cursor-pointer items-center gap-3 rounded-sm p-2 text-start hover:bg-accent aria-selected:bg-accent aria-selected:text-accent-foreground aria-selected:forced-selected"
                  >
                    <Avatar aria-hidden="true" className="h-8 w-8">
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
                  </div>
                ))}
              </div>
            )}
            {isOpen && currentFailure && (
              <div className="flex justify-center px-4 pb-4">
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
            )}
          </div>
        </div>
      </div>

      {selectedUsers.length > 0 && (
        <div className="space-y-2">
          <Label>{t("collaboration.selectedUsers")}</Label>
          <div ref={selectedListRef} className="space-y-2">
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
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={t("collaboration.removeSelectedUser", {
                    username: user.username,
                  })}
                  data-remove-selected-user
                  onClick={(event) =>
                    handleUserRemove(user.username, event.currentTarget)
                  }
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
