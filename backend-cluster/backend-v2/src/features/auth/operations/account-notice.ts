import { delayRun } from "@/shared/execute";
import { sendsAccountMail } from "../utils/deployment-copy";

/** A composed account mail, ready to send. */
export interface AccountMail {
  to: string;
  subject: string;
  html: string;
  text: string;
}

/**
 * Queue a mail that tells an account what just happened to it, where this
 * deployment sends such mail. Call it once the action has succeeded: the queue
 * is not awaited and nothing is thrown, so the mail neither delays nor fails
 * the action. When it cannot be queued it is lost, and `onLost` logs that.
 */
export function queueAccountNotice(
  config: Parameters<typeof sendsAccountMail>[0],
  enqueue: () => Promise<void>,
  onLost: () => void,
): void {
  if (!sendsAccountMail(config)) return;
  // A database error can carry the mail or its recipient; never log it.
  void delayRun(enqueue, { logError: false, onError: onLost });
}
