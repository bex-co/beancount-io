import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Terminal } from "lucide-react";
import { Button } from "@/common/components/ui/button";
import { Input } from "@/common/components/ui/input";
import { Label } from "@/common/components/ui/label";
import {
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/common/components/ui/card";
import { DeviceAuthCard } from "./device-auth-card";
import { useTranslations } from "@/common/hooks/use-translations";

interface CliAuthCodeEntryViewProps {
  onSubmit: (userCode: string) => void;
}

/** A code we could have issued is eight characters; hyphen and case optional. */
const USER_CODE_LENGTH = 8;
const GROUP_LENGTH = 4;
const USER_CODE_ERROR_ID = "cli-auth-user-code-error";

/** A whole code inside pasted text, such as "Your code: cbtw-74v6". */
const USER_CODE_IN_TEXT =
  /(?:^|[^A-Z0-9])([A-Z0-9]{4})-?([A-Z0-9]{4})(?![A-Z0-9])/;

function normalizeUserCode(value: string): string {
  return (
    value
      // An input method in full-width mode commits "ａｂｃ"; read it as "abc".
      .normalize("NFKC")
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "")
      .slice(0, USER_CODE_LENGTH)
  );
}

function formatUserCode(code: string): string {
  return code.length > GROUP_LENGTH
    ? `${code.slice(0, GROUP_LENGTH)}-${code.slice(GROUP_LENGTH)}`
    : code;
}

function isEditable(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.matches("input, textarea, select"))
  );
}

/**
 * The first half of the ceremony: the person types the code their own terminal
 * printed.
 *
 * This step is the reason a link cannot authorize anything. The URL that gets
 * here carries no session, no code, and no secret, so a request only becomes
 * approvable once someone reads a code off the device that is actually asking.
 */
export function CliAuthCodeEntryView({ onSubmit }: CliAuthCodeEntryViewProps) {
  const { t } = useTranslations();
  const inputRef = useRef<HTMLInputElement>(null);
  const [entry, setEntry] = useState({ code: "", caret: 0 });
  // What an input method shows while it composes, left exactly as it is: a
  // value rewritten under a composition makes the browser lose its range and
  // type the whole composing text again (w5/1556).
  const [composing, setComposing] = useState<string | null>(null);
  const [error, setError] = useState("");
  const userCode = entry.code;

  useLayoutEffect(() => {
    const input = inputRef.current;
    if (input && document.activeElement === input) {
      input.setSelectionRange(entry.caret, entry.caret);
    }
  }, [entry]);

  // Every edit lands here, so a completed code continues on its own however it
  // arrived: typed, pasted, or entered while the field was not focused.
  const updateUserCode = (value: string, caret = value.length) => {
    const next = normalizeUserCode(value);
    const prefix = value.slice(0, caret);
    const beforeCaret = normalizeUserCode(prefix).length;
    const pastSeparator =
      beforeCaret > GROUP_LENGTH ||
      (beforeCaret === GROUP_LENGTH && prefix.includes("-", GROUP_LENGTH));
    const formattedCaret =
      beforeCaret + (next.length > GROUP_LENGTH && pastSeparator ? 1 : 0);
    setEntry({ code: next, caret: formattedCaret });
    setError("");
    if (next.length === USER_CODE_LENGTH) {
      onSubmit(formatUserCode(next));
    }
  };

  const commitInput = (input: HTMLInputElement) => {
    setComposing(null);
    updateUserCode(input.value, input.selectionStart ?? input.value.length);
  };

  const handleBeforeInput = useEffectEvent((event: InputEvent) => {
    const input = inputRef.current;
    if (
      !input ||
      !event.cancelable ||
      event.isComposing ||
      input.value[GROUP_LENGTH] !== "-" ||
      input.selectionStart !== input.selectionEnd
    ) {
      return;
    }
    // The hyphen is display-only. A deletion aimed at it from a collapsed
    // caret removes the adjacent code character in the same direction.
    const backward =
      event.inputType === "deleteContentBackward" &&
      input.selectionStart === GROUP_LENGTH + 1;
    const forward =
      event.inputType === "deleteContentForward" &&
      input.selectionStart === GROUP_LENGTH;
    if (!backward && !forward) return;

    event.preventDefault();
    const index = backward ? GROUP_LENGTH - 1 : GROUP_LENGTH;
    updateUserCode(userCode.slice(0, index) + userCode.slice(index + 1), index);
  });

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();

    if (userCode.length !== USER_CODE_LENGTH) {
      setError(t("auth.cliAuthCodeInvalid"));
      return;
    }

    onSubmit(formatUserCode(userCode));
  };

  // The page has one job, so keystrokes and pastes anywhere on it go to the
  // code field, and a pasted whole code replaces whatever was typed so far.
  const handleDocumentKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      isEditable(event.target)
    ) {
      return;
    }

    if (/^[a-z0-9]$/i.test(event.key)) {
      event.preventDefault();
      inputRef.current?.focus();
      updateUserCode(userCode + event.key);
    } else if (event.key === "Backspace") {
      event.preventDefault();
      inputRef.current?.focus();
      updateUserCode(userCode.slice(0, -1));
    }
  });

  const handleDocumentPaste = useEffectEvent((event: ClipboardEvent) => {
    const input = inputRef.current;
    if (
      event.defaultPrevented ||
      (event.target !== input && isEditable(event.target))
    ) {
      return;
    }

    const text = event.clipboardData?.getData("text") ?? "";
    const wholeCode = USER_CODE_IN_TEXT.exec(text.toUpperCase());
    if (wholeCode) {
      event.preventDefault();
      input?.focus();
      updateUserCode(wholeCode[1] + wholeCode[2]);
      return;
    }

    // A fragment pasted into the field goes in at the caret like any paste.
    if (event.target === input) return;

    const fragment = normalizeUserCode(text);
    if (!fragment) return;

    event.preventDefault();
    input?.focus();
    updateUserCode(userCode + fragment);
  });

  useEffect(() => {
    const input = inputRef.current;
    input?.addEventListener("beforeinput", handleBeforeInput);
    document.addEventListener("keydown", handleDocumentKeyDown);
    document.addEventListener("paste", handleDocumentPaste);

    return () => {
      input?.removeEventListener("beforeinput", handleBeforeInput);
      document.removeEventListener("keydown", handleDocumentKeyDown);
      document.removeEventListener("paste", handleDocumentPaste);
    };
  }, []);

  return (
    <DeviceAuthCard>
      {/* Not server-rendered today; the method keeps a native
          submission out of the URL if that ever changes. */}
      <form
        method="post"
        onSubmit={handleSubmit}
        className="flex flex-col gap-6"
      >
        <CardHeader className="text-center space-y-4">
          <div className="mx-auto w-16 h-16 rounded-full bg-primary/10 flex items-center justify-center">
            <Terminal className="w-8 h-8 text-primary" />
          </div>
          <div>
            <CardTitle className="text-xl">
              <h1>{t("auth.cliAuthCodeEntryTitle")}</h1>
            </CardTitle>
            <CardDescription className="mt-2">
              {t("auth.cliAuthCodeEntryDescription")}
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent className="space-y-2">
          <Label htmlFor="cli-auth-user-code">
            {t("auth.cliAuthCodeLabel")}
          </Label>
          <Input
            ref={inputRef}
            id="cli-auth-user-code"
            value={composing ?? formatUserCode(userCode)}
            onChange={({ currentTarget, nativeEvent }) => {
              if ((nativeEvent as InputEvent).isComposing) {
                setComposing(currentTarget.value);
              } else {
                commitInput(currentTarget);
              }
            }}
            // Browsers differ in whether this comes before or after the
            // composition's last input event; whichever is not composing
            // commits the text, once.
            onCompositionEnd={({ currentTarget }) => commitInput(currentTarget)}
            placeholder="XXXX-XXXX"
            autoComplete="off"
            autoCapitalize="characters"
            autoFocus
            spellCheck={false}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? USER_CODE_ERROR_ID : undefined}
            className="text-center text-lg tracking-[0.3em] font-mono uppercase"
          />
          {error && (
            <p
              id={USER_CODE_ERROR_ID}
              role="alert"
              className="text-sm text-destructive"
            >
              {error}
            </p>
          )}
        </CardContent>
        <CardFooter>
          <Button type="submit" className="w-full">
            {t("auth.cliAuthCodeContinue")}
          </Button>
        </CardFooter>
      </form>
    </DeviceAuthCard>
  );
}
