// A marker's name (Tier 3a): at most 60 characters, saved only on Save.
import { useState } from "react";

import { FormDialog } from "@/components/FormDialog";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useLocale } from "@/lib/locale";

type Props = {
  label: string;
  onSave: (label: string) => void;
  onClose: () => void;
};

/** The server's longest marker name. */
const MAX_LABEL = 60;

export function MarkerNameDialog({ label, onSave, onClose }: Props) {
  const { t } = useLocale();
  const [text, setText] = useState(label);

  return (
    <FormDialog open onOpenChange={(open) => !open && onClose()} title={t("studio.marker.renameTitle")} className="sm:max-w-sm">
      <form
        className="contents"
        onSubmit={(event) => {
          event.preventDefault();
          onSave(text.trim());
        }}
      >
        <Field label={t("studio.marker.name")}>
          <Input type="text" maxLength={MAX_LABEL} value={text} onChange={(event) => setText(event.target.value)} />
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("studio.marker.cancel")}</Button>
          <Button type="submit">{t("studio.marker.save")}</Button>
        </DialogFooter>
      </form>
    </FormDialog>
  );
}
