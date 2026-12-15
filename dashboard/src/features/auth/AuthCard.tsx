import type { ReactNode } from "react";
import { Feather } from "lucide-react";

import { Card, CardContent } from "@/components/ui/card";

/** The one card a person sees before they are signed in. */
export function AuthCard({ title, text, children }: { title: string; text?: string; children: ReactNode }) {
  return (
    <main className="grid min-h-dvh place-items-center bg-bg p-4 text-ink">
      <Card className="w-full max-w-sm [--card-spacing:--spacing(6)]">
        <CardContent className="flex flex-col gap-5">
          <header className="flex flex-col items-center gap-1.5 text-center">
            <span className="mb-2 flex size-10 items-center justify-center rounded-lg bg-copper text-primary-foreground" role="img" aria-label="Thoth"><Feather aria-hidden="true" className="size-5" /></span>
            <h1 className="text-xl font-semibold">{title}</h1>
            {text && <p className="text-muted-ink">{text}</p>}
          </header>
          {children}
        </CardContent>
      </Card>
    </main>
  );
}
