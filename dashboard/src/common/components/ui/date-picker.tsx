"use client";

import * as React from "react";
import { CalendarIcon } from "lucide-react";
import { MonthGrid } from "react-day-picker";

import { Button } from "@/common/components/ui/button";
import { Calendar } from "@/common/components/ui/calendar";
import { Input } from "@/common/components/ui/input";
import { Label } from "@/common/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/common/components/ui/popover";
import { useTranslations } from "@/common/hooks/use-translations";
import { useDateLocale } from "@/common/hooks/use-date-locale";
import { isCompositionKey } from "@/common/lib/keyboard/is-composition-key";
import {
  ISO_PATTERN,
  calendarToIsoDate,
  calendarToday,
  civilCalendarDateLib,
  formatIsoDate,
  getDisplayPattern,
  getPatternHint,
  isoDateToCalendar,
  rollingCalendarBounds,
  todayIsoDate,
} from "./date-picker-utils";
import { parseStrictCalendarDate } from "./date-picker-input";

interface DatePickerProps {
  id?: string;
  label?: string;
  /** A canonical `yyyy-MM-dd` civil day, never a local instant (m32). */
  value: string | undefined;
  onChange: (date: string | undefined) => void;
  required?: boolean;
  /**
   * Locks the input, trigger and any already-open calendar (w4/1069). The
   * calendar renders in a portal, so a disabled fieldset cannot lock it.
   */
  disabled?: boolean;
  className?: string;
  /** From FormControl: the form's own error state and message ids. */
  "aria-invalid"?: boolean | "true" | "false";
  "aria-describedby"?: string;
}

/**
 * Reusable date picker component using shadcn/ui Calendar and Popover
 * Provides both input field and calendar popup for date selection.
 * Values are `yyyy-MM-dd` days, so a day the browser timezone skipped (e.g.
 * 2011-12-30 in Pacific/Apia) stays enterable, in the calendar too.
 */
/** Every date field shows a date the way the ledger writes it. */
const DISPLAY_PATTERN = ISO_PATTERN;

const TodayAction = React.createContext<React.ReactNode>(null);

// Put Today directly before the day grid in the visual and keyboard order.
function MonthGridWithToday(props: React.ComponentProps<typeof MonthGrid>) {
  const today = React.useContext(TodayAction);
  return (
    <>
      {today}
      <MonthGrid {...props} />
    </>
  );
}

export function DatePicker({
  id,
  label,
  value,
  onChange,
  required = false,
  disabled = false,
  className = "",
  "aria-invalid": formInvalid,
  "aria-describedby": describedBy,
}: DatePickerProps) {
  const { t } = useTranslations();
  // Same resolved locale as the calendar popup: one source for both halves
  // of this control, never the browser locale.
  // A date is shown as the ledger writes it, yyyy-MM-dd, on every page and
  // in every language; one typed in the language's own order is still
  // read, and then shown the ledger's way.
  const typedPattern = getDisplayPattern(useDateLocale());
  // The placeholder shows the ledger's way; the tooltip names both orders
  // the field reads, each derived from the pattern actually parsed.
  const hint = getPatternHint(DISPLAY_PATTERN);
  const typedHint = getPatternHint(typedPattern);
  const [open, setOpen] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const restoreInputFocus = React.useRef(false);
  const [month, setMonth] = React.useState<Date | undefined>(
    value ? isoDateToCalendar(value) : undefined,
  );
  const [inputValue, setInputValue] = React.useState(
    formatIsoDate(value, DISPLAY_PATTERN),
  );
  const showMonthOf = (day: string | undefined) => {
    if (!day) return;
    const shown = isoDateToCalendar(day);
    // An unparseable day must not become the calendar's month (w4/326).
    if (!Number.isNaN(shown.getTime())) setMonth(shown);
  };
  // Keep the typed draft while the parent echoes an invalid/empty value.
  const [isEditing, setIsEditing] = React.useState(false);
  // The draft was published as `undefined` (invalid, or cleared). Whatever
  // value the form echoes back — react-hook-form hands back its default — is
  // not an answer to it, so the draft stays until the user changes it or
  // picks a date. Keying on value identity alone lost the draft after an
  // earlier valid edit (w4/239). The first value seen while held is that
  // echo; a later, different value is a deliberate reset and still lands.
  const [heldDraft, setHeldDraft] = React.useState(false);
  const echoRef = React.useRef<{ value: string | undefined } | null>(null);

  // The draft as last typed, read by the sync effect without re-running it.
  const draftRef = React.useRef(inputValue);
  // Declared before the sync effect so it runs first in the same commit.
  React.useEffect(() => {
    draftRef.current = inputValue;
  }, [inputValue]);
  const syncedValueRef = React.useRef(value);
  const syncedPatternRef = React.useRef(typedPattern);

  React.useEffect(() => {
    if (isEditing) return;
    // An invalid draft stays visible until the value itself changes. After
    // we publish `undefined`, react-hook-form hands back the form's default
    // as `field.value`; overwriting the draft with it showed a valid-looking
    // date beside "Invalid input" (w0/005). An external reset still lands,
    // because it arrives as a different value.
    const valueChanged = syncedValueRef.current !== value;
    // The draft was written in the pattern in force before this run; judge
    // it there, so a language switch still re-renders a valid date (m22).
    const draftPattern = syncedPatternRef.current;
    syncedValueRef.current = value;
    syncedPatternRef.current = typedPattern;
    const draft = draftRef.current.trim();
    if (heldDraft) {
      if (echoRef.current === null || echoRef.current.value === value) {
        echoRef.current = { value };
        return;
      }
      echoRef.current = null;
      setHeldDraft(false);
      setInputValue(formatIsoDate(value, DISPLAY_PATTERN));
      showMonthOf(value);
      return;
    }
    if (
      !valueChanged &&
      draft.length > 0 &&
      !parseStrictCalendarDate(draft, draftPattern)
    ) {
      return;
    }
    // A language change re-renders the same selected day in the new
    // pattern; the stored date is never reinterpreted (m22), and a
    // mid-edit draft is left untouched until blur or commit.
    setInputValue(formatIsoDate(value, DISPLAY_PATTERN));
    showMonthOf(value);
  }, [value, typedPattern, isEditing, heldDraft]);

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const next = e.target.value;
    setIsEditing(true);
    setInputValue(next);

    const parsed = parseStrictCalendarDate(next, typedPattern);
    setHeldDraft(parsed === undefined);
    echoRef.current = null;
    onChange(parsed);
    showMonthOf(parsed);
  };

  const commitDate = (date: string | undefined) => {
    setIsEditing(false);
    // A calendar deselection clears the date: give it the typed-clear
    // treatment, holding the empty draft against the form's default echo
    // instead of letting that echo repaint a valid-looking day (w4/1070).
    setHeldDraft(date === undefined);
    echoRef.current = null;
    onChange(date);
    setInputValue(formatIsoDate(date, DISPLAY_PATTERN));
    showMonthOf(date);
  };

  const handleCalendarSelect = (date: Date | undefined) => {
    if (disabled) return;
    commitDate(date ? calendarToIsoDate(date) : undefined);
    setOpen(false);
  };

  const handleTodayClick = () => {
    if (disabled) return;
    commitDate(todayIsoDate());
    setOpen(false);
  };

  // While an empty/invalid draft is held, the echoed default is not a
  // selection; showing it selected would make the next click deselect
  // again instead of choosing that day (w4/1070).
  const selected = heldDraft || !value ? undefined : isoDateToCalendar(value);
  const { startMonth, endMonth } = rollingCalendarBounds(
    month ?? selected ?? calendarToday(),
  );
  const openCalendar = (fromInput: boolean) => {
    if (disabled) return;
    restoreInputFocus.current = fromInput;
    setMonth(selected ?? calendarToday());
    setOpen(true);
  };

  return (
    <div className={`space-y-2 ${className}`}>
      {label && (
        <Label htmlFor={id} className="px-1">
          {label}
        </Label>
      )}
      <div className="relative flex gap-2 w-[160px]">
        <Input
          id={id}
          ref={inputRef}
          disabled={disabled}
          value={inputValue}
          placeholder={hint}
          title={t("common.dateInputFormat", {
            pattern: typedHint,
            iso: hint,
          })}
          className="bg-background pr-10"
          onChange={handleInputChange}
          onBlur={() => {
            setIsEditing(false);
            // Normalize only a draft that parses; invalid text stays for the
            // user to correct.
            if (value && parseStrictCalendarDate(inputValue, typedPattern)) {
              setInputValue(formatIsoDate(value, DISPLAY_PATTERN));
            }
          }}
          onKeyDown={(e) => {
            // An IME's ArrowDown picks a candidate; opening the calendar would
            // move focus and end the composition (w4/288).
            if (e.key === "ArrowDown" && !isCompositionKey(e.nativeEvent)) {
              e.preventDefault();
              openCalendar(true);
            }
          }}
          required={required}
          aria-describedby={describedBy}
          aria-invalid={
            formInvalid === true ||
            formInvalid === "true" ||
            (inputValue.trim().length > 0 &&
              !parseStrictCalendarDate(inputValue, typedPattern)) ||
            (required && heldDraft && !isEditing && !inputValue.trim())
              ? true
              : undefined
          }
        />
        <Popover
          open={open && !disabled}
          onOpenChange={(next) => {
            if (next) openCalendar(false);
            else setOpen(false);
          }}
        >
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              disabled={disabled}
              className="absolute top-1/2 right-2 size-6 -translate-y-1/2"
            >
              <CalendarIcon className="size-3.5" />
              <span className="sr-only">{t("common.selectDate")}</span>
            </Button>
          </PopoverTrigger>
          <PopoverContent
            // The calendar is a dialog of its own; name it as its trigger is
            // named, since the month grid's name does not label it (w4/1011).
            aria-label={t("common.selectDate")}
            // Capped at the space Radix measured, so a short window scrolls
            // to every week instead of clipping them (w4/m40).
            className="w-auto max-h-(--radix-popover-content-available-height) overflow-y-auto overscroll-contain p-0"
            align="end"
            alignOffset={-8}
            sideOffset={10}
            onOpenAutoFocus={(event) => {
              // Radix has paused the parent dialog's focus trap at this point.
              // Earlier focus from DayPicker can be pulled back to the input.
              const content = event.currentTarget;
              if (!(content instanceof HTMLElement)) return;
              const day = content.querySelector<HTMLButtonElement>(
                '[role="grid"] button[tabindex="0"]',
              );
              if (!day) return;
              event.preventDefault();
              day.focus();
            }}
            onInteractOutside={() => {
              restoreInputFocus.current = false;
            }}
            onCloseAutoFocus={(event) => {
              if (restoreInputFocus.current && !disabled) {
                event.preventDefault();
                inputRef.current?.focus({ preventScroll: true });
              }
              restoreInputFocus.current = false;
            }}
          >
            <TodayAction.Provider
              value={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleTodayClick}
                  className="h-7 self-start text-xs"
                >
                  {t("common.today")}
                </Button>
              }
            >
              <Calendar
                mode="single"
                dateLib={civilCalendarDateLib}
                selected={selected}
                captionLayout="dropdown"
                month={month}
                startMonth={startMonth}
                endMonth={endMonth}
                onMonthChange={setMonth}
                components={{ MonthGrid: MonthGridWithToday }}
                onDayKeyDown={(_, modifiers, event) => {
                  // Enter confirms the focused day. Clicking an already
                  // selected day still clears it (w4/1070).
                  if (
                    event.key === "Enter" &&
                    modifiers.selected &&
                    !isCompositionKey(event.nativeEvent)
                  ) {
                    event.preventDefault();
                    setOpen(false);
                  }
                }}
                onSelect={handleCalendarSelect}
              />
            </TodayAction.Provider>
          </PopoverContent>
        </Popover>
      </div>
    </div>
  );
}
