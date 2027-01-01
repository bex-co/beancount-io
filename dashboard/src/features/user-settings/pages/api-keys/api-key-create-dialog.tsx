import { useEffect, useMemo, useRef, useState, type Ref } from "react";
import { useMutation } from "@apollo/client/react";
import { isDraftSessionError } from "@/common/apollo/links/auth-error-link";
import { zodResolver } from "@hookform/resolvers/zod";
import { AlertCircle, Check, Copy, KeyRound, Loader2 } from "lucide-react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import * as z from "zod";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@/common/components/ui/alert";
import { Button } from "@/common/components/ui/button";
import { Checkbox } from "@/common/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/common/components/ui/dialog";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  useFormField,
} from "@/common/components/ui/form";
import { Input } from "@/common/components/ui/input";
import { Label } from "@/common/components/ui/label";
import { usePendingSubmit } from "@/common/hooks/use-pending-submit";
import { useTranslations } from "@/common/hooks/use-translations";
import {
  getErrorMessageKey,
  useErrorMessage,
} from "@/common/lib/errors/error-message";
import { useDiscardDraftGuard } from "@/common/components/discard-draft-guard";
import { ApiKeysDocument, CreateApiKeyDocument } from "@/graphql/definitions";
import { ApiKeyUpgradeLink } from "./api-key-upgrade-link";
import {
  API_KEY_SCOPES,
  type ApiKeyListItem,
  type ApiKeyScope,
  expirationDateToIso,
  isValidLedgerScope,
} from "./api-key-utils";

interface ApiKeyCreateDialogProps {
  children: React.ReactNode;
  /** Gets the token without its secret, before the list was read again. */
  onCreated?: (apiKey: ApiKeyListItem) => void;
}

interface ApiKeyFormData {
  name: string;
  scopes: ApiKeyScope[];
  ledgerScope: string;
  expiresOn: string;
}

const defaultValues: ApiKeyFormData = {
  name: "",
  scopes: ["ledger.read"],
  ledgerScope: "",
  expiresOn: "",
};

const scopeDescriptionKeys: Record<
  ApiKeyScope,
  | "userSettings.apiKeyReadScopeDescription"
  | "userSettings.apiKeyWriteScopeDescription"
  | "userSettings.apiKeyAdminScopeDescription"
> = {
  "ledger.read": "userSettings.apiKeyReadScopeDescription",
  "ledger.write": "userSettings.apiKeyWriteScopeDescription",
  "ledger.admin": "userSettings.apiKeyAdminScopeDescription",
};

function ApiKeyScopesField({
  value,
  onChange,
  onBlur,
  name,
  ref,
}: {
  value: ApiKeyScope[];
  onChange: (scopes: ApiKeyScope[]) => void;
  onBlur: () => void;
  name: string;
  ref: Ref<HTMLButtonElement>;
}) {
  const { t } = useTranslations();
  const { error, formDescriptionId, formMessageId } = useFormField();
  const describedBy = error
    ? `${formDescriptionId} ${formMessageId}`
    : formDescriptionId;

  return (
    <fieldset className="space-y-3" aria-describedby={describedBy}>
      <legend className="text-sm font-medium">
        {t("userSettings.apiKeyScopes")}
      </legend>
      <FormDescription>
        {t("userSettings.apiKeyScopesDescription")}
      </FormDescription>
      {API_KEY_SCOPES.map((scope, index) => (
        <div key={scope} className="flex items-start gap-3">
          <Checkbox
            id={`scope-${scope}`}
            name={name}
            ref={index === 0 ? ref : undefined}
            checked={value.includes(scope)}
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy}
            onBlur={index === 0 ? onBlur : undefined}
            onCheckedChange={(checked) =>
              onChange(
                checked === true
                  ? [...value, scope]
                  : value.filter((candidate) => candidate !== scope),
              )
            }
          />
          <div className="grid gap-1">
            <Label htmlFor={`scope-${scope}`} className="font-mono">
              {scope}
            </Label>
            <p className="text-xs text-muted-foreground">
              {t(scopeDescriptionKeys[scope])}
            </p>
          </div>
        </div>
      ))}
      <FormMessage role="alert" />
    </fieldset>
  );
}

export function ApiKeyCreateDialog({
  children,
  onCreated,
}: ApiKeyCreateDialogProps) {
  const { t } = useTranslations();
  const formatError = useErrorMessage();
  const [open, setOpen] = useState(false);
  const createButton = useRef<HTMLButtonElement>(null);
  const [plaintext, setPlaintext] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [createError, setCreateError] = useState<{
    message: string;
    premiumRequired: boolean;
  } | null>(null);
  const [createApiKey, { reset }] = useMutation(CreateApiKeyDocument, {
    fetchPolicy: "no-cache",
  });

  const formSchema = useMemo(
    () =>
      z.object({
        name: z
          .string()
          .trim()
          .min(1, t("userSettings.apiKeyNameRequired"))
          .max(100, t("userSettings.apiKeyNameTooLong")),
        scopes: z
          .array(z.enum(API_KEY_SCOPES))
          .min(1, t("userSettings.apiKeyScopeRequired")),
        ledgerScope: z
          .string()
          .trim()
          .refine(
            (value) => !value || isValidLedgerScope(value),
            t("userSettings.apiKeyLedgerScopeInvalid"),
          ),
        expiresOn: z
          .string()
          .refine(
            (value) =>
              !value ||
              new Date(`${value}T23:59:59.999Z`).getTime() > Date.now(),
            t("userSettings.apiKeyExpirationFuture"),
          ),
      }),
    [t],
  );

  const form = useForm<ApiKeyFormData>({
    resolver: zodResolver(formSchema),
    defaultValues,
  });

  const resetDialog = () => {
    form.reset(defaultValues);
    setPlaintext(null);
    setCopied(false);
    setCreateError(null);
    reset();
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) resetDialog();
    setOpen(nextOpen);
  };

  const handleCreate = async (data: ApiKeyFormData) => {
    try {
      const result = await createApiKey({
        variables: {
          input: {
            name: data.name,
            scopes: data.scopes,
            ledgerScope: data.ledgerScope || undefined,
            expiresAt: expirationDateToIso(data.expiresOn),
          },
        },
        refetchQueries: [ApiKeysDocument],
      });
      const created = result.data?.createApiKey;
      if (created) onCreated?.(created.key);
      const secret = created?.plaintext;
      if (!secret) throw new Error(t("userSettings.apiKeySecretMissing"));
      setPlaintext(secret);
      return true;
    } catch (error) {
      if (isDraftSessionError(error)) return false;
      setCreateError({
        message: formatError(error),
        premiumRequired:
          getErrorMessageKey(error) === "common.errors.premiumRequired",
      });
      return false;
    }
  };
  const { submit, pending } = usePendingSubmit(
    form,
    handleCreate,
    undefined,
    () => setCreateError(null),
  );

  // Cancel, Close, Escape and an outside click ask before discarding a typed
  // key name or chosen options (w2/134); an untouched form closes at once.
  // Once the key is created the form is spent, and the secret's own view
  // closes directly. Until then Back waits too, or the secret would be made
  // and never shown. Read during render: react-hook-form tracks only what a
  // render reads.
  const formDirty = form.formState.isDirty;
  const { requestLeave, confirmation } = useDiscardDraftGuard(
    !plaintext && formDirty,
    { writing: pending },
  );
  const dismiss = () => handleOpenChange(false);

  useEffect(() => {
    // Without scrolling: the message above the fields has just been shown.
    if (createError && !pending)
      createButton.current?.focus({ preventScroll: true });
  }, [createError, pending]);

  const handleCopy = async () => {
    if (!plaintext) return;
    try {
      await navigator.clipboard.writeText(plaintext);
      setCopied(true);
      toast.success(t("common.copied"));
    } catch (error) {
      toast.error(formatError(error));
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) =>
        next ? handleOpenChange(true) : requestLeave(dismiss)
      }
    >
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent className="sm:max-w-xl" busy={pending}>
        {plaintext ? (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <KeyRound className="h-5 w-5" />
                {t("userSettings.apiKeyCreated")}
              </DialogTitle>
              <DialogDescription>
                {t("userSettings.apiKeyCreatedDescription")}
              </DialogDescription>
            </DialogHeader>
            <Alert>
              <AlertCircle className="h-4 w-4" />
              <AlertTitle>{t("userSettings.apiKeyCopyNow")}</AlertTitle>
              <AlertDescription>
                {t("userSettings.apiKeySecretWarning")}
              </AlertDescription>
            </Alert>
            <div className="space-y-2">
              <Label htmlFor="new-personal-access-token">
                {t("userSettings.personalAccessToken")}
              </Label>
              <div className="flex gap-2">
                <Input
                  id="new-personal-access-token"
                  value={plaintext}
                  readOnly
                  className="font-mono"
                  onFocus={(event) => event.currentTarget.select()}
                />
                <Button type="button" variant="outline" onClick={handleCopy}>
                  {copied ? (
                    <Check className="h-4 w-4 mr-2" />
                  ) : (
                    <Copy className="h-4 w-4 mr-2" />
                  )}
                  {copied ? t("common.copied") : t("common.copy")}
                </Button>
              </div>
            </div>
            <DialogFooter>
              <Button type="button" onClick={() => handleOpenChange(false)}>
                {t("userSettings.apiKeyDone")}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <Form {...form}>
            <form onSubmit={submit} className="space-y-5">
              <DialogHeader>
                <DialogTitle>
                  {t("userSettings.createPersonalAccessToken")}
                </DialogTitle>
                <DialogDescription>
                  {t("userSettings.createPersonalAccessTokenDescription")}
                </DialogDescription>
              </DialogHeader>

              {createError && (
                <Alert variant="destructive">
                  <AlertCircle className="h-4 w-4" />
                  <AlertTitle>
                    {t("userSettings.apiKeyCreateFailed")}
                  </AlertTitle>
                  <AlertDescription>
                    <p>{createError.message}</p>
                    {createError.premiumRequired && <ApiKeyUpgradeLink />}
                  </AlertDescription>
                </Alert>
              )}

              <FormField
                control={form.control}
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t("userSettings.apiKeyName")}</FormLabel>
                    <FormControl>
                      <Input
                        placeholder={t("userSettings.apiKeyNamePlaceholder")}
                        maxLength={100}
                        autoFocus
                        {...field}
                        readOnly={pending}
                      />
                    </FormControl>
                    <FormDescription>
                      {t("userSettings.apiKeyNameDescription")}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <fieldset disabled={pending} className="min-w-0 space-y-5">
                <FormField
                  control={form.control}
                  name="scopes"
                  render={({ field }) => (
                    <FormItem>
                      <ApiKeyScopesField
                        value={field.value}
                        onChange={field.onChange}
                        onBlur={field.onBlur}
                        name={field.name}
                        ref={field.ref}
                      />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="ledgerScope"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>
                        {t("userSettings.apiKeyLedgerScope")}
                      </FormLabel>
                      <FormControl>
                        <Input
                          placeholder={t(
                            "userSettings.apiKeyLedgerScopePlaceholder",
                          )}
                          autoCapitalize="none"
                          autoCorrect="off"
                          {...field}
                        />
                      </FormControl>
                      <FormDescription>
                        {t("userSettings.apiKeyLedgerScopeDescription")}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="expiresOn"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>
                        {t("userSettings.apiKeyExpiration")}
                      </FormLabel>
                      <FormControl>
                        <Input
                          type="date"
                          min={new Date().toISOString().slice(0, 10)}
                          {...field}
                        />
                      </FormControl>
                      <FormDescription>
                        {t("userSettings.apiKeyExpirationDescription")}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </fieldset>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => requestLeave(dismiss)}
                  disabled={pending}
                >
                  {t("common.cancel")}
                </Button>
                <Button ref={createButton} type="submit" disabled={pending}>
                  {pending ? (
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  ) : null}
                  {pending
                    ? t("userSettings.apiKeyCreating")
                    : t("userSettings.apiKeyCreate")}
                </Button>
              </DialogFooter>
            </form>
          </Form>
        )}
        {confirmation}
      </DialogContent>
    </Dialog>
  );
}
