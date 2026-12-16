import { web } from '@e2e-dev/web';
import type { E2EConfig } from 'e2e';

export default {
  tests: ['dashboard.e2e.ts'],
  // Four widths in both languages; the phone also asks for reduced motion.
  targets: ([
    ['desktop', 1440, 900],
    ['laptop', 1024, 820],
    ['tablet', 768, 1024],
    ['phone', 390, 844],
  ] as const).flatMap(([name, width, height]) => (['en-US', 'id-ID'] as const).map((locale) => ({
    name: locale === 'en-US' ? name : name + '-id',
    engine: web({
      viewport: { width, height },
      locale,
      reducedMotion: name === 'phone' ? 'reduce' : 'no-preference',
      initScripts: [
        // Every page error and console.error is kept, so a test can ask for a clean console.
        'window.__errors = []; addEventListener("error", (e) => __errors.push(e.message)); addEventListener("unhandledrejection", (e) => __errors.push(String(e.reason))); console.error = (...a) => __errors.push(a.map(String).join(" "));',
        'if (window.top === window && location.protocol === "http:") localStorage.setItem("thoth.activeProject", "demo")',
      ],
    }),
    app: { url: 'http://127.0.0.1:' + (process.env.THOTH_OFFLINE_PORT ?? '5187') },
  }))),
} satisfies E2EConfig;
