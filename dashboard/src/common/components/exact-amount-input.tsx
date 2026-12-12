import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ComponentProps,
  type KeyboardEvent,
} from "react";
import { Button } from "@/common/components/ui/button";
import { Input } from "@/common/components/ui/input";
import { useTranslations } from "@/common/hooks/use-translations";
import {
  negateDecimalNumber,
  parseDecimalNumber,
  sumDecimalNumbers,
} from "@/common/lib/beancount/decimal-number";
import {
  inCommaNotation,
  isCommaDecimalLanguage,
  parseTypedAmount,
  readableAmount,
  type AnnotatedAmount,
  type TypedAmount,
} from "@/common/lib/beancount/typed-amount";
import { cn } from "@/common/lib/utils/utils";

/** Whether decimal `a` is below decimal `b`. */
function isBelow(a: string, b: string): boolean {
  return sumDecimalNumbers([a, negateDecimalNumber(b)]).startsWith("-");
}

/** What the form receives for the field's text. */
function formValue(
  parsed: TypedAmount | AnnotatedAmount,
  text: string,
): string {
  if (parsed.kind === "annotation") return parsed.notation;
  if (parsed.kind === "decimal") return parsed.decimal;
  if (parsed.kind === "empty") return "";
  // An ambiguous amount goes in its comma notation, which no number check
  // accepts: `4.500` is itself a ledger decimal, and every form booked it as
  // 4.5 (w5/1473). Unreadable text stays as typed, so the form refuses it.
  // A blank would let New Entry auto-balance a number the reader never chose.
  return parsed.kind === "ambiguous" ? inCommaNotation(parsed.decimal) : text;
}

/**
 * The text on screen, the value last handed to the form, and whether that
 * value is a reading the reader settled, so the text is not asked about.
 */
type Draft = {
  text: string;
  sent: string;
  settled: boolean;
  annotation?: AnnotatedAmount;
};

/**
 * How the field shows an amount it did not read from the keyboard: a reset,
 * a prefill, a step or a chosen reading. Where that is not its ledger
 * notation (`4,500` for `4.500` in German) it is settled, so the field never
 * asks about an amount it was given.
 */
function shownDraft(decimal: string, commaDecimal: boolean): Draft {
  const text = readableAmount(decimal, commaDecimal);
  return { text, sent: decimal, settled: text !== decimal };
}

/**
 * A field for an exact ledger amount.
 *
 * A native number field parsed the text with the browser's language, so
 * `4,50` in an English browser was booked as 450 without a word (w2/120).
 * This is a text field: it keeps what the reader typed on screen, reads it
 * with `parseTypedAmount` (either decimal separator, the dashboard's language
 * deciding a lone `,`/`.` before three digits), and hands the form the plain
 * ledger decimal. When that differs from the text, "Recorded as 4.50" says
 * what will be booked. An ambiguous `4,500` or `4.500` asks which was meant
 * and offers both readings; until one is chosen the form gets a value every
 * amount check refuses (`isAmbiguousAmount`), so nothing is sent (w5/1473).
 *
 * ArrowUp/ArrowDown step by one in exact decimal arithmetic, held inside
 * `min`/`max` (w4/1017), and the wheel cannot step a focused amount. Used by
 * every form that takes an exact amount (New Entry, Receipt Review, Add
 * Budget; w4/1021). The amount is edited as one left-to-right run, so a
 * Persian form shows the typed `-12.50` rather than `12.50-` (w4/1056).
 */
export function ExactAmountInput({
  className,
  onKeyDown,
  onChange,
  value,
  inputMode = "decimal",
  parseAnnotation,
  min,
  max,
  ref,
  ...props
}: Omit<ComponentProps<typeof Input>, "type" | "step"> & {
  parseAnnotation?: (
    text: string,
    commaDecimal: boolean,
  ) => AnnotatedAmount | null;
}) {
  const { t, i18n } = useTranslations();
  const commaDecimal = useMemo(
    () => isCommaDecimalLanguage(i18n.language),
    [i18n.language],
  );
  const input = useRef<HTMLInputElement | null>(null);
  const hintId = useId();

  // A value the form sets itself (a reset, a prefill) replaces the text;
  // the echo of what this field sent keeps the reader's own spelling.
  const external = value === undefined || value === null ? "" : String(value);
  const [stored, setDraft] = useState(() => shownDraft(external, commaDecimal));
  let draft = stored;
  if (external !== stored.sent) {
    draft = shownDraft(external, commaDecimal);
    setDraft(draft);
  }
  const { text, sent, settled, annotation } = draft;
  const parsed =
    annotation ??
    (settled
      ? { kind: "decimal" as const, decimal: sent }
      : parseTypedAmount(text, commaDecimal));

  useEffect(() => {
    const node = input.current;
    if (!node) return;
    const holdWheel = (event: WheelEvent) => {
      if (document.activeElement === node) event.preventDefault();
    };
    node.addEventListener("wheel", holdWheel, { passive: false });
    return () => node.removeEventListener("wheel", holdWheel);
  }, []);

  const commit = (next: Draft, event: ChangeEvent<HTMLInputElement>) => {
    setDraft(next);
    // The form reads `target.value`; the field itself keeps the text.
    onChange?.({
      ...event,
      target: { ...event.target, name: event.target.name, value: next.sent },
      currentTarget: { ...event.currentTarget, value: next.sent },
    } as ChangeEvent<HTMLInputElement>);
  };

  const commitText = (
    next: string,
    event: ChangeEvent<HTMLInputElement>,
    annotation?: AnnotatedAmount,
  ) => {
    const reading = annotation ?? parseTypedAmount(next, commaDecimal);
    commit(
      {
        text: next,
        sent: formValue(reading, next),
        settled: false,
        annotation,
      },
      event,
    );
  };

  /** Books `decimal`, shown so that it is not asked about again. */
  const choose = (decimal: string, node: HTMLInputElement) => {
    const event = {
      target: node,
      currentTarget: node,
    } as ChangeEvent<HTMLInputElement>;
    if (annotation?.kind === "ambiguous") {
      const choice = annotation.choose(decimal);
      if (choice) commitText(text, event, choice);
    } else {
      commit(shownDraft(decimal, commaDecimal), event);
    }
  };

  const step = (event: KeyboardEvent<HTMLInputElement>) => {
    onKeyDown?.(event);
    if (event.defaultPrevented) return;
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    const current =
      parsed.kind === "empty"
        ? "0"
        : parsed.kind === "decimal"
          ? parsed.decimal
          : null;
    // An unfinished or ambiguous draft is the reader's to finish.
    if (current === null) return;
    let next = sumDecimalNumbers([
      current,
      event.key === "ArrowUp" ? "1" : "-1",
    ]);
    const low = min === undefined ? null : parseDecimalNumber(String(min));
    const high = max === undefined ? null : parseDecimalNumber(String(max));
    if (low !== null && isBelow(next, low)) next = low;
    if (high !== null && isBelow(high, next)) next = high;
    choose(next, event.currentTarget);
  };

  // A settled reading says nothing more: its ledger notation (`4.500`) is
  // the very spelling the reader was asked about.
  const notation =
    parsed.kind === "annotation"
      ? parsed.notation
      : parsed.kind === "decimal" && !settled
        ? parsed.decimal
        : null;
  // LRI and PDI keep the canonical value together in the RTL sentence.
  const recordedValue =
    notation === null || notation === text.trim()
      ? null
      : i18n.dir() === "rtl"
        ? `\u2066${notation}\u2069`
        : notation;
  const hint =
    parsed.kind === "ambiguous"
      ? t("common.amountAmbiguous", {
          text:
            annotation?.kind === "ambiguous" ? annotation.token : text.trim(),
        })
      : recordedValue !== null
        ? t("common.amountRecordedAs", { value: recordedValue })
        : null;
  const describedBy =
    [props["aria-describedby"], hint ? hintId : null]
      .filter(Boolean)
      .join(" ") || undefined;

  return (
    <>
      <Input
        dir="ltr"
        {...props}
        ref={(node) => {
          input.current = node;
          if (typeof ref === "function") ref(node);
          else if (ref) ref.current = node;
        }}
        type="text"
        inputMode={inputMode}
        // It steps with the arrow keys, as a number field does.
        role="spinbutton"
        autoComplete="off"
        value={text}
        onChange={(event) => {
          const next = event.target.value;
          commitText(
            next,
            event,
            parseAnnotation?.(next, commaDecimal) ?? undefined,
          );
        }}
        onKeyDown={step}
        aria-describedby={describedBy}
        aria-invalid={
          parsed.kind === "ambiguous" ? true : props["aria-invalid"]
        }
        className={cn("rtl:text-right", className)}
      />
      {hint && (
        <p
          id={hintId}
          dir="auto"
          className={cn(
            "mt-1 text-xs",
            parsed.kind === "ambiguous"
              ? "text-destructive"
              : "text-muted-foreground",
          )}
        >
          {hint}
        </p>
      )}
      {parsed.kind === "ambiguous" && (
        // Either reading in one press, written so it cannot be misread:
        // the group without a separator, the decimal with the reader's
        // comma. Typed, that `4,500` would be asked about again; pressed,
        // it is booked as the decimal.
        <div
          role="group"
          aria-labelledby={hintId}
          className="mt-1 flex flex-wrap gap-1.5"
        >
          {[parsed.grouped, parsed.decimal].map((reading) => (
            <Button
              key={reading}
              type="button"
              variant="outline"
              size="sm"
              dir="ltr"
              disabled={props.disabled}
              className="h-7 px-2 text-xs tabular-nums pointer-coarse:h-11"
              onClick={() => {
                const node = input.current;
                if (!node) return;
                choose(reading, node);
                // The choice removes these buttons; typing carries on.
                node.focus();
              }}
            >
              {readableAmount(reading, commaDecimal)}
            </Button>
          ))}
        </div>
      )}
    </>
  );
}
