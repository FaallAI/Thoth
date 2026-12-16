// The prompt box of Generate with prompt and of the workshop: examples over one composer.
import { useId, type ReactNode, type Ref } from "react";

import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupTextarea } from "@/components/ui/input-group";
import { Kbd } from "@/components/ui/kbd";
import { useLocale } from "@/lib/locale";

const caption = "text-xs font-medium text-muted-ink";

export type PromptExample = { id: string; icon: ReactNode; title: string; text: string };

/** An example replaces another example; the person's own words stay above it. */
export function PromptExamples({ examples, prompt, limit, onPick }: {
  examples: PromptExample[];
  prompt: string;
  limit: number;
  onPick: (prompt: string) => void;
}) {
  const { t } = useLocale();
  const withExample = (text: string) =>
    !prompt.trim() || examples.some((example) => example.text === prompt) ? text : `${prompt.trimEnd()}\n\n${text}`;
  return (
    <div className="flex flex-col gap-2">
      <p className={caption}>{t("templates.generate.examples")}</p>
      {examples.map(({ id, icon, title, text }) => (
        <Button
          key={id}
          type="button"
          variant="outline"
          className="h-11 w-full min-w-0 justify-start gap-3 px-3.5 font-normal [&_svg]:text-muted-ink"
          icon={icon}
          disabled={withExample(text).length > limit}
          onClick={() => onPick(withExample(text))}
        >
          <span className="shrink-0 font-medium">{title}</span>
          <span className="min-w-0 truncate text-muted-ink">{text}</span>
        </Button>
      ))}
    </div>
  );
}

/** The label, the text, its settings and its one button. Ctrl+Enter does what the button does. */
export function PromptComposer({ ref, label, placeholder, limit, value, onChange, onSend, sendHint, readOnly, settings, action }: {
  ref?: Ref<HTMLTextAreaElement>;
  label: string;
  placeholder: string;
  limit: number;
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  /** Finishes "Ctrl Enter …". */
  sendHint: string;
  readOnly?: boolean;
  /** `PromptSetting`s, above the button's row. */
  settings?: ReactNode;
  action: ReactNode;
}) {
  const id = useId();
  return (
    <>
      <label htmlFor={id} className={caption}>{label}</label>
      {/* The group fades when anything in it is disabled; here that is only the send button. */}
      <InputGroup className="rounded-xl bg-well has-disabled:[&:not(:has([popover]_:disabled))]:opacity-100">
        <InputGroupTextarea
          ref={ref}
          id={id}
          className="max-h-60 min-h-28 px-3.5 pt-3"
          placeholder={placeholder}
          maxLength={limit}
          readOnly={readOnly}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return;
            event.preventDefault();
            onSend();
          }}
        />
        <InputGroupAddon align="block-end" className="flex-wrap gap-x-4 px-3 pb-3 font-normal">
          {settings}
          <div className="flex w-full flex-wrap items-center gap-x-4 gap-y-2 text-xs">
            <span className="max-sm:hidden pointer-coarse:hidden"><Kbd>Ctrl</Kbd> <Kbd>Enter</Kbd> {sendHint}</span>
            <span className="ml-auto tabular-nums">{value.length}/{limit}</span>
            {action}
          </div>
        </InputGroupAddon>
      </InputGroup>
    </>
  );
}

/** One setting in the composer's toolbar: its word beside its select, full width on a phone. */
export function PromptSetting({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex w-full min-w-0 items-center gap-2 text-ink sm:w-auto sm:flex-1 sm:basis-60">
      <span aria-hidden="true" className="w-20 shrink-0 text-xs text-muted-ink">{label}</span>
      {children}
    </div>
  );
}
