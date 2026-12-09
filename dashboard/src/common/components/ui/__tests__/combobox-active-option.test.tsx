import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Combobox } from "../combobox";

/**
 * The visible highlight, the option the input points at, the option that
 * reports itself selected, and the value Enter applies must all be the same
 * option. They used to be two separate models, so the highlight said one year
 * and `aria-selected` said another.
 */

vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({
    t: (key: string, params?: Record<string, string>) =>
      params?.value ? `${key}:${params.value}` : key,
  }),
}));

const years = [
  { value: "2017", label: "2017" },
  { value: "2016", label: "2016" },
  { value: "2015", label: "2015" },
];

function renderCombobox(props: Partial<Parameters<typeof Combobox>[0]> = {}) {
  const onValueChange = vi.fn();
  render(
    <Combobox
      options={years}
      value=""
      onValueChange={onValueChange}
      allowCustom
      triggerOn="blur"
      placeholder="Time"
      {...props}
    />,
  );
  return { onValueChange };
}

function input() {
  return screen.getByRole("combobox");
}

/** What the input says is active, resolved through the DOM. */
function activeOption() {
  const id = input().getAttribute("aria-activedescendant");
  return id ? document.getElementById(id) : null;
}

function selectedOptions() {
  return screen
    .queryAllByRole("option")
    .filter((o) => o.getAttribute("aria-selected") === "true");
}

describe("Combobox active option", () => {
  it.each(["{Enter}", "{Tab}"])(
    "picks the automatic highlight with %s",
    async (key) => {
      const user = userEvent.setup();
      const onPick = vi.fn();
      const { onValueChange } = renderCombobox({
        autoSelect: true,
        onPick,
      });

      await user.type(input(), "201");
      expect(activeOption()).toHaveTextContent("2017");
      expect(selectedOptions().map((option) => option.textContent)).toEqual([
        "2017",
      ]);
      await user.keyboard(key);

      expect(input()).toHaveValue("2017");
      expect(onValueChange).toHaveBeenCalledExactlyOnceWith("2017");
      expect(onPick).toHaveBeenCalledExactlyOnceWith("2017");
    },
  );

  it("keeps the literal draft after Escape dismisses automatic selection", async () => {
    const user = userEvent.setup();
    const onPick = vi.fn();
    const { onValueChange } = renderCombobox({ autoSelect: true, onPick });

    await user.type(input(), "201");
    expect(activeOption()).toHaveTextContent("2017");
    await user.keyboard("{Escape}{Enter}");

    expect(activeOption()).toBeNull();
    expect(input()).toHaveValue("201");
    expect(onValueChange).toHaveBeenCalledExactlyOnceWith("201");
    expect(onPick).not.toHaveBeenCalled();
  });

  it("moves from the automatic first option with ArrowDown", async () => {
    const user = userEvent.setup();
    const { onValueChange } = renderCombobox({ autoSelect: true });

    await user.type(input(), "201");
    await user.keyboard("{ArrowDown}{Tab}");

    expect(onValueChange).toHaveBeenCalledExactlyOnceWith("2016");
  });

  it("does not pick an account when passing through an empty field", async () => {
    const user = userEvent.setup();
    const onPick = vi.fn();
    const { onValueChange } = renderCombobox({ autoSelect: true, onPick });

    await user.click(input());
    expect(activeOption()).toBeNull();
    await user.tab();

    expect(input()).toHaveValue("");
    expect(onPick).not.toHaveBeenCalled();
    expect(onValueChange).not.toHaveBeenCalledWith("2017");
  });

  it("points at the highlighted option, and only that one reports selected", async () => {
    const user = userEvent.setup();
    renderCombobox();

    await user.click(input());
    await user.keyboard("{ArrowDown}{ArrowDown}");

    // Focus stays on the input, as the combobox pattern requires.
    expect(input()).toHaveFocus();
    expect(activeOption()).toHaveTextContent("2016");
    expect(selectedOptions().map((o) => o.textContent)).toEqual(["2016"]);
  });

  it("applies exactly the option it named", async () => {
    const user = userEvent.setup();
    const { onValueChange } = renderCombobox();

    await user.click(input());
    await user.keyboard("{ArrowDown}{ArrowDown}");
    const named = activeOption()?.textContent;
    await user.keyboard("{Enter}");

    expect(named).toBe("2016");
    expect(onValueChange).toHaveBeenCalledWith("2016");
  });

  it("moves the active option back with ArrowUp", async () => {
    const user = userEvent.setup();
    renderCombobox();

    await user.click(input());
    await user.keyboard("{ArrowDown}{ArrowDown}{ArrowUp}");

    expect(activeOption()).toHaveTextContent("2017");
    expect(selectedOptions().map((o) => o.textContent)).toEqual(["2017"]);
  });

  it("points at its own list, and the active option lives in it", async () => {
    const user = userEvent.setup();
    renderCombobox();

    await user.click(input());
    await user.keyboard("{ArrowDown}");

    const listId = input().getAttribute("aria-controls");
    expect(listId).toBeTruthy();
    const list = document.getElementById(listId as string);
    expect(list).toHaveAttribute("role", "listbox");
    expect(list?.contains(activeOption())).toBe(true);
  });

  it("drops the active option when filtering removes every match", async () => {
    const user = userEvent.setup();
    renderCombobox();

    await user.click(input());
    await user.keyboard("{ArrowDown}");
    expect(activeOption()).not.toBeNull();

    await user.type(input(), "zzzz");

    expect(input().getAttribute("aria-activedescendant")).toBeNull();
    expect(screen.queryAllByRole("option")).toHaveLength(0);
  });

  it("announces the empty list and custom value, then clears the status when options return", async () => {
    const user = userEvent.setup();
    const { onValueChange } = renderCombobox();
    const status = screen.getByRole("status");
    expect(status).toBeEmptyDOMElement();

    await user.type(input(), "zzqx");
    await waitFor(() => {
      expect(status).toHaveTextContent(
        "common.noResultsFound component.combobox.useCustomValue:zzqx",
      );
    });
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(input()).not.toHaveAttribute("aria-controls");
    expect(input()).toHaveAttribute("aria-expanded", "false");

    await user.clear(input());
    await user.type(input(), "2016");
    expect(status).toBeEmptyDOMElement();
    const list = screen.getByRole("listbox", { name: "Time" });
    expect([...list.children]).toEqual(within(list).getAllByRole("option"));
    expect(input()).toHaveAttribute("aria-controls", list.id);
    await user.keyboard("{ArrowDown}{Enter}");
    expect(onValueChange).toHaveBeenLastCalledWith("2016");

    await user.clear(input());
    await user.type(input(), "another year");
    await user.keyboard("{Enter}");
    expect(onValueChange).toHaveBeenLastCalledWith("another year");
    expect(status).toBeEmptyDOMElement();
  });

  it("announces the field's empty text without a custom-value hint when only options are allowed", async () => {
    const user = userEvent.setup();
    renderCombobox({ allowCustom: false, emptyText: "No years found" });

    await user.type(input(), "no match");

    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(/^No years found$/),
    );
    expect(screen.getByRole("dialog", { name: "Time" })).toHaveTextContent(
      "No years found",
    );
  });

  it("drops both references when the popup closes", async () => {
    const user = userEvent.setup();
    renderCombobox();

    await user.click(input());
    await user.keyboard("{ArrowDown}");
    expect(input().getAttribute("aria-controls")).toBeTruthy();

    await user.keyboard("{Escape}");

    expect(input().getAttribute("aria-activedescendant")).toBeNull();
    expect(input().getAttribute("aria-controls")).toBeNull();
  });

  it("keeps two comboboxes' relationships apart", async () => {
    const user = userEvent.setup();
    render(
      <>
        <Combobox
          options={years}
          value=""
          onValueChange={vi.fn()}
          allowCustom
          placeholder="Time"
        />
        <Combobox
          options={[{ value: "Assets:Cash", label: "Assets:Cash" }]}
          value=""
          onValueChange={vi.fn()}
          allowCustom
          placeholder="Account"
        />
      </>,
    );

    const [time, account] = screen.getAllByRole("combobox");
    await user.click(time);
    await user.keyboard("{ArrowDown}");

    const timeList = document.getElementById(
      time.getAttribute("aria-controls") as string,
    );
    expect(timeList).not.toBeNull();
    // The other combobox is closed and claims nothing.
    expect(account.getAttribute("aria-controls")).toBeNull();
    expect(account.getAttribute("aria-activedescendant")).toBeNull();
    // And the active option belongs to the list that named it.
    expect(
      within(timeList as HTMLElement).getByText("2016"),
    ).toBeInTheDocument();
  });

  it("still selects by pointer and still commits a custom value", async () => {
    const user = userEvent.setup();
    const { onValueChange } = renderCombobox();

    await user.click(input());
    await user.click(screen.getByText("2015"));
    expect(onValueChange).toHaveBeenCalledWith("2015");

    onValueChange.mockClear();
    await user.click(input());
    await user.clear(input());
    await user.type(input(), "2016-03");
    await user.keyboard("{Enter}");
    expect(onValueChange).toHaveBeenCalledWith("2016-03");
  });
});
