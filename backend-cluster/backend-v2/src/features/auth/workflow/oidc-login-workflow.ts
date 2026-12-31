import type { AuthResponse } from "@/features/auth/service/auth-service";
import type {
  IOidcLoginService,
  OidcCallbackParams,
} from "@/features/auth/service/oidc-login-service";
import type { IAuthSessionWorkflow } from "@/features/auth/workflow/auth-session-workflow";
import { logger } from "@/shared/logger";

const moduleLogger = logger.child({ module: "oidc-login-workflow" });

export interface IOidcLoginWorkflow {
  /** Where to send the browser, and the session to give it if one was opened. */
  finish(
    params: OidcCallbackParams,
  ): Promise<{ redirectUrl: string; session?: AuthResponse }>;
}

/** Finish a provider sign-in and open its session in the same request. */
export class OidcLoginWorkflow implements IOidcLoginWorkflow {
  constructor(
    private readonly oidcLogin: Pick<IOidcLoginService, "finish">,
    private readonly authSession: Pick<
      IAuthSessionWorkflow,
      "signInWithMagicLinkToken"
    >,
  ) {}

  async finish(
    params: OidcCallbackParams,
  ): Promise<{ redirectUrl: string; session?: AuthResponse }> {
    const { redirectUrl, signIn } = await this.oidcLogin.finish(params);
    if (!signIn) return { redirectUrl };
    try {
      const session = await this.authSession.signInWithMagicLinkToken({
        token: signIn.oneTimeToken,
      });
      return { redirectUrl, session };
    } catch (error) {
      moduleLogger.error("Unable to open a session after OIDC sign-in", {
        errorType: error instanceof Error ? error.name : typeof error,
      });
      return { redirectUrl: signIn.failureUrl };
    }
  }
}
