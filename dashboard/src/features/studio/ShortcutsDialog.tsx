// The keyboard shortcut list (spec 2026-11-08 §5.1), opened with ? or Ctrl+/ and from the workspace menu.
// It reads SHORTCUTS, the same list the right-click menus show their keys from.
import { useState } from "react";
import { Search } from "lucide-react";

import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useLocale } from "@/lib/locale";
import { SHORTCUTS, type ShortcutGroup } from "./studio_keys";

const GROUPS: readonly ShortcutGroup[] = ["editing", "playback", "view", "studio"];

const plain = (text: string) => text.toLowerCase().replace(/\s+/g, "");

function Shortcuts() {
  const { t } = useLocale();
  const [query, setQuery] = useState("");
  const wanted = plain(query);
  const groups = GROUPS.map((group) => ({
    group,
    entries: SHORTCUTS.filter(
      (entry) => entry.group === group && plain(`${t(`studio.shortcuts.action.${entry.action}`)}|${entry.keys}`).includes(wanted),
    ),
  })).filter(({ entries }) => entries.length > 0);

  return (
    <>
      <div className="px-4">
        <InputGroup>
          <InputGroupAddon><Search aria-hidden="true" /></InputGroupAddon>
          <InputGroupInput
            type="search"
            aria-label={t("studio.shortcuts.search")}
            placeholder={t("studio.shortcuts.search")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </InputGroup>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-4 pb-6">
        <p role="status" className="text-muted-ink [overflow-wrap:anywhere] empty:hidden">
          {groups.length === 0 ? t("studio.shortcuts.none", { query: query.trim() }) : null}
        </p>
        {groups.map(({ group, entries }) => (
          <table key={group} aria-label={t(`studio.shortcuts.group.${group}`)} className="w-full">
            <caption className="pb-1.5 text-left text-xs font-medium text-muted-ink">{t(`studio.shortcuts.group.${group}`)}</caption>
            <tbody>
              {entries.map((entry) => (
                <tr key={entry.action} className="border-t border-hairline">
                  <th scope="row" className="py-2 pr-4 text-left font-normal text-ink">{t(`studio.shortcuts.action.${entry.action}`)}</th>
                  <td className="py-2 text-right whitespace-nowrap">
                    <KbdGroup>
                      {entry.keys.split(" / ").map((keys) => <Kbd key={keys}>{keys}</Kbd>)}
                    </KbdGroup>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ))}
      </div>
    </>
  );
}

export function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useLocale();
  if (!open) return null;
  return (
    <Sheet open onOpenChange={(next) => !next && onClose()}>
      <SheetContent className="data-[side=right]:w-full">
        <SheetHeader className="pb-0"><SheetTitle>{t("studio.shortcuts.title")}</SheetTitle></SheetHeader>
        <Shortcuts />
      </SheetContent>
    </Sheet>
  );
}
