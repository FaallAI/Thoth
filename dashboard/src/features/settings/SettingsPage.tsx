// Settings (DESIGN §8.10, restyle R4): language, desktop notifications and developer tokens.
import { Check } from "lucide-react";
import { useState } from "react";

import type { Me } from "@/api/auth";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { LOCALES } from "@/lib/i18n";
import { useLocale } from "@/lib/locale";
import { askPermission } from "@/lib/notifications";

import { SettingsGroup, SettingsRow } from "./SettingsGroup";
import { TokensPage } from "./TokensPage";

type Permission = NotificationPermission | "unsupported";

function currentPermission(): Permission {
  return typeof window !== "undefined" && "Notification" in window ? Notification.permission : "unsupported";
}

export function SettingsPage({ me, tokens }: { me: Me; tokens?: Parameters<typeof TokensPage>[0]["client"] }) {
  const { locale, setLocale, t } = useLocale();
  const [permission, setPermission] = useState<Permission>(currentPermission);

  return (
    <div className="flex flex-col gap-4">
      {me.email && (
        <SettingsGroup title={t("settings.account")}>
          <SettingsRow title={t("settings.email")} hint={t("settings.emailHint")}>
            <p className="min-w-0 text-sm text-ink [overflow-wrap:anywhere]">{me.email}</p>
          </SettingsRow>
        </SettingsGroup>
      )}
      <SettingsGroup title={t("settings.preferences")}>
          <SettingsRow title={t("settings.language")} hint={t("settings.languageHint")}>
            <Segmented
              aria-label={t("settings.language")}
              value={locale}
              onValueChange={(next) => void setLocale(next)}
              items={LOCALES.map((option) => ({ value: option, label: t(`language.${option}`) }))}
            />
          </SettingsRow>
          <SettingsRow title={t("settings.notifications")} hint={t("settings.notificationsHint")}>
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
          </SettingsRow>
      </SettingsGroup>
      <TokensPage client={tokens} />
    </div>
  );
}
