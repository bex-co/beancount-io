/**
 * Email templates for Beancount.io
 *
 * All email templates export two functions:
 * - render*Html() - Returns formatted HTML email
 * - render*Text() - Returns plain text version
 */

export { longDate, longInstant } from "./utils/mail-dates";

export {
  renderWelcomeHtml,
  renderWelcomeText,
} from "./templates/welcome.template";

export {
  renderPasswordResetHtml,
  renderPasswordResetText,
} from "./templates/password-reset.template";

export {
  renderPasswordChangedHtml,
  renderPasswordChangedText,
  type PasswordChangedParams,
} from "./templates/password-changed.template";

export {
  accessAddedEmailSubject,
  renderAccessAddedHtml,
  renderAccessAddedText,
  type AccessAddedParams,
  type AddedAccess,
} from "./templates/access-added.template";

export {
  renderSignupOtpHtml,
  renderSignupOtpText,
} from "./templates/signup-otp.template";

export {
  planChangeEmailSubject,
  renderPlanChangeHtml,
  renderPlanChangeText,
  type PlanChangeEmailParams,
} from "./templates/plan-change.template";

export {
  renewalEmailSubject,
  renderRenewalHtml,
  renderRenewalText,
  type RenewalEmailParams,
} from "./templates/renewal.template";

export {
  checkoutRecoveryEmailSubject,
  renderCheckoutRecoveryHtml,
  renderCheckoutRecoveryText,
  type CheckoutRecoveryEmailParams,
} from "./templates/checkout-recovery.template";
