import { PlainInput } from "@/components/ui/plain";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";

import { authClient, AuthRequestError, type AuthClient } from "@/api/auth";
import { Note } from "@/components/Note";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { MessageKey } from "@/lib/i18n";
import { useLocale } from "@/lib/locale";

import { AuthCard } from "./AuthCard";

/** The server's code for a refused code or resend, and the copy each one reads as. */
const CODE_ERRORS: Record<string, MessageKey> = {
  wrong_code: "signin.error.wrong_code",
  expired: "signin.error.expired",
  too_many_attempts: "signin.error.too_many_attempts",
  resend_too_soon: "signin.error.resend_too_soon",
  daily_limit: "signin.error.too_many_codes",
  code_not_sent: "signin.error.code_not_sent",
  cross_site_request: "signin.error.cross_site_request",
  unavailable: "signin.error.unavailable",
};
const RESEND_SECONDS = 60;

/** The server already refuses foreign targets; the page checks again before it navigates. */
export function sameSite(target: string): string {
  try {
    const url = new URL(target, window.location.origin);
    return url.origin === window.location.origin ? url.pathname + url.search + url.hash : "/workflows";
  } catch {
    return "/workflows";
  }
}

export function VerifyPage({
  client = authClient,
  onSignedIn = (target: string) => window.location.assign(target),
}: {
  client?: Pick<AuthClient, "verify" | "resend">;
  onSignedIn?: (target: string) => void;
}) {
  const { t } = useLocale();
  const [params] = useSearchParams();
  const next = params.get("next") ?? "/workflows";
  const [code, setCode] = useState("");
  const [trust, setTrust] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(RESEND_SECONDS);

  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait((seconds) => seconds - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  const codeOf = (failure: unknown) => (failure instanceof AuthRequestError && failure.code ? failure.code : "unavailable");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onSignedIn(sameSite(await client.verify(code, trust, next)));
    } catch (failure) {
      setError(codeOf(failure));
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    setError(null);
    try {
      await client.resend();
      setWait(RESEND_SECONDS);
      setNotice(t("signin.sent"));
    } catch (failure) {
      setError(codeOf(failure));
    }
  }

  const dead = error === "expired" || error === "too_many_attempts";
  return (
    <AuthCard title={t("signin.verifyTitle")} text={t("signin.verifyBody")}>
      <form className="flex flex-col gap-4" onSubmit={(event) => void submit(event)}>
        <Field label={t("signin.code")}><Input
          className="h-11 text-center font-mono text-xl tracking-[.3em] md:text-xl"
          autoFocus
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          value={code}
          onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
          aria-invalid={error === "wrong_code"}
          aria-describedby={error ? "sign-in-error" : undefined}
        /></Field>
        <label className="flex items-center gap-2 text-sm">
          <PlainInput type="checkbox" className="size-4 accent-copper" checked={trust} onChange={(event) => setTrust(event.target.checked)} />
          {t("signin.trust")}
        </label>
        {error && <div id="sign-in-error"><Note tone="error" role="alert">{t(CODE_ERRORS[error] ?? CODE_ERRORS.unavailable)}</Note></div>}
        {notice && !error && <Note tone="ok" role="status">{notice}</Note>}
        {!dead && (
          <Button type="submit" size="lg" loading={busy} disabled={busy || code.length !== 6}>{t("signin.continue")}</Button>
        )}
        <Button type="button" variant="outline" size="lg" disabled={wait > 0 || dead} onClick={() => void resend()}>
          {wait > 0 && !dead ? t("signin.resendIn", { seconds: wait }) : t("signin.resend")}
        </Button>
        <Link className="text-center text-sm text-muted-ink underline hover:text-ink" to={`/login?next=${encodeURIComponent(next)}`}>
          {t("signin.back")}
        </Link>
      </form>
    </AuthCard>
  );
}
