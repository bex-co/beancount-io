import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { useCallback, useEffect, useEffectEvent, useState } from "react";
import { toast } from "sonner";
import { useErrorMessage } from "@/common/lib/errors/error-message";
import { usePlaidLinkToken } from "./use-plaid-link-token";
import { useDelayedReset } from "./use-delayed-reset";
import { usePlaidLinkLauncher } from "./use-plaid-link-launcher";
import { usePlaidTokenExchange } from "./use-plaid-token-exchange";
import {
  PlaidLinkError,
  type PlaidLinkOnSuccessMetadata,
} from "react-plaid-link";
import { useTranslations } from "@/common/hooks/use-translations";
import {
  alreadyConnectedBank,
  isBankConnectionEnded,
  isBankLoginRequired,
} from "../../../utils/bank-refusal-reason";

enum FlowState {
  IDLE = "idle",
  CREATING_TOKEN = "creating_token",
  READY_TO_LAUNCH = "ready_to_launch",
  PLAID_OPEN = "plaid_open",
  EXCHANGING_TOKEN = "exchanging_token",
  SUCCESS = "success",
  ERROR = "error",
}

/**
 * What the server found deleted when it was about to connect the bank: the
 * ledger, or the user's own account (w31-routine/768).
 */
function deletedMeanwhile(failure: unknown): unknown {
  if (!CombinedGraphQLErrors.is(failure)) return undefined;
  return failure.errors.find(
    ({ extensions }) => extensions?.code === "NOT_FOUND",
  )?.extensions?.resource;
}

interface UsePlaidConnectionOptions {
  /**
   * The ledger to scope the new bank connection to.
   */
  ledgerId: string;
  /**
   * Optional custom error handler. If not provided, errors will be shown via toast notifications.
   */
  onError?: (error: Error) => void;
  /**
   * Shows the request to sign in again when that is why a step failed, and
   * says whether it did: then nothing else is reported.
   */
  askToSignIn?: (failure: unknown) => boolean;
  /**
   * Called with the new bank's id once the connection has been reported, before
   * the list of banks holds it.
   */
  onSuccess?: (itemId: string) => void;
  /** Called when the ledger has the bank already, which the list of banks may not
   * show yet. */
  onConnectedAlready?: () => void;
  /** Leads to the card of a bank that the ledger has already. */
  showBank?: (itemId: string) => void;
  /** Starts the new sign-in that such a bank needs. Without it, the message leads
   * to the card. */
  reconnectBank?: (itemId: string) => void;
}

interface UsePlaidConnectionReturn {
  /**
   * Initiates the Plaid connection flow
   */
  connect: () => Promise<void>;
  /**
   * Whether the connection flow is currently in progress (loading)
   */
  isLoading: boolean;
  /**
   * Whether the connection was successful
   */
  isSuccess: boolean;
  /**
   * Current loading message to display
   */
  loadingMessage: string;
  /**
   * Current error, if any
   */
  error: Error | null;
}

/**
 * Hook for managing Plaid Link connection flow
 *
 * Flow:
 * 1. User calls `connect()` → Create link token
 * 2. Link token ready → Launch Plaid Link UI
 * 3. User completes Plaid flow → Exchange public token
 * 4. Success → Refresh bank accounts list
 *
 * @param options - Configuration
 * @param options.ledgerId - The ledger to scope the new bank connection to
 * @param options.onError - Custom error handler (defaults to toast notifications)
 *
 * @example
 * ```tsx
 * const { connect, isLoading, isSuccess } = usePlaidConnection({
 *   ledgerId,
 *   onError: (error) => console.error("Custom error handling", error)
 * });
 *
 * return <Button onClick={connect}>Connect Bank</Button>
 * ```
 */
export function usePlaidConnection(
  options: UsePlaidConnectionOptions,
): UsePlaidConnectionReturn {
  const {
    ledgerId,
    onError,
    askToSignIn,
    onSuccess,
    onConnectedAlready,
    showBank,
    reconnectBank,
  } = options;
  const formatError = useErrorMessage();
  const { t } = useTranslations();
  const connectionCancelled = t("plaid.connection.cancelled");
  const linkClosed = t("plaid.connection.linkClosed");
  const [flowState, setFlowState] = useState<FlowState>(FlowState.IDLE);

  // Step 1: Create link token (lazy - only when user calls connect)
  const {
    linkToken,
    createLinkToken,
    error: tokenError,
    reset: resetToken,
  } = usePlaidLinkToken();

  // Step 3: Exchange public token
  const {
    exchangePublicToken,
    error: exchangeError,
    reset: resetExchange,
  } = usePlaidTokenExchange();

  // Handle errors - use custom handler or default toast notifications
  const reportError = useCallback(
    (failure: Error) => {
      if (askToSignIn?.(failure)) return;
      if (onError) {
        onError(failure);
        return;
      }

      const connected = alreadyConnectedBank(failure);
      if (connected) {
        const { id, name } = connected;
        const needsSignIn = isBankLoginRequired(failure);
        const reconnect = needsSignIn ? reconnectBank : undefined;
        const lead = reconnect ?? showBank;
        toast.error(t("plaid.connection.alreadyExists"), {
          description: t(
            needsSignIn
              ? "plaid.connection.alreadyNeedsSignIn"
              : isBankConnectionEnded(failure)
                ? "plaid.connection.alreadyEnded"
                : "plaid.connection.alreadyExistsDescription",
            { institution: name },
          ),
          // The user comes from the bank's own sign-in, and has two sentences to
          // read and a button to press.
          duration: 15_000,
          // Beside the text the button would leave it a column of a word or two.
          classNames: { toast: "flex-wrap", content: "flex-[1_1_75%]" },
          action: id &&
            lead && {
              label: reconnect
                ? t("plaid.institutionDetail.reconnectBank")
                : t("plaid.connection.showBank"),
              onClick: () => {
                // The focus leaves the toast for where it was before. Done
                // here, that does not take it from the bank afterwards.
                (document.activeElement as HTMLElement | null)?.blur();
                lead(id);
              },
            },
        });
        onConnectedAlready?.();
        return;
      }

      const deleted = deletedMeanwhile(failure);
      toast.error(t("plaid.connection.failed"), {
        description:
          deleted === "Ledger"
            ? t("plaid.connection.ledgerDeleted")
            : deleted === "User"
              ? t("plaid.connection.accountDeleted")
              : formatError(failure),
        duration: 6000,
      });
    },
    [
      askToSignIn,
      formatError,
      onConnectedAlready,
      onError,
      reconnectBank,
      showBank,
      t,
    ],
  );

  // Step 2: Launch Plaid Link
  const onPlaidSuccess = useCallback(
    async (publicToken: string, metadata?: PlaidLinkOnSuccessMetadata) => {
      setFlowState(FlowState.EXCHANGING_TOKEN);
      const institutionId = metadata?.institution?.institution_id;
      // Both outcomes are said here and not in an effect: the user may have left
      // the page.
      let bank;
      try {
        bank = await (institutionId
          ? exchangePublicToken(ledgerId, publicToken, institutionId)
          : exchangePublicToken(ledgerId, publicToken));
      } catch (failure) {
        setFlowState(FlowState.ERROR);
        reportError(failure as Error);
        return;
      }
      setFlowState(FlowState.SUCCESS);
      if (!bank) return;
      toast.success(t("plaid.connection.connected"), {
        description: t("plaid.connection.connectedDescription", {
          institutionName: bank.institutionName,
        }),
        duration: 6000,
      });
      onSuccess?.(bank.id);
    },
    [exchangePublicToken, ledgerId, onSuccess, reportError, t],
  );

  const onPlaidExit = useCallback(
    (error: PlaidLinkError | null) => {
      // User closed Plaid Link without completing the connection
      // Reset flow state to allow them to try again
      resetToken();
      setFlowState(FlowState.IDLE);

      // Only show error toast if there was an actual error (not just user cancellation)
      if (error) {
        toast.error(connectionCancelled, {
          description: error?.error_message || linkClosed,
          duration: 4000,
        });
      }
    },
    [connectionCancelled, linkClosed, resetToken],
  );

  const { openPlaidLink, ready: plaidReady } = usePlaidLinkLauncher(
    linkToken,
    onPlaidSuccess,
    onPlaidExit,
  );

  // Handle connect action - start the flow
  const connect = useCallback(async () => {
    if (flowState === FlowState.IDLE || flowState === FlowState.ERROR) {
      setFlowState(FlowState.CREATING_TOKEN);
      await createLinkToken(ledgerId);
      // Token will be set by the mutation's onCompleted callback
    }
  }, [flowState, createLinkToken, ledgerId]);

  // Auto-launch Plaid Link when token is ready
  useEffect(() => {
    if (linkToken && plaidReady) {
      if (flowState === FlowState.CREATING_TOKEN) {
        // Token just became ready, open Plaid Link
        openPlaidLink();
        // Note: We don't set PLAID_OPEN state here to avoid setState in effect
      }
    }
  }, [linkToken, plaidReady, flowState, openPlaidLink]);

  // Derive error state from error objects
  const error = tokenError || exchangeError;
  const hasError = !!error;
  const currentFlowState = hasError ? FlowState.ERROR : flowState;

  // A refused link token. `onPlaidSuccess` reports a refused exchange.
  const reportTokenError = useEffectEvent(reportError);
  // On the error alone: `t` is new at every render, and an effect that
  // depended on it would report a kept error again each time.
  useEffect(() => {
    if (tokenError) reportTokenError(tokenError);
  }, [tokenError]);

  // Allow connecting again, after a success as after an error
  const resetFlow = useCallback(() => {
    resetToken();
    resetExchange();
    setFlowState(FlowState.IDLE);
  }, [resetToken, resetExchange]);
  useDelayedReset(flowState === FlowState.SUCCESS, 100, resetFlow);
  useDelayedReset(error, 500, resetFlow);

  // Derive loading state based on flow state (not individual loading flags)
  // This ensures loading is shown during the entire flow, including the gap
  // between creatingToken and exchangingToken when Plaid Link UI is open
  const isLoading =
    currentFlowState === FlowState.CREATING_TOKEN ||
    currentFlowState === FlowState.READY_TO_LAUNCH ||
    currentFlowState === FlowState.PLAID_OPEN ||
    currentFlowState === FlowState.EXCHANGING_TOKEN;
  const isSuccess = currentFlowState === FlowState.SUCCESS;

  // Determine loading message based on flow state
  let loadingMessage = t("plaid.connection.connecting");
  if (currentFlowState === FlowState.CREATING_TOKEN) {
    loadingMessage = t("plaid.connection.preparing");
  } else if (
    currentFlowState === FlowState.READY_TO_LAUNCH ||
    currentFlowState === FlowState.PLAID_OPEN
  ) {
    loadingMessage = t("plaid.connection.waitingForAuthorization");
  } else if (currentFlowState === FlowState.EXCHANGING_TOKEN) {
    loadingMessage = t("plaid.connection.finalizing");
  }

  return {
    connect,
    isLoading,
    isSuccess,
    loadingMessage,
    error,
  };
}
