import * as React from "react";
import { X } from "lucide-react";
import { cn } from "@/common/lib/utils/utils.ts";
import { Input } from "@/common/components/ui/input.tsx";
import {
  Popover,
  PopoverContent,
  PopoverAnchor,
} from "@/common/components/ui/popover.tsx";
import { useTranslations } from "@/common/hooks/use-translations.ts";
import { useDebounce } from "@/common/hooks/use-debounce";
import { isCompositionKey } from "@/common/lib/keyboard/is-composition-key";
import { smoothScrollBehavior } from "@/common/lib/motion";
import { lowercaseSearchText } from "@/common/lib/lowercase-search-text";

export interface ComboboxOption {
  value: string;
  label: string;
  indent?: number; // For hierarchical display
  /**
   * Extra text this option can be found by, when what the reader types is not
   * what the option says. A payee suggestion carries the FQL expression, which
   * escapes the punctuation in the name, so the name itself goes here.
   */
  searchText?: string;
}

function optionMatches(
  option: ComboboxOption,
  search: string,
  comparisonKey: (text: string) => string,
): boolean {
  return (
    comparisonKey(option.label).includes(search) ||
    comparisonKey(option.value).includes(search) ||
    (option.searchText !== undefined &&
      comparisonKey(option.searchText).includes(search))
  );
}

/**
 * The word that ends at the caret (`/\S*$/` of the text before `start`) and
 * the span a picked suggestion replaces: from that word's first character to
 * the selection's end, so a selected range is replaced as typing would.
 */
function termAtCaret(text: string, start: number, end = start) {
  const before = text.slice(0, start);
  const word = /\S*$/.exec(before)?.[0] ?? "";
  return { word, from: before.length - word.length, to: Math.max(start, end) };
}

/** Native input identity/ARIA props FormControl (Radix Slot) expects to reach. */
export type ComboboxFieldProps = Pick<
  React.ComponentPropsWithoutRef<"input">,
  "id" | "aria-describedby" | "aria-invalid"
>;

interface ComboboxProps extends ComboboxFieldProps {
  /** The input, for a form that places focus on it. */
  ref?: React.Ref<HTMLInputElement>;
  options: ComboboxOption[];
  /** Optional matching fold. Literal matches remain first and picks keep their value. */
  foldSearch?: (text: string) => string;
  /** Replaces the default filter when the field ranks its own matches. */
  filterOptions?: (
    options: ComboboxOption[],
    search: string,
  ) => ComboboxOption[];
  /** Highlight the first suggestion for a draft and let Tab pick it, too. */
  autoSelect?: boolean;
  /** Resolve a custom draft on commit and highlight the resolved option, if present. */
  resolveDraftValue?: (
    value: string,
    suggestions: readonly ComboboxOption[],
  ) => string;
  /** Optional visual rendering. The plain label still names the option. */
  renderLabel?: (label: string) => React.ReactNode;
  value: string;
  onValueChange: (value: string) => void;
  /**
   * Called with the field's new value, after `onValueChange`, when the reader
   * picks a suggestion (a click, Enter or an opted-in Tab). Typing,
   * Enter on typed text and blur do not call it.
   */
  onPick?: (value: string) => void;
  placeholder?: string;
  emptyText?: string;
  allowCustom?: boolean;
  className?: string;
  disabled?: boolean;
  triggerOn?: "change" | "blur"; // When to trigger onValueChange for custom values
  /** Return true to hold the normal blur commit for an adjacent control. */
  deferBlur?: (
    event: React.FocusEvent<HTMLInputElement>,
    commit: () => void,
  ) => boolean;
  /**
   * Open the suggestions as soon as the field gains focus. Off where a form
   * focuses the field for the reader: the list then waits for a click, a
   * keystroke or ArrowDown instead of covering the rest of the form.
   */
  openOnFocus?: boolean;
  /**
   * What the suggestions complete. `field` (the default) matches the whole
   * text and a pick replaces it. `term` serves a field of space-separated
   * terms, such as the ledger filter: suggestions match the word that ends at
   * the caret, and a pick replaces only that word, keeping the text around it
   * (as Fava's filter field does). Enter without a highlighted option and
   * blur still apply the whole text.
   */
  completion?: "field" | "term";
  /** Rendered under the field, e.g. a failed-suggestions notice. */
  notice?: React.ReactNode;
}

export function Combobox({
  ref,
  options,
  foldSearch,
  filterOptions,
  autoSelect = false,
  resolveDraftValue,
  renderLabel,
  value,
  onValueChange,
  onPick,
  placeholder,
  emptyText,
  allowCustom = true,
  className,
  disabled = false,
  triggerOn = "change",
  deferBlur,
  openOnFocus = true,
  completion = "field",
  notice,
  id,
  "aria-describedby": ariaDescribedBy,
  "aria-invalid": ariaInvalid,
}: ComboboxProps) {
  const { t } = useTranslations();
  const defaultPlaceholder = placeholder || t("component.combobox.placeholder");
  const defaultEmptyText = emptyText || t("common.noResultsFound");

  const [open, setOpen] = React.useState(false);
  const [inputValue, setInputValue] = React.useState(value);
  const [popoverWidth, setPopoverWidth] = React.useState<number | undefined>(
    undefined,
  );
  const [chosenIndex, setChosenIndex] = React.useState(-1);
  const inputRef = React.useRef<HTMLInputElement>(null);
  React.useImperativeHandle(ref, () => inputRef.current!, []);
  const containerRef = React.useRef<HTMLDivElement>(null);
  // The popup and its list are named like the field: by its label when it
  // has one, else by its placeholder. Add Budget's placeholder is a bare
  // example, so both were announced as "Expenses:Groceries" (w2/116).
  const [fieldLabel, setFieldLabel] = React.useState<string | null>(null);
  React.useLayoutEffect(() => {
    if (!open) return;
    setFieldLabel(inputRef.current?.labels?.[0]?.textContent?.trim() || null);
  }, [open]);
  const popupName = fieldLabel ?? defaultPlaceholder;
  // The value an explicit selection (or Enter) just committed. Focus stays in
  // the input afterwards (w4/255), so the next blur — Tab onward — must not
  // commit it a second time; any new typing clears it.
  const committedRef = React.useRef<string | null>(null);
  // Values sent up and not yet seen back as `value`, oldest first. A parent
  // may apply one late (a filter waits for its URL navigation), after the
  // reader has typed on; its echo must not replace the newer draft (w4/990).
  // Any other value is a deliberate change, such as Clear all or Back.
  const sentRef = React.useRef<string[]>([]);
  const send = (next: string) => {
    sentRef.current.push(next);
    onValueChange(next);
  };
  const lastCommittedValue = () => sentRef.current.at(-1) ?? value;
  // Unique ID per instance to scope querySelector and avoid cross-instance conflicts
  const instanceId = React.useId().replace(/:/g, "");
  const listboxId = `${instanceId}-listbox`;
  const optionId = (index: number) => `${instanceId}-option-${index}`;

  // In term mode, where the caret is (null: the end of the text). Kept in
  // state so the list follows the caret as the reader moves it.
  const [caret, setCaret] = React.useState<{
    start: number;
    end: number;
  } | null>(null);
  const trackCaret = (input: HTMLInputElement) => {
    if (completion !== "term") return;
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? start;
    setCaret((prev) =>
      prev?.start === start && prev.end === end ? prev : { start, end },
    );
  };
  // Where a term pick leaves the caret once the new text is rendered:
  // rendering a controlled value moves the caret to the end of the field.
  const pendingCaretRef = React.useRef<number | null>(null);
  React.useLayoutEffect(() => {
    const position = pendingCaretRef.current;
    if (position === null) return;
    pendingCaretRef.current = null;
    inputRef.current?.setSelectionRange(position, position);
  });

  const search = (
    completion === "term"
      ? termAtCaret(inputValue, caret?.start ?? inputValue.length, caret?.end)
          .word
      : inputValue
  ).toLowerCase();

  // Filter options based on input value
  const filteredOptions = React.useMemo(() => {
    if (!search) return options;
    if (filterOptions) return filterOptions(options, search);

    const literalKey = (text: string) =>
      foldSearch
        ? lowercaseSearchText(text).normalize("NFC")
        : text.toLowerCase();
    const literalSearch = literalKey(search);
    const literalMatches = options.filter((option) =>
      optionMatches(option, literalSearch, literalKey),
    );
    const foldedSearch = foldSearch?.(search);
    if (!foldSearch || !foldedSearch) return literalMatches;

    const seen = new Set(literalMatches);
    return literalMatches.concat(
      options.filter(
        (option) =>
          !seen.has(option) && optionMatches(option, foldedSearch, foldSearch),
      ),
    );
  }, [options, search, foldSearch, filterOptions]);
  const hasOptions = filteredOptions.length > 0;
  const listboxOpen = open && hasOptions;
  const draftValue =
    allowCustom && inputValue !== value && resolveDraftValue
      ? resolveDraftValue(inputValue, filteredOptions)
      : inputValue;
  const completedIndex =
    draftValue === inputValue
      ? -1
      : filteredOptions.findIndex((option) => option.value === draftValue);
  const automaticIndex =
    autoSelect &&
    search &&
    !filteredOptions.some((option) => option.value === inputValue)
      ? 0
      : -1;
  const suggestedIndex = completedIndex >= 0 ? completedIndex : automaticIndex;
  const highlightedIndex = listboxOpen
    ? chosenIndex >= 0
      ? chosenIndex
      : suggestedIndex
    : -1;
  const highlightedOption = filteredOptions[highlightedIndex];
  const customHint =
    !hasOptions && allowCustom && inputValue
      ? t("component.combobox.useCustomValue", { value: inputValue })
      : "";
  const emptyMessage =
    open && !hasOptions
      ? [defaultEmptyText, customHint].filter(Boolean).join(" ")
      : "";
  // The literal value changes as the reader types. Announce it after a pause
  // and clear the old message as soon as the selection state changes.
  const announcement = useDebounce(emptyMessage);

  const handleSelect = (selectedValue: string) => {
    committedRef.current = selectedValue;
    setInputValue(selectedValue);
    if (allowCustom || selectedValue !== lastCommittedValue()) {
      send(selectedValue);
    }
    setOpen(false);
    setChosenIndex(-1);
  };

  // A click or keyboard pick. In term mode it completes the word at the
  // caret and keeps the rest of the text.
  const pickOption = (optionValue: string) => {
    if (completion !== "term") {
      handleSelect(optionValue);
      onPick?.(optionValue);
      return;
    }
    const input = inputRef.current;
    const start = input?.selectionStart ?? inputValue.length;
    const { from, to } = termAtCaret(
      inputValue,
      start,
      input?.selectionEnd ?? start,
    );
    const position = from + optionValue.length;
    pendingCaretRef.current = position;
    setCaret({ start: position, end: position });
    const next = inputValue.slice(0, from) + optionValue + inputValue.slice(to);
    handleSelect(next);
    onPick?.(next);
  };

  const reconcileOption = (selectSoleOption = false) => {
    if (!inputValue) {
      handleSelect("");
      return;
    }
    const search = inputValue.toLowerCase();
    const matches = options.filter(
      (option) => option.value.toLowerCase() === search,
    );
    // File names can differ only in case. Prefer the literal spelling and
    // normalize case only when it identifies one option.
    const option =
      matches.find((match) => match.value === inputValue) ??
      (matches.length === 1 ? matches[0] : undefined) ??
      (selectSoleOption && filteredOptions.length === 1
        ? filteredOptions[0]
        : undefined);
    handleSelect(option?.value ?? lastCommittedValue());
  };

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!allowCustom) committedRef.current = "";
    setInputValue("");
    setCaret(null);
    send("");
    inputRef.current?.focus();
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newValue = e.target.value;
    committedRef.current = null;
    setInputValue(newValue);
    trackCaret(e.target);

    // If allowCustom is true and triggerOn is "change", immediately update the value
    if (allowCustom && triggerOn === "change") {
      send(newValue);
    }

    // Open dropdown when typing
    if (!open) {
      setOpen(true);
    }
  };

  const handleInputFocus = () => {
    if (openOnFocus) setOpen(true);
  };

  const commitInputBlur = () => {
    const committed = committedRef.current;
    committedRef.current = null;
    if (committed !== null && committed === inputValue) return;
    if (!allowCustom) {
      reconcileOption();
    } else if (triggerOn === "blur") {
      if (draftValue !== inputValue) handleSelect(draftValue);
      else send(inputValue);
    }
  };

  const handleInputBlur = (event: React.FocusEvent<HTMLInputElement>) => {
    if (!deferBlur?.(event, commitInputBlur)) commitInputBlur();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // Keys during an input-method composition belong to the IME: its Enter
    // confirms the composed text and its Escape cancels it, so neither may
    // select, commit or dismiss here (w4/286).
    if (isCompositionKey(e.nativeEvent)) return;
    if (e.key === "Escape") {
      // Escape dismisses the suggestions and keeps editing focus. It must not
      // blur: in `triggerOn="blur"` mode a blur commits the draft, which turned
      // "cancel this popup" into "apply whatever I had half-typed". With no
      // popup to dismiss, let Escape through to an enclosing sheet or dialog.
      if (!open) return;
      e.preventDefault();
      e.stopPropagation();
      if (!allowCustom) {
        reconcileOption();
        return;
      }
      setOpen(false);
      setChosenIndex(-1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (highlightedOption) {
        pickOption(highlightedOption.value);
      } else if (allowCustom) {
        handleSelect(draftValue);
      } else {
        reconcileOption(true);
      }
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        setChosenIndex(0);
      } else {
        setChosenIndex(
          Math.min(highlightedIndex + 1, filteredOptions.length - 1),
        );
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        setChosenIndex(filteredOptions.length - 1);
      } else {
        setChosenIndex(Math.max(highlightedIndex - 1, 0));
      }
    } else if (e.key === "Tab" && open) {
      if ((autoSelect || completedIndex >= 0) && highlightedOption) {
        pickOption(highlightedOption.value);
      } else {
        setOpen(false);
        setChosenIndex(-1);
      }
    }
  };

  // Sync input value with prop value when it changes externally
  React.useEffect(() => {
    const echo = sentRef.current.indexOf(value);
    if (echo >= 0) {
      sentRef.current.splice(0, echo + 1);
      return;
    }
    sentRef.current = [];
    setInputValue(value);
    setCaret(null);
  }, [value]);

  // Reset highlighted index when filtered options change
  React.useEffect(() => {
    setChosenIndex(-1);
  }, [filteredOptions]);

  // Reset highlighted index when dropdown closes
  React.useEffect(() => {
    if (!open) {
      setChosenIndex(-1);
    }
  }, [open]);

  // Scroll highlighted item into view
  React.useEffect(() => {
    if (highlightedIndex >= 0 && open) {
      const item = document.querySelector(
        `[data-combobox-item-index="${instanceId}-${highlightedIndex}"]`,
      );
      if (item && typeof item.scrollIntoView === "function") {
        item.scrollIntoView({
          block: "nearest",
          behavior: smoothScrollBehavior(),
        });
      }
    }
  }, [highlightedIndex, open, instanceId, filteredOptions]);

  // Measure container width for popover
  React.useLayoutEffect(() => {
    const updateWidth = () => {
      if (containerRef.current) {
        setPopoverWidth(containerRef.current.offsetWidth);
      }
    };

    updateWidth();

    // Update width on window resize
    window.addEventListener("resize", updateWidth);
    return () => window.removeEventListener("resize", updateWidth);
  }, []);

  return (
    <div ref={containerRef} className="relative">
      <Popover open={open} onOpenChange={setOpen} modal={false}>
        <PopoverAnchor asChild>
          <div className="relative">
            <Input
              ref={inputRef}
              id={id}
              aria-describedby={ariaDescribedBy}
              aria-invalid={ariaInvalid}
              value={inputValue}
              onChange={handleInputChange}
              onFocus={handleInputFocus}
              onClick={() => {
                if (!open) setOpen(true);
              }}
              onBlur={handleInputBlur}
              onSelect={(e) => trackCaret(e.currentTarget)}
              onKeyDown={handleKeyDown}
              placeholder={defaultPlaceholder}
              disabled={disabled}
              className={cn("pr-8", className)}
              autoComplete="off"
              role="combobox"
              aria-expanded={listboxOpen}
              aria-autocomplete="list"
              aria-controls={listboxOpen ? listboxId : undefined}
              aria-activedescendant={
                highlightedOption ? optionId(highlightedIndex) : undefined
              }
            />

            {inputValue && !disabled && (
              <button
                type="button"
                onClick={handleClear}
                onMouseDown={(e) => e.preventDefault()}
                // 24px at least, the smallest target a pointer can reliably hit.
                className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-sm hover:bg-muted p-1.5 z-10 cursor-pointer"
                aria-label={t("common.clearInput")}
                tabIndex={-1}
              >
                <X className="h-3 w-3 text-muted-foreground" />
              </button>
            )}
          </div>
        </PopoverAnchor>

        <PopoverContent
          className="p-0"
          // Radix gives this popup role="dialog"; without a name assistive
          // technology announces an unnamed dialog next to a named field.
          aria-label={popupName}
          style={{
            width: popoverWidth ? `${popoverWidth}px` : undefined,
            // Never extend past the space Radix measured between the anchor and
            // the viewport edge; short windows otherwise push the list off-screen.
            maxHeight: "var(--radix-popover-content-available-height)",
          }}
          align="start"
          onOpenAutoFocus={(e) => e.preventDefault()}
          // Radix hears Escape before the input and can close the popup
          // before React delivers the input's key handler.
          onEscapeKeyDown={(e) => {
            if (allowCustom) return;
            e.preventDefault();
            e.stopPropagation();
            reconcileOption();
          }}
          onInteractOutside={(e) => {
            // Prevent closing when interacting with the input or clear button
            if (containerRef.current?.contains(e.target as Node)) {
              e.preventDefault();
            }
          }}
        >
          {/*
            One selection model. This component already filters its own options
            and owns its own keyboard handling, so cmdk was contributing only a
            second, competing notion of which item is selected — which is how
            `aria-selected` came to name a different option than the highlight
            and than the value Enter applied. The list below is a plain
            listbox whose selected state, ids and highlight all come from the
            same `highlightedIndex`.

            The scroll region must shrink to the available popover height as
            well as respecting the shared 300px cap.
          */}
          <div
            id={hasOptions ? listboxId : undefined}
            role={hasOptions ? "listbox" : undefined}
            aria-label={hasOptions ? popupName : undefined}
            className="overflow-x-hidden overflow-y-auto p-1"
            style={{
              maxHeight:
                "min(300px, var(--radix-popover-content-available-height))",
            }}
          >
            {!hasOptions ? (
              <div className="py-6 text-center text-sm" aria-hidden="true">
                {defaultEmptyText}
                {customHint && <div className="mt-2 text-xs">{customHint}</div>}
              </div>
            ) : (
              filteredOptions.map((option, index) => (
                <div
                  key={option.value}
                  id={optionId(index)}
                  role="option"
                  aria-label={renderLabel ? option.label : undefined}
                  aria-selected={highlightedIndex === index}
                  onClick={() => pickOption(option.value)}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setChosenIndex(index)}
                  data-combobox-item-index={`${instanceId}-${index}`}
                  className={cn(
                    // The accent palette disappears in forced colors; the
                    // option Enter will apply keeps a system highlight and a
                    // readable label (w4/273, w4/m43).
                    "relative flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden select-none aria-selected:forced-selected",
                    highlightedIndex === index &&
                      "bg-accent text-accent-foreground",
                  )}
                  style={
                    option.indent
                      ? { paddingInlineStart: `${8 + option.indent * 8}px` }
                      : undefined
                  }
                >
                  {renderLabel ? renderLabel(option.label) : option.label}
                </div>
              ))
            )}
          </div>
        </PopoverContent>
      </Popover>
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {announcement === emptyMessage ? announcement : ""}
      </div>
      {notice}
    </div>
  );
}
