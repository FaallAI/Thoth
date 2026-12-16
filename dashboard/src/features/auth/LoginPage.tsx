import { ArrowRight } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router";

import { authClient, AuthRequestError, type AuthClient } from "@/api/auth";
import { LoadError, Skeleton } from "@/components/Feedback";
import { Note } from "@/components/Note";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { MessageKey } from "@/lib/i18n";
import { useLocale } from "@/lib/locale";

import { AuthCard } from "./AuthCard";
import { sameSite } from "./VerifyPage";

/** Every /login?error= code has fixed copy (spec 2026-10-19, section 2); others read as a failed sign-in. */
const ERRORS = new Set(["unverified_email", "not_allowed", "provider_error", "not_configured", "too_many_codes", "too_soon", "code_not_sent", "unavailable", "bad_credentials", "cross_site_request"]);
const LABELS: Record<string, MessageKey> = { google: "signin.google", github: "signin.github" };
/** The env username and password: a form, not a provider link (operator 2026-11-25). */
const PASSWORD = "password";

function errorKey(code: string): MessageKey {
  return `signin.error.${ERRORS.has(code) ? code : "provider_error"}` as MessageKey;
}

function PasswordForm({ client, next, onSignedIn }: { client: Pick<AuthClient, "password">; next: string; onSignedIn: (target: string) => void }) {
  const { t } = useLocale();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onSignedIn(sameSite(await client.password(username, password, next)));
    } catch (failure) {
      setError(failure instanceof AuthRequestError && failure.code ? failure.code : "unavailable");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={(event) => void submit(event)}>
      {error && <Note tone="error" role="alert">{t(errorKey(error))}</Note>}
      <Field label={t("signin.username")}>
        <Input autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} required />
      </Field>
      <Field label={t("signin.password")}>
        <Input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required />
      </Field>
      <Button type="submit" size="lg" loading={busy}>{t("signin.submit")}<ArrowRight aria-hidden="true" /></Button>
    </form>
  );
}

export function LoginPage({
  client = authClient,
  onSignedIn = (target: string) => window.location.assign(target),
}: {
  client?: Pick<AuthClient, "providers"> & Partial<Pick<AuthClient, "password">>;
  onSignedIn?: (target: string) => void;
}) {
  const { t } = useLocale();
  const [params] = useSearchParams();
  const next = params.get("next") ?? "/workflows";
  const error = params.get("error");
  const [providers, setProviders] = useState<string[] | "failed" | null>(null);
  const load = useCallback(() => void client.providers().then(setProviders, () => setProviders("failed")), [client]);
  useEffect(load, [load]);
  const offered = providers === "failed" ? [] : providers ?? [];
  const links = offered.filter((provider) => provider !== PASSWORD);
  const password = client.password && offered.includes(PASSWORD) ? { password: client.password } : null;
  return (
    <AuthCard title={t("signin.title")} text={t("signin.about")}>
      {error && <Note tone="error" role="alert">{t(errorKey(error))}</Note>}
      {providers === null ? (
        <Skeleton rows={2} height={36} />
      ) : providers === "failed" ? (
        <LoadError message={t("signin.error.unavailable")} onRetry={() => { setProviders(null); load(); }} />
      ) : providers.length === 0 ? (
        <Note>{t("signin.error.not_configured")}</Note>
      ) : (
        <>
          {password && <PasswordForm client={password} next={next} onSignedIn={onSignedIn} />}
          {password && links.length > 0 && (
            <div className="flex items-center gap-3 text-xs text-muted-ink before:h-px before:flex-1 before:bg-hairline after:h-px after:flex-1 after:bg-hairline"><span>{t("signin.or")}</span></div>
          )}
          {links.length > 0 && (
            <div className="flex flex-col gap-2">
              {links.map((provider) => (
                <a key={provider} className={buttonVariants({ variant: "outline", size: "lg" })} href={`/auth/login/${provider}?next=${encodeURIComponent(next)}`}>
                  {LABELS[provider] ? t(LABELS[provider]) : provider}
                </a>
              ))}
              <p className="mt-1 text-center text-xs text-muted-ink">{t("signin.note")}</p>
            </div>
          )}
        </>
      )}
    </AuthCard>
  );
}
