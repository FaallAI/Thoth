// Settings (DESIGN §8.10, restyle R4): language, desktop notifications and developer tokens.
import { Check } from "lucide-react";
import { useState, type ReactNode } from "react";

import type { Me } from "@/api/auth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Segmented } from "@/components/ui/segmented";
import { LOCALES } from "@/lib/i18n";
import { useLocale } from "@/lib/locale";
import { askPermission } from "@/lib/notifications";

import { TokensPage } from "./TokensPage";

type Permission = NotificationPermission | "unsupported";

function currentPermission(): Permission {
  return typeof window !== "undefined" && "Notification" in window ? Notification.permission : "unsupported";
}

/** One preference: what it is on the left, its control on the right, stacked on a phone. */
function Preference({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <div className="flex flex-col items-start justify-between gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:gap-6">
      <div>
        <p className="text-sm font-medium text-ink">{title}</p>
        <p className="text-sm text-muted-ink">{hint}</p>
      </div>
      {children}
    </div>
  );
}

export function SettingsPage({ me, tokens }: { me: Me; tokens?: Parameters<typeof TokensPage>[0]["client"] }) {
  const { locale, setLocale, t } = useLocale();
  const [permission, setPermission] = useState<Permission>(currentPermission);

  return (
    <div className="flex flex-col gap-4">
      {me.email && <p className="text-sm text-muted-ink [overflow-wrap:anywhere]">{me.email}</p>}
      <Card>
        <CardHeader><CardTitle>{t("settings.preferences")}</CardTitle></CardHeader>
        <CardContent className="divide-y divide-hairline">
          <Preference title={t("settings.language")} hint={t("settings.languageHint")}>
            <Segmented
              aria-label={t("settings.language")}
              value={locale}
              onValueChange={(next) => void setLocale(next)}
              items={LOCALES.map((option) => ({ value: option, label: t(`language.${option}`) }))}
            />
          </Preference>
          <Preference title={t("settings.notifications")} hint={t("settings.notificationsHint")}>
            {permission === "granted" && (
              <span className="inline-flex items-center gap-1.5 text-sm text-ink">
                <Check aria-hidden="true" className="size-4 text-status-done" />
                {t("settings.allowed")}
              </span>
            )}
            {permission === "default" && (
              <Button variant="outline" onClick={() => void askPermission().then(() => setPermission(currentPermission()))}>
                {t("settings.allow")}
              </Button>
            )}
            {permission === "denied" && <p className="max-w-sm text-sm text-status-waiting">{t("settings.blocked")}</p>}
            {permission === "unsupported" && <p className="text-sm text-muted-ink">{t("settings.unsupported")}</p>}
          </Preference>
        </CardContent>
      </Card>
      <TokensPage client={tokens} />
    </div>
  );
}
