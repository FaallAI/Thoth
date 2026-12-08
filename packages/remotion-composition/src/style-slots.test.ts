/// <reference types="bun-types" />

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { SLOT_NAMES } from "@thoth/style-sdk";

import { STYLE_MODULES } from "./style-modules-none";

test("the SDK's slot names are the control plane's SlotName", () => {
  const source = readFileSync(
    new URL("../../../python/src/thoth_control_plane/domain/style_templates.py", import.meta.url),
    "utf8",
  );
  const literal = /^SlotName = Literal\[(.+)\]$/m.exec(source)![1]!;
  expect([...literal.matchAll(/"(\w+)"/g)].map((match) => match[1])).toEqual([...SLOT_NAMES]);
});

test("a bundle without a style carries no modules", () => {
  expect(STYLE_MODULES).toEqual({});
});
