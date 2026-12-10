import { CultButton, CultTable } from "@/components/ui/cult-controls";
import { useEffect, useState, type KeyboardEvent } from "react";
import { CircleAlert, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PlatformIcon } from "@/components/PlatformIcon";
import { AccountRow, type Notify } from "@/components/accounts/AccountRow";
import {
  errorKey,
  platformLabel,
  type AccessMode,
  type BrowserEngine,
  type PlatformAccounts,
  type SourceAccount,
  type SourceAccountsClient,
  type SourceProxy,
} from "@/api/source-accounts";
import { useLocale } from "@/lib/locale";

const MODES: AccessMode[] = ["anonymous", "fallback", "always"];
// Spec 2026-10-13, 3.4: Camoufox is switched to only after the fingerprint comparison.
const ENGINES: BrowserEngine[] = ["patchright", "camoufox"];
// The server refuses Camoufox elsewhere (engine_unsupported): only Instagram's reels run it.
const CAMOUFOX_PLATFORMS = ["instagram"];
const MAX_BUDGET = 100_000;

type Policy = { mode: AccessMode; min_spacing_seconds: number; daily_budget: number; engine: BrowserEngine };

/** A whole number typed into the card, committed on blur or Enter when it is in range. */
function useNumberField(saved: number, max: number, commit: (value: number) => void) {
  const [text, setText] = useState(String(saved));
  useEffect(() => setText(String(saved)), [saved]);
  const parsed = Number(text);
  const valid = text !== "" && Number.isInteger(parsed) && parsed >= 0 && parsed <= max;
  const done = () => { if (valid && parsed !== saved) commit(parsed); };
  return {
    value: text,
    "aria-invalid": !valid,
    onChange: (event: { target: { value: string } }) => setText(event.target.value.trim()),
    onBlur: done,
    onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => { if (event.key === "Enter") done(); },
  };
}

/** How the platform uses accounts, in plain words; engine and budget wait behind "More". */
function AccessSettings({ group, available, onSave }: {
  group: PlatformAccounts;
  available: boolean;
  onSave: (policy: Policy) => Promise<void>;
}) {
  const { t } = useLocale();
  const [more, setMore] = useState(false);
  const save = (change: Partial<Policy>) => void onSave({ mode: group.mode,
    min_spacing_seconds: group.min_spacing_seconds, daily_budget: group.daily_budget, engine: group.engine, ...change });
  const spacing = useNumberField(group.min_spacing_seconds, 86_400, (value) => save({ min_spacing_seconds: value }));
  const budget = useNumberField(group.daily_budget, MAX_BUDGET, (value) => save({ daily_budget: value }));
  const id = (field: string) => `sa-${field}-${group.platform}`;
  // Arrow keys move the choice like a native radio group; only the checked radio is tabbable.
  const stepper = <T extends string>(options: T[], current: T, pick: (id: T) => void) =>
    (event: KeyboardEvent<HTMLDivElement>) => {
      const delta = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
      if (!delta || !available) return;
      event.preventDefault();
      const index = (options.indexOf(current) + delta + options.length) % options.length;
      event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')[index]?.focus();
      pick(options[index]);
    };
  const radios = <T extends string>(options: T[], current: T, pick: (id: T) => void, label: (id: T) => string) =>
    options.map((option) => <CultButton key={option} type="button" role="radio" aria-checked={current === option}
      tabIndex={current === option ? 0 : -1}
      disabled={!available} onClick={() => option !== current && pick(option)}>
      {label(option)}</CultButton>);
  const pickMode = (mode: AccessMode) => save({ mode });
  const pickEngine = (engine: BrowserEngine) => save({ engine });
  return <div className="sa-access-grid">
    <div>
      <p className="sa-field-label" id={id("mode")}>{t("sa.mode")}</p>
      <div className="sa-segmented" role="radiogroup" aria-labelledby={id("mode")}
        onKeyDown={stepper(MODES, group.mode, pickMode)}>
        {radios(MODES, group.mode, pickMode, (mode) => t(`sa.mode.${mode}`))}
      </div>
    </div>
    <div>
      <label className="sa-field-label" htmlFor={id("spacing")}>{t("sa.spacing")}</label>
      <div className="sa-spacing">
        <Input id={id("spacing")} inputMode="numeric" disabled={!available} {...spacing} />
        <span>{t("sa.seconds")}</span>
      </div>
      <CultButton type="button" className="sa-link" aria-expanded={more} onClick={() => setMore(!more)}>{t("sa.more")}</CultButton>
    </div>
    {more && <>
      <p className="sa-mode-hints">{MODES.map((mode) => `${t(`sa.mode.${mode}`)}: ${t(`sa.modeHint.${mode}`)}`).join("   ·   ")}</p>
      {CAMOUFOX_PLATFORMS.includes(group.platform) && <div>
        <p className="sa-field-label" id={id("engine")}>{t("sa.engine")}</p>
        <div className="sa-segmented" role="radiogroup" aria-labelledby={id("engine")}
          onKeyDown={stepper(ENGINES, group.engine, pickEngine)}>
          {radios(ENGINES, group.engine, pickEngine, (engine) => engine)}
        </div>
        <p className="sa-mode-hints">{ENGINES.map((engine) => `${engine}: ${t(`sa.engineHint.${engine}`)}`).join("   ·   ")}</p>
      </div>}
      <div>
        <label className="sa-field-label" htmlFor={id("budget")}>{t("sa.budget")}</label>
        <div className="sa-spacing">
          <Input id={id("budget")} inputMode="numeric" disabled={!available} {...budget} />
          <span>{t("sa.leases")}</span>
        </div>
        <p className="sa-field-hint">{t("sa.budgetHint")}</p>
      </div>
    </>}
  </div>;
}

/** One platform: its access settings, its accounts and adding one more (spec 2026-11-30, layout B). */
export function PlatformCard({ group, proxies, available, now, client, onChanged, notify, onAdd, onReimport, onEdit, onImportProxies }: {
  group: PlatformAccounts;
  proxies: SourceProxy[];
  available: boolean;
  now: number;
  client: SourceAccountsClient;
  onChanged: () => void;
  notify: Notify;
  onAdd: () => void;
  onReimport: (account: SourceAccount) => void;
  onEdit: (account: SourceAccount) => void;
  onImportProxies: () => void;
}) {
  const { t, plural } = useLocale();
  const name = platformLabel(group.platform);
  // A cooldown that has run out is leasable again, as the store treats it.
  const usable = group.accounts.some((entry) => entry.status === "healthy"
    || (entry.status === "cooldown" && entry.cooldown_until !== null && Date.parse(entry.cooldown_until) <= now));

  async function savePolicy(policy: Policy) {
    try {
      await client.setPolicy(group.platform, policy);
      onChanged();
    } catch (failure) {
      notify("error", t(errorKey(failure)));
    }
  }

  return <section className="sa-card sa-platform" aria-label={name}>
    <header>
      <h2><PlatformIcon platform={group.platform} className="size-5" />{name}</h2>
      <span>{plural("sa.accountCount", group.accounts.length)}</span>
    </header>
    <AccessSettings group={group} available={available} onSave={savePolicy} />
    {available && group.mode !== "anonymous" && !usable && <p role="status" className="sa-banner sa-banner--warning">
      <CircleAlert aria-hidden="true" />{t("sa.noHealthy", { platform: name })}</p>}
    {group.accounts.length === 0 && <p className="sa-empty-line"><strong>{t("sa.empty", { platform: name })}</strong> {t("sa.emptyHint")}</p>}
    {group.accounts.length > 0 && <div className="overflow-x-auto"><CultTable className="sa-rotation-table w-full border-collapse text-left text-sm">
      <thead><tr className="border-b border-hairline text-[13px] text-muted-ink">
        <th className="py-3 pl-3 font-medium">{t("sa.col.label")}</th>
        <th className="py-3 font-medium">{t("sa.col.health")}</th>
        <th className="py-3 font-medium">{t("sa.col.cooldown")}</th>
        <th className="py-3 font-medium">{t("sa.col.proxy")}</th>
        <th className="py-3 font-medium max-md:hidden">{t("sa.col.leases")}</th>
        <th className="py-3 font-medium max-md:hidden">{t("sa.col.outcome")}</th>
        <th className="py-3 font-medium max-xl:hidden">{t("sa.col.cookies")}</th>
        <th className="py-3 pr-3 font-medium">{t("sa.col.actions")}</th>
      </tr></thead>
      <tbody>{group.accounts.map((account) => <AccountRow key={account.id} account={account} proxies={proxies}
        budget={group.daily_budget} now={now} client={client} onChanged={onChanged} notify={notify}
        onReimport={() => onReimport(account)} onEdit={() => onEdit(account)} onImportProxies={onImportProxies} />)}</tbody>
    </CultTable></div>}
    <Button variant="secondary" disabled={!available} onClick={onAdd}>
      <Plus aria-hidden="true" />{t("sa.addFor", { platform: name })}</Button>
  </section>;
}
