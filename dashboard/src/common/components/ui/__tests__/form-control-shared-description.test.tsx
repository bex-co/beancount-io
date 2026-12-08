import { useEffect, useId } from "react";
import { useForm } from "react-hook-form";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/common/components/ui/form";

/**
 * A description several fields share (the Balance form's start-of-day rule,
 * w5/1415) is passed to `FormControl` as `aria-describedby`. It joins the
 * field's own description and error instead of replacing them.
 */
function AmountForm({ error }: { error?: string }) {
  const shared = useId();
  const form = useForm({ defaultValues: { amount: "" } });
  useEffect(() => {
    if (error) form.setError("amount", { message: error });
  }, [error, form]);

  return (
    <Form {...form}>
      <form>
        <FormField
          control={form.control}
          name="amount"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Amount</FormLabel>
              <FormControl aria-describedby={shared}>
                <input {...field} />
              </FormControl>
              <FormDescription>As the statement shows it</FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
        <p id={shared}>Checked at the start of its date</p>
      </form>
    </Form>
  );
}

describe("FormControl with a shared description", () => {
  it("names the field's own description, then the shared one", async () => {
    render(<AmountForm />);

    await waitFor(() =>
      expect(screen.getByLabelText("Amount")).toHaveAccessibleDescription(
        "As the statement shows it Checked at the start of its date",
      ),
    );
  });

  it("keeps the field's error after both", async () => {
    render(<AmountForm error="Amount must be a valid number" />);

    await waitFor(() =>
      expect(screen.getByLabelText("Amount")).toHaveAccessibleDescription(
        "As the statement shows it Checked at the start of its date Amount must be a valid number",
      ),
    );
  });
});
