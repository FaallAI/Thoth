import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { renderToString } from "react-dom/server";
import * as Remotion from "remotion";
import * as sdk from "@thoth/style-sdk";

import { guardedDeps, loadSlotModules } from "./modules";

const SLOTS = new URL("../../examples/style-packages/pop-caption/slots/", import.meta.url);
// The gate lives in renderer/, outside the web image's build context, so `tsc -b` must not resolve it:
// load it by a runtime path instead of a static import.
const GATE = new URL("../../renderer/src/style-gate.ts", import.meta.url).href;
type CheckModule = (
  slot: string,
  source: string,
  options: { typecheck: boolean },
) => Promise<{ ok: boolean; errors: unknown; previewJs: string }>;

// The two timeline hooks are stubbed: outside a Player there is no composition to read them from.
// The phase-1 proof modules, gated as the pipeline gates them, loaded through the guarded deps.
test("the pop-caption modules load through guardedDeps and draw without a refusal", async () => {
  const { checkModule } = (await import(GATE)) as { checkModule: CheckModule };
  const modules: Record<string, string> = {};
  for (const slot of ["caption", "transition"] as const) {
    const gated = await checkModule(slot, readFileSync(new URL(`${slot}.tsx`, SLOTS), "utf8"), { typecheck: false });
    if (!gated.ok) throw new Error(JSON.stringify(gated.errors));
    modules[slot] = gated.previewJs;
  }
  const warned: string[] = [];
  const warn = console.warn;
  console.warn = (...args: unknown[]) => void warned.push(args.join(" "));
  try {
    const deps = guardedDeps({ react: React, "react/jsx-runtime": jsxRuntime, remotion: Remotion, "@thoth/style-sdk": { ...sdk, useCurrentFrame: () => 3, useVideoConfig: () => ({ fps: 30 }) } });
    const run = async (source: string) => {
      let registered: unknown;
      new Function("self", source)({ __thothRegister: (fn: unknown) => (registered = fn) });
      return registered;
    };
    const { modules: loaded, failed } = await loadSlotModules(modules, deps, run);
    expect(failed).toEqual([]);
    const Caption = loaded.caption as unknown as React.ComponentType<any>;
    const Transition = loaded.transition as unknown as React.ComponentType<any>;
    const Scene = () => (
      <>
        <Caption
          text="hello world"
          words={[{ text: "hello", from_frame: 0, duration_in_frames: 10 }]}
          canvas={{ width: 1080, height: 1920 }}
          lane="low"
        />
        <Transition progress={0.5} side="out">
          <div>clip</div>
        </Transition>
      </>
    );
    const html = renderToString(<Scene />);
    expect(html).toContain("hello");
    expect(html).toContain("clip");
    expect(warned.filter((line) => line.includes("refused"))).toEqual([]);
  } finally {
    console.warn = warn;
  }
});
