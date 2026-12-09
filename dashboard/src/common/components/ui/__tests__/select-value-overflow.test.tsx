import { render, screen, within } from "@testing-library/react";
import { CalendarIcon } from "lucide-react";
import { expect, it } from "vitest";
import { compileAppCss } from "@/test/tailwind";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../select";

it("gives the text in a narrow select a rule for an ellipsis beside its icon", async () => {
  render(
    <Select defaultValue="quarterly">
      <SelectTrigger className="w-24" aria-label="Interval">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="quarterly">
          <CalendarIcon aria-hidden="true" />
          Vierteljährlich
        </SelectItem>
      </SelectContent>
    </Select>,
  );
  const trigger = screen.getByRole("combobox", { name: "Interval" });
  const value = trigger.querySelector('[data-slot="select-value"]')!;
  const label = within(value as HTMLElement).getByText("Vierteljährlich");
  expect(label).toEqual(value.querySelector("span"));
  expect(value.querySelector("svg")).toBeVisible();
  const css = await compileAppCss([...trigger.classList]);
  expect(css).toContain("text-overflow: ellipsis");
});
