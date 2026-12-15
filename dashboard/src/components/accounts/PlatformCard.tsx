import { PlainButton } from "@/components/ui/plain";
import { useEffect, useState, type KeyboardEvent } from "react";
import { ChevronDown, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PlatformIcon } from "@/components/PlatformIcon";
import { AccountRow, type Notify } from "@/components/accounts/AccountRow";
import { IconTile } from "@/components/Panel";
import { Note } from "@/components/Note";
import { ROWS } from "@/components/accounts/table";
import { Table, TableBody, TableHead, TableHeader, TableRow } from "@/components/ui/table";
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
import { cn } from "@/lib/utils";

const MODES: AccessMode[] = ["anonymous", "fallback", "always"];
// Spec 2026-10-13, 3.4: Camoufox is switched to only after the fingerprint comparison.
const ENGINES: BrowserEngine[] = ["patchright", "camoufox"];
// The server refuses Camoufox elsewhere (engine_unsupported): only Instagram's reels run it.
const CAMOUFOX_PLATFORMS = ["instagram"];
const MAX_BUDGET = 100_000;
// The look of `Segmented`; these radios keep their own arrow keys, which step from the saved choice.
const GROUP = "flex w-fit max-w-full flex-wrap gap-0.5 rounded-lg bg-muted p-[3px]";
const CHOICE = "inline-flex min-h-[26px] items-center justify-center rounded-md border border-transparent px-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50 aria-checked:border-border aria-checked:bg-ink/10 aria-checked:text-foreground pointer-coarse:min-h-11 pointer-coarse:px-3";
const LABEL = "mb-1.5 block text-sm font-medium text-ink";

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
    options.map((option) => <PlainButton key={option} type="button" role="radio" aria-checked={current === option}
      className={CHOICE} tabIndex={current === option ? 0 : -1}
      disabled={!available} onClick={() => option !== current && pick(option)}>
      {label(option)}</PlainButton>);
  const pickMode = (mode: AccessMode) => save({ mode });
  const pickEngine = (engine: BrowserEngine) => save({ engine });
  const hints = <T extends string>(entries: [T, string][]) => <dl className="mt-2 flex flex-col gap-1 text-xs text-muted-ink">
    {entries.map(([name, text]) => <div key={name}><dt className="inline font-medium text-ink">{name}</dt><dd className="inline">: {text}</dd></div>)}
  </dl>;
  return <div className="flex flex-col gap-4">
    <div className="flex flex-wrap items-end gap-x-8 gap-y-4">
      <div className="min-w-0">
        <p className={LABEL} id={id("mode")}>{t("sa.mode")}</p>
        <div className={GROUP} role="radiogroup" aria-labelledby={id("mode")}
          onKeyDown={stepper(MODES, group.mode, pickMode)}>
          {radios(MODES, group.mode, pickMode, (mode) => t(`sa.mode.${mode}`))}
        </div>
      </div>
      <div>
        <label className={LABEL} htmlFor={id("spacing")}>{t("sa.spacing")}</label>
        <div className="flex items-center gap-2 text-sm text-muted-ink">
          <Input id={id("spacing")} inputMode="numeric" disabled={!available} className="w-24" {...spacing} />
          <span>{t("sa.seconds")}</span>
        </div>
      </div>
      <Button variant="ghost" className="-ml-2.5" aria-expanded={more} onClick={() => setMore(!more)}>{t("sa.more")}
        <ChevronDown aria-hidden="true" className={cn("transition-transform", more && "rotate-180")} /></Button>
    </div>
    {more && <div className="grid gap-5 rounded-lg border border-hairline p-4 sm:grid-cols-2 lg:grid-cols-3">
      <div>
        <p className={LABEL}>{t("sa.mode")}</p>
        {hints(MODES.map((mode) => [t(`sa.mode.${mode}`), t(`sa.modeHint.${mode}`)]))}
      </div>
      {CAMOUFOX_PLATFORMS.includes(group.platform) && <div>
        <p className={LABEL} id={id("engine")}>{t("sa.engine")}</p>
        <div className={GROUP} role="radiogroup" aria-labelledby={id("engine")}
          onKeyDown={stepper(ENGINES, group.engine, pickEngine)}>
          {radios(ENGINES, group.engine, pickEngine, (engine) => engine)}
        </div>
        {hints(ENGINES.map((engine) => [engine, t(`sa.engineHint.${engine}`)]))}
      </div>}
      <div>
        <label className={LABEL} htmlFor={id("budget")}>{t("sa.budget")}</label>
        <div className="flex items-center gap-2 text-sm text-muted-ink">
          <Input id={id("budget")} inputMode="numeric" disabled={!available} className="w-24" {...budget} />
          <span>{t("sa.leases")}</span>
        </div>
        <p className="mt-2 text-xs text-muted-ink">{t("sa.budgetHint")}</p>
      </div>
    </div>}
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

  const columns = ["label", "health", "cooldown", "proxy", "leases", "outcome", "cookies", "actions"] as const;
  return <section className="flex flex-col gap-5 rounded-lg border border-hairline bg-surface p-4 shadow-xs sm:p-5" aria-label={name}>
    <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <IconTile className="size-10 [&_svg]:size-5"><PlatformIcon platform={group.platform} /></IconTile>
      <div className="min-w-28 flex-1">
        <h2 className="text-base font-semibold text-ink">{name}</h2>
        <p className="text-sm text-muted-ink">{plural("sa.accountCount", group.accounts.length)}</p>
      </div>
      <Button variant="outline" disabled={!available} onClick={onAdd}>
        <Plus aria-hidden="true" />{t("sa.addFor", { platform: name })}</Button>
    </header>
    <AccessSettings group={group} available={available} onSave={savePolicy} />
    {available && group.mode !== "anonymous" && !usable && <Note tone="warning" role="status">{t("sa.noHealthy", { platform: name })}</Note>}
    {group.accounts.length === 0 && <p className="text-sm text-muted-ink"><strong className="font-medium text-ink">{t("sa.empty", { platform: name })}</strong> {t("sa.emptyHint")}</p>}
    {group.accounts.length > 0 && <div className="border-t border-dashed border-hairline pt-4"><Table className={ROWS.table} aria-label={name}>
      <TableHeader className={ROWS.head}>
        <TableRow>{columns.map((column) => <TableHead key={column}>{t(`sa.col.${column}`)}</TableHead>)}</TableRow>
      </TableHeader>
      <TableBody className={ROWS.body}>{group.accounts.map((account) => <AccountRow key={account.id} account={account} proxies={proxies}
        budget={group.daily_budget} now={now} client={client} onChanged={onChanged} notify={notify}
        onReimport={() => onReimport(account)} onEdit={() => onEdit(account)} onImportProxies={onImportProxies} />)}</TableBody>
    </Table></div>}
  </section>;
}
