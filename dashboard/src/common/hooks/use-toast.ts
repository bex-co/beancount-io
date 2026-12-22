import { toast as sonnerToast } from "sonner";

interface ToastOptions {
  title: string;
  description?: string;
  variant?: "default" | "destructive";
  /** A button on the toast, such as the way to the page that fixes a failure. */
  action?: { label: string; onClick: () => void };
}

export function useToast() {
  const toast = ({ title, description, variant, action }: ToastOptions) => {
    const message = description ? `${title}: ${description}` : title;
    const show =
      variant === "destructive" ? sonnerToast.error : sonnerToast.success;

    if (action) {
      show(message, { action });
    } else {
      show(message);
    }
  };

  return { toast };
}
