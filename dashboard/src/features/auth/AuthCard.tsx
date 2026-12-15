import type { ReactNode } from "react";
import { Feather } from "lucide-react";

/** The one card a person sees before they are signed in, under the product's name. */
export function AuthCard({ title, text, children }: { title: string; text?: string; children: ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-col bg-well p-5 text-sm text-ink sm:p-8">
      <p className="flex items-center gap-2.5 text-base font-semibold">
        <span aria-hidden="true" className="grid size-8 place-items-center rounded-lg bg-copper text-primary-foreground"><Feather className="size-4" /></span>
        Thoth
      </p>
      <div className="grid flex-1 place-items-center py-8">
        <div className="flex w-full max-w-[416px] flex-col gap-6 rounded-xl border border-hairline bg-surface p-6 shadow-xs sm:p-9">
          <header>
            <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
            {text && <p className="mt-1 text-muted-ink">{text}</p>}
          </header>
          {children}
        </div>
      </div>
    </main>
  );
}
