# Adrie dashboard

The React 19 and TypeScript application hosts Runs, Inbox, Studio, Assets,
Templates, and workspace administration. It calls the Python control plane
through `/api/v1` and uses `/auth` for browser sessions.

## Local development

Follow [Running Adrie](../docs/RUNNING.md#dashboard-with-hot-reload) to connect
Vite to the local API. For sample projects without a live backend, use the
[offline preview](../e2e/README.md#offline-redesign-preview).

Run these commands inside `dashboard/`. The lockfile belongs to Bun.

```sh
bun install --frozen-lockfile
bun test
bun run lint
bun run build
```

The build runs `tsc -b` and produces both `dist/` and `dist-frame/`. The second
bundle hosts Studio style previews on a separate origin. To check approved
style modules with the running stack, follow the [two-origin preview setup](../e2e/README.md#branch-preview-with-the-running-stage-1-backend).

## Where to edit

| Path | Responsibility |
| --- | --- |
| [src/App.tsx](src/App.tsx) | Routes, session boundary, and active project |
| [src/components/](src/components/) | Shell, shared controls, and the Bloom symbol |
| [src/features/](src/features/) | Page and editor behavior |
| [src/lib/i18n.ts](src/lib/i18n.ts) | English and Indonesian messages |
| [src/index.css](src/index.css) | Theme tokens and motion preferences |
| [src/api/](src/api/) | API clients and generated contract types |
| [vite.auth.ts](vite.auth.ts) | Local proxy and build-time credential guard |

After changing the [OpenAPI contract](../python/openapi.json), run
`bun run generate:control-plane-types` and review the generated diff.

See [dashboard design](../docs/DESIGN.md) and [brand assets](../design/adrie-logo/README.md)
for icon usage, contrast, and motion.
