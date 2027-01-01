import { Card, CardContent } from "@/common/components/ui/card";
import { PageSEO } from "@/common/components/seo/page-seo";
import { ForgotPasswordForm } from "@/features/auth/components/forgot-password-form";
import { AuthFrameBoundary } from "@/features/auth/components/auth-frame-boundary";

type ForgotPasswordPageProps = {
  /** The page's `?next=`: where the user was going before signing in. */
  returnTo?: string;
};

/**
 * Forgot password page component
 * Allows users to request a password reset link via email
 */
export default function ForgotPasswordPage({
  returnTo,
}: ForgotPasswordPageProps) {
  return (
    <>
      <PageSEO
        titleKey="seo.forgotPassword.title"
        descriptionKey="seo.forgotPassword.description"
      />
      <AuthFrameBoundary titleKey="auth.forgotYourPassword">
        <main className="min-h-screen flex items-center justify-center bg-background py-12 px-4 sm:px-6 lg:px-8">
          <div className="w-full max-w-md">
            <Card>
              <CardContent className="pt-6">
                <ForgotPasswordForm returnTo={returnTo} />
              </CardContent>
            </Card>
          </div>
        </main>
      </AuthFrameBoundary>
    </>
  );
}
