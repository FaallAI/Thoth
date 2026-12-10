import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, readdirSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join } from "node:path";

import { openBrowser } from "@remotion/renderer";

import { RENDER_CHROMIUM_OPTIONS } from "./remotion-adapter";

// Remotion's own download stays off: only a browser already on disk is used.
function installedBrowser(): string | null {
  const root = join(import.meta.dir, "..", "node_modules", ".remotion", "chrome-headless-shell");
  if (!existsSync(root)) return null;
  const found = readdirSync(root, { recursive: true, encoding: "utf8" }).find((p) =>
    /(^|[\\/])chrome-headless-shell(\.exe)?$/.test(p),
  );
  return found ? join(root, found) : null;
}

function nonLoopbackIPv4(): string | null {
  for (const addrs of Object.values(networkInterfaces())) {
    for (const a of addrs ?? []) if (a.family === "IPv4" && !a.internal) return a.address;
  }
  return null;
}

const executable = installedBrowser();
const external = nonLoopbackIPv4();
const runnable = executable !== null && external !== null;

let server: ReturnType<typeof Bun.serve>;
let browser: Awaited<ReturnType<typeof openBrowser>>;

beforeAll(async () => {
  if (!runnable) return;
  server = Bun.serve({
    hostname: "0.0.0.0",
    port: 0,
    fetch: () => new Response("<p>ok</p>", { headers: { "content-type": "text/html" } }),
  });
  browser = await openBrowser("chrome", {
    chromeMode: "headless-shell",
    browserExecutable: executable,
    chromiumOptions: { ...RENDER_CHROMIUM_OPTIONS },
  });
});

afterAll(async () => {
  if (!runnable) return;
  await browser.close({ silent: true });
  await server.stop(true);
});

async function load(url: string): Promise<boolean> {
  const page = await browser.newPage({
    context: () => null,
    logLevel: "error",
    indent: false,
    pageIndex: 0,
    onBrowserLog: null,
    onLog: () => undefined,
  });
  try {
    await page.goto({ url, timeout: 8000 });
    return true;
  } catch {
    return false;
  } finally {
    await page.close({ runBeforeUnload: false });
  }
}

test.skipIf(!runnable)("a render page reaches loopback but not a non-loopback address", async () => {
  expect(await load(`http://127.0.0.1:${server.port}/`)).toBe(true);
  expect(await load(`http://${external}:${server.port}/`)).toBe(false);
});
