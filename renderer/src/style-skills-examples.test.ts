/** Every fenced tsx example in the bundled style skill library must pass the gate, type check included. */

import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { checkModule } from "./style-gate";
import type { SlotName } from "@thoth/style-sdk";

const DIR = fileURLToPath(new URL("../../python/src/thoth_control_plane/style_skills/", import.meta.url));
const SLOTS = ["caption", "heading", "emphasis", "transition", "background"] as const;

const examples = readdirSync(DIR)
  .filter((name) => name.endsWith(".md"))
  .flatMap((name) =>
    [...readFileSync(DIR + name, "utf8").matchAll(/^```tsx\r?\n([\s\S]*?)^```/gm)].map((m, i) => ({
      label: `${name}#${i + 1}`,
      slot: SLOTS.find((s) => name === `slot-${s}.md`),
      source: m[1]!,
    })),
  );

test("every slot file carries at least one tsx example", () => {
  for (const slot of SLOTS) expect(examples.some((e) => e.slot === slot)).toBe(true);
});

for (const { label, slot, source } of examples) {
  test(`${label} passes the gate`, async () => {
    expect(slot).toBeDefined();
    const result = await checkModule(slot as SlotName, source);
    expect(result.ok ? [] : result.errors).toEqual([]);
  }, 90_000);
}
