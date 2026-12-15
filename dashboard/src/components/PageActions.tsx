import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** Page-owned actions share the row of the page title and remain inline in isolated views. */
export function PageActions({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setTarget(document.getElementById("dashboard-page-actions"));
  }, []);
  return target ? createPortal(children, target) : <div className="flex flex-wrap items-center justify-end gap-2">{children}</div>;
}
