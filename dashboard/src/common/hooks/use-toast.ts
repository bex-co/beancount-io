import { toast as sonnerToast } from "sonner";

interface ToastOptions {
  title: string;
  description?: string;
  variant?: "default" | "destructive";
  /** A button on the toast, such as the way to the page that fixes a failure. */
  action?: { label: string; onClick: () => void };
  /** How long it stays, in ms, when its text takes longer to read than most. */
  duration?: number;
}

export function useToast() {
  const toast = ({
    title,
    description,
    variant,
    action,
    duration,
  }: ToastOptions) => {
    const message = description ? `${title}: ${description}` : title;
    const show =
      variant === "destructive" ? sonnerToast.error : sonnerToast.success;

    if (action || duration) {
      show(message, { action, duration });
    } else {
      show(message);
    }
  };

  return { toast };
}
