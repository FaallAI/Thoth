// Developer tokens (DESIGN §8.10): a list, a create dialog that shows the secret once, and revoke.
import { FormDialog } from "@/components/FormDialog";
import { DialogClose, DialogFooter } from "@/components/ui/dialog";
import { KeyRound } from "lucide-react";
import { useEffect, useState, type SyntheticEvent } from "react";

import { authClient, AuthRequestError, type AuthClient, type CreatedToken, type TokenView } from "@/api/auth";
import { ConfirmDialog, EmptyState, LoadError, Skeleton } from "@/components/Feedback";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, NativeSelect } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { MessageKey } from "@/lib/i18n";
import { useLocale } from "@/lib/locale";

type TokensClient = Pick<AuthClient, "listTokens" | "createToken" | "revokeToken">;
const KNOWN = new Set(["token_limit", "user_required", "insufficient_scope"]);
/** On a phone each token is a small block: its name and Revoke on top, the facts below. */
const CELL = "max-md:p-0 max-md:whitespace-normal";

function message(failure: unknown): MessageKey {
  if (failure instanceof AuthRequestError) {
    if (failure.code && KNOWN.has(failure.code)) return `tokens.error.${failure.code}` as MessageKey;
    if (failure.status === 401 || failure.status === 403) return "tokens.error.insufficient_scope";
  }
  return "tokens.error.load";
}

export function TokensPage({ client = authClient }: { client?: TokensClient }) {
  const { t, day } = useLocale();
  const [tokens, setTokens] = useState<TokenView[] | null>(null);
  const [error, setError] = useState<MessageKey | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [scope, setScope] = useState<"read" | "write" | "admin">("write");
  const [days, setDays] = useState(90);
  const [created, setCreated] = useState<CreatedToken | null>(null);
  const [revoking, setRevoking] = useState<TokenView | null>(null);

  const accessBlocked = error === "tokens.error.user_required" || error === "tokens.error.insufficient_scope";
  const load = () => client.listTokens().then(
    (entries) => { setError(null); setTokens(entries); },
    (failure) => setError(message(failure)),
  );
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);

  async function create(event: SyntheticEvent) {
    event.preventDefault();
    setError(null);
    try {
      setCreated(await client.createToken({ name: name.trim(), scope, days }));
      setName("");
      await load();
    } catch (failure) {
      setError(message(failure));
    }
  }

  async function revoke(token: TokenView) {
    try {
      await client.revokeToken(token.token_id);
      await load();
    } catch (failure) {
      setError(message(failure));
    }
  }

  const close = (open: boolean) => {
    setCreating(open);
    if (!open) setCreated(null);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("page.tokens")}</CardTitle>
        <CardDescription>{t("settings.tokensHint")}</CardDescription>
        {tokens !== null && !accessBlocked && (
          <CardAction><Button variant="outline" onClick={() => setCreating(true)}>{t("tokens.create")}</Button></CardAction>
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {error && !creating && (error === "tokens.error.load" && tokens === null
          ? <LoadError message={t(error)} onRetry={() => { setError(null); void load(); }} />
          : <p role="alert" className={accessBlocked ? "text-sm text-muted-ink" : "text-sm text-status-failed"}>{t(error)}</p>)}
        {tokens === null && !error && <Skeleton rows={3} height={48} />}
        {tokens && tokens.length > 0 && !accessBlocked && (
          <Table aria-label={t("page.tokens")} className="max-md:block">
            <TableHeader className="max-md:sr-only">
              <TableRow>
                <TableHead>{t("tokens.col.name")}</TableHead>
                <TableHead>{t("tokens.col.access")}</TableHead>
                <TableHead>{t("tokens.col.lastUsed")}</TableHead>
                <TableHead>{t("tokens.col.expires")}</TableHead>
                <TableHead><span className="sr-only">{t("tokens.revoke")}</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="max-md:block">
              {tokens.map((token) => (
                <TableRow key={token.token_id} className="max-md:grid max-md:grid-cols-2 max-md:gap-x-3 max-md:gap-y-2 max-md:py-3">
                  <TableCell className={`${CELL} whitespace-normal`}>
                    <p className="font-medium text-ink [overflow-wrap:anywhere]">{token.name}</p>
                    <p className="font-mono text-xs text-muted-ink">{`${token.prefix}…`}</p>
                  </TableCell>
                  <TableCell className={`${CELL} max-md:col-span-2 max-md:row-start-2`}><span aria-hidden="true" className="block text-xs text-muted-ink md:hidden">{t("tokens.col.access")}</span>{t(`tokens.${token.scope}` as MessageKey)}</TableCell>
                  <TableCell className={CELL}><span aria-hidden="true" className="block text-xs text-muted-ink md:hidden">{t("tokens.col.lastUsed")}</span>{token.last_used_at ? day(token.last_used_at) : t("tokens.never")}</TableCell>
                  <TableCell className={CELL}><span aria-hidden="true" className="block text-xs text-muted-ink md:hidden">{t("tokens.col.expires")}</span>{day(token.expires_at)}</TableCell>
                  <TableCell className={`${CELL} text-right max-md:col-start-2 max-md:row-start-1`}>
                    <Button variant="ghost" aria-label={t("tokens.revokeLabel", { name: token.name })} className="text-status-failed" onClick={() => setRevoking(token)}>
                      {t("tokens.revoke")}
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {tokens?.length === 0 && !error && <EmptyState icon={<KeyRound aria-hidden="true" />}>{t("tokens.empty")}</EmptyState>}
      </CardContent>

      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(open) => !open && setRevoking(null)}
        title={t("tokens.revokeTitle", { name: revoking?.name ?? "" })}
        description={t("tokens.revokeBody", { prefix: revoking?.prefix ?? "" })}
        confirmLabel={t("tokens.revoke")}
        cancelLabel={t("tokens.keep")}
        danger
        onConfirm={() => revoking && void revoke(revoking)}
      />

      <FormDialog open={creating} onOpenChange={close} title={t(created ? "tokens.new" : "tokens.create")}>
        {created ? (
          <div className="flex flex-col gap-3" aria-live="polite">
            <div className="flex gap-2">
              <Input aria-label={t("tokens.new")} id="new-token" readOnly value={created.secret} onFocus={(event) => event.target.select()} className="font-mono" />
              <Button variant="outline" onClick={() => void navigator.clipboard?.writeText(created.secret)}>
                {t("tokens.copy")}
              </Button>
            </div>
            <p className="text-sm text-status-waiting">{t("tokens.once")}</p>
          </div>
        ) : (
          <form className="flex flex-col gap-4" onSubmit={(event) => void create(event)}>
            <Field label={t("tokens.name")}>
              <Input autoFocus value={name} maxLength={100} onChange={(event) => setName(event.target.value)} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("tokens.access")}>
                <NativeSelect value={scope} onChange={(event) => setScope(event.target.value as typeof scope)}>
                  <option value="read">{t("tokens.read")}</option>
                  <option value="write">{t("tokens.write")}</option>
                  <option value="admin">{t("tokens.admin")}</option>
                </NativeSelect>
              </Field>
              <Field label={t("tokens.expires")}>
                <NativeSelect value={days} onChange={(event) => setDays(Number(event.target.value))}>
                  {[30, 90, 180, 365].map((value) => (
                    <option key={value} value={value}>
                      {t("tokens.days", { days: value })}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            </div>
            {error && (
              <p role="alert" className="text-sm text-status-failed">
                {t(error)}
              </p>
            )}
            <DialogFooter>
              <DialogClose render={<Button variant="outline" />}>{t("common.cancel")}</DialogClose>
              <Button type="submit" disabled={!name.trim()}>
                {t("tokens.create")}
              </Button>
            </DialogFooter>
          </form>
        )}
      </FormDialog>
    </Card>
  );
}
