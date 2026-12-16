// The Timeline Inspector's parts: folding sections, and rows of one label and one or two fields.
import { ChevronDown, RotateCcw } from "lucide-react";
import { useEffect, useState, type ComponentProps, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { PlainInput, PlainSelect } from "@/components/ui/plain";
import { cn } from "@/lib/utils";
import { formatTimecode, parseTimecode } from "./timeline_domain";

const box =
  "flex h-7 min-w-0 cursor-text items-center gap-1 rounded-md border border-input bg-ink/5 px-2 text-xs text-muted-ink focus-within:outline-2 focus-within:outline-copper has-disabled:cursor-not-allowed has-disabled:opacity-50 max-lg:h-11 pointer-coarse:h-11";
const bare =
  "w-full flex-1 [appearance:textfield] rounded-none border-0 bg-transparent p-0 text-right text-xs text-ink tabular-nums outline-none disabled:cursor-not-allowed [&::-webkit-inner-spin-button]:appearance-none";

/** A titled group of rows that folds away; it starts open. */
export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details open aria-label={title} className="group/section border-b border-hairline">
      <summary className="flex h-9 cursor-pointer list-none items-center justify-between px-4 text-[13px] font-semibold text-ink transition-colors hover:bg-raised/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-copper max-lg:h-11 pointer-coarse:h-11 [&::-webkit-details-marker]:hidden">
        {title}
        <ChevronDown aria-hidden="true" className="size-4 -rotate-90 text-faint transition-transform group-open/section:rotate-0 motion-reduce:transition-none" />
      </summary>
      <div className="flex flex-col gap-1.5 px-4 pt-0.5 pb-3.5">{children}</div>
    </details>
  );
}

/** One label and its fields. A lone field takes both columns, so every edge lines up. */
export function Row({ label, htmlFor, reset, children }: {
  label: string;
  /** The field the label names, when there is only one. */
  htmlFor?: string;
  /** Puts the row back to its default; leave it out when there is nothing to undo. */
  reset?: { label: string; disabled: boolean; onClick: () => void };
  children: ReactNode;
}) {
  const text = "min-w-0 leading-4 break-words";
  return (
    <div className="grid grid-cols-[5rem_minmax(0,1fr)_minmax(0,1fr)] max-lg:grid-cols-[6.5rem_minmax(0,1fr)_minmax(0,1fr)] pointer-coarse:grid-cols-[6.5rem_minmax(0,1fr)_minmax(0,1fr)] items-center gap-1.5 text-xs text-muted-ink">
      <div className="flex min-w-0 items-center justify-between gap-0.5">
        {htmlFor ? <label htmlFor={htmlFor} className={text}>{label}</label> : <span className={text}>{label}</span>}
        {reset ? (
          <Button type="button" variant="ghost" size="icon-xs" className="shrink-0 text-muted-ink max-lg:size-11 pointer-coarse:size-11" aria-label={reset.label} title={reset.label} disabled={reset.disabled} onClick={reset.onClick}>
            <RotateCcw aria-hidden="true" />
          </Button>
        ) : null}
      </div>
      {children}
    </div>
  );
}

/** A text field with its short name before it and its unit after it. `label` is the full name. */
export function TextBox({ label, prefix, unit, className, ...input }: { label: string; prefix?: string; unit?: string } & Omit<ComponentProps<"input">, "prefix">) {
  return (
    <label className={cn(box, className)}>
      {prefix ? <span aria-hidden="true" className="shrink-0">{prefix}</span> : null}
      <PlainInput {...input} aria-label={label} className={bare} />
      {unit ? <span aria-hidden="true" className="shrink-0">{unit}</span> : null}
    </label>
  );
}

type Typed = { label: string; prefix?: string; unit?: string; disabled: boolean; className?: string };

/** Shows the stored value, takes a typed one on Enter or on leaving, and shows the stored one again. */
function useTyped(shown: string, onTyped: (text: string) => void) {
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const commit = () => {
    // Only what the person typed: the shown value is rounded, so reading it back could change the clip.
    if (text.trim() === shown) return;
    setText(shown);
    onTyped(text);
  };
  return {
    type: "text",
    inputMode: "decimal" as const,
    value: text,
    onChange: (event: { target: { value: string } }) => setText(event.target.value),
    onBlur: commit,
    onKeyDown: (event: { key: string; preventDefault: () => void }) => {
      if (event.key === "Enter") {
        event.preventDefault();
        commit();
      } else if (event.key === "Escape") setText(shown);
    },
  };
}

/** A time a person types ("0:07.5"); an unreadable one changes nothing. */
export function TimeField({ frame, fps, onCommit, ...rest }: Typed & { frame: number; fps: number; onCommit: (frame: number) => void }) {
  const typed = useTyped(formatTimecode(frame, fps), (text) => {
    const next = parseTimecode(text, fps);
    if (next !== null && next !== frame) onCommit(next);
  });
  return <TextBox {...rest} {...typed} />;
}

/** A number a person types. A non-number arrives as NaN, which every range check refuses out loud. */
export function NumberField({ shown, onCommit, ...rest }: Typed & { shown: string; onCommit: (value: number) => boolean | void }) {
  const typed = useTyped(shown, (text) => {
    if (text.trim()) onCommit(Number(text.trim().replace(",", ".")));
  });
  return <TextBox {...rest} {...typed} />;
}

/** A choice on its own row. */
export function SelectRow({ label, id, children, ...select }: { label: string; id: string } & ComponentProps<"select">) {
  return (
    <Row label={label} htmlFor={id}>
      <PlainSelect
        {...select}
        id={id}
        className="col-span-2 h-7 rounded-md px-1.5 text-xs focus-visible:outline-2 focus-visible:outline-copper disabled:cursor-not-allowed disabled:opacity-50 max-lg:h-11 pointer-coarse:h-11"
      >
        {children}
      </PlainSelect>
    </Row>
  );
}

/** A slider on its own row, with its value beside it. */
export function SliderRow({ label, id, shown, ...input }: { label: string; id: string; shown: string } & ComponentProps<"input">) {
  return (
    <Row label={label} htmlFor={id}>
      <div className="col-span-2 flex h-7 items-center gap-2 max-lg:h-11 pointer-coarse:h-11">
        <PlainInput {...input} id={id} type="range" aria-valuetext={shown} className="min-w-0 flex-1 accent-copper disabled:opacity-50" />
        <span aria-hidden="true" className="w-10 shrink-0 text-right text-ink tabular-nums">{shown}</span>
      </div>
    </Row>
  );
}

/** A stored value nobody can change here. */
export function ReadOnlyRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid grid-cols-[5rem_minmax(0,1fr)] gap-1.5 text-xs leading-5">
      <dt className="text-muted-ink">{label}</dt>
      <dd className="min-w-0 break-words text-ink tabular-nums">{value}</dd>
    </div>
  );
}

/** A small action among others of its kind. */
export function Tool({ icon, children, className, ...props }: Omit<ComponentProps<typeof Button>, "size" | "variant" | "className"> & { className?: string }) {
  return (
    <Button type="button" variant="outline" size="sm" icon={icon} className={cn("min-w-0 justify-start px-2 text-xs font-normal max-lg:h-11 pointer-coarse:h-11", className)} {...props}>
      <span className="truncate">{children}</span>
    </Button>
  );
}

/** On or off, as an icon in the panel's head. It is a checkbox, so it reads "Hidden, checked". */
export function IconToggle({ label, icon, checked, disabled, onChange }: {
  label: string;
  icon: ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <label
      title={label}
      className="relative grid size-7 cursor-pointer place-items-center rounded-md text-muted-ink transition-colors hover:bg-raised hover:text-ink has-checked:bg-ink/10 has-checked:text-ink has-focus-visible:outline-2 has-focus-visible:outline-copper has-disabled:cursor-not-allowed has-disabled:opacity-40 max-lg:size-11 pointer-coarse:size-11 [&_svg]:size-4"
    >
      <PlainInput type="checkbox" aria-label={label} className="sr-only" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      {icon}
    </label>
  );
}
