import type { ReactNode } from "react";

/** Filters on the left, search on the right. On a phone each takes its own line. */
export function FilterBar({ children, search }: { children: ReactNode; search: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 max-md:*:data-[slot=segmented]:w-full max-md:[&_[role=radio]]:grow max-md:[&_[role=radio]]:px-1">
      {children}
      <div className="w-full md:ml-auto md:w-auto md:max-w-72 md:min-w-32 md:flex-1">{search}</div>
    </div>
  );
}
