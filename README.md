<p align="center">
  <img src="assets/logo/adrie-logo.svg" width="460" alt="Adrie by Epitomic">
</p>

<p align="center">
  <strong>Turn a source post into an editable short-form video.</strong>
</p>

<p align="center">
  <a href="docs/RUNNING.md">Run locally</a> ·
  <a href="docs/README.md">Documentation</a> ·
  <a href="docs/DESIGN.md">Dashboard design</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

Adrie helps editors trace a post back to its creator, gather footage, and cut a
vertical video. It supports sources from TikTok, Instagram, X, YouTube, and Threads.
The project is under active development.

## From source to video

1. **Start a run.** Choose a project and paste a source URL in Runs.
2. **Review the material.** Follow progress, resolve requests in Inbox, and inspect
   the attribution and footage collected in the Content Set.
3. **Edit in Studio.** Import the Content Set, refine the story and timing, and
   review generated suggestions before applying them.
4. **Render.** Use the Remotion renderer to produce the finished video.

## Preview the dashboard

If the local Stage 1 stack is running, open [the dashboard](http://localhost:8088).
For live frontend changes, use the same API on port `8000` and start Vite from
the repository root.

```sh
cd dashboard
bun install --frozen-lockfile
npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Open [the development dashboard](http://127.0.0.1:5173/login).
The API determines which sign-in options appear. This preview uses real workspace
data. For a first setup, sign-in help, or a preview with synthetic data, see
[Running Adrie](docs/RUNNING.md).

## Repository map

| Area | What lives there |
| --- | --- |
| [Dashboard](dashboard/README.md) | React 19, TypeScript, Studio, and the isolated style preview |
| [Control plane](python/README.md) | FastAPI, Temporal workflows, acquisition, attribution, and assembly |
| [Renderer](renderer/) and [shared packages](packages/) | Remotion rendering, compositions, and the style SDK |
| [Deployment](docs/operations/stage1-local-docker.md) | Docker Compose, Caddy, service images, and operational checks |
| [End-to-end tests](e2e/README.md) | Browser tests and the offline dashboard with synthetic projects |
| [Brand assets](design/adrie-logo/README.md) | Light Pen product identity and Bloom generative symbol |

From WSL, run `make help` to list repository tasks. The [documentation index](docs/README.md)
links to setup, verification, architecture, and operations.

## License

[GNU General Public License v3.0](LICENSE)
