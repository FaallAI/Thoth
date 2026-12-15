import { web } from '@e2e-dev/web';
import type { E2EConfig } from 'e2e';

export default {
  tests: ['dashboard.e2e.ts'],
  targets: ([
    ['desktop', 1440, 900, 'en-US'],
    ['tablet', 1024, 820, 'en-US'],
    ['phone', 390, 844, 'id-ID'],
  ] as const).map(([name, width, height, locale]) => ({
    name,
    engine: web({
      viewport: { width: Number(width), height: Number(height) },
      locale: String(locale),
      reducedMotion: name === 'phone' ? 'reduce' : 'no-preference',
      initScripts: ['if (window.top === window && location.protocol === "http:") localStorage.setItem("thoth.activeProject", "demo")'],
    }),
    app: { url: 'http://127.0.0.1:' + (process.env.THOTH_OFFLINE_PORT ?? '5187') },
  })),
} satisfies E2EConfig;
